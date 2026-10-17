from fastapi import APIRouter

from app.db.postgres import check_postgres
from app.db.mongodb import check_mongo

router = APIRouter()


@router.get("/health")
def health_check():
    """
    Returns the status of the API and its database connections.
    Use this to verify everything is wired up correctly.
    """
    pg_ok = check_postgres()
    mongo_ok = check_mongo()

    status = "ok" if (pg_ok and mongo_ok) else "degraded"

    return {
        "status": status,
        "postgres": "connected" if pg_ok else "unreachable",
        "mongodb": "connected" if mongo_ok else "unreachable",
    }
