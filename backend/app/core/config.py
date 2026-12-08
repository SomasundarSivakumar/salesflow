from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")
    supabase_url: str = ""
    supabase_anon_key: str = ""
    supabase_secret_key: str = ""
    supabase_service_role_key: str = ""
    supabase_jwt_issuer: str = ""
    supabase_jwt_audience: str = "authenticated"
    supabase_legacy_jwt_secret: str = ""
    database_url: str = ""
    migration_database_url: str = ""
    cors_origins: str = "http://localhost:5173"
    app_env: str = "development"
    app_timezone: str = "Asia/Kolkata"


@lru_cache
def settings():
    return Settings()


def postgres_url(url):
    return url.replace("postgres://", "postgresql+psycopg://", 1).replace(
        "postgresql://", "postgresql+psycopg://", 1
    )

