from datetime import datetime
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.db.postgres import get_db
from app.models import Event, EventCategory, EventSchedule, Venue, User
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
    title: str
    description: Optional[str] = None
    category_id: int
    venue_id: int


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
    base_price: float


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------

@router.get("/events", response_model=list[EventOut])
def list_events(
    category_id: Optional[int] = Query(None),
    city: Optional[str] = Query(None),
    search: Optional[str] = Query(None),
    skip: int = 0,
    limit: int = 20,
    db: Session = Depends(get_db),
):
    """List and filter events."""
    q = db.query(Event).filter(Event.is_active == True)

    if category_id:
        q = q.filter(Event.category_id == category_id)
    if city:
        q = q.join(Venue).filter(Venue.city.ilike(f"%{city}%"))
    if search:
        q = q.filter(Event.title.ilike(f"%{search}%"))

    return q.offset(skip).limit(limit).all()


@router.get("/events/{event_id}", response_model=EventOut)
def get_event(event_id: int, db: Session = Depends(get_db)):
    """Get a single event by ID."""
    event = db.get(Event, event_id)
    if not event:
        raise HTTPException(status_code=404, detail="Event not found")
    return event


@router.get("/events/{event_id}/schedules", response_model=list[ScheduleOut])
def list_schedules(event_id: int, db: Session = Depends(get_db)):
    """List all schedules for an event."""
    event = db.get(Event, event_id)
    if not event:
        raise HTTPException(status_code=404, detail="Event not found")
    return db.query(EventSchedule).filter(EventSchedule.event_id == event_id).all()


@router.post("/organizer/events", response_model=EventOut, status_code=201)
def create_event(
    body: EventCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_organizer),
):
    """Create a new event (organizer/admin only)."""
    event = Event(**body.model_dump(), organizer_id=current_user.id)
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
    db.commit()
    db.refresh(schedule)
    return schedule
