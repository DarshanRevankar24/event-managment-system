from datetime import datetime, timezone
from decimal import Decimal
import json
from typing import Any, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from pymongo.errors import PyMongoError
from sqlalchemy.orm import Session, joinedload

from app.db.mongodb import get_event_metadata_collection
from app.db.postgres import get_db
from app.models import (
    Event,
    EventCategory,
    EventSchedule,
    EventSeat,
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
    is_active: bool
    created_at: datetime
    category_id: int
    venue_id: int
    organizer_id: int

    model_config = {"from_attributes": True}


class EventCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(min_length=1, max_length=200)
    description: Optional[str] = Field(default=None, max_length=10000)
    category_id: int = Field(gt=0)
    venue_id: int = Field(gt=0)


class ScheduleOut(BaseModel):
    id: int
    event_id: int
    start_time: datetime
    end_time: Optional[datetime]
    base_price: float

    model_config = {"from_attributes": True}


class ScheduleCreate(BaseModel):
    start_time: datetime
    end_time: Optional[datetime] = None
    base_price: Decimal = Field(ge=0, max_digits=10, decimal_places=2)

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

    model_config = ConfigDict(from_attributes=True)


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------

@router.get("/categories", response_model=list[CategoryOut])
def list_categories(db: Session = Depends(get_db)):
    return db.query(EventCategory).order_by(EventCategory.name).all()


@router.get("/venues", response_model=list[VenueOut])
def list_venues(db: Session = Depends(get_db)):
    return db.query(Venue).order_by(Venue.city, Venue.name).all()


@router.get("/events", response_model=list[EventOut])
def list_events(
    category_id: Optional[int] = Query(None, gt=0),
    city: Optional[str] = Query(None, min_length=1, max_length=100),
    search: Optional[str] = Query(None, min_length=1, max_length=200),
    skip: int = Query(0, ge=0),
    limit: int = Query(20, ge=1, le=100),
    db: Session = Depends(get_db),
):
    """List and filter events."""
    q = db.query(Event).options(joinedload(Event.category), joinedload(Event.venue)).filter(
        Event.is_active.is_(True)
    )

    if category_id is not None:
        q = q.filter(Event.category_id == category_id)
    if city is not None:
        q = q.join(Venue).filter(Venue.city.ilike(f"%{city}%"))
    if search is not None:
        term = f"%{search}%"
        q = q.filter(Event.title.ilike(term) | Event.description.ilike(term))

    return q.offset(skip).limit(limit).all()


@router.get("/organizer/events/me", response_model=list[EventOut])
def list_my_events(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_organizer),
):
    query = db.query(Event).options(joinedload(Event.category), joinedload(Event.venue))
    if current_user.role.value != "admin":
        query = query.filter(Event.organizer_id == current_user.id)
    return query.order_by(Event.created_at.desc()).all()


@router.get("/events/{event_id}", response_model=EventOut)
def get_event(event_id: int, db: Session = Depends(get_db)):
    """Get a single event by ID."""
    event = db.query(Event).options(joinedload(Event.category), joinedload(Event.venue)).filter(
        Event.id == event_id,
        Event.is_active.is_(True),
    ).first()
    if not event:
        raise HTTPException(status_code=404, detail="Event not found")
    return event


@router.get("/events/{event_id}/schedules", response_model=list[ScheduleOut])
def list_schedules(event_id: int, db: Session = Depends(get_db)):
    """List all schedules for an event."""
    event = db.query(Event).filter(
        Event.id == event_id,
        Event.is_active.is_(True),
    ).first()
    if not event:
        raise HTTPException(status_code=404, detail="Event not found")
    return (
        db.query(EventSchedule)
        .filter(EventSchedule.event_id == event_id)
        .order_by(EventSchedule.start_time)
        .all()
    )


@router.get("/events/{event_id}/metadata")
def get_event_metadata(event_id: int, db: Session = Depends(get_db)):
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
    schedule = EventSchedule(event_id=event_id, **body.model_dump())
    db.add(schedule)
    db.flush()
    venue_seats = (
        db.query(Seat)
        .join(VenueSection, Seat.section_id == VenueSection.id)
        .filter(VenueSection.venue_id == event.venue_id)
        .all()
    )
    db.add_all(
        EventSeat(schedule_id=schedule.id, seat_id=seat.id, price=body.base_price)
        for seat in venue_seats
    )
    db.commit()
    db.refresh(schedule)
    return schedule
