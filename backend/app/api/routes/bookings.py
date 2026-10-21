import secrets
import string
from datetime import datetime
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload

from app.db.postgres import get_db
from app.models import (
    Booking, BookingItem, BookingStatus,
    EventSeat, Seat, SeatStatus, Payment, PaymentStatus, User,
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
    event_seat_ids: list[int]   # list of EventSeat IDs to book


class PaymentRequest(BaseModel):
    method: str = "simulated"
    force_fail: bool = False    # set True to test failure path


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------

@router.get("/schedules/{schedule_id}/seats")
def list_schedule_seats(schedule_id: int, db: Session = Depends(get_db)):
    """View available seats for a specific schedule."""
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

    Uses SELECT FOR UPDATE to lock rows and prevent double-booking.
    Rolls back if any seat is no longer available.
    """
    if not body.event_seat_ids:
        raise HTTPException(status_code=400, detail="No seats provided")
    if len(set(body.event_seat_ids)) != len(body.event_seat_ids):
        raise HTTPException(status_code=400, detail="Duplicate seats provided")

    # Lock the target rows in a single query to prevent concurrent claims
    seats = (
        db.execute(
            select(EventSeat)
            .where(EventSeat.id.in_(body.event_seat_ids))
            .with_for_update()
        )
        .scalars()
        .all()
    )

    if len(seats) != len(body.event_seat_ids):
        raise HTTPException(status_code=404, detail="One or more seats not found")

    unavailable = [s.id for s in seats if s.status != SeatStatus.available]
    if unavailable:
        raise HTTPException(
            status_code=409,
            detail=f"Seats already taken: {unavailable}",
        )

    total = sum(float(s.price) for s in seats)

    # Create the booking record
    booking = Booking(
        user_id=current_user.id,
        total_amount=total,
        booking_ref=_generate_ref(),
        status=BookingStatus.pending,
    )
    db.add(booking)
    db.flush()  # get booking.id without committing

    # Create booking items and mark seats as held
    for seat in seats:
        seat.status = SeatStatus.held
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
        select(Booking).where(Booking.id == booking_id).with_for_update()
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
    booking = db.get(Booking, booking_id)
    if not booking:
        raise HTTPException(status_code=404, detail="Booking not found")
    if booking.user_id != current_user.id:
        raise HTTPException(status_code=403, detail="Access denied")
    if booking.status != BookingStatus.pending:
        raise HTTPException(status_code=409, detail="Booking is not in PENDING state")

    # Simulate payment outcome
    success = not body.force_fail

    payment = Payment(
        booking_id=booking.id,
        amount=booking.total_amount,
        method=body.method,
        status=PaymentStatus.success if success else PaymentStatus.failed,
    )
    db.add(payment)

    if success:
        booking.status = BookingStatus.confirmed
        for item in booking.items:
            item.event_seat.status = SeatStatus.booked
    else:
        booking.status = BookingStatus.failed
        for item in booking.items:
            item.event_seat.status = SeatStatus.available

    db.commit()
    db.refresh(booking)
    return booking
