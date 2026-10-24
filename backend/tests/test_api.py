from datetime import datetime, timedelta, timezone
from decimal import Decimal

import pytest
from concurrent.futures import ThreadPoolExecutor
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.api.routes.auth import create_access_token, get_db
from app.db.postgres import Base
from app.main import app
from app.models import (
    Booking,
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
def api(monkeypatch, tmp_path):
    from app.api.routes import bookings

    monkeypatch.setattr(bookings, "log_activity", lambda *_args: None)
    engine = create_engine(
        f"sqlite:///{tmp_path / 'test.db'}",
        connect_args={"check_same_thread": False, "timeout": 30},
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
    organizer = User(
        name="Test Organizer",
        email="organizer@example.com",
        hashed_password="unused-in-this-test",
        role=UserRole.organizer,
    )
    category = EventCategory(name="Concerts")
    venue = Venue(name="Test Venue", city="Test City")
    database.add_all([user, organizer, category, venue])
    database.flush()

    section = VenueSection(venue_id=venue.id, name="Floor", total_seats=2)
    database.add(section)
    database.flush()

    seat = Seat(section_id=section.id, seat_number="A1")
    event = Event(
        title="Test Concert",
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
    database.add(event_seat)
    database.commit()

    api_state = {
        "client": client,
        "event_seat_id": event_seat.id,
        "schedule_id": schedule.id,
        "event_id": event.id,
        "token": create_access_token({"sub": str(user.id)}),
        "organizer_token": create_access_token({"sub": str(organizer.id)}),
        "session_factory": test_session,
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


def test_concurrent_booking_attempts_only_claim_seat_once(api):
    client = api["client"]
    headers = {"Authorization": f"Bearer {api['token']}"}

    def attempt_booking():
        return client.post(
            "/api/bookings",
            json={"event_seat_ids": [api["event_seat_id"]]},
            headers=headers,
        )

    with ThreadPoolExecutor(max_workers=2) as executor:
        responses = list(executor.map(lambda _index: attempt_booking(), range(2)))

    assert sorted(response.status_code for response in responses) == [201, 409]
    booking_response = next(response for response in responses if response.status_code == 201)
    assert booking_response.json()["status"] == "PENDING"


def test_concurrent_payment_attempts_only_process_once(api):
    client = api["client"]
    headers = {"Authorization": f"Bearer {api['token']}"}
    booking = client.post(
        "/api/bookings",
        json={"event_seat_ids": [api["event_seat_id"]]},
        headers=headers,
    ).json()

    def attempt_payment():
        return client.post(
            f"/api/bookings/{booking['id']}/payment",
            json={"method": "simulated"},
            headers=headers,
        )

    with ThreadPoolExecutor(max_workers=2) as executor:
        responses = list(executor.map(lambda _index: attempt_payment(), range(2)))

    assert sorted(response.status_code for response in responses) == [200, 409]


def test_expired_pending_booking_releases_held_seat(api):
    client = api["client"]
    headers = {"Authorization": f"Bearer {api['token']}"}
    booking_response = client.post(
        "/api/bookings",
        json={"event_seat_ids": [api["event_seat_id"]]},
        headers=headers,
    )
    booking_id = booking_response.json()["id"]
    database = api["session_factory"]()
    database.query(Booking).filter(Booking.id == booking_id).update(
        {Booking.created_at: datetime.now(timezone.utc) - timedelta(hours=1)}
    )
    database.commit()
    database.close()

    seats_response = client.get(f"/api/schedules/{api['schedule_id']}/seats")
    booking = client.get(
        f"/api/bookings/{booking_id}",
        headers=headers,
    )

    assert seats_response.json()[0]["status"] == "AVAILABLE"
    assert booking.json()["status"] == "FAILED"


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


def test_registration_login_and_current_user(api):
    client = api["client"]
    registration = client.post(
        "/api/auth/register",
        json={
            "name": "  New User  ",
            "email": "new.user@example.com",
            "password": "safe-test-password",
        },
    )
    login = client.post(
        "/api/auth/login",
        data={"username": "new.user@example.com", "password": "safe-test-password"},
    )

    assert registration.status_code == 201
    assert registration.json()["name"] == "New User"
    assert "hashed_password" not in registration.json()
    assert login.status_code == 200
    profile = client.get(
        "/api/auth/me",
        headers={"Authorization": f"Bearer {login.json()['access_token']}"},
    )
    assert profile.status_code == 200
    assert profile.json()["email"] == "new.user@example.com"


def test_registration_rejects_short_password(api):
    response = api["client"].post(
        "/api/auth/register",
        json={
            "name": "New User",
            "email": "short.password@example.com",
            "password": "short",
        },
    )

    assert response.status_code == 422


def test_organizer_schedule_creates_bookable_inventory(api):
    response = api["client"].post(
        f"/api/organizer/events/{api['event_id']}/schedules",
        json={
            "start_time": (datetime.now(timezone.utc) + timedelta(days=2)).isoformat(),
            "base_price": 725.5,
        },
        headers={"Authorization": f"Bearer {api['organizer_token']}"},
    )

    assert response.status_code == 201
    schedule_id = response.json()["id"]
    seats = api["client"].get(f"/api/schedules/{schedule_id}/seats")
    assert seats.status_code == 200
    assert len(seats.json()) == 1
    assert seats.json()[0]["seat_number"] == "A1"
    assert seats.json()[0]["price"] == 725.5


def test_schedule_rejects_end_time_before_start_time(api):
    start_time = datetime.now(timezone.utc) + timedelta(days=2)
    response = api["client"].post(
        f"/api/organizer/events/{api['event_id']}/schedules",
        json={
            "start_time": start_time.isoformat(),
            "end_time": (start_time - timedelta(hours=1)).isoformat(),
            "base_price": 725.5,
        },
        headers={"Authorization": f"Bearer {api['organizer_token']}"},
    )

    assert response.status_code == 422


def test_organizer_can_update_and_read_event_metadata(api, monkeypatch):
    from app.api.routes import events

    stored = {}

    class MetadataCollection:
        def find_one(self, query):
            return stored if stored.get("event_id") == query["event_id"] else None

        def update_one(self, query, update, upsert):
            stored.update(query)
            stored.update(update["$set"])

    monkeypatch.setattr(events, "get_event_metadata_collection", MetadataCollection)
    headers = {"Authorization": f"Bearer {api['organizer_token']}"}
    update_response = api["client"].put(
        f"/api/organizer/events/{api['event_id']}/metadata",
        json={"metadata": {"language": "English", "age_guidance": "All ages"}},
        headers=headers,
    )
    read_response = api["client"].get(f"/api/events/{api['event_id']}/metadata")

    assert update_response.status_code == 200
    assert read_response.status_code == 200
    assert read_response.json()["metadata"] == {
        "language": "English",
        "age_guidance": "All ages",
    }


def test_event_metadata_rejects_documents_over_16_kb(api):
    response = api["client"].put(
        f"/api/organizer/events/{api['event_id']}/metadata",
        json={"metadata": {"description": "x" * 17000}},
        headers={"Authorization": f"Bearer {api['organizer_token']}"},
    )

    assert response.status_code == 422


def test_event_metadata_requires_organizer_ownership(api):
    response = api["client"].put(
        f"/api/organizer/events/{api['event_id']}/metadata",
        json={"metadata": {"language": "English"}},
        headers={"Authorization": f"Bearer {api['token']}"},
    )

    assert response.status_code == 403


def test_public_catalog_and_organizer_event_routes(api):
    client = api["client"]
    categories = client.get("/api/categories")
    venues = client.get("/api/venues")
    events = client.get(
        "/api/organizer/events/me",
        headers={"Authorization": f"Bearer {api['organizer_token']}"},
    )

    assert categories.status_code == 200
    assert categories.json()[0]["name"] == "Concerts"
    assert venues.status_code == 200
    assert venues.json()[0]["name"] == "Test Venue"
    assert events.status_code == 200
    assert [event["id"] for event in events.json()] == [api["event_id"]]


def test_inactive_events_do_not_expose_schedules_or_inventory(api):
    database = api["session_factory"]()
    event = database.get(Event, api["event_id"])
    event.is_active = False
    database.commit()
    database.close()

    event_response = api["client"].get(f"/api/events/{api['event_id']}")
    schedules_response = api["client"].get(f"/api/events/{api['event_id']}/schedules")
    seats_response = api["client"].get(f"/api/schedules/{api['schedule_id']}/seats")

    assert event_response.status_code == 404
    assert schedules_response.status_code == 404
    assert seats_response.status_code == 404


def test_health_does_not_depend_on_mongodb(api, monkeypatch):
    from app.api.routes import health

    monkeypatch.setattr(health, "check_postgres", lambda: True)
    monkeypatch.setattr(health, "check_mongo", lambda: False)

    response = api["client"].get("/health")

    assert response.status_code == 200
    assert response.json() == {
        "status": "ok",
        "postgres": "connected",
        "mongodb": "unreachable (optional)",
    }
