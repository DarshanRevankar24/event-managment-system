from datetime import datetime, timezone
import re
import time
from typing import Any, Optional

import httpx
from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict, Field
from pymongo.errors import PyMongoError
from sqlalchemy import func
from sqlalchemy.orm import Session, joinedload

from app.api.routes.auth import get_optional_current_user
import logging

logger = logging.getLogger(__name__)
from app.core.config import settings
from app.db.mongodb import get_event_metadata_collection, log_chat_interaction
from app.db.postgres import get_db
from app.models import (
    Booking,
    Event,
    EventCategory,
    EventSchedule,
    EventSeat,
    EventTicketType,
    Seat,
    SeatStatus,
    User,
    Venue,
    VenueSection,
)

router = APIRouter()

GROQ_CHAT_URL = "https://api.groq.com/openai/v1/chat/completions"


class ChatTurn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    role: str = Field(pattern="^(user|assistant)$")
    content: str = Field(min_length=1, max_length=1000)


class ChatRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    message: str = Field(min_length=1, max_length=1000)
    history: list[ChatTurn] = Field(default_factory=list, max_length=8)


class MatchedEventSummary(BaseModel):
    id: int
    title: str
    category: str
    city: Optional[str]
    venue: str
    status: str
    next_start_time: Optional[datetime]
    min_price: Optional[float]
    available_inventory: int


class BookingProposal(BaseModel):
    event_id: int
    event_title: str
    schedule_id: int
    schedule_start_time: datetime
    event_seat_ids: list[int] = Field(default_factory=list)
    seat_labels: list[str] = Field(default_factory=list)
    ticket_type_id: Optional[int] = None
    ticket_type_name: Optional[str] = None
    quantity: int
    estimated_total: float


class ChatResponse(BaseModel):
    reply: str
    intent: str
    provider: str
    latency_ms: float
    matched_events: list[MatchedEventSummary] = Field(default_factory=list)
    booking_proposal: Optional[BookingProposal] = None


def _as_utc(dt: datetime) -> datetime:
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt.astimezone(timezone.utc)


def _extract_intent_and_filters(message: str) -> tuple[str, dict[str, Any]]:
    text = message.lower()
    filters: dict[str, Any] = {}

    price_match = re.search(r"(?:under|below|less than|max|<=|₹|rs\.?)\s*(\d{2,6})", text)
    if price_match:
        filters["max_price"] = float(price_match.group(1))

    qty_match = re.search(r"\b(\d{1,2})\s*(?:seat|seats|ticket|tickets|pass|passes)\b", text)
    if qty_match:
        filters["quantity"] = max(1, min(10, int(qty_match.group(1))))

    if any(w in text for w in ("my booking", "my ticket", "my order", "booking history", "cancel")):
        return "my_bookings", filters
    if any(w in text for w in ("book", "reserve", "hold")):
        filters.setdefault("quantity", 1)
        return "book_tickets", filters
    if any(w in text for w in ("closed", "past", "ended", "expired")):
        return "closed_events", filters
    if any(w in text for w in ("seat", "left", "availability", "how many")):
        return "check_availability", filters
    if any(w in text for w in ("show", "find", "list", "concert", "movie", "sport", "workshop", "event", "recommend", "under", "in ", "available")):
        return "search_events", filters
    return "general_assistant", filters


def _gather_database_context(
    db: Session,
    current_user: User | None,
    message: str,
    intent: str,
    filters: dict[str, Any],
) -> tuple[str, list[MatchedEventSummary]]:
    now = datetime.now(timezone.utc)
    events = (
        db.query(Event)
        .options(
            joinedload(Event.category),
            joinedload(Event.venue),
            joinedload(Event.schedules),
        )
        .filter(Event.is_active.is_(True))
        .order_by(Event.created_at.desc())
        .limit(25)
        .all()
    )

    # Pre-aggregate available seats and GA tickets per schedule
    seat_counts = dict(
        db.query(EventSeat.schedule_id, func.count(EventSeat.id))
        .filter(EventSeat.status == SeatStatus.available)
        .group_by(EventSeat.schedule_id)
        .all()
    )
    ga_rows = (
        db.query(
            EventTicketType.schedule_id,
            func.sum(EventTicketType.quantity - EventTicketType.reserved_count - EventTicketType.sold_count),
            func.min(EventTicketType.price),
        )
        .group_by(EventTicketType.schedule_id)
        .all()
    )
    ga_avail = {row[0]: int(row[1] or 0) for row in ga_rows}
    ga_min_price = {row[0]: float(row[2]) for row in ga_rows if row[2] is not None}

    text_lower = message.lower()
    max_price = filters.get("max_price")

    scored_summaries: list[tuple[int, MatchedEventSummary]] = []
    context_lines: list[str] = []
    query_tokens = [t for t in re.findall(r"[a-z0-9]+", text_lower) if len(t) >= 2]

    # Batch-fetch MongoDB metadata once (instead of N separate find_one calls)
    metadata_by_event: dict[int, dict[str, Any]] = {}
    if events:
        try:
            event_ids = [ev.id for ev in events]
            for doc in get_event_metadata_collection().find({"event_id": {"$in": event_ids}}):
                if isinstance(doc.get("event_id"), int) and isinstance(doc.get("metadata"), dict):
                    metadata_by_event[doc["event_id"]] = doc["metadata"]
        except PyMongoError:
            pass

    for ev in events:
        schedules = list(ev.schedules or [])
        upcoming = sorted([s for s in schedules if _as_utc(s.start_time) > now], key=lambda s: _as_utc(s.start_time))
        past = sorted([s for s in schedules if _as_utc(s.start_time) <= now], key=lambda s: _as_utc(s.start_time), reverse=True)
        is_closed = bool(schedules) and not upcoming
        status = "EVENT_CLOSED" if is_closed else "AVAILABLE"
        next_start = upcoming[0].start_time if upcoming else (past[0].start_time if past else None)

        prices = [float(s.base_price) for s in (upcoming or schedules)]
        for s in upcoming:
            if s.id in ga_min_price:
                prices.append(ga_min_price[s.id])
        min_price = min(prices) if prices else None

        avail_inv = sum(seat_counts.get(s.id, 0) + ga_avail.get(s.id, 0) for s in upcoming)

        city = ev.venue.city if ev.venue else None
        venue_name = ev.venue.name if ev.venue else "TBA"
        cat_name = ev.category.name if ev.category else "Event"

        meta_note = ""
        meta_dict = metadata_by_event.get(ev.id)
        if meta_dict:
            meta_pairs = ", ".join(f"{k}: {v}" for k, v in list(meta_dict.items())[:4])
            meta_note = f" | Details: {meta_pairs}"

        summary = MatchedEventSummary(
            id=ev.id,
            title=ev.title,
            category=cat_name,
            city=city,
            venue=venue_name,
            status=status,
            next_start_time=next_start,
            min_price=min_price,
            available_inventory=avail_inv,
        )

        # Relevance filter for matched_events cards
        if intent == "closed_events" and not is_closed:
            continue
        if "available" in text_lower and is_closed:
            continue
        if max_price is not None and (min_price is None or min_price > max_price):
            continue
        city_match = bool(city and city.lower() in text_lower)
        cat_match = cat_name.lower() in text_lower
        title_lower = ev.title.lower()
        title_tokens = set(re.findall(r"[a-z0-9]+", title_lower))
        title_hits = sum(1 for tok in query_tokens if tok in title_tokens or (len(tok) > 3 and tok in title_lower))
        relevance = title_hits * 10 + (4 if cat_match else 0) + (2 if city_match else 0)
        if not is_closed and intent in ("book_tickets", "search_events", "check_availability"):
            relevance += 1

        if intent in ("search_events", "check_availability", "book_tickets") and (
            city_match or cat_match or title_hits > 0 or max_price is not None or "available" in text_lower
        ):
            scored_summaries.append((relevance, summary))
        elif intent in ("closed_events", "general_assistant"):
            scored_summaries.append((relevance, summary))

        time_str = next_start.strftime("%d %b %Y %I:%M %p UTC") if next_start else "TBA"
        price_str = f"₹{min_price:.0f}" if min_price is not None else "TBA"
        context_lines.append(
            f"- [ID {ev.id}] {ev.title} | Category: {cat_name} | Venue: {venue_name} ({city or 'N/A'}) | "
            f"Status: {status} | Next Show: {time_str} | Min Price: {price_str} | Available Tickets/Seats: {avail_inv}{meta_note}"
        )

    scored_summaries.sort(key=lambda item: item[0], reverse=True)
    summaries = [item[1] for item in scored_summaries]

    if not summaries:
        summaries = [
            MatchedEventSummary(
                id=ev.id,
                title=ev.title,
                category=ev.category.name if ev.category else "Event",
                city=ev.venue.city if ev.venue else None,
                venue=ev.venue.name if ev.venue else "TBA",
                status="EVENT_CLOSED" if (ev.schedules and not [s for s in ev.schedules if _as_utc(s.start_time) > now]) else "AVAILABLE",
                next_start_time=min((s.start_time for s in ev.schedules), default=None),
                min_price=min((float(s.base_price) for s in ev.schedules), default=None),
                available_inventory=sum(seat_counts.get(s.id, 0) + ga_avail.get(s.id, 0) for s in ev.schedules if _as_utc(s.start_time) > now),
            )
            for ev in events[:4]
        ]

    # User's own bookings context (when signed in)
    booking_lines: list[str] = []
    if current_user is not None:
        user_bookings = (
            db.query(Booking)
            .filter(Booking.user_id == current_user.id)
            .order_by(Booking.created_at.desc())
            .limit(5)
            .all()
        )
        booking_lines = [
            f"- Ref {b.booking_ref} | Status: {b.status.value} | Total: ₹{float(b.total_amount):.2f} | Created: {b.created_at.strftime('%d %b %Y')}"
            for b in user_bookings
        ]
        user_desc = f"{current_user.name} (Role: {current_user.role.value})"
        bookings_str = "\n".join(booking_lines) if booking_lines else "No bookings yet."
    else:
        user_desc = "Guest (not signed in yet)"
        bookings_str = "Sign in to view your personal bookings."

    full_context = (
        f"Current UTC Time: {now.strftime('%d %b %Y %I:%M %p UTC')}\n"
        f"Authenticated User: {user_desc}\n\n"
        f"Live Events in PostgreSQL:\n" + ("\n".join(context_lines) if context_lines else "No active events.") + "\n\n"
        f"User's Recent Bookings:\n{bookings_str}"
    )
    return full_context, summaries[:5]


def _build_booking_proposal(
    db: Session,
    summaries: list[MatchedEventSummary],
    quantity: int,
) -> Optional[BookingProposal]:
    now = datetime.now(timezone.utc)
    for ev_sum in summaries:
        if ev_sum.status != "AVAILABLE":
            continue
        schedules = (
            db.query(EventSchedule)
            .filter(EventSchedule.event_id == ev_sum.id)
            .order_by(EventSchedule.start_time)
            .all()
        )
        upcoming = [s for s in schedules if _as_utc(s.start_time) > now]
        for sch in upcoming:
            seat_rows = (
                db.query(EventSeat, Seat)
                .join(Seat, Seat.id == EventSeat.seat_id)
                .filter(EventSeat.schedule_id == sch.id, EventSeat.status == SeatStatus.available)
                .order_by(EventSeat.price, Seat.seat_number)
                .all()
            )
            if len(seat_rows) >= quantity:
                chosen = seat_rows[:quantity]
                return BookingProposal(
                    event_id=ev_sum.id,
                    event_title=ev_sum.title,
                    schedule_id=sch.id,
                    schedule_start_time=sch.start_time,
                    event_seat_ids=[es.id for es, _ in chosen],
                    seat_labels=[seat.seat_number for _, seat in chosen],
                    quantity=quantity,
                    estimated_total=round(sum(float(es.price) for es, _ in chosen), 2),
                )
            ga_rows = (
                db.query(EventTicketType)
                .filter(
                    EventTicketType.schedule_id == sch.id,
                    (EventTicketType.quantity - EventTicketType.reserved_count - EventTicketType.sold_count) >= quantity,
                )
                .order_by(EventTicketType.price)
                .all()
            )
            if ga_rows:
                tier = ga_rows[0]
                return BookingProposal(
                    event_id=ev_sum.id,
                    event_title=ev_sum.title,
                    schedule_id=sch.id,
                    schedule_start_time=sch.start_time,
                    ticket_type_id=tier.id,
                    ticket_type_name=tier.name,
                    quantity=quantity,
                    estimated_total=round(float(tier.price) * quantity, 2),
                )
    return None


def _fallback_reply(
    intent: str,
    summaries: list[MatchedEventSummary],
    context: str,
    proposal: Optional[BookingProposal] = None,
) -> str:
    if proposal is not None:
        desc = (
            f"seats {', '.join(proposal.seat_labels)}"
            if proposal.seat_labels
            else f"{proposal.quantity}x {proposal.ticket_type_name}"
        )
        return (
            f"I prepared a draft booking for {proposal.event_title} ({desc}) "
            f"for ₹{proposal.estimated_total:.2f}. Click 'Confirm & Book Now' below to finalize!"
        )
    if intent == "my_bookings":
        section = context.split("User's Recent Bookings:\n")[-1]
        return f"Here are your recent bookings:\n{section}"
    if not summaries:
        return "I couldn't find any matching events in the database right now. Try browsing all categories or clearing your filters."
    lines = [
        f"• {e.title} ({e.category} · {e.city or 'TBA'}) — {e.status}"
        + (f", from ₹{e.min_price:.0f}" if e.min_price is not None else "")
        + f", {e.available_inventory} available"
        for e in summaries
    ]
    return "Here is what I found in our live database:\n" + "\n".join(lines)


@router.post("/chat", response_model=ChatResponse)
async def chat_assistant(
    body: ChatRequest,
    db: Session = Depends(get_db),
    current_user: User | None = Depends(get_optional_current_user),
):
    """Database-grounded AI/NLP assistant powered by Groq with local fallback and MongoDB chat logging."""
    start = time.perf_counter()
    intent, filters = _extract_intent_and_filters(body.message)
    db_context, matched_events = _gather_database_context(db, current_user, body.message, intent, filters)
    proposal = (
        _build_booking_proposal(db, matched_events, filters.get("quantity", 1))
        if intent == "book_tickets"
        else None
    )

    provider = "local-nlp"
    reply: Optional[str] = None

    if settings.GROQ_API_KEY:
        proposal_note = ""
        if proposal is not None:
            proposal_note = (
                f"\n\nDraft Booking Prepared (NOT confirmed yet): {proposal.event_title}, "
                f"Schedule ID {proposal.schedule_id}, "
                f"{'Seats ' + ', '.join(proposal.seat_labels) if proposal.seat_labels else str(proposal.quantity) + 'x ' + str(proposal.ticket_type_name)}, "
                f"Total ₹{proposal.estimated_total:.2f}. Tell the user to click 'Confirm & Book Now' below to finalize."
            )
        system_prompt = (
            "You are Gather AI, a helpful event booking assistant connected to a live PostgreSQL + MongoDB database. "
            "Answer the user's question directly and concisely using ONLY the live database facts below. "
            "Never invent events, prices, or seat counts. Clearly mention if an event is AVAILABLE or EVENT_CLOSED. "
            "Keep replies under 120 words and use clean bullet points when listing events.\n\n"
            f"{db_context}{proposal_note}"
        )
        messages = [{"role": "system", "content": system_prompt}]
        for turn in body.history[-6:]:
            messages.append({"role": turn.role, "content": turn.content})
        messages.append({"role": "user", "content": body.message})

        try:
            async with httpx.AsyncClient(timeout=15.0) as client:
                resp = await client.post(
                    GROQ_CHAT_URL,
                    headers={
                        "Authorization": f"Bearer {settings.GROQ_API_KEY}",
                        "Content-Type": "application/json",
                    },
                    json={
                        "model": settings.GROQ_MODEL,
                        "messages": messages,
                        "temperature": 0.2,
                        "max_tokens": 350,
                    },
                )
            if resp.status_code == 200:
                data = resp.json()
                reply = data["choices"][0]["message"]["content"].strip()
                provider = f"groq:{settings.GROQ_MODEL}"
            else:
                logger.warning("Groq API returned %s: %s", resp.status_code, resp.text[:250])
        except Exception:
            logger.exception("Groq API request failed")
            reply = None

    if not reply:
        reply = _fallback_reply(intent, matched_events, db_context, proposal)

    latency_ms = round((time.perf_counter() - start) * 1000, 2)
    log_chat_interaction(current_user.id if current_user else 0, body.message, intent, provider, latency_ms)

    return ChatResponse(
        reply=reply,
        intent=intent,
        provider=provider,
        latency_ms=latency_ms,
        matched_events=matched_events,
        booking_proposal=proposal,
    )
