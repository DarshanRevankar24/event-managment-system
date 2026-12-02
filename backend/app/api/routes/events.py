from collections import Counter
from datetime import datetime, timezone
from decimal import Decimal
import json
import math
import re
from typing import Any, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from pymongo.errors import PyMongoError
from sqlalchemy import func
from sqlalchemy.orm import Session, joinedload

from app.db.mongodb import get_event_metadata_collection, get_event_reviews_collection
from app.db.postgres import get_db
from app.models import (
    Booking,
    BookingItem,
    Event,
    EventCategory,
    EventSchedule,
    EventSeat,
    EventTicketType,
    Seat,
    Venue,
    VenueSection,
    User,
)
from app.api.routes.auth import get_current_user, require_organizer

router = APIRouter()


# ---------------------------------------------------------------------------
# Schemas
# ---------------------------------------------------------------------------

class EventOut(BaseModel):
    id: int
    title: str
    description: Optional[str]
    banner_color: Optional[str] = None
    is_active: bool
    created_at: datetime
    category_id: int
    venue_id: int
    organizer_id: int
    status: str = "AVAILABLE"
    is_closed: bool = False
    next_start_time: Optional[datetime] = None
    demand_badge: Optional[str] = None

    model_config = {"from_attributes": True}


def _as_utc(dt: datetime) -> datetime:
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt.astimezone(timezone.utc)


def _serialize_schedule(schedule: EventSchedule, now: datetime | None = None) -> dict[str, Any]:
    current = now or datetime.now(timezone.utc)
    is_closed = _as_utc(schedule.start_time) <= current
    return {
        "id": schedule.id,
        "event_id": schedule.event_id,
        "start_time": schedule.start_time,
        "end_time": schedule.end_time,
        "base_price": float(schedule.base_price),
        "is_closed": is_closed,
        "status": "EVENT_CLOSED" if is_closed else "AVAILABLE",
    }


def _serialize_event(event: Event, now: datetime | None = None) -> dict[str, Any]:
    current = now or datetime.now(timezone.utc)
    schedules = list(event.schedules or [])
    upcoming = sorted(
        [s for s in schedules if _as_utc(s.start_time) > current],
        key=lambda s: _as_utc(s.start_time),
    )
    past = sorted(
        [s for s in schedules if _as_utc(s.start_time) <= current],
        key=lambda s: _as_utc(s.start_time),
        reverse=True,
    )
    is_closed = bool(schedules) and not upcoming
    next_start = upcoming[0].start_time if upcoming else (past[0].start_time if past else None)

    demand_badge: Optional[str] = None
    if not is_closed and upcoming:
        total_units = 0
        taken_units = 0
        for s in upcoming:
            for es in getattr(s, "event_seats", []) or []:
                total_units += 1
                if es.status.value != "AVAILABLE":
                    taken_units += 1
            for tt in getattr(s, "ticket_types", []) or []:
                total_units += tt.quantity
                taken_units += tt.reserved_count + tt.sold_count
        if total_units > 0:
            fill_rate = taken_units / total_units
            if fill_rate >= 0.9:
                demand_badge = "Almost Sold Out"
            elif fill_rate >= 0.7:
                demand_badge = "Selling Fast"

    return {
        "id": event.id,
        "title": event.title,
        "description": event.description,
        "banner_color": event.banner_color,
        "is_active": event.is_active,
        "created_at": event.created_at,
        "category_id": event.category_id,
        "venue_id": event.venue_id,
        "organizer_id": event.organizer_id,
        "status": "EVENT_CLOSED" if is_closed else "AVAILABLE",
        "is_closed": is_closed,
        "next_start_time": next_start,
        "demand_badge": demand_badge,
    }


class EventCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(min_length=1, max_length=200)
    description: Optional[str] = Field(default=None, max_length=10000)
    banner_color: Optional[str] = Field(default=None, max_length=20)
    category_id: int = Field(gt=0)
    venue_id: int = Field(gt=0)


class VenueSectionCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=100)
    capacity: int = Field(gt=0, le=5000)
    inventory_mode: str = Field(pattern="^(assigned|general)$")
    seats_per_row: int = Field(default=10, gt=0, le=50)
    row_prefix: str = Field(default="A", min_length=1, max_length=2, pattern="^[A-Z]{1,2}$")


class VenueCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=200)
    venue_type: str = Field(pattern="^(theater|concert_hall|stadium|conference|outdoor|other)$")
    address: str = Field(min_length=1, max_length=500)
    city: str = Field(min_length=1, max_length=100)
    capacity: int = Field(gt=0, le=10000)
    layout_description: Optional[str] = Field(default=None, max_length=5000)
    banner_color: Optional[str] = Field(default=None, max_length=20)
    image_url: Optional[str] = Field(default=None, max_length=1000)
    sections: list[VenueSectionCreate] = Field(min_length=1, max_length=50)

    @field_validator("name", "address", "city")
    @classmethod
    def strip_required_text(cls, value: str) -> str:
        normalized = value.strip()
        if not normalized:
            raise ValueError("This field must not be blank")
        return normalized

    @model_validator(mode="after")
    def validate_capacity(self) -> "VenueCreate":
        if sum(section.capacity for section in self.sections) != self.capacity:
            raise ValueError("Venue capacity must equal the sum of section capacities")
        if sum(section.capacity for section in self.sections if section.inventory_mode == "assigned") > 5000:
            raise ValueError("Assigned-seat layouts are limited to 5,000 seats")
        names = [section.name.casefold() for section in self.sections]
        if len(names) != len(set(names)):
            raise ValueError("Section names must be unique")
        return self


class TicketTypeCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=100)
    price: Decimal = Field(ge=0, max_digits=10, decimal_places=2)
    quantity: int = Field(gt=0, le=10000)

    @field_validator("name")
    @classmethod
    def normalize_name(cls, value: str) -> str:
        normalized = value.strip()
        if not normalized:
            raise ValueError("Ticket type name must not be blank")
        return normalized


class ScheduleOut(BaseModel):
    id: int
    event_id: int
    start_time: datetime
    end_time: Optional[datetime]
    base_price: float
    is_closed: bool = False
    status: str = "AVAILABLE"

    model_config = {"from_attributes": True}


class ScheduleCreate(BaseModel):
    start_time: datetime
    end_time: Optional[datetime] = None
    base_price: Decimal = Field(ge=0, max_digits=10, decimal_places=2)
    section_prices: dict[str, Decimal] = Field(default_factory=dict)
    ticket_types: list["TicketTypeCreate"] = Field(default_factory=list, max_length=50)

    model_config = ConfigDict(extra="forbid")

    @field_validator("start_time", "end_time")
    @classmethod
    def require_timezone(cls, value: datetime | None) -> datetime | None:
        if value is not None and value.utcoffset() is None:
            raise ValueError("Schedule times must include a timezone")
        return value

    @model_validator(mode="after")
    def validate_time_range(self) -> "ScheduleCreate":
        if self.end_time is not None and self.end_time <= self.start_time:
            raise ValueError("End time must be after start time")
        return self

    @field_validator("section_prices")
    @classmethod
    def validate_section_prices(cls, value: dict[str, Decimal]) -> dict[str, Decimal]:
        if any(price < 0 for price in value.values()):
            raise ValueError("Section prices cannot be negative")
        return value

    @model_validator(mode="after")
    def validate_ticket_types(self) -> "ScheduleCreate":
        names = [ticket.name.casefold() for ticket in self.ticket_types]
        if len(names) != len(set(names)):
            raise ValueError("Ticket type names must be unique")
        if sum(ticket.quantity for ticket in self.ticket_types) > 10000:
            raise ValueError("A schedule cannot allocate more than 10,000 tickets")
        return self


class EventMetadataUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    metadata: dict[str, Any]

    @field_validator("metadata")
    @classmethod
    def validate_metadata_size(cls, value: dict[str, Any]) -> dict[str, Any]:
        if len(json.dumps(value, default=str).encode("utf-8")) > 16000:
            raise ValueError("Event metadata must be 16 KB or smaller")
        return value


class CategoryOut(BaseModel):
    id: int
    name: str

    model_config = ConfigDict(from_attributes=True)


class VenueOut(BaseModel):
    id: int
    name: str
    city: Optional[str]
    venue_type: str
    capacity: Optional[int]
    layout_description: Optional[str]
    banner_color: Optional[str] = None
    image_url: Optional[str] = None

    model_config = ConfigDict(from_attributes=True)


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------

@router.get("/categories", response_model=list[CategoryOut])
def list_categories(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return db.query(EventCategory).order_by(EventCategory.name).all()


@router.get("/venues", response_model=list[VenueOut])
def list_venues(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return db.query(Venue).order_by(Venue.city, Venue.name).all()


@router.get("/venues/{venue_id}")
def get_venue_details(
    venue_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    venue = db.query(Venue).filter(Venue.id == venue_id).first()
    if venue is None:
        raise HTTPException(status_code=404, detail="Venue not found")
    sections = db.query(VenueSection).filter(VenueSection.venue_id == venue_id).all()
    return {
        "id": venue.id,
        "name": venue.name,
        "venue_type": venue.venue_type,
        "address": venue.address,
        "city": venue.city,
        "capacity": venue.capacity,
        "layout_description": venue.layout_description,
        "banner_color": venue.banner_color,
        "image_url": venue.image_url,
        "sections": [
            {
                "id": section.id,
                "name": section.name,
                "capacity": section.total_seats,
                "inventory_mode": section.inventory_mode,
                "seats": [
                    seat.seat_number
                    for seat in db.query(Seat)
                    .filter(Seat.section_id == section.id)
                    .order_by(Seat.seat_number)
                    .all()
                ],
            }
            for section in sections
        ],
    }


@router.get("/organizer/venues/me", response_model=list[VenueOut])
def list_my_venues(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_organizer),
):
    query = db.query(Venue)
    if current_user.role.value == "venue_owner":
        query = query.filter(Venue.owner_user_id == current_user.id)
    return query.order_by(Venue.city, Venue.name).all()


@router.post("/organizer/venues", response_model=VenueOut, status_code=201)
def create_venue(
    body: VenueCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_organizer),
):
    venue = Venue(
        name=body.name,
        venue_type=body.venue_type,
        address=body.address,
        city=body.city,
        capacity=body.capacity,
        layout_description=body.layout_description,
        banner_color=body.banner_color,
        image_url=body.image_url,
        owner_user_id=current_user.id,
    )
    db.add(venue)
    db.flush()

    sections = [
        VenueSection(
            venue_id=venue.id,
            name=section.name,
            total_seats=section.capacity,
            inventory_mode=section.inventory_mode,
        )
        for section in body.sections
    ]
    db.add_all(sections)
    db.flush()

    seats = []
    for section, section_body in zip(sections, body.sections):
        if section_body.inventory_mode != "assigned":
            continue
        for index in range(section_body.capacity):
            row_number, seat_index = divmod(index, section_body.seats_per_row)
            row_label = ""
            row_number += 1
            while row_number:
                row_number, remainder = divmod(row_number - 1, 26)
                row_label = chr(65 + remainder) + row_label
            seats.append(
                Seat(
                    section_id=section.id,
                    seat_number=f"{section_body.row_prefix}{row_label}{seat_index + 1}",
                )
            )
    db.add_all(seats)
    db.commit()
    db.refresh(venue)
    return venue


@router.get("/events", response_model=list[EventOut])
def list_events(
    category_id: Optional[int] = Query(None, gt=0),
    city: Optional[str] = Query(None, min_length=1, max_length=100),
    search: Optional[str] = Query(None, min_length=1, max_length=200),
    skip: int = Query(0, ge=0),
    limit: int = Query(20, ge=1, le=100),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """List and filter events."""
    q = db.query(Event).options(
        joinedload(Event.category),
        joinedload(Event.venue),
        joinedload(Event.schedules),
    ).filter(
        Event.is_active.is_(True)
    )

    if category_id is not None:
        q = q.filter(Event.category_id == category_id)
    if city is not None:
        q = q.join(Venue).filter(Venue.city.ilike(f"%{city}%"))
    if search is not None:
        term = f"%{search}%"
        q = q.filter(Event.title.ilike(term) | Event.description.ilike(term))

    now = datetime.now(timezone.utc)
    return [_serialize_event(event, now) for event in q.offset(skip).limit(limit).all()]


@router.get("/organizer/events/me", response_model=list[EventOut])
def list_my_events(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_organizer),
):
    query = db.query(Event).options(
        joinedload(Event.category),
        joinedload(Event.venue),
        joinedload(Event.schedules),
    )
    if current_user.role.value != "admin":
        query = query.filter(Event.organizer_id == current_user.id)
    now = datetime.now(timezone.utc)
    return [_serialize_event(event, now) for event in query.order_by(Event.created_at.desc()).all()]


def _tokenize(text: str) -> Counter[str]:
    tokens = [t for t in re.findall(r"[a-z0-9]+", text.lower()) if len(t) > 2]
    return Counter(tokens)


def _cosine_similarity(a: Counter[str], b: Counter[str]) -> float:
    if not a or not b:
        return 0.0
    common = set(a) & set(b)
    dot = sum(a[k] * b[k] for k in common)
    norm_a = math.sqrt(sum(v * v for v in a.values()))
    norm_b = math.sqrt(sum(v * v for v in b.values()))
    if norm_a == 0 or norm_b == 0:
        return 0.0
    return dot / (norm_a * norm_b)


@router.get("/events/recommend")
def recommend_events(
    query: Optional[str] = Query(None, max_length=200),
    limit: int = Query(4, ge=1, le=20),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """NLP cosine-similarity semantic search and personalized event recommendations."""
    now = datetime.now(timezone.utc)
    events = (
        db.query(Event)
        .options(
            joinedload(Event.category),
            joinedload(Event.venue),
            joinedload(Event.schedules),
        )
        .filter(Event.is_active.is_(True))
        .all()
    )

    # Build user preference profile from past bookings + optional query
    profile_text_parts: list[str] = []
    if query and query.strip():
        profile_text_parts.append(query.strip())

    past_bookings = (
        db.query(Booking)
        .options(joinedload(Booking.items).joinedload(BookingItem.schedule).joinedload(EventSchedule.event).joinedload(Event.category))
        .filter(Booking.user_id == current_user.id)
        .order_by(Booking.created_at.desc())
        .limit(10)
        .all()
    )
    booked_event_ids: set[int] = set()
    preferred_categories: Counter[str] = Counter()
    for booking in past_bookings:
        for item in booking.items:
            if item.schedule and item.schedule.event:
                ev = item.schedule.event
                booked_event_ids.add(ev.id)
                profile_text_parts.append(f"{ev.title} {ev.description or ''}")
                if ev.category:
                    preferred_categories[ev.category.name] += 1
                    profile_text_parts.append(ev.category.name)

    profile_vec = _tokenize(" ".join(profile_text_parts))
    scored: list[dict[str, Any]] = []

    for ev in events:
        serialized = _serialize_event(ev, now)
        if serialized["is_closed"]:
            continue

        cat_name = ev.category.name if ev.category else ""
        city_name = ev.venue.city if ev.venue and ev.venue.city else ""
        doc_text = f"{ev.title} {ev.description or ''} {cat_name} {city_name}"
        try:
            meta_doc = get_event_metadata_collection().find_one({"event_id": ev.id})
            if meta_doc and isinstance(meta_doc.get("metadata"), dict):
                doc_text += " " + " ".join(f"{k} {v}" for k, v in meta_doc["metadata"].items())
        except PyMongoError:
            pass

        sim = _cosine_similarity(profile_vec, _tokenize(doc_text))
        reason = "Upcoming live experience"
        if query and query.strip() and sim > 0:
            reason = f"Matches '{query.strip()}'"
        elif cat_name and preferred_categories.get(cat_name, 0) > 0:
            sim += 0.25
            reason = f"Based on your interest in {cat_name}"
        elif not profile_vec:
            sim = 0.5

        if ev.id in booked_event_ids and not (query and query.strip()):
            sim = max(0.05, sim - 0.1)

        serialized["match_score"] = min(100, round(sim * 100))
        serialized["reason"] = reason
        scored.append(serialized)

    scored.sort(key=lambda item: (item["match_score"], item["id"]), reverse=True)
    return scored[:limit]


@router.get("/events/{event_id}", response_model=EventOut)
def get_event(
    event_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Get a single event by ID."""
    event = db.query(Event).options(
        joinedload(Event.category),
        joinedload(Event.venue),
        joinedload(Event.schedules),
    ).filter(
        Event.id == event_id,
        Event.is_active.is_(True),
    ).first()
    if not event:
        raise HTTPException(status_code=404, detail="Event not found")
    return _serialize_event(event)


@router.get("/events/{event_id}/schedules", response_model=list[ScheduleOut])
def list_schedules(
    event_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """List all schedules for an event."""
    event = db.query(Event).filter(
        Event.id == event_id,
        Event.is_active.is_(True),
    ).first()
    if not event:
        raise HTTPException(status_code=404, detail="Event not found")
    now = datetime.now(timezone.utc)
    schedules = (
        db.query(EventSchedule)
        .filter(EventSchedule.event_id == event_id)
        .order_by(EventSchedule.start_time)
        .all()
    )
    return [_serialize_schedule(schedule, now) for schedule in schedules]


_POSITIVE_WORDS = {
    "amazing", "awesome", "best", "brilliant", "clean", "enjoyed", "excellent",
    "fantastic", "fun", "good", "great", "incredible", "loved", "love", "nice",
    "outstanding", "perfect", "smooth", "superb", "wonderful", "worth",
}
_NEGATIVE_WORDS = {
    "awful", "bad", "boring", "crowded", "delayed", "disappointed", "horrible",
    "loud", "mess", "overpriced", "poor", "rude", "slow", "terrible", "waste", "worst",
}


class ReviewCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    rating: int = Field(ge=1, le=5)
    comment: str = Field(min_length=2, max_length=1000)


def _analyze_sentiment(comment: str, rating: int) -> tuple[str, float]:
    tokens = re.findall(r"[a-z]+", comment.lower())
    pos = sum(1 for t in tokens if t in _POSITIVE_WORDS)
    neg = sum(1 for t in tokens if t in _NEGATIVE_WORDS)
    raw = (rating - 3) * 0.35 + (pos - neg) * 0.25
    score = round(max(-1.0, min(1.0, raw)), 2)
    if score >= 0.2:
        return "positive", score
    if score <= -0.2:
        return "negative", score
    return "neutral", score


@router.get("/events/{event_id}/reviews")
def list_event_reviews(
    event_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Fetch event reviews and NLP sentiment summary from MongoDB."""
    event = db.query(Event.id).filter(Event.id == event_id, Event.is_active.is_(True)).first()
    if event is None:
        raise HTTPException(status_code=404, detail="Event not found")
    try:
        docs = list(
            get_event_reviews_collection()
            .find({"event_id": event_id})
            .sort("created_at", -1)
            .limit(20)
        )
    except PyMongoError as error:
        raise HTTPException(status_code=503, detail="Event reviews are temporarily unavailable") from error

    reviews = [
        {
            "user_name": d.get("user_name", "Attendee"),
            "rating": d.get("rating", 5),
            "comment": d.get("comment", ""),
            "sentiment": d.get("sentiment", "neutral"),
            "sentiment_score": d.get("sentiment_score", 0.0),
            "created_at": d.get("created_at"),
        }
        for d in docs
    ]
    total = len(reviews)
    pos_count = sum(1 for r in reviews if r["sentiment"] == "positive")
    neu_count = sum(1 for r in reviews if r["sentiment"] == "neutral")
    neg_count = sum(1 for r in reviews if r["sentiment"] == "negative")
    avg_rating = round(sum(r["rating"] for r in reviews) / total, 2) if total else 0.0
    return {
        "event_id": event_id,
        "reviews": reviews,
        "sentiment_summary": {
            "total": total,
            "positive": pos_count,
            "neutral": neu_count,
            "negative": neg_count,
            "average_rating": avg_rating,
        },
    }


@router.post("/events/{event_id}/reviews", status_code=201)
def create_event_review(
    event_id: int,
    body: ReviewCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Post an event review with automatic NLP sentiment scoring stored in MongoDB."""
    event = db.query(Event.id).filter(Event.id == event_id, Event.is_active.is_(True)).first()
    if event is None:
        raise HTTPException(status_code=404, detail="Event not found")

    sentiment, score = _analyze_sentiment(body.comment, body.rating)
    doc = {
        "event_id": event_id,
        "user_id": current_user.id,
        "user_name": current_user.name,
        "rating": body.rating,
        "comment": body.comment.strip(),
        "sentiment": sentiment,
        "sentiment_score": score,
        "created_at": datetime.now(timezone.utc),
    }
    try:
        get_event_reviews_collection().insert_one(doc)
    except PyMongoError as error:
        raise HTTPException(status_code=503, detail="Event reviews are temporarily unavailable") from error

    return {
        "event_id": event_id,
        "user_name": doc["user_name"],
        "rating": doc["rating"],
        "comment": doc["comment"],
        "sentiment": sentiment,
        "sentiment_score": score,
        "created_at": doc["created_at"],
    }


@router.get("/events/{event_id}/metadata")
def get_event_metadata(
    event_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    event = db.query(Event).filter(
        Event.id == event_id,
        Event.is_active.is_(True),
    ).first()
    if event is None:
        raise HTTPException(status_code=404, detail="Event not found")
    try:
        document = get_event_metadata_collection().find_one({"event_id": event_id})
    except PyMongoError as error:
        raise HTTPException(status_code=503, detail="Event metadata is temporarily unavailable") from error
    return {
        "event_id": event_id,
        "metadata": document["metadata"] if document else {},
        "updated_at": document.get("updated_at") if document else None,
    }


@router.put("/organizer/events/{event_id}/metadata")
def update_event_metadata(
    event_id: int,
    body: EventMetadataUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_organizer),
):
    event = db.get(Event, event_id)
    if event is None:
        raise HTTPException(status_code=404, detail="Event not found")
    if event.organizer_id != current_user.id and current_user.role.value != "admin":
        raise HTTPException(status_code=403, detail="Not your event")
    if event.venue.owner_user_id is not None and event.venue.owner_user_id != current_user.id:
        raise HTTPException(status_code=403, detail="You do not own this venue")
    try:
        get_event_metadata_collection().update_one(
            {"event_id": event_id},
            {
                "$set": {
                    "metadata": body.metadata,
                    "updated_at": datetime.now(timezone.utc),
                }
            },
            upsert=True,
        )
    except PyMongoError as error:
        raise HTTPException(status_code=503, detail="Event metadata is temporarily unavailable") from error
    return {"event_id": event_id, "metadata": body.metadata}


@router.post("/organizer/events", response_model=EventOut, status_code=201)
def create_event(
    body: EventCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_organizer),
):
    """Create a new event (organizer/admin only)."""
    event = Event(**body.model_dump(), organizer_id=current_user.id)
    if db.get(EventCategory, body.category_id) is None:
        raise HTTPException(status_code=404, detail="Event category not found")
    if db.get(Venue, body.venue_id) is None:
        raise HTTPException(status_code=404, detail="Venue not found")
    venue = db.get(Venue, body.venue_id)
    if current_user.role.value == "venue_owner" and venue.owner_user_id != current_user.id:
        raise HTTPException(status_code=403, detail="Select a venue you own")
    db.add(event)
    db.commit()
    db.refresh(event)
    return event


@router.post("/organizer/events/{event_id}/schedules", response_model=ScheduleOut, status_code=201)
def create_schedule(
    event_id: int,
    body: ScheduleCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_organizer),
):
    """Add a schedule to an existing event (organizer/admin only)."""
    event = db.get(Event, event_id)
    if not event:
        raise HTTPException(status_code=404, detail="Event not found")
    if event.organizer_id != current_user.id and current_user.role.value != "admin":
        raise HTTPException(status_code=403, detail="Not your event")
    if event.venue.owner_user_id is not None and event.venue.owner_user_id != current_user.id:
        raise HTTPException(status_code=403, detail="You do not own this venue")
    schedule = EventSchedule(
        event_id=event_id,
        **body.model_dump(exclude={"section_prices", "ticket_types"}),
    )
    db.add(schedule)
    db.flush()
    venue_sections = db.query(VenueSection).filter(VenueSection.venue_id == event.venue_id).all()
    assigned_sections = [section for section in venue_sections if section.inventory_mode == "assigned"]
    general_sections = [section for section in venue_sections if section.inventory_mode == "general"]
    assigned_section_names = {section.name for section in assigned_sections}
    if set(body.section_prices) - assigned_section_names:
        raise HTTPException(status_code=422, detail="Section price references an unknown assigned-seat section")
    if general_sections:
        general_capacity = sum(section.total_seats for section in general_sections)
        ticket_capacity = sum(ticket.quantity for ticket in body.ticket_types)
        if not body.ticket_types or ticket_capacity > general_capacity:
            raise HTTPException(
                status_code=422,
                detail="General-admission ticket quantities must be defined and fit within venue capacity",
            )
    elif body.ticket_types:
        raise HTTPException(status_code=422, detail="This venue has no general-admission sections")

    venue_seats = (
        db.query(Seat, VenueSection.name)
        .join(VenueSection, Seat.section_id == VenueSection.id)
        .filter(
            VenueSection.venue_id == event.venue_id,
            VenueSection.inventory_mode == "assigned",
        )
        .all()
    )
    db.add_all(
        EventSeat(
            schedule_id=schedule.id,
            seat_id=seat.id,
            price=body.section_prices.get(section_name, body.base_price),
        )
        for seat, section_name in venue_seats
    )
    db.add_all(
        EventTicketType(
            schedule_id=schedule.id,
            name=ticket.name,
            price=ticket.price,
            quantity=ticket.quantity,
            sold_count=0,
            reserved_count=0,
        )
        for ticket in body.ticket_types
    )
    db.commit()
    db.refresh(schedule)
    return schedule


@router.get("/organizer/schedules/{schedule_id}/inventory")
def get_schedule_inventory(
    schedule_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_organizer),
):
    schedule = (
        db.query(EventSchedule)
        .join(Event, Event.id == EventSchedule.event_id)
        .filter(EventSchedule.id == schedule_id)
        .first()
    )
    if schedule is None:
        raise HTTPException(status_code=404, detail="Schedule not found")
    if schedule.event.organizer_id != current_user.id and current_user.role.value != "admin":
        raise HTTPException(status_code=403, detail="Not your event")
    if (
        schedule.event.venue.owner_user_id is not None
        and schedule.event.venue.owner_user_id != current_user.id
        and current_user.role.value != "admin"
    ):
        raise HTTPException(status_code=403, detail="You do not own this venue")

    seat_counts = (
        db.query(EventSeat.status, func.count(EventSeat.id))
        .filter(EventSeat.schedule_id == schedule_id)
        .group_by(EventSeat.status)
        .all()
    )
    ticket_types = (
        db.query(EventTicketType)
        .filter(EventTicketType.schedule_id == schedule_id)
        .order_by(EventTicketType.price, EventTicketType.name)
        .all()
    )
    return {
        "schedule_id": schedule_id,
        "event_title": schedule.event.title,
        "venue_name": schedule.event.venue.name,
        "venue_capacity": schedule.event.venue.capacity,
        "assigned_seats": {
            status.value: count for status, count in seat_counts
        },
        "ticket_types": [
            {
                "id": ticket.id,
                "name": ticket.name,
                "price": float(ticket.price),
                "capacity": ticket.quantity,
                "sold": ticket.sold_count,
                "held": ticket.reserved_count,
                "available": ticket.quantity - ticket.sold_count - ticket.reserved_count,
            }
            for ticket in ticket_types
        ],
    }
