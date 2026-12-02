import asyncio
from collections import defaultdict, deque
from contextlib import asynccontextmanager
import logging
import time
import uuid

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.core.config import settings
from app.db.postgres import Base, SessionLocal, engine

# Import models so SQLAlchemy registers them before create_all
import app.models  # noqa: F401

# Import routers
from app.api.routes import health, auth, events, bookings, chat
from app.api.routes.bookings import _expire_pending_bookings

logger = logging.getLogger("gather.api")

_RATE_LIMIT_PATHS = ("/api/auth/login", "/api/auth/register", "/api/bookings")
_rate_buckets: dict[str, deque[float]] = defaultdict(deque)


async def _hold_expiry_worker() -> None:
    """Periodically release expired pending seat/ticket holds in the background."""
    interval = settings.HOLD_CLEANUP_INTERVAL_SECONDS
    while True:
        await asyncio.sleep(interval)
        try:
            def _run_cleanup() -> None:
                db = SessionLocal()
                try:
                    _expire_pending_bookings(db)
                finally:
                    db.close()

            await asyncio.to_thread(_run_cleanup)
        except Exception:
            logger.exception("Background hold-expiry cleanup failed")


# ---------------------------------------------------------------------------
# Lifespan — runs on startup / shutdown
# ---------------------------------------------------------------------------

@asynccontextmanager
async def lifespan(app: FastAPI):
    # Create all tables that don't exist yet (safe to run every time)
    Base.metadata.create_all(bind=engine)
    worker_task = None
    if settings.HOLD_CLEANUP_INTERVAL_SECONDS > 0:
        worker_task = asyncio.create_task(_hold_expiry_worker())
    try:
        yield
    finally:
        if worker_task is not None:
            worker_task.cancel()
            try:
                await worker_task
            except asyncio.CancelledError:
                pass


# ---------------------------------------------------------------------------
# App instance
# ---------------------------------------------------------------------------

app = FastAPI(
    title=settings.APP_NAME,
    version="0.2.0",
    description="Multi-Event Booking Platform — REST API",
    lifespan=lifespan,
)

# ---------------------------------------------------------------------------
# CORS — configurable via CORS_ORIGINS
# ---------------------------------------------------------------------------

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ---------------------------------------------------------------------------
# Security headers, request ID, structured timing, and rate limiting
# ---------------------------------------------------------------------------

@app.middleware("http")
async def security_and_observability_middleware(request: Request, call_next):
    request_id = request.headers.get("X-Request-ID") or uuid.uuid4().hex[:12]
    start = time.perf_counter()

    if settings.RATE_LIMIT_ENABLED and request.method == "POST":
        path = request.url.path
        if any(path.startswith(prefix) for prefix in _RATE_LIMIT_PATHS):
            client_ip = request.client.host if request.client else "unknown"
            bucket_key = f"{client_ip}:{path}"
            now = time.monotonic()
            window = settings.RATE_LIMIT_WINDOW_SECONDS
            bucket = _rate_buckets[bucket_key]
            while bucket and now - bucket[0] > window:
                bucket.popleft()
            if len(bucket) >= settings.RATE_LIMIT_REQUESTS:
                return JSONResponse(
                    status_code=429,
                    content={"detail": "Too many requests. Please slow down."},
                    headers={"Retry-After": str(window), "X-Request-ID": request_id},
                )
            bucket.append(now)

    response = await call_next(request)
    elapsed_ms = round((time.perf_counter() - start) * 1000, 2)

    response.headers["X-Request-ID"] = request_id
    response.headers["X-Process-Time-Ms"] = str(elapsed_ms)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"

    logger.info(
        '{"request_id":"%s","method":"%s","path":"%s","status":%d,"duration_ms":%s}',
        request_id,
        request.method,
        request.url.path,
        response.status_code,
        elapsed_ms,
    )
    return response

# ---------------------------------------------------------------------------
# Routers
# ---------------------------------------------------------------------------

app.include_router(health.router, tags=["Health"])
app.include_router(auth.router,   prefix="/api/auth",   tags=["Auth"])
app.include_router(events.router, prefix="/api",        tags=["Events"])
app.include_router(bookings.router, prefix="/api",      tags=["Bookings"])
app.include_router(chat.router,   prefix="/api",        tags=["AI Assistant"])
