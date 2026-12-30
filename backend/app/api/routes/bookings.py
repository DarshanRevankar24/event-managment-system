import secrets
import string
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
import re
from pydantic import AliasPath, BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import func, or_, select, update
from sqlalchemy.orm import Session, joinedload

from app.db.postgres import get_db
from app.db.mongodb import log_activity
from app.core.config import settings
from app.models import (
    Booking, BookingItem, BookingStatus,
    Event, EventSchedule, EventSeat, EventTicketType, Seat, SeatStatus, Payment, PaymentStatus, User, Venue, VenueSection,
)
from app.api.routes.auth import get_current_user, require_customer, require_organizer

router = APIRouter()


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def _generate_ref(length: int = 10) -> str:
    """Generate a short unique booking reference like BK-A3X9PQ2."""
    chars = string.ascii_uppercase + string.digits
    return "BK-" + "".join(secrets.choice(chars) for _ in range(length))


def _expire_pending_bookings(db: Session, schedule_id: int | None = None) -> None:
    cutoff = datetime.now(timezone.utc) - timedelta(minutes=settings.BOOKING_HOLD_MINUTES)
    candidates = (
        select(Booking.id)
        .join(BookingItem, BookingItem.booking_id == Booking.id)
        .outerjoin(EventSeat, EventSeat.id == BookingItem.event_seat_id)
        .outerjoin(EventTicketType, EventTicketType.id == BookingItem.ticket_type_id)
        .where(
            Booking.status == BookingStatus.pending,
            Booking.created_at < cutoff,
        )
        .distinct()
    )
    if schedule_id is not None:
        candidates = candidates.where(
            or_(
                EventSeat.schedule_id == schedule_id,
                EventTicketType.schedule_id == schedule_id,
            )
        )
    candidate_ids = db.execute(candidates).scalars().all()
    if not candidate_ids:
        return
    owner_by_booking = dict(
        db.execute(
            select(Booking.id, Booking.user_id).where(Booking.id.in_(candidate_ids))
        ).all()
    )

    expired_ids = db.execute(
        update(Booking)
        .where(
            Booking.id.in_(candidate_ids),
            Booking.status == BookingStatus.pending,
        )
        .values(status=BookingStatus.failed)
        .returning(Booking.id)
    ).scalars().all()
    if expired_ids:
        seat_ids = select(BookingItem.event_seat_id).where(
            BookingItem.booking_id.in_(expired_ids),
            BookingItem.event_seat_id.is_not(None),
        )
        db.execute(
            update(EventSeat)
            .where(
                EventSeat.id.in_(seat_ids),
                EventSeat.status == SeatStatus.held,
            )
            .values(status=SeatStatus.available)
        )
        ticket_quantities = (
            select(BookingItem.ticket_type_id, func.sum(BookingItem.quantity))
            .where(
                BookingItem.booking_id.in_(expired_ids),
                BookingItem.ticket_type_id.is_not(None),
            )
            .group_by(BookingItem.ticket_type_id)
        )
        for ticket_type_id, quantity in db.execute(ticket_quantities):
            db.execute(
                update(EventTicketType)
                .where(
                    EventTicketType.id == ticket_type_id,
                    EventTicketType.reserved_count >= quantity,
                )
                .values(reserved_count=EventTicketType.reserved_count - quantity)
            )
        db.commit()
        for booking_id in expired_ids:
            log_activity("booking_expired", owner_by_booking[booking_id], booking_id)


# ---------------------------------------------------------------------------
# Schemas
# ---------------------------------------------------------------------------

class BookingItemOut(BaseModel):
    id: int
    event_seat_id: int | None
    ticket_type_id: int | None
    schedule_id: int
    schedule_start_time: datetime = Field(validation_alias=AliasPath("schedule", "start_time"))
    quantity: int
    price_paid: float

    model_config = {"from_attributes": True}


class BookingOut(BaseModel):
    id: int
    booking_ref: str
    status: BookingStatus
    total_amount: float
    created_at: datetime
    checked_in_at: Optional[datetime] = None
    items: list[BookingItemOut]

    model_config = {"from_attributes": True}


class TicketSelection(BaseModel):
    model_config = ConfigDict(extra="forbid")

    ticket_type_id: int = Field(gt=0)
    quantity: int = Field(gt=0, le=10)

class BookingCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    event_seat_ids: list[int] = Field(default_factory=list, max_length=10)
    ticket_type_quantities: list[TicketSelection] = Field(default_factory=list, max_length=10)
    bypass_payment: bool = False

    @model_validator(mode="after")
    def validate_inventory_selection(self) -> "BookingCreate":
        if not self.event_seat_ids and not self.ticket_type_quantities:
            raise ValueError("Select at least one seat or ticket")
        if sum(ticket.quantity for ticket in self.ticket_type_quantities) + len(self.event_seat_ids) > 10:
            raise ValueError("A booking can contain at most 10 tickets")
        if len({ticket.ticket_type_id for ticket in self.ticket_type_quantities}) != len(self.ticket_type_quantities):
            raise ValueError("Duplicate ticket types provided")
        return self


class PaymentRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    method: str = Field(default="simulated", pattern="^(simulated|bypass)$")
    force_fail: bool = False    # set True to test failure path

    @model_validator(mode="after")
    def validate_bypass_payment(self) -> "PaymentRequest":
        if self.method == "bypass" and self.force_fail:
            raise ValueError("A bypass payment cannot be forced to fail")
        return self


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------

@router.get("/schedules/{schedule_id}/seats/count")
def get_schedule_seat_count(
    schedule_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Return seat counts by status for real-time capacity display."""
    schedule_exists = (
        db.query(EventSchedule.id)
        .join(Event, Event.id == EventSchedule.event_id)
        .filter(
            EventSchedule.id == schedule_id,
            Event.is_active.is_(True),
        )
        .first()
    )
    if schedule_exists is None:
        raise HTTPException(status_code=404, detail="Schedule not found")

    rows = (
        db.query(EventSeat.status, func.count(EventSeat.id))
        .filter(EventSeat.schedule_id == schedule_id)
        .group_by(EventSeat.status)
        .all()
    )
    counts = {status.value: count for status, count in rows}
    available = counts.get("AVAILABLE", 0)
    held = counts.get("HELD", 0)
    booked = counts.get("BOOKED", 0)
    return {
        "available": available,
        "held": held,
        "booked": booked,
        "total": available + held + booked,
    }


def find_best_seats_for_schedule(
    db: Session,
    schedule_id: int,
    count: int,
) -> tuple[bool, list[tuple[EventSeat, Seat, VenueSection]]]:
    """Find a contiguous block of `count` available seats in the same section & row, or cheapest fallback."""
    rows = (
        db.query(EventSeat, Seat, VenueSection)
        .join(Seat, Seat.id == EventSeat.seat_id)
        .join(VenueSection, VenueSection.id == Seat.section_id)
        .filter(EventSeat.schedule_id == schedule_id, EventSeat.status == SeatStatus.available)
        .all()
    )
    if not rows:
        return False, []

    def _parse_seat(seat_num: str) -> tuple[str, int]:
        m = re.match(r"^([A-Za-z\-\s]+?)(\d+)$", seat_num.strip())
        if m:
            return m.group(1), int(m.group(2))
        return seat_num, 0

    grouped: dict[tuple[str, str], list[tuple[int, EventSeat, Seat, VenueSection]]] = {}
    flat: list[tuple[float, str, int, EventSeat, Seat, VenueSection]] = []
    for es, seat, sec in rows:
        row_key, num = _parse_seat(seat.seat_number)
        grouped.setdefault((sec.name, row_key), []).append((num, es, seat, sec))
        flat.append((float(es.price), row_key, num, es, seat, sec))

    best_block: list[tuple[EventSeat, Seat, VenueSection]] | None = None
    best_price = float("inf")
    for (_sec_name, _row_key), items in sorted(grouped.items()):
        items.sort(key=lambda x: x[0])
        for i in range(len(items) - count + 1):
            window = items[i : i + count]
            if all(window[j + 1][0] - window[j][0] == 1 for j in range(count - 1)):
                avg_price = sum(float(w[1].price) for w in window) / count
                if avg_price < best_price:
                    best_price = avg_price
                    best_block = [(w[1], w[2], w[3]) for w in window]

    if best_block is not None:
        return True, best_block

    flat.sort(key=lambda x: (x[0], x[1], x[2]))
    return False, [(item[3], item[4], item[5]) for item in flat[:count]]


@router.get("/schedules/{schedule_id}/best-seats")
def get_best_available_seats(
    schedule_id: int,
    count: int = Query(2, ge=1, le=10),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Find the best contiguous block of `count` available seats in the same row/section."""
    schedule_exists = (
        db.query(EventSchedule.id)
        .join(Event, Event.id == EventSchedule.event_id)
        .filter(EventSchedule.id == schedule_id, Event.is_active.is_(True))
        .first()
    )
    if schedule_exists is None:
        raise HTTPException(status_code=404, detail="Schedule not found")

    _expire_pending_bookings(db, schedule_id)

    contiguous, best_block = find_best_seats_for_schedule(db, schedule_id, count)
    if not best_block:
        raise HTTPException(status_code=404, detail="No available seats for this schedule")

    return {
        "contiguous": contiguous,
        "seats": [
            {
                "id": es.id,
                "seat_number": seat.seat_number,
                "section_name": sec.name,
                "price": float(es.price),
            }
            for es, seat, sec in best_block
        ],
    }


@router.get("/schedules/{schedule_id}/seats/status")
def get_schedule_seat_statuses(
    schedule_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Lightweight polling endpoint: returns {seat_id: status} map for the schedule."""
    schedule_exists = (
        db.query(EventSchedule.id)
        .join(Event, Event.id == EventSchedule.event_id)
        .filter(
            EventSchedule.id == schedule_id,
            Event.is_active.is_(True),
        )
        .first()
    )
    if schedule_exists is None:
        raise HTTPException(status_code=404, detail="Schedule not found")
    _expire_pending_bookings(db, schedule_id)
    rows = (
        db.query(EventSeat.id, EventSeat.status)
        .filter(EventSeat.schedule_id == schedule_id)
        .all()
    )
    return {str(seat_id): status.value for seat_id, status in rows}


@router.get("/schedules/{schedule_id}/seats")
def list_schedule_seats(
    schedule_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """View available seats for a specific schedule."""
    schedule_exists = (
        db.query(EventSchedule.id)
        .join(Event, Event.id == EventSchedule.event_id)
        .filter(
            EventSchedule.id == schedule_id,
            Event.is_active.is_(True),
        )
        .first()
    )
    if schedule_exists is None:
        raise HTTPException(status_code=404, detail="Schedule not found")
    _expire_pending_bookings(db, schedule_id)
    seats = (
        db.query(EventSeat)
        .options(joinedload(EventSeat.seat).joinedload(Seat.section))
        .filter(EventSeat.schedule_id == schedule_id)
        .all()
    )
    return [
        {
            "id": s.id,
            "seat_id": s.seat_id,
            "seat_number": s.seat.seat_number,
            "section_name": s.seat.section.name,
            "status": s.status,
            "price": float(s.price),
        }
        for s in seats
    ]


@router.get("/schedules/{schedule_id}/tickets")
def list_schedule_tickets(
    schedule_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    schedule = (
        db.query(EventSchedule)
        .join(Event, Event.id == EventSchedule.event_id)
        .filter(EventSchedule.id == schedule_id, Event.is_active.is_(True))
        .first()
    )
    if schedule is None:
        raise HTTPException(status_code=404, detail="Schedule not found")
    _expire_pending_bookings(db, schedule_id)
    ticket_types = (
        db.query(EventTicketType)
        .filter(EventTicketType.schedule_id == schedule_id)
        .order_by(EventTicketType.price, EventTicketType.name)
        .all()
    )
    return [
        {
            "id": ticket.id,
            "name": ticket.name,
            "price": float(ticket.price),
            "quantity": ticket.quantity,
            "reserved_count": ticket.reserved_count,
            "sold_count": ticket.sold_count,
            "available_count": ticket.quantity - ticket.reserved_count - ticket.sold_count,
        }
        for ticket in ticket_types
    ]


@router.post("/bookings", response_model=BookingOut, status_code=201)
def create_booking(
    body: BookingCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_customer),
):
    """
    Create a booking and atomically claim the requested seats.

    Claims every requested seat with a conditional update in one transaction.
    Rolls back all claims if any seat is no longer available.
    """
    if len(set(body.event_seat_ids)) != len(body.event_seat_ids):
        raise HTTPException(status_code=400, detail="Duplicate seats provided")

    _expire_pending_bookings(db)
    schedule_ids: set[int] = set()
    seats = []
    tickets = []

    if body.event_seat_ids:
        sorted_seat_ids = sorted(body.event_seat_ids)
        seats = db.execute(
            select(EventSeat)
            .join(EventSchedule, EventSchedule.id == EventSeat.schedule_id)
            .join(Event, Event.id == EventSchedule.event_id)
            .where(EventSeat.id.in_(sorted_seat_ids), Event.is_active.is_(True))
            .order_by(EventSeat.id)
            .with_for_update(of=EventSeat)
        ).scalars().all()
        if len(seats) != len(sorted_seat_ids):
            db.rollback()
            raise HTTPException(status_code=404, detail="One or more seats not found")
        schedule_ids.update(seat.schedule_id for seat in seats)
        claimed_ids = db.execute(
            update(EventSeat)
            .where(
                EventSeat.id.in_(sorted_seat_ids),
                EventSeat.status == SeatStatus.available,
            )
            .values(status=SeatStatus.booked if body.bypass_payment else SeatStatus.held)
            .returning(EventSeat.id)
        ).scalars().all()
        if len(claimed_ids) != len(sorted_seat_ids):
            unavailable = sorted(set(sorted_seat_ids) - set(claimed_ids))
            db.rollback()
            raise HTTPException(status_code=409, detail=f"Seats already taken: {unavailable}")

    ticket_by_id = {}
    if body.ticket_type_quantities:
        ticket_ids = sorted(selection.ticket_type_id for selection in body.ticket_type_quantities)
        if len(set(ticket_ids)) != len(ticket_ids):
            db.rollback()
            raise HTTPException(status_code=400, detail="Duplicate ticket types provided")
        tickets = db.execute(
            select(EventTicketType)
            .join(EventSchedule, EventSchedule.id == EventTicketType.schedule_id)
            .join(Event, Event.id == EventSchedule.event_id)
            .where(
                EventTicketType.id.in_(ticket_ids),
                Event.is_active.is_(True),
            )
            .order_by(EventTicketType.id)
            .with_for_update(of=EventTicketType)
        ).scalars().all()
        if len(tickets) != len(ticket_ids):
            db.rollback()
            raise HTTPException(status_code=404, detail="One or more ticket types not found")
        ticket_by_id = {ticket.id: ticket for ticket in tickets}
        schedule_ids.update(ticket.schedule_id for ticket in tickets)
        if len(schedule_ids) != 1:
            db.rollback()
            raise HTTPException(status_code=400, detail="A booking must contain inventory from one schedule")
        for selection in body.ticket_type_quantities:
            ticket_id = db.execute(
                update(EventTicketType)
                .where(
                    EventTicketType.id == selection.ticket_type_id,
                    EventTicketType.reserved_count
                    + EventTicketType.sold_count
                    + selection.quantity <= EventTicketType.quantity,
                )
                .values(
                    sold_count=EventTicketType.sold_count + selection.quantity
                    if body.bypass_payment
                    else EventTicketType.sold_count,
                    reserved_count=EventTicketType.reserved_count
                    if body.bypass_payment
                    else EventTicketType.reserved_count + selection.quantity,
                )
                .returning(EventTicketType.id)
            ).scalar_one_or_none()
            if ticket_id is None:
                db.rollback()
                raise HTTPException(status_code=409, detail="Not enough tickets remain in a selected tier")

    if len(schedule_ids) != 1:
        db.rollback()
        raise HTTPException(status_code=400, detail="All inventory must belong to one schedule")

    schedule_id = next(iter(schedule_ids))
    schedule = db.get(EventSchedule, schedule_id)
    if schedule is None:
        db.rollback()
        raise HTTPException(status_code=404, detail="Schedule not found")
    start_utc = (
        schedule.start_time.replace(tzinfo=timezone.utc)
        if schedule.start_time.tzinfo is None
        else schedule.start_time.astimezone(timezone.utc)
    )
    if start_utc <= datetime.now(timezone.utc):
        db.rollback()
        raise HTTPException(status_code=400, detail="Event closed: this session has already started or ended")

    total = sum((seat.price for seat in seats), start=Decimal("0.00"))
    total += sum(
        (
            ticket_by_id[selection.ticket_type_id].price * selection.quantity
            for selection in body.ticket_type_quantities
        ),
        start=Decimal("0.00"),
    )

    # Create the booking record
    booking = Booking(
        user_id=current_user.id,
        total_amount=total,
        booking_ref=_generate_ref(),
        status=BookingStatus.confirmed if body.bypass_payment else BookingStatus.pending,
    )
    db.add(booking)
    db.flush()  # get booking.id without committing

    # Create booking items after the conditional updates claim every seat.
    for seat in seats:
        db.add(
            BookingItem(
                booking_id=booking.id,
                event_seat_id=seat.id,
                schedule_id=seat.schedule_id,
                quantity=1,
                price_paid=seat.price,
            )
        )
    for selection in body.ticket_type_quantities:
        ticket = ticket_by_id[selection.ticket_type_id]
        db.add(
            BookingItem(
                booking_id=booking.id,
                ticket_type_id=ticket.id,
                schedule_id=ticket.schedule_id,
                quantity=selection.quantity,
                price_paid=ticket.price,
            )
        )

    if body.bypass_payment:
        db.add(
            Payment(
                booking_id=booking.id,
                amount=booking.total_amount,
                method="bypass",
                status=PaymentStatus.success,
            )
        )

    db.commit()
    db.refresh(booking)
    log_activity("booking_created", current_user.id, booking.id)
    return booking


@router.get("/bookings/me", response_model=list[BookingOut])
def my_bookings(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_customer),
):
    """Return all bookings for the authenticated user."""
    return db.query(Booking).filter(Booking.user_id == current_user.id).all()


@router.post("/bookings/{booking_id}/cancel", response_model=BookingOut)
def cancel_booking(
    booking_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_customer),
):
    """Cancel a booking before its event starts and release its inventory."""
    booking = db.execute(
        select(Booking).where(Booking.id == booking_id).with_for_update()
    ).scalar_one_or_none()
    if booking is None:
        raise HTTPException(status_code=404, detail="Booking not found")
    if booking.user_id != current_user.id:
        raise HTTPException(status_code=403, detail="Access denied")
    if booking.status not in (BookingStatus.pending, BookingStatus.confirmed):
        raise HTTPException(status_code=409, detail="Booking cannot be cancelled")

    items = db.query(BookingItem).filter(BookingItem.booking_id == booking.id).all()
    now = datetime.now(timezone.utc)
    for item in items:
        schedule = db.get(EventSchedule, item.schedule_id)
        if schedule is None:
            db.rollback()
            raise HTTPException(status_code=409, detail="Booking schedule is unavailable")
        start_time = schedule.start_time
        if start_time.tzinfo is None:
            start_time = start_time.replace(tzinfo=timezone.utc)
        if start_time <= now:
            db.rollback()
            raise HTTPException(
                status_code=409,
                detail="Bookings can only be cancelled before the event starts",
            )

    original_status = booking.status
    cancelled_id = db.execute(
        update(Booking)
        .where(Booking.id == booking.id, Booking.status == original_status)
        .values(status=BookingStatus.cancelled)
        .returning(Booking.id)
    ).scalar_one_or_none()
    if cancelled_id is None:
        db.rollback()
        raise HTTPException(status_code=409, detail="Booking cannot be cancelled")

    for item in items:
        if item.event_seat_id is not None:
            expected_status = (
                SeatStatus.booked
                if original_status == BookingStatus.confirmed
                else SeatStatus.held
            )
            released = db.execute(
                update(EventSeat)
                .where(
                    EventSeat.id == item.event_seat_id,
                    EventSeat.status == expected_status,
                )
                .values(status=SeatStatus.available)
                .returning(EventSeat.id)
            ).scalar_one_or_none()
            if released is None:
                db.rollback()
                raise HTTPException(status_code=409, detail="Booking inventory is no longer available to release")
        elif item.ticket_type_id is not None:
            if original_status == BookingStatus.confirmed:
                released = db.execute(
                    update(EventTicketType)
                    .where(
                        EventTicketType.id == item.ticket_type_id,
                        EventTicketType.sold_count >= item.quantity,
                    )
                    .values(sold_count=EventTicketType.sold_count - item.quantity)
                    .returning(EventTicketType.id)
                ).scalar_one_or_none()
            else:
                released = db.execute(
                    update(EventTicketType)
                    .where(
                        EventTicketType.id == item.ticket_type_id,
                        EventTicketType.reserved_count >= item.quantity,
                    )
                    .values(reserved_count=EventTicketType.reserved_count - item.quantity)
                    .returning(EventTicketType.id)
                ).scalar_one_or_none()
            if released is None:
                db.rollback()
                raise HTTPException(status_code=409, detail="Booking inventory is no longer available to release")

    db.commit()
    db.refresh(booking)
    log_activity("booking_cancelled", current_user.id, booking.id)
    return booking


@router.get("/bookings/{booking_id}", response_model=BookingOut)
def get_booking(
    booking_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_customer),
):
    """Get a booking by ID. Users can only see their own bookings."""
    booking = db.execute(
        select(Booking).where(Booking.id == booking_id)
    ).scalar_one_or_none()
    if not booking:
        raise HTTPException(status_code=404, detail="Booking not found")
    if booking.user_id != current_user.id and current_user.role.value != "admin":
        raise HTTPException(status_code=403, detail="Access denied")
    return booking


@router.post("/bookings/{booking_id}/payment", response_model=BookingOut)
def simulate_payment(
    booking_id: int,
    body: PaymentRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_customer),
):
    """
    Simulate a payment attempt.

    On success  → booking becomes CONFIRMED, seats become BOOKED.
    On failure  → booking becomes FAILED, seats are released back to AVAILABLE.
    """
    booking = db.execute(
        select(Booking)
        .where(Booking.id == booking_id)
        .with_for_update()
    ).scalar_one_or_none()
    if not booking:
        raise HTTPException(status_code=404, detail="Booking not found")
    if booking.user_id != current_user.id:
        raise HTTPException(status_code=403, detail="Access denied")
    if booking.status != BookingStatus.pending:
        raise HTTPException(status_code=409, detail="Booking is not in PENDING state")

    # Simulate payment outcome
    success = body.method == "bypass" or not body.force_fail
    target_status = BookingStatus.confirmed if success else BookingStatus.failed
    claimed_booking_id = db.execute(
        update(Booking)
        .where(
            Booking.id == booking.id,
            Booking.user_id == current_user.id,
            Booking.status == BookingStatus.pending,
        )
        .values(status=target_status)
        .returning(Booking.id)
    ).scalar_one_or_none()
    if claimed_booking_id is None:
        db.rollback()
        raise HTTPException(status_code=409, detail="Booking is not in PENDING state")
    booking.status = target_status

    payment = Payment(
        booking_id=booking.id,
        amount=booking.total_amount,
        method=body.method,
        status=PaymentStatus.success if success else PaymentStatus.failed,
    )
    db.add(payment)

    if success:
        for item in booking.items:
            if item.event_seat is not None:
                item.event_seat.status = SeatStatus.booked
            elif item.ticket_type is not None:
                item.ticket_type.reserved_count -= item.quantity
                item.ticket_type.sold_count += item.quantity
    else:
        for item in booking.items:
            if item.event_seat is not None:
                item.event_seat.status = SeatStatus.available
            elif item.ticket_type is not None:
                item.ticket_type.reserved_count -= item.quantity

    db.commit()
    db.refresh(booking)
    log_activity(
        "payment_succeeded" if success else "payment_failed",
        current_user.id,
        booking.id,
    )
    return booking


@router.post("/organizer/bookings/{booking_ref}/check-in", response_model=BookingOut)
def check_in_booking(
    booking_ref: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_organizer),
):
    """Verify and check in a confirmed booking by its reference code at the venue gate."""
    booking = db.execute(
        select(Booking)
        .options(joinedload(Booking.items).joinedload(BookingItem.schedule).joinedload(EventSchedule.event).joinedload(Event.venue))
        .where(Booking.booking_ref == booking_ref.strip().upper())
        .with_for_update()
    ).unique().scalar_one_or_none()
    if booking is None:
        raise HTTPException(status_code=404, detail="Booking not found")

    if current_user.role.value != "admin":
        owns_event = any(
            item.schedule is not None
            and item.schedule.event is not None
            and (
                item.schedule.event.organizer_id == current_user.id
                or (
                    item.schedule.event.venue is not None
                    and item.schedule.event.venue.owner_user_id == current_user.id
                )
            )
            for item in booking.items
        )
        if not owns_event:
            raise HTTPException(status_code=403, detail="You do not have permission to check in this booking")

    if booking.status != BookingStatus.confirmed:
        raise HTTPException(status_code=400, detail=f"Only CONFIRMED bookings can be checked in (status: {booking.status.value})")

    if booking.checked_in_at is not None:
        raise HTTPException(status_code=409, detail="Booking has already been checked in")

    booking.checked_in_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(booking)
    log_activity("booking_checked_in", current_user.id, booking.id)
    return booking
