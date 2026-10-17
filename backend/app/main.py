from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.core.config import settings
from app.db.postgres import check_postgres, engine
from app.db.mongodb import check_mongo
from app.db.postgres import Base

# Import models so SQLAlchemy registers them before create_all
import app.models  # noqa: F401

# Import routers
from app.api.routes import health, auth, events, bookings


# ---------------------------------------------------------------------------
# Lifespan — runs on startup / shutdown
# ---------------------------------------------------------------------------

@asynccontextmanager
async def lifespan(app: FastAPI):
    # Create all tables that don't exist yet (safe to run every time)
    Base.metadata.create_all(bind=engine)
    yield
    # Shutdown: nothing to clean up for now


# ---------------------------------------------------------------------------
# App instance
# ---------------------------------------------------------------------------

app = FastAPI(
    title=settings.APP_NAME,
    version="0.1.0",
    description="Multi-Event Booking Platform — REST API",
    lifespan=lifespan,
)

# ---------------------------------------------------------------------------
# CORS — allow the frontend during development
# ---------------------------------------------------------------------------

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],   # tighten this in production
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ---------------------------------------------------------------------------
# Routers
# ---------------------------------------------------------------------------

app.include_router(health.router, tags=["Health"])
app.include_router(auth.router,   prefix="/api/auth",   tags=["Auth"])
app.include_router(events.router, prefix="/api",        tags=["Events"])
app.include_router(bookings.router, prefix="/api",      tags=["Bookings"])
