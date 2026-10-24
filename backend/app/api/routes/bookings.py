import secrets
import string
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select, update
from sqlalchemy.orm import Session, joinedload

from app.db.postgres import get_db
from app.db.mongodb import log_activity
from app.core.config import settings
from app.models import (
    Booking, BookingItem, BookingStatus,
    Event, EventSchedule, EventSeat, Seat, SeatStatus, Payment, PaymentStatus, User,
)
from app.api.routes.auth import get_current_user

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
        .join(EventSeat, EventSeat.id == BookingItem.event_seat_id)
        .where(
            Booking.status == BookingStatus.pending,
            Booking.created_at < cutoff,
        )
        .distinct()
    )
    if schedule_id is not None:
        candidates = candidates.where(EventSeat.schedule_id == schedule_id)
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
            BookingItem.booking_id.in_(expired_ids)
        )
        db.execute(
            update(EventSeat)
            .where(
                EventSeat.id.in_(seat_ids),
                EventSeat.status == SeatStatus.held,
            )
            .values(status=SeatStatus.available)
        )
        db.commit()
        for booking_id in expired_ids:
            log_activity("booking_expired", owner_by_booking[booking_id], booking_id)


# ---------------------------------------------------------------------------
# Schemas
# ---------------------------------------------------------------------------

class BookingItemOut(BaseModel):
    id: int
    event_seat_id: int
    schedule_id: int
    price_paid: float

    model_config = {"from_attributes": True}


class BookingOut(BaseModel):
    id: int
    booking_ref: str
    status: BookingStatus
    total_amount: float
    created_at: datetime
    items: list[BookingItemOut]

    model_config = {"from_attributes": True}


class BookingCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    event_seat_ids: list[int] = Field(min_length=1, max_length=10)


class PaymentRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    method: str = Field(default="simulated", pattern="^simulated$")
    force_fail: bool = False    # set True to test failure path


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------

@router.get("/schedules/{schedule_id}/seats")
def list_schedule_seats(schedule_id: int, db: Session = Depends(get_db)):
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


@router.post("/bookings", response_model=BookingOut, status_code=201)
def create_booking(
    body: BookingCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Create a booking and atomically claim the requested seats.

    Claims every requested seat with a conditional update in one transaction.
    Rolls back all claims if any seat is no longer available.
    """
    if len(set(body.event_seat_ids)) != len(body.event_seat_ids):
        raise HTTPException(status_code=400, detail="Duplicate seats provided")

    _expire_pending_bookings(db)
    existing_ids = db.execute(
        select(EventSeat.id).where(EventSeat.id.in_(body.event_seat_ids))
    ).scalars().all()
    if len(existing_ids) != len(body.event_seat_ids):
        raise HTTPException(status_code=404, detail="One or more seats not found")

    claimed_ids = db.execute(
        update(EventSeat)
        .where(
            EventSeat.id.in_(body.event_seat_ids),
            EventSeat.status == SeatStatus.available,
        )
        .values(status=SeatStatus.held)
        .returning(EventSeat.id)
    ).scalars().all()
    if len(claimed_ids) != len(body.event_seat_ids):
        unavailable = sorted(set(body.event_seat_ids) - set(claimed_ids))
        db.rollback()
        raise HTTPException(
            status_code=409,
            detail=f"Seats already taken: {unavailable}",
        )

    seats = db.execute(
        select(EventSeat).where(EventSeat.id.in_(body.event_seat_ids))
    ).scalars().all()
    total = sum((s.price for s in seats), start=Decimal("0.00"))

    # Create the booking record
    booking = Booking(
        user_id=current_user.id,
        total_amount=total,
        booking_ref=_generate_ref(),
        status=BookingStatus.pending,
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
                price_paid=seat.price,
            )
        )

    db.commit()
    db.refresh(booking)
    log_activity("booking_created", current_user.id, booking.id)
    return booking


@router.get("/bookings/me", response_model=list[BookingOut])
def my_bookings(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Return all bookings for the authenticated user."""
    return db.query(Booking).filter(Booking.user_id == current_user.id).all()


@router.get("/bookings/{booking_id}", response_model=BookingOut)
def get_booking(
    booking_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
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
    current_user: User = Depends(get_current_user),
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
    success = not body.force_fail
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
            item.event_seat.status = SeatStatus.booked
    else:
        for item in booking.items:
            item.event_seat.status = SeatStatus.available

    db.commit()
    db.refresh(booking)
    log_activity(
        "payment_succeeded" if success else "payment_failed",
        current_user.id,
        booking.id,
    )
    return booking
