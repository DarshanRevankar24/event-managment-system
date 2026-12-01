from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text
from sqlalchemy.orm import sessionmaker

from app.api.routes.auth import create_access_token, get_db
from app.main import app
from app.models import (
    Booking,
    BookingItem,
    Event,
    EventCategory,
    EventSchedule,
    EventSeat,
    EventTicketType,
    Payment,
    Seat,
    SeatStatus,
    User,
    UserRole,
    Venue,
    VenueSection,
)
from app.core.config import settings


@pytest.fixture
def postgres_api(monkeypatch):
    from app.api.routes import bookings

    monkeypatch.setattr(bookings, "log_activity", lambda *_args: None)
    database_url = settings.postgres_url
    engine = create_engine(database_url, pool_pre_ping=True)
    try:
        with engine.connect() as connection:
            connection.execute(text("SELECT 1"))
    except Exception:
        engine.dispose()
        pytest.skip("PostgreSQL is not configured or reachable; skipping database-level concurrency test.")

    test_session = sessionmaker(autocommit=False, autoflush=False, bind=engine)

    def override_get_db():
        database = test_session()
        try:
            yield database
        finally:
            database.close()

    app.dependency_overrides[get_db] = override_get_db
    client = TestClient(app)

    unique = datetime.now(timezone.utc).strftime("%Y%m%d%H%M%S%f")
    email = f"pg-{unique}@example.com"
    organizer_email = f"pg-organizer-{unique}@example.com"

    database = test_session()
    user = User(
        name="Postgres User",
        email=email,
        hashed_password="unused-in-this-test",
        role=UserRole.user,
    )
    organizer = User(
        name="Postgres Organizer",
        email=organizer_email,
        hashed_password="unused-in-this-test",
        role=UserRole.organizer,
    )
    category = EventCategory(name=f"PG Category {unique}")
    venue = Venue(name=f"PG Venue {unique}", city="postgres-city")
    database.add_all([user, organizer, category, venue])
    database.flush()

    section = VenueSection(venue_id=venue.id, name="Main Floor", total_seats=2)
    database.add(section)
    database.flush()

    seat = Seat(section_id=section.id, seat_number=f"PG-{unique[-4:]}")
    event = Event(
        title=f"PG Event {unique}",
        category_id=category.id,
        venue_id=venue.id,
        organizer_id=organizer.id,
    )
    database.add_all([seat, event])
    database.flush()

    schedule = EventSchedule(
        event_id=event.id,
        start_time=datetime.now(timezone.utc) + timedelta(days=1),
        base_price=Decimal("499.00"),
    )
    database.add(schedule)
    database.flush()

    event_seat = EventSeat(
        schedule_id=schedule.id,
        seat_id=seat.id,
        status=SeatStatus.available,
        price=Decimal("499.00"),
    )
    ticket_type = EventTicketType(
        schedule_id=schedule.id,
        name=f"PG GA {unique[-4:]}",
        price=Decimal("299.00"),
        quantity=1,
    )
    database.add_all([event_seat, ticket_type])
    database.commit()

    api_state = {
        "client": client,
        "event_seat_id": event_seat.id,
        "ticket_type_id": ticket_type.id,
        "schedule_id": schedule.id,
        "user_token": create_access_token({"sub": str(user.id)}),
    }
    user_id = user.id
    organizer_id = organizer.id
    category_id = category.id
    venue_id = venue.id
    section_id = section.id
    seat_id = seat.id
    event_id = event.id
    schedule_id = schedule.id
    event_seat_id = event_seat.id
    ticket_type_id = ticket_type.id
    database.close()
    yield api_state

    try:
        database = test_session()
        booking_ids = database.query(Booking.id).filter(Booking.user_id == user_id).all()
        booking_ids = [booking_id for (booking_id,) in booking_ids]
        if booking_ids:
            database.query(Payment).filter(Payment.booking_id.in_(booking_ids)).delete(synchronize_session=False)
            database.query(BookingItem).filter(BookingItem.booking_id.in_(booking_ids)).delete(synchronize_session=False)
            database.query(Booking).filter(Booking.id.in_(booking_ids)).delete(synchronize_session=False)
        database.query(EventTicketType).filter(EventTicketType.id == ticket_type_id).delete(synchronize_session=False)
        database.query(EventSeat).filter(EventSeat.id == event_seat_id).delete(synchronize_session=False)
        database.query(EventSchedule).filter(EventSchedule.id == schedule_id).delete(synchronize_session=False)
        database.query(Event).filter(Event.id == event_id).delete(synchronize_session=False)
        database.query(Seat).filter(Seat.id == seat_id).delete(synchronize_session=False)
        database.query(VenueSection).filter(VenueSection.id == section_id).delete(synchronize_session=False)
        database.query(Venue).filter(Venue.id == venue_id).delete(synchronize_session=False)
        database.query(EventCategory).filter(EventCategory.id == category_id).delete(synchronize_session=False)
        database.query(User).filter(User.id.in_([user_id, organizer_id])).delete(synchronize_session=False)
        database.commit()
    finally:
        app.dependency_overrides.clear()
        engine.dispose()
        database.close()


def test_postgres_concurrent_booking_attempts_only_claim_one_seat(postgres_api):
    client = postgres_api["client"]
    headers = {"Authorization": f"Bearer {postgres_api['user_token']}"}

    def attempt_booking():
        return client.post(
            "/api/bookings",
            json={"event_seat_ids": [postgres_api["event_seat_id"]]},
            headers=headers,
        )

    with ThreadPoolExecutor(max_workers=2) as executor:
        responses = list(executor.map(lambda _index: attempt_booking(), range(2)))

    assert sorted(response.status_code for response in responses) == [201, 409]
    winner = next(response for response in responses if response.status_code == 201)
    assert winner.json()["status"] == "PENDING"


def test_postgres_concurrent_ticket_tier_capacity_enforced(postgres_api):
    client = postgres_api["client"]
    headers = {"Authorization": f"Bearer {postgres_api['user_token']}"}

    def attempt_booking():
        return client.post(
            "/api/bookings",
            json={
                "ticket_type_quantities": [
                    {"ticket_type_id": postgres_api["ticket_type_id"], "quantity": 1}
                ]
            },
            headers=headers,
        )

    with ThreadPoolExecutor(max_workers=2) as executor:
        responses = list(executor.map(lambda _index: attempt_booking(), range(2)))

    assert sorted(response.status_code for response in responses) == [201, 409]
    winner = next(response for response in responses if response.status_code == 201)
    assert winner.json()["status"] == "PENDING"
