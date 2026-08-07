from functools import lru_cache

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    app_name: str = "Cooker API"
    database_url: str = (
        "postgresql+psycopg://meal_planner:meal_planner@db:5432/meal_planner"
    )
    allowed_origins: list[str] = Field(
        default_factory=lambda: ["http://localhost:4200"]
    )

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )


@lru_cache
def get_settings() -> Settings:
    return Settings()

