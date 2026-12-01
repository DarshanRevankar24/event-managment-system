import enum
from datetime import datetime, timezone

from sqlalchemy import (
    Boolean, CheckConstraint, DateTime, Enum, ForeignKey,
    Integer, Numeric, String, Text, UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.postgres import Base


# ---------------------------------------------------------------------------
# Enumerations
# ---------------------------------------------------------------------------

class UserRole(str, enum.Enum):
    user = "user"
    organizer = "organizer"
    venue_owner = "venue_owner"
    admin = "admin"


class SeatStatus(str, enum.Enum):
    available = "AVAILABLE"
    held = "HELD"
    booked = "BOOKED"


class BookingStatus(str, enum.Enum):
    pending = "PENDING"
    confirmed = "CONFIRMED"
    failed = "FAILED"
    cancelled = "CANCELLED"


class PaymentStatus(str, enum.Enum):
    pending = "PENDING"
    success = "SUCCESS"
    failed = "FAILED"
    refunded = "REFUNDED"


# ---------------------------------------------------------------------------
# Helper
# ---------------------------------------------------------------------------

def _now() -> datetime:
    return datetime.now(timezone.utc)


# ---------------------------------------------------------------------------
# Models
# ---------------------------------------------------------------------------

class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    email: Mapped[str] = mapped_column(String(255), unique=True, nullable=False, index=True)
    hashed_password: Mapped[str] = mapped_column(String(255), nullable=False)
    phone: Mapped[str | None] = mapped_column(String(30))
    business_name: Mapped[str | None] = mapped_column(String(200))
    role: Mapped[UserRole] = mapped_column(
        Enum(
            UserRole,
            name="user_role",
            values_callable=lambda roles: [role.value for role in roles],
        ),
        default=UserRole.user,
        nullable=False,
    )
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)

    bookings: Mapped[list["Booking"]] = relationship("Booking", back_populates="user")
    events: Mapped[list["Event"]] = relationship("Event", back_populates="organizer")


class EventCategory(Base):
    __tablename__ = "event_categories"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    name: Mapped[str] = mapped_column(String(100), unique=True, nullable=False)
    description: Mapped[str | None] = mapped_column(Text)

    events: Mapped[list["Event"]] = relationship("Event", back_populates="category")


class Venue(Base):
    __tablename__ = "venues"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    address: Mapped[str | None] = mapped_column(Text)
    city: Mapped[str | None] = mapped_column(String(100))
    capacity: Mapped[int | None] = mapped_column(Integer)
    venue_type: Mapped[str] = mapped_column(String(40), nullable=False, default="other")
    layout_description: Mapped[str | None] = mapped_column(Text)
    banner_color: Mapped[str | None] = mapped_column(String(20), nullable=True)
    image_url: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    owner_user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))

    sections: Mapped[list["VenueSection"]] = relationship("VenueSection", back_populates="venue")
    events: Mapped[list["Event"]] = relationship("Event", back_populates="venue")
    owner: Mapped["User | None"] = relationship("User")


class VenueSection(Base):
    __tablename__ = "venue_sections"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    venue_id: Mapped[int] = mapped_column(ForeignKey("venues.id", ondelete="CASCADE"), nullable=False)
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    total_seats: Mapped[int] = mapped_column(Integer, nullable=False)
    inventory_mode: Mapped[str] = mapped_column(String(20), nullable=False, default="assigned")

    venue: Mapped["Venue"] = relationship("Venue", back_populates="sections")
    seats: Mapped[list["Seat"]] = relationship("Seat", back_populates="section")


class Seat(Base):
    __tablename__ = "seats"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    section_id: Mapped[int] = mapped_column(ForeignKey("venue_sections.id", ondelete="CASCADE"), nullable=False)
    seat_number: Mapped[str] = mapped_column(String(20), nullable=False)

    __table_args__ = (UniqueConstraint("section_id", "seat_number"),)

    section: Mapped["VenueSection"] = relationship("VenueSection", back_populates="seats")
    event_seats: Mapped[list["EventSeat"]] = relationship("EventSeat", back_populates="seat")


class Event(Base):
    __tablename__ = "events"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str | None] = mapped_column(Text)
    banner_color: Mapped[str | None] = mapped_column(String(20), nullable=True)
    category_id: Mapped[int] = mapped_column(ForeignKey("event_categories.id"), nullable=False)
    venue_id: Mapped[int] = mapped_column(ForeignKey("venues.id"), nullable=False)
    organizer_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)

    category: Mapped["EventCategory"] = relationship("EventCategory", back_populates="events")
    venue: Mapped["Venue"] = relationship("Venue", back_populates="events")
    organizer: Mapped["User"] = relationship("User", back_populates="events")
    schedules: Mapped[list["EventSchedule"]] = relationship("EventSchedule", back_populates="event")


class EventSchedule(Base):
    __tablename__ = "event_schedules"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    event_id: Mapped[int] = mapped_column(ForeignKey("events.id", ondelete="CASCADE"), nullable=False)
    start_time: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    end_time: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    base_price: Mapped[float] = mapped_column(Numeric(10, 2), nullable=False)

    event: Mapped["Event"] = relationship("Event", back_populates="schedules")
    event_seats: Mapped[list["EventSeat"]] = relationship("EventSeat", back_populates="schedule")
    ticket_types: Mapped[list["EventTicketType"]] = relationship(
        "EventTicketType",
        back_populates="schedule",
        cascade="all, delete-orphan",
    )
    booking_items: Mapped[list["BookingItem"]] = relationship("BookingItem", back_populates="schedule")


class EventTicketType(Base):
    __tablename__ = "event_ticket_types"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    schedule_id: Mapped[int] = mapped_column(ForeignKey("event_schedules.id", ondelete="CASCADE"), nullable=False)
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    price: Mapped[float] = mapped_column(Numeric(10, 2), nullable=False)
    quantity: Mapped[int] = mapped_column(Integer, nullable=False)
    reserved_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    sold_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)

    __table_args__ = (
        CheckConstraint("price >= 0", name="ck_ticket_price_nonnegative"),
        CheckConstraint("quantity > 0", name="ck_ticket_quantity_positive"),
        CheckConstraint(
            "reserved_count >= 0 AND sold_count >= 0 AND reserved_count + sold_count <= quantity",
            name="ck_ticket_counts_within_quantity",
        ),
        UniqueConstraint("schedule_id", "name", name="uq_schedule_ticket_type_name"),
    )

    schedule: Mapped["EventSchedule"] = relationship("EventSchedule", back_populates="ticket_types")
    booking_items: Mapped[list["BookingItem"]] = relationship("BookingItem", back_populates="ticket_type")


class EventSeat(Base):
    """Seat inventory for a specific event schedule."""
    __tablename__ = "event_seats"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    schedule_id: Mapped[int] = mapped_column(ForeignKey("event_schedules.id", ondelete="CASCADE"), nullable=False)
    seat_id: Mapped[int] = mapped_column(ForeignKey("seats.id", ondelete="CASCADE"), nullable=False)
    status: Mapped[SeatStatus] = mapped_column(
        Enum(
            SeatStatus,
            name="seat_status",
            values_callable=lambda statuses: [status.value for status in statuses],
        ),
        default=SeatStatus.available,
        nullable=False,
    )
    price: Mapped[float] = mapped_column(Numeric(10, 2), nullable=False)

    __table_args__ = (UniqueConstraint("schedule_id", "seat_id"),)

    schedule: Mapped["EventSchedule"] = relationship("EventSchedule", back_populates="event_seats")
    seat: Mapped["Seat"] = relationship("Seat", back_populates="event_seats")
    booking_items: Mapped[list["BookingItem"]] = relationship(
        "BookingItem",
        back_populates="event_seat",
    )


class Booking(Base):
    __tablename__ = "bookings"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    status: Mapped[BookingStatus] = mapped_column(
        Enum(
            BookingStatus,
            name="booking_status",
            values_callable=lambda statuses: [status.value for status in statuses],
        ),
        default=BookingStatus.pending,
        nullable=False,
    )
    total_amount: Mapped[float] = mapped_column(Numeric(10, 2), nullable=False)
    booking_ref: Mapped[str] = mapped_column(String(20), unique=True, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    checked_in_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    user: Mapped["User"] = relationship("User", back_populates="bookings")
    items: Mapped[list["BookingItem"]] = relationship("BookingItem", back_populates="booking")
    payments: Mapped[list["Payment"]] = relationship("Payment", back_populates="booking")


class BookingItem(Base):
    __tablename__ = "booking_items"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    booking_id: Mapped[int] = mapped_column(ForeignKey("bookings.id", ondelete="CASCADE"), nullable=False)
    event_seat_id: Mapped[int | None] = mapped_column(ForeignKey("event_seats.id"))
    ticket_type_id: Mapped[int | None] = mapped_column(ForeignKey("event_ticket_types.id"))
    schedule_id: Mapped[int] = mapped_column(ForeignKey("event_schedules.id"), nullable=False)
    quantity: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    price_paid: Mapped[float] = mapped_column(Numeric(10, 2), nullable=False)

    __table_args__ = (
        CheckConstraint(
            "(event_seat_id IS NOT NULL AND ticket_type_id IS NULL AND quantity = 1) "
            "OR (event_seat_id IS NULL AND ticket_type_id IS NOT NULL AND quantity > 0)",
            name="ck_booking_item_inventory_source",
        ),
    )

    booking: Mapped["Booking"] = relationship("Booking", back_populates="items")
    schedule: Mapped["EventSchedule"] = relationship("EventSchedule", back_populates="booking_items")
    event_seat: Mapped["EventSeat | None"] = relationship("EventSeat", back_populates="booking_items")
    ticket_type: Mapped["EventTicketType | None"] = relationship(
        "EventTicketType",
        back_populates="booking_items",
    )


class Payment(Base):
    __tablename__ = "payments"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    booking_id: Mapped[int] = mapped_column(ForeignKey("bookings.id", ondelete="CASCADE"), nullable=False)
    amount: Mapped[float] = mapped_column(Numeric(10, 2), nullable=False)
    status: Mapped[PaymentStatus] = mapped_column(
        Enum(
            PaymentStatus,
            name="payment_status",
            values_callable=lambda statuses: [status.value for status in statuses],
        ),
        default=PaymentStatus.pending,
        nullable=False,
    )
    method: Mapped[str | None] = mapped_column(String(50))   # e.g. "card", "upi", "simulated"
    attempted_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)

    booking: Mapped["Booking"] = relationship("Booking", back_populates="payments")
