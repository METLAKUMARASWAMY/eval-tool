"""Settings come only from environment variables and are checked at startup."""

import re
from functools import lru_cache
from ipaddress import ip_network
from typing import Annotated, Literal
from urllib.parse import urlsplit

from pydantic import Field, SecretStr, ValidationError, field_validator, model_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

_PLACEHOLDER = re.compile(r"change|replace|example|placeholder|your[-_ ]|secret|password|<|>", re.I)
MIN_SECRET_LENGTH = 32
MIN_DB_PASSWORD_LENGTH = 16

CsvList = Annotated[list[str], NoDecode]


def weak_secret_reason(value: str, minimum: int) -> str | None:
    if not value:
        return "is empty"
    if _PLACEHOLDER.search(value):
        return "is still a placeholder"
    if len(value) < minimum:
        return f"is shorter than {minimum} characters"
    if len(set(value)) < 10:
        return "is too repetitive"
    return None


class Settings(BaseSettings):
    model_config = SettingsConfigDict(extra="ignore", hide_input_in_errors=True)

    app_env: Literal["development", "production"]
    database_url: SecretStr
    jwt_secret: SecretStr
    cors_origins: CsvList

    jwt_issuer: str = "calibo-evaluation"
    jwt_audience: str = "calibo-evaluation-web"
    access_token_minutes: int = Field(default=10, ge=1, le=60)
    refresh_token_days: int = Field(default=7, ge=1, le=30)
    cookie_secure: bool = True

    trusted_proxies: CsvList = []
    rate_limit_login_per_minute: int = Field(default=5, ge=1)
    rate_limit_api_per_minute: int = Field(default=100, ge=1)
    rate_limit_upload_per_hour: int = Field(default=300, ge=1)
    max_request_bytes: int = Field(default=1_048_576, ge=1024)
    db_statement_timeout_ms: int = Field(default=10_000, ge=100)

    @field_validator("cors_origins", "trusted_proxies", mode="before")
    @classmethod
    def split_csv(cls, value: object) -> object:
        if isinstance(value, str):
            return [part.strip() for part in value.split(",") if part.strip()]
        return value

    @field_validator("trusted_proxies")
    @classmethod
    def valid_networks(cls, value: list[str]) -> list[str]:
        for item in value:
            if ip_network(item).prefixlen == 0:
                raise ValueError("must not trust every address")
        return value

    @field_validator("cors_origins")
    @classmethod
    def exact_origins(cls, value: list[str]) -> list[str]:
        if not value:
            raise ValueError("needs at least one frontend origin")
        for origin in value:
            parts = urlsplit(origin)
            if "*" in origin or parts.scheme not in ("http", "https") or not parts.netloc:
                raise ValueError("must contain exact origins such as https://host, never *")
            if origin != f"{parts.scheme}://{parts.netloc}":
                raise ValueError("must contain origins only, without a path")
        return value

    @model_validator(mode="after")
    def refuse_unsafe_values(self) -> "Settings":
        problems = []
        if reason := weak_secret_reason(self.jwt_secret.get_secret_value(), MIN_SECRET_LENGTH):
            problems.append(f"JWT_SECRET {reason}")
        url = urlsplit(self.database_url.get_secret_value())
        if not url.scheme.startswith("postgresql"):
            problems.append("DATABASE_URL must be a PostgreSQL URL")
        elif reason := weak_secret_reason(url.password or "", MIN_DB_PASSWORD_LENGTH):
            problems.append(f"The password in DATABASE_URL {reason}")
        if self.app_env == "production":
            if not self.cookie_secure:
                problems.append("COOKIE_SECURE must be true in production")
            if any(not origin.startswith("https://") for origin in self.cors_origins):
                problems.append("CORS_ORIGINS must use https in production")
        if problems:
            raise ValueError("; ".join(problems))
        return self

    @property
    def is_production(self) -> bool:
        return self.app_env == "production"


class ConfigError(RuntimeError):
    pass


@lru_cache
def get_settings() -> Settings:
    try:
        return Settings()
    except ValidationError as exc:
        # Name the variable and the problem. Never include the value.
        lines = [
            f"  - {'.'.join(str(p) for p in err['loc']).upper() or 'CONFIG'}: {err['msg']}"
            for err in exc.errors(include_input=False, include_context=False)
        ]
        raise ConfigError("Refusing to start. Fix these settings:\n" + "\n".join(lines)) from None
