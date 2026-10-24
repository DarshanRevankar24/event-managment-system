from fastapi import APIRouter

from app.db.mongodb import check_mongo
from app.db.postgres import check_postgres

router = APIRouter()


@router.get("/health")
def health_check():
    """
    Reports API readiness using the required PostgreSQL connection.
    MongoDB is optional and its status does not affect API readiness.
    """
    postgres_ok = check_postgres()
    mongodb_ok = check_mongo()

    return {
        "status": "ok" if postgres_ok else "degraded",
        "postgres": "connected" if postgres_ok else "unreachable",
        "mongodb": "connected" if mongodb_ok else "unreachable (optional)",
    }
