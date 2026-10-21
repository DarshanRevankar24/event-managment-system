from fastapi import APIRouter

from app.db.postgres import check_postgres

router = APIRouter()


@router.get("/health")
def health_check():
    """
    Reports API readiness using the required PostgreSQL connection.
    MongoDB is optional and is not checked.
    """
    postgres_ok = check_postgres()

    return {
        "status": "ok" if postgres_ok else "degraded",
        "postgres": "connected" if postgres_ok else "unreachable",
        "mongodb": "optional (not checked)",
    }
