from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy.engine import URL


class Settings(BaseSettings):
    """Application configuration loaded from environment variables / .env file."""

    model_config = SettingsConfigDict(
        env_file=(
            Path(__file__).resolve().parents[3] / ".env",
            Path(__file__).resolve().parents[3] / "atlas-credentials.env",
        ),
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    # App
    APP_NAME: str = "Multi-Event Booking Platform"
    APP_ENV: str = "development"
    APP_HOST: str = "127.0.0.1"
    APP_PORT: int = 8000

    # PostgreSQL
    POSTGRES_HOST: str = "localhost"
    POSTGRES_PORT: int = 5432
    POSTGRES_DB: str = "event_booking"
    POSTGRES_USER: str = "postgres"
    POSTGRES_PASSWORD: str = "change_me"

    # MongoDB
    MONGODB_URI: str = "mongodb://localhost:27017"
    MONGODB_DB: str = "event_booking_logs"
    BOOKING_HOLD_MINUTES: int = Field(default=15, gt=0)

    # Auth / JWT
    SECRET_KEY: str = "replace_with_a_long_random_secret"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 60

    @property
    def postgres_url(self) -> URL:
        """SQLAlchemy-compatible PostgreSQL connection string."""
        return URL.create(
            "postgresql+psycopg",
            username=self.POSTGRES_USER,
            password=self.POSTGRES_PASSWORD,
            host=self.POSTGRES_HOST,
            port=self.POSTGRES_PORT,
            database=self.POSTGRES_DB,
        )


# Single shared instance used throughout the app
settings = Settings()
