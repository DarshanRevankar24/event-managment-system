from pymongo import MongoClient
from datetime import datetime, timezone
import logging

from pymongo.errors import PyMongoError

from app.core.config import settings


# ---------------------------------------------------------------------------
# MongoDB client (single shared instance — MongoClient is thread-safe)
# ---------------------------------------------------------------------------

_client: MongoClient | None = None
logger = logging.getLogger(__name__)


def get_mongo_client() -> MongoClient:
    """Returns the shared MongoClient, creating it on first call.

    serverSelectionTimeoutMS=3000  — fail fast when Atlas is unreachable so
    API endpoints return a 503 quickly instead of hanging for 30+ seconds.
    connectTimeoutMS / socketTimeoutMS guard individual socket ops.
    """
    global _client
    if _client is None:
        _client = MongoClient(
            settings.MONGODB_URI,
            serverSelectionTimeoutMS=3000,
            connectTimeoutMS=3000,
            socketTimeoutMS=5000,
        )
    return _client


def get_mongo_db():
    """Returns the application MongoDB database."""
    return get_mongo_client()[settings.MONGODB_DB]


# ---------------------------------------------------------------------------
# Named collection helpers
# ---------------------------------------------------------------------------

def get_event_metadata_collection():
    return get_mongo_db()["event_metadata"]


def get_activity_logs_collection():
    return get_mongo_db()["activity_logs"]


def get_chat_logs_collection():
    return get_mongo_db()["chat_logs"]


def get_event_reviews_collection():
    return get_mongo_db()["event_reviews"]


# ---------------------------------------------------------------------------
# Health-check helper
# ---------------------------------------------------------------------------

def check_mongo() -> bool:
    """Returns True if MongoDB is reachable, False otherwise."""
    try:
        get_mongo_client().admin.command("ping")
        return True
    except PyMongoError:
        return False


def log_activity(action: str, user_id: int, booking_id: int) -> None:
    """Persist a non-sensitive booking audit event without affecting PostgreSQL transactions."""
    try:
        get_activity_logs_collection().insert_one(
            {
                "action": action,
                "user_id": user_id,
                "booking_id": booking_id,
                "created_at": datetime.now(timezone.utc),
            }
        )
    except PyMongoError:
        logger.exception("Could not persist MongoDB activity event: %s", action)


def log_chat_interaction(
    user_id: int,
    message: str,
    intent: str,
    provider: str,
    latency_ms: float,
) -> None:
    """Persist AI chatbot interaction telemetry to MongoDB chat_logs without blocking responses."""
    try:
        get_chat_logs_collection().insert_one(
            {
                "user_id": user_id,
                "message": message[:500],
                "intent": intent,
                "provider": provider,
                "latency_ms": round(latency_ms, 2),
                "created_at": datetime.now(timezone.utc),
            }
        )
    except PyMongoError:
        logger.exception("Could not persist MongoDB chat log")
