from pymongo import MongoClient
from pymongo.errors import ConnectionFailure

from app.core.config import settings


# ---------------------------------------------------------------------------
# MongoDB client (single shared instance — MongoClient is thread-safe)
# ---------------------------------------------------------------------------

_client: MongoClient | None = None


def get_mongo_client() -> MongoClient:
    """Returns the shared MongoClient, creating it on first call."""
    global _client
    if _client is None:
        _client = MongoClient(settings.MONGODB_URI)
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


# ---------------------------------------------------------------------------
# Health-check helper
# ---------------------------------------------------------------------------

def check_mongo() -> bool:
    """Returns True if MongoDB is reachable, False otherwise."""
    try:
        get_mongo_client().admin.command("ping")
        return True
    except ConnectionFailure:
        return False
