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
    EventTicketType,
    Payment,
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
    response = api["client"].get(
        f"/api/schedules/{api['schedule_id']}/seats",
        headers={"Authorization": f"Bearer {api['token']}"},
    )

    assert response.status_code == 200
    assert response.json()[0]["status"] == "AVAILABLE"
    assert response.json()[0]["seat_number"] == "A1"


def test_marketplace_requires_authentication(api):
    response = api["client"].get("/api/events")

    assert response.status_code == 401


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
    seats_response = client.get(
        f"/api/schedules/{api['schedule_id']}/seats",
        headers=headers,
    )
    assert seats_response.json()[0]["status"] == "BOOKED"


def test_bypass_booking_confirms_immediately_and_cancel_releases_seat(api):
    client = api["client"]
    headers = {"Authorization": f"Bearer {api['token']}"}
    booking_response = client.post(
        "/api/bookings",
        json={"event_seat_ids": [api["event_seat_id"]], "bypass_payment": True},
        headers=headers,
    )

    assert booking_response.status_code == 201
    booking = booking_response.json()
    assert booking["status"] == "CONFIRMED"
    assert booking["items"][0]["schedule_start_time"]

    database = api["session_factory"]()
    payment = database.query(Payment).filter(Payment.booking_id == booking["id"]).one()
    assert payment.method == "bypass"
    assert payment.status.value == "SUCCESS"
    database.close()

    cancelled = client.post(f"/api/bookings/{booking['id']}/cancel", headers=headers)
    seats = client.get(
        f"/api/schedules/{api['schedule_id']}/seats",
        headers=headers,
    )

    assert cancelled.status_code == 200
    assert cancelled.json()["status"] == "CANCELLED"
    assert seats.json()[0]["status"] == "AVAILABLE"


def test_cancelling_bypass_general_admission_booking_releases_sold_inventory(api):
    database = api["session_factory"]()
    ticket = EventTicketType(
        schedule_id=api["schedule_id"],
        name="General Admission",
        price=Decimal("250.00"),
        quantity=5,
        reserved_count=0,
        sold_count=0,
    )
    database.add(ticket)
    database.commit()
    ticket_id = ticket.id
    database.close()

    client = api["client"]
    headers = {"Authorization": f"Bearer {api['token']}"}
    booking_response = client.post(
        "/api/bookings",
        json={
            "ticket_type_quantities": [{"ticket_type_id": ticket_id, "quantity": 2}],
            "bypass_payment": True,
        },
        headers=headers,
    )
    booking = booking_response.json()

    database = api["session_factory"]()
    ticket = database.get(EventTicketType, ticket_id)
    assert ticket.sold_count == 2
    assert ticket.reserved_count == 0
    database.close()

    cancelled = client.post(f"/api/bookings/{booking['id']}/cancel", headers=headers)

    assert cancelled.status_code == 200
    assert cancelled.json()["status"] == "CANCELLED"
    database = api["session_factory"]()
    ticket = database.get(EventTicketType, ticket_id)
    assert ticket.sold_count == 0
    assert ticket.reserved_count == 0
    database.close()


def test_cannot_cancel_booking_after_event_starts(api):
    client = api["client"]
    headers = {"Authorization": f"Bearer {api['token']}"}
    booking = client.post(
        "/api/bookings",
        json={"event_seat_ids": [api["event_seat_id"]], "bypass_payment": True},
        headers=headers,
    ).json()
    database = api["session_factory"]()
    database.query(EventSchedule).filter(
        EventSchedule.id == api["schedule_id"]
    ).update({EventSchedule.start_time: datetime.now(timezone.utc) - timedelta(minutes=1)})
    database.commit()
    database.close()

    response = client.post(f"/api/bookings/{booking['id']}/cancel", headers=headers)

    assert response.status_code == 409
    assert "before the event starts" in response.json()["detail"]
    seats = client.get(
        f"/api/schedules/{api['schedule_id']}/seats",
        headers=headers,
    )
    assert seats.json()[0]["status"] == "BOOKED"


def test_pending_booking_can_be_cancelled_and_cannot_be_cancelled_twice(api):
    client = api["client"]
    headers = {"Authorization": f"Bearer {api['token']}"}
    booking = client.post(
        "/api/bookings",
        json={"event_seat_ids": [api["event_seat_id"]]},
        headers=headers,
    ).json()

    cancelled = client.post(f"/api/bookings/{booking['id']}/cancel", headers=headers)
    repeated = client.post(f"/api/bookings/{booking['id']}/cancel", headers=headers)
    seats = client.get(
        f"/api/schedules/{api['schedule_id']}/seats",
        headers=headers,
    )

    assert cancelled.status_code == 200
    assert cancelled.json()["status"] == "CANCELLED"
    assert repeated.status_code == 409
    assert seats.json()[0]["status"] == "AVAILABLE"


def test_customer_cannot_cancel_another_users_booking(api):
    database = api["session_factory"]()
    another_user = User(
        name="Another Customer",
        email="another-customer@example.com",
        hashed_password="unused-in-this-test",
        role=UserRole.user,
    )
    database.add(another_user)
    database.commit()
    other_user_id = another_user.id
    database.close()

    headers = {
        "Authorization": f"Bearer {create_access_token({'sub': str(other_user_id)})}"
    }
    booking = api["client"].post(
        "/api/bookings",
        json={"event_seat_ids": [api["event_seat_id"]]},
        headers={"Authorization": f"Bearer {api['token']}"},
    ).json()

    response = api["client"].post(
        f"/api/bookings/{booking['id']}/cancel",
        headers=headers,
    )

    assert response.status_code == 403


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
    seats_response = client.get(
        f"/api/schedules/{api['schedule_id']}/seats",
        headers=headers,
    )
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

    seats_response = client.get(
        f"/api/schedules/{api['schedule_id']}/seats",
        headers=headers,
    )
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


def test_venue_owner_can_register_and_create_a_venue(api):
    client = api["client"]
    registration = client.post(
        "/api/auth/register",
        json={
            "name": "Owner Person",
            "email": "owner@example.com",
            "password": "owner-safe-password",
            "role": "venue_owner",
            "business_name": "Gather Hall",
            "phone": "+1 555 0100",
        },
    )
    login = client.post(
        "/api/auth/login",
        data={"username": "owner@example.com", "password": "owner-safe-password"},
    )
    owner_headers = {"Authorization": f"Bearer {login.json()['access_token']}"}
    venue_response = client.post(
        "/api/organizer/venues",
        headers=owner_headers,
        json={
            "name": "Gather Hall",
            "venue_type": "concert_hall",
            "address": "42 Music Lane",
            "city": "Pune",
            "capacity": 6,
            "layout_description": "Balcony over an open floor.",
            "sections": [
                {
                    "name": "Balcony",
                    "capacity": 2,
                    "inventory_mode": "assigned",
                    "seats_per_row": 2,
                    "row_prefix": "B",
                },
                {
                    "name": "Floor",
                    "capacity": 4,
                    "inventory_mode": "general",
                },
            ],
        },
    )

    assert registration.status_code == 201
    assert registration.json()["role"] == "venue_owner"
    assert registration.json()["business_name"] == "Gather Hall"
    assert venue_response.status_code == 201
    assert venue_response.json()["capacity"] == 6
    assert venue_response.json()["venue_type"] == "concert_hall"
    owner_venues = client.get("/api/organizer/venues/me", headers=owner_headers)
    assert [venue["id"] for venue in owner_venues.json()] == [venue_response.json()["id"]]
    invalid_capacity = client.post(
        "/api/organizer/venues",
        headers=owner_headers,
        json={
            "name": "Invalid Hall",
            "venue_type": "theater",
            "address": "1 Invalid Road",
            "city": "Pune",
            "capacity": 7,
            "sections": [
                {"name": "Balcony", "capacity": 2, "inventory_mode": "assigned"},
                {"name": "Floor", "capacity": 4, "inventory_mode": "general"},
            ],
        },
    )
    assert invalid_capacity.status_code == 422


def test_venue_owner_can_create_event_and_capacity_limited_ticket_tiers(api):
    from app.api.routes import bookings
    from app.models import EventTicketType

    monkeypatch_db = api["session_factory"]()
    owner = User(
        name="Ticketing Owner",
        email="ticket-owner@example.com",
        hashed_password="unused",
        role=UserRole.venue_owner,
        business_name="Ticket Hall",
    )
    monkeypatch_db.add(owner)
    monkeypatch_db.flush()
    venue = Venue(
        name="Ticket Hall",
        city="Pune",
        address="1 Venue Road",
        capacity=4,
        venue_type="theater",
        owner_user_id=owner.id,
    )
    monkeypatch_db.add(venue)
    monkeypatch_db.flush()
    section = VenueSection(
        venue_id=venue.id,
        name="Stalls",
        total_seats=4,
        inventory_mode="general",
    )
    category = monkeypatch_db.query(EventCategory).first()
    monkeypatch_db.add(section)
    monkeypatch_db.commit()
    owner_id = owner.id
    venue_id = venue.id
    category_id = category.id
    monkeypatch_db.close()
    owner_headers = {
        "Authorization": f"Bearer {create_access_token({'sub': str(owner_id)})}"
    }
    client = api["client"]

    event_response = client.post(
        "/api/organizer/events",
        headers=owner_headers,
        json={
            "title": "Ticket Hall Live",
            "category_id": category_id,
            "venue_id": venue_id,
        },
    )
    schedule_response = client.post(
        f"/api/organizer/events/{event_response.json()['id']}/schedules",
        headers=owner_headers,
        json={
            "start_time": (datetime.now(timezone.utc) + timedelta(days=3)).isoformat(),
            "base_price": 250,
            "ticket_types": [
                {"name": "Early bird", "price": 200, "quantity": 2},
                {"name": "Standard", "price": 350, "quantity": 2},
            ],
        },
    )

    assert event_response.status_code == 201
    assert schedule_response.status_code == 201
    schedule_id = schedule_response.json()["id"]
    customer_headers = {"Authorization": f"Bearer {api['token']}"}
    ticket_response = client.get(
        f"/api/schedules/{schedule_id}/tickets",
        headers=customer_headers,
    )
    early_ticket = next(ticket for ticket in ticket_response.json() if ticket["name"] == "Early bird")
    booking_response = client.post(
        "/api/bookings",
        headers=customer_headers,
        json={"ticket_type_quantities": [{"ticket_type_id": early_ticket["id"], "quantity": 2}]},
    )

    assert ticket_response.status_code == 200
    assert early_ticket["available_count"] == 2
    assert booking_response.status_code == 201
    assert booking_response.json()["total_amount"] == 400
    item = booking_response.json()["items"][0]
    assert item["ticket_type_id"] == early_ticket["id"]
    assert item["quantity"] == 2
    sold_out = client.post(
        "/api/bookings",
        headers=customer_headers,
        json={"ticket_type_quantities": [{"ticket_type_id": early_ticket["id"], "quantity": 1}]},
    )
    assert sold_out.status_code == 409
    payment = client.post(
        f"/api/bookings/{booking_response.json()['id']}/payment",
        headers=customer_headers,
        json={"method": "simulated"},
    )
    assert payment.status_code == 200
    updated_tiers = client.get(
        f"/api/schedules/{schedule_id}/tickets",
        headers=customer_headers,
    ).json()
    sold_early = next(ticket for ticket in updated_tiers if ticket["id"] == early_ticket["id"])
    assert sold_early["sold_count"] == 2
    assert sold_early["available_count"] == 0

    owner_inventory = client.get(
        f"/api/organizer/schedules/{schedule_id}/inventory",
        headers=owner_headers,
    )
    assert owner_inventory.status_code == 200
    assert owner_inventory.json()["ticket_types"][0]["sold"] == 2

    standard_ticket = next(ticket for ticket in updated_tiers if ticket["name"] == "Standard")
    failed_booking = client.post(
        "/api/bookings",
        headers=customer_headers,
        json={"ticket_type_quantities": [{"ticket_type_id": standard_ticket["id"], "quantity": 1}]},
    ).json()
    failed_payment = client.post(
        f"/api/bookings/{failed_booking['id']}/payment",
        headers=customer_headers,
        json={"method": "simulated", "force_fail": True},
    )
    assert failed_payment.status_code == 200
    assert failed_payment.json()["status"] == "FAILED"
    available_after_failure = client.get(
        f"/api/schedules/{schedule_id}/tickets",
        headers=customer_headers,
    ).json()
    standard_after_failure = next(ticket for ticket in available_after_failure if ticket["id"] == standard_ticket["id"])
    assert standard_after_failure["reserved_count"] == 0
    assert standard_after_failure["available_count"] == 2

    expired_booking = client.post(
        "/api/bookings",
        headers=customer_headers,
        json={"ticket_type_quantities": [{"ticket_type_id": standard_ticket["id"], "quantity": 1}]},
    ).json()
    database = api["session_factory"]()
    database.query(Booking).filter(Booking.id == expired_booking["id"]).update(
        {Booking.created_at: datetime.now(timezone.utc) - timedelta(hours=1)}
    )
    database.commit()
    database.close()
    expired_tiers = client.get(
        f"/api/schedules/{schedule_id}/tickets",
        headers=customer_headers,
    ).json()
    standard_after_expiry = next(ticket for ticket in expired_tiers if ticket["id"] == standard_ticket["id"])
    booking_after_expiry = client.get(
        f"/api/bookings/{expired_booking['id']}",
        headers=customer_headers,
    )
    assert standard_after_expiry["reserved_count"] == 0
    assert standard_after_expiry["available_count"] == 2
    assert booking_after_expiry.json()["status"] == "FAILED"


def test_customer_cannot_manage_venues_or_other_owners_events(api):
    client = api["client"]
    customer_headers = {"Authorization": "Bearer " + api["token"]}
    denied_venue = client.post(
        "/api/organizer/venues",
        headers=customer_headers,
        json={
            "name": "Customer Venue",
            "venue_type": "theater",
            "address": "1 Customer Road",
            "city": "Pune",
            "capacity": 1,
            "sections": [{"name": "Floor", "capacity": 1, "inventory_mode": "general"}],
        },
    )
    registration = client.post(
        "/api/auth/register",
        json={
            "name": "Second Owner",
            "email": "second-owner@example.com",
            "password": "owner-safe-password",
            "role": "venue_owner",
            "business_name": "Second Owner Venue",
        },
    )
    owner_token = create_access_token({"sub": str(registration.json()["id"])})
    denied_event = client.post(
        "/api/organizer/events",
        headers={"Authorization": "Bearer " + owner_token},
        json={
            "title": "Unauthorized Event",
            "category_id": 1,
            "venue_id": 1,
        },
    )

    assert denied_venue.status_code == 403
    assert denied_event.status_code == 403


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
    seats = api["client"].get(
        f"/api/schedules/{schedule_id}/seats",
        headers={"Authorization": f"Bearer {api['organizer_token']}"},
    )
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
    read_response = api["client"].get(
        f"/api/events/{api['event_id']}/metadata",
        headers=headers,
    )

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
    headers = {"Authorization": f"Bearer {api['organizer_token']}"}
    categories = client.get("/api/categories", headers=headers)
    venues = client.get("/api/venues", headers=headers)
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

    headers = {"Authorization": f"Bearer {api['token']}"}
    event_response = api["client"].get(f"/api/events/{api['event_id']}", headers=headers)
    schedules_response = api["client"].get(f"/api/events/{api['event_id']}/schedules", headers=headers)
    seats_response = api["client"].get(f"/api/schedules/{api['schedule_id']}/seats", headers=headers)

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


def test_closed_schedule_rejects_booking_and_reports_event_closed(api):
    database = api["session_factory"]()
    schedule = database.get(EventSchedule, api["schedule_id"])
    schedule.start_time = datetime.now(timezone.utc) - timedelta(minutes=5)
    database.commit()
    database.close()

    user_headers = {"Authorization": f"Bearer {api['token']}"}
    event_resp = api["client"].get(f"/api/events/{api['event_id']}", headers=user_headers)
    assert event_resp.status_code == 200
    assert event_resp.json()["is_closed"] is True
    assert event_resp.json()["status"] == "EVENT_CLOSED"

    book_resp = api["client"].post(
        "/api/bookings",
        json={"event_seat_ids": [api["event_seat_id"]], "bypass_payment": True},
        headers=user_headers,
    )
    assert book_resp.status_code == 400
    assert "closed" in book_resp.json()["detail"].lower()


def test_organizer_check_in_confirms_once_and_rejects_duplicate(api):
    user_headers = {"Authorization": f"Bearer {api['token']}"}
    org_headers = {"Authorization": f"Bearer {api['organizer_token']}"}

    booking_resp = api["client"].post(
        "/api/bookings",
        json={"event_seat_ids": [api["event_seat_id"]], "bypass_payment": True},
        headers=user_headers,
    )
    assert booking_resp.status_code == 201
    booking_ref = booking_resp.json()["booking_ref"]

    # Customer cannot check in
    forbidden = api["client"].post(
        f"/api/organizer/bookings/{booking_ref}/check-in",
        headers=user_headers,
    )
    assert forbidden.status_code == 403

    # Organizer checks in once
    first = api["client"].post(
        f"/api/organizer/bookings/{booking_ref}/check-in",
        headers=org_headers,
    )
    assert first.status_code == 200
    assert first.json()["checked_in_at"] is not None

    # Duplicate check-in is rejected with 409
    second = api["client"].post(
        f"/api/organizer/bookings/{booking_ref}/check-in",
        headers=org_headers,
    )
    assert second.status_code == 409


def test_security_and_request_id_headers_present(api):
    response = api["client"].get("/health")
    assert response.status_code == 200
    assert response.headers.get("X-Content-Type-Options") == "nosniff"
    assert response.headers.get("X-Frame-Options") == "DENY"
    assert response.headers.get("X-Request-ID")
    assert response.headers.get("X-Process-Time-Ms")


def test_ai_chat_assistant_grounds_in_database_and_logs_to_mongo(api, monkeypatch):
    from app.api.routes import chat as chat_route
    from app.core import config as app_config

    logged = []
    monkeypatch.setattr(app_config.settings, "GROQ_API_KEY", "")
    monkeypatch.setattr(
        chat_route,
        "log_chat_interaction",
        lambda user_id, msg, intent, provider, latency_ms: logged.append(
            {"user_id": user_id, "message": msg, "intent": intent, "provider": provider}
        ),
    )

    resp = api["client"].post(
        "/api/chat",
        json={"message": "Show available concerts under ₹600"},
        headers={"Authorization": f"Bearer {api['token']}"},
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["intent"] == "search_events"
    assert data["provider"] == "local-nlp"
    assert data["matched_events"]
    assert data["matched_events"][0]["title"] == "Test Concert"
    assert len(logged) == 1
    assert logged[0]["intent"] == "search_events"


def test_semantic_event_recommendations(api):
    resp = api["client"].get(
        "/api/events/recommend",
        params={"query": "concert music"},
        headers={"Authorization": f"Bearer {api['token']}"},
    )
    assert resp.status_code == 200
    data = resp.json()
    assert len(data) >= 1
    assert data[0]["title"] == "Test Concert"
    assert data[0]["match_score"] > 0
    assert "Matches" in data[0]["reason"]


def test_best_seats_finds_contiguous_seats_and_demand_badge(api):
    database = api["session_factory"]()
    first_es = database.get(EventSeat, api["event_seat_id"])
    first_seat = database.get(Seat, first_es.seat_id)
    second_seat = Seat(section_id=first_seat.section_id, seat_number="A2")
    database.add(second_seat)
    database.flush()
    second_es = EventSeat(
        schedule_id=api["schedule_id"],
        seat_id=second_seat.id,
        status=SeatStatus.available,
        price=Decimal("499.00"),
    )
    database.add(second_es)
    database.commit()
    database.close()

    user_headers = {"Authorization": f"Bearer {api['token']}"}
    best = api["client"].get(
        f"/api/schedules/{api['schedule_id']}/best-seats",
        params={"count": 2},
        headers=user_headers,
    )
    assert best.status_code == 200
    payload = best.json()
    assert payload["contiguous"] is True
    assert [s["seat_number"] for s in payload["seats"]] == ["A1", "A2"]

    # Book A1 and A2 -> 2 of 2 seats taken (100% fill) -> demand_badge set
    book = api["client"].post(
        "/api/bookings",
        json={"event_seat_ids": [s["id"] for s in payload["seats"]], "bypass_payment": True},
        headers=user_headers,
    )
    assert book.status_code == 201
    ev = api["client"].get(f"/api/events/{api['event_id']}", headers=user_headers)
    assert ev.status_code == 200
    assert ev.json()["demand_badge"] == "Almost Sold Out"


def test_event_reviews_nlp_sentiment_and_summary(api, monkeypatch):
    from app.api.routes import events

    docs = []

    class FakeCursor:
        def __init__(self, items):
            self.items = items

        def sort(self, field, direction):
            return self

        def limit(self, n):
            return self.items[:n]

    class FakeReviewsCollection:
        def insert_one(self, doc):
            docs.insert(0, doc)

        def find(self, query):
            return FakeCursor([d for d in docs if d["event_id"] == query["event_id"]])

    monkeypatch.setattr(events, "get_event_reviews_collection", FakeReviewsCollection)
    headers = {"Authorization": f"Bearer {api['token']}"}

    r1 = api["client"].post(
        f"/api/events/{api['event_id']}/reviews",
        json={"rating": 5, "comment": "Amazing concert, loved the music!"},
        headers=headers,
    )
    assert r1.status_code == 201
    assert r1.json()["sentiment"] == "positive"

    r2 = api["client"].post(
        f"/api/events/{api['event_id']}/reviews",
        json={"rating": 1, "comment": "Terrible and boring experience, worst event."},
        headers=headers,
    )
    assert r2.status_code == 201
    assert r2.json()["sentiment"] == "negative"

    listing = api["client"].get(f"/api/events/{api['event_id']}/reviews", headers=headers)
    assert listing.status_code == 200
    summary = listing.json()["sentiment_summary"]
    assert summary["total"] == 2
    assert summary["positive"] == 1
    assert summary["negative"] == 1
    assert summary["average_rating"] == 3.0


def test_ai_chat_returns_booking_proposal_for_user_finalization(api, monkeypatch):
    from app.api.routes import chat as chat_route
    from app.core import config as app_config

    monkeypatch.setattr(app_config.settings, "GROQ_API_KEY", "")
    monkeypatch.setattr(chat_route, "log_chat_interaction", lambda *args, **kwargs: None)

    resp = api["client"].post(
        "/api/chat",
        json={"message": "Book 1 seat for Test Concert"},
        headers={"Authorization": f"Bearer {api['token']}"},
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["intent"] == "book_tickets"
    proposal = data["booking_proposal"]
    assert proposal is not None
    assert proposal["event_id"] == api["event_id"]
    assert proposal["event_seat_ids"] == [api["event_seat_id"]]

    # Seat must still be AVAILABLE until user explicitly finalizes via POST /api/bookings
    seats_resp = api["client"].get(
        f"/api/schedules/{api['schedule_id']}/seats",
        headers={"Authorization": f"Bearer {api['token']}"},
    )
    assert seats_resp.status_code == 200
    assert seats_resp.json()[0]["status"] == "AVAILABLE"


def test_ai_chat_prioritizes_title_match_over_city_match(api, monkeypatch):
    from app.api.routes import chat as chat_route
    from app.core import config as app_config

    monkeypatch.setattr(app_config.settings, "GROQ_API_KEY", "")
    monkeypatch.setattr(chat_route, "log_chat_interaction", lambda *args, **kwargs: None)

    # Create a second event in Mumbai with a later timestamp (would normally appear first)
    database = api["session_factory"]()
    base_ev = database.get(Event, api["event_id"])
    other_ev = Event(
        title="Zakir Khan Live",
        description="Comedy show",
        category_id=base_ev.category_id,
        venue_id=base_ev.venue_id,
        organizer_id=base_ev.organizer_id,
        is_active=True,
    )
    target_ev = Event(
        title="Bengaluru FC vs Mumbai City FC",
        description="Football match",
        category_id=base_ev.category_id,
        venue_id=base_ev.venue_id,
        organizer_id=base_ev.organizer_id,
        is_active=True,
    )
    database.add_all([other_ev, target_ev])
    database.flush()

    target_sched = EventSchedule(
        event_id=target_ev.id,
        start_time=datetime.now(timezone.utc) + timedelta(days=2),
        base_price=Decimal("399.00"),
    )
    database.add(target_sched)
    database.flush()

    first_seat = database.query(Seat).first()
    database.add(
        EventSeat(
            schedule_id=target_sched.id,
            seat_id=first_seat.id,
            status=SeatStatus.available,
            price=Decimal("399.00"),
        )
    )
    database.commit()
    database.close()

    resp = api["client"].post(
        "/api/chat",
        json={"message": "Book 1 seat for bengaluru fc vs mumbai fc"},
        headers={"Authorization": f"Bearer {api['token']}"},
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["booking_proposal"] is not None
    assert data["booking_proposal"]["event_title"] == "Bengaluru FC vs Mumbai City FC"


def test_adjacent_seat_finder_skips_gaps_and_picks_contiguous_seats_in_chat(api, monkeypatch):
    from app.api.routes import chat as chat_route
    from app.core import config as app_config

    monkeypatch.setattr(app_config.settings, "GROQ_API_KEY", "")
    monkeypatch.setattr(chat_route, "log_chat_interaction", lambda *args, **kwargs: None)

    database = api["session_factory"]()
    first_es = database.get(EventSeat, api["event_seat_id"])
    first_seat = database.get(Seat, first_es.seat_id)
    # Create A2 (BOOKED), A3 (AVAILABLE), A4 (AVAILABLE), A10 (AVAILABLE)
    s2 = Seat(section_id=first_seat.section_id, seat_number="A2")
    s3 = Seat(section_id=first_seat.section_id, seat_number="A3")
    s4 = Seat(section_id=first_seat.section_id, seat_number="A4")
    s10 = Seat(section_id=first_seat.section_id, seat_number="A10")
    database.add_all([s2, s3, s4, s10])
    database.flush()
    database.add_all([
        EventSeat(schedule_id=api["schedule_id"], seat_id=s2.id, status=SeatStatus.booked, price=Decimal("499.00")),
        EventSeat(schedule_id=api["schedule_id"], seat_id=s3.id, status=SeatStatus.available, price=Decimal("499.00")),
        EventSeat(schedule_id=api["schedule_id"], seat_id=s4.id, status=SeatStatus.available, price=Decimal("499.00")),
        EventSeat(schedule_id=api["schedule_id"], seat_id=s10.id, status=SeatStatus.available, price=Decimal("499.00")),
    ])
    database.commit()
    database.close()

    headers = {"Authorization": f"Bearer {api['token']}"}
    best = api["client"].get(f"/api/schedules/{api['schedule_id']}/best-seats", params={"count": 2}, headers=headers)
    assert best.status_code == 200
    assert best.json()["contiguous"] is True
    assert [s["seat_number"] for s in best.json()["seats"]] == ["A3", "A4"]

    chat_resp = api["client"].post("/api/chat", json={"message": "Book 2 seats for Test Concert"}, headers=headers)
    assert chat_resp.status_code == 200
    assert chat_resp.json()["booking_proposal"]["seat_labels"] == ["A3", "A4"]

    # Follow-up multi-turn booking ("book 2") should resolve event from history
    followup = api["client"].post(
        "/api/chat",
        json={
            "message": "book 2",
            "history": [{"role": "user", "content": "Tell me about Test Concert"}],
        },
        headers=headers,
    )
    assert followup.status_code == 200
    assert followup.json()["booking_proposal"]["seat_labels"] == ["A3", "A4"]
    assert "A3, A4" in followup.json()["reply"]
