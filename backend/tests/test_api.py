from datetime import datetime, timedelta, timezone
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.api.routes.auth import create_access_token, get_db
from app.db.postgres import Base
from app.main import app
from app.models import (
    Event,
    EventCategory,
    EventSchedule,
    EventSeat,
    Seat,
    SeatStatus,
    User,
    UserRole,
    Venue,
    VenueSection,
)


@pytest.fixture
def api():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    test_session = sessionmaker(autocommit=False, autoflush=False, bind=engine)

    def override_get_db():
        database = test_session()
        try:
            yield database
        finally:
            database.close()

    app.dependency_overrides[get_db] = override_get_db
    client = TestClient(app)

    database = test_session()
    user = User(
        name="Test User",
        email="test@example.com",
        hashed_password="unused-in-this-test",
        role=UserRole.user,
    )
    category = EventCategory(name="Concerts")
    venue = Venue(name="Test Venue", city="Test City")
    database.add_all([user, category, venue])
    database.flush()

    section = VenueSection(venue_id=venue.id, name="Floor", total_seats=2)
    database.add(section)
    database.flush()

    seat = Seat(section_id=section.id, seat_number="A1")
    event = Event(
        title="Test Concert",
        category_id=category.id,
        venue_id=venue.id,
        organizer_id=user.id,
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
    database.add(event_seat)
    database.commit()

    api_state = {
        "client": client,
        "event_seat_id": event_seat.id,
        "schedule_id": schedule.id,
        "token": create_access_token({"sub": str(user.id)}),
    }
    database.close()
    yield api_state

    app.dependency_overrides.clear()
    engine.dispose()


def test_list_schedule_seats_reads_database_enum(api):
    response = api["client"].get(f"/api/schedules/{api['schedule_id']}/seats")

    assert response.status_code == 200
    assert response.json()[0]["status"] == "AVAILABLE"
    assert response.json()[0]["seat_number"] == "A1"


def test_booking_and_successful_payment_confirm_seats(api):
    client = api["client"]
    headers = {"Authorization": f"Bearer {api['token']}"}

    booking_response = client.post(
        "/api/bookings",
        json={"event_seat_ids": [api["event_seat_id"]]},
        headers=headers,
    )

    assert booking_response.status_code == 201
    booking = booking_response.json()
    assert booking["status"] == "PENDING"
    assert booking["total_amount"] == 499.0
    assert len(booking["items"]) == 1

    payment_response = client.post(
        f"/api/bookings/{booking['id']}/payment",
        json={"method": "simulated"},
        headers=headers,
    )

    assert payment_response.status_code == 200
    assert payment_response.json()["status"] == "CONFIRMED"
    seats_response = client.get(f"/api/schedules/{api['schedule_id']}/seats")
    assert seats_response.json()[0]["status"] == "BOOKED"


def test_booking_failure_releases_seats(api):
    client = api["client"]
    headers = {"Authorization": f"Bearer {api['token']}"}
    booking_response = client.post(
        "/api/bookings",
        json={"event_seat_ids": [api["event_seat_id"]]},
        headers=headers,
    )
    booking_id = booking_response.json()["id"]

    payment_response = client.post(
        f"/api/bookings/{booking_id}/payment",
        json={"method": "simulated", "force_fail": True},
        headers=headers,
    )

    assert payment_response.status_code == 200
    assert payment_response.json()["status"] == "FAILED"
    seats_response = client.get(f"/api/schedules/{api['schedule_id']}/seats")
    assert seats_response.json()[0]["status"] == "AVAILABLE"


def test_booking_rejects_duplicate_seat_ids(api):
    response = api["client"].post(
        "/api/bookings",
        json={"event_seat_ids": [api["event_seat_id"], api["event_seat_id"]]},
        headers={"Authorization": f"Bearer {api['token']}"},
    )

    assert response.status_code == 400
    assert response.json()["detail"] == "Duplicate seats provided"


def test_registration_does_not_allow_client_selected_role(api):
    response = api["client"].post(
        "/api/auth/register",
        json={
            "name": "Organizer",
            "email": "organizer@example.com",
            "password": "safe-test-password",
            "role": "admin",
        },
    )

    assert response.status_code == 422


def test_health_does_not_depend_on_mongodb(api, monkeypatch):
    from app.api.routes import health

    monkeypatch.setattr(health, "check_postgres", lambda: True)

    response = api["client"].get("/health")

    assert response.status_code == 200
    assert response.json() == {
        "status": "ok",
        "postgres": "connected",
        "mongodb": "optional (not checked)",
    }
