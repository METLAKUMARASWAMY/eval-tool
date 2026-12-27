import subprocess
import sys

import pytest
from pydantic import ValidationError

from app.core.config import ConfigError, Settings, get_settings

STRONG = "q7RkT2vXz9LmN4pWc8HsJ6dYb3FgA5eU"
GOOD = {
    "APP_ENV": "production",
    "DATABASE_URL": f"postgresql+psycopg://calibo_app:{STRONG}@db/calibo",
    "JWT_SECRET": STRONG,
    "CORS_ORIGINS": "https://eval.example.com",
    "COOKIE_SECURE": "true",
}


def load(monkeypatch, **changes: str | None) -> Settings:
    for key, value in {**GOOD, **changes}.items():
        if value is None:
            monkeypatch.delenv(key, raising=False)
        else:
            monkeypatch.setenv(key, value)
    return Settings()


def test_good_production_settings_load(monkeypatch):
    assert load(monkeypatch).is_production


@pytest.mark.parametrize(
    ("name", "value"),
    [
        ("APP_ENV", None),
        ("APP_ENV", "prod"),
        ("DATABASE_URL", None),
        ("DATABASE_URL", "postgresql://calibo_app:short@db/calibo"),
        ("DATABASE_URL", "postgresql://calibo_app:change-me-change-me-1@db/calibo"),
        ("DATABASE_URL", f"sqlite://x:{STRONG}@db/file"),
        ("JWT_SECRET", None),
        ("JWT_SECRET", ""),
        ("JWT_SECRET", "too-short"),
        ("JWT_SECRET", "a" * 64),
        ("JWT_SECRET", "change-this-to-a-long-random-value-please"),
        ("CORS_ORIGINS", None),
        ("CORS_ORIGINS", ""),
        ("CORS_ORIGINS", "*"),
        ("CORS_ORIGINS", "https://*.example.com"),
        ("CORS_ORIGINS", "https://eval.example.com/path"),
        ("CORS_ORIGINS", "http://eval.example.com"),
        ("COOKIE_SECURE", "false"),
        ("TRUSTED_PROXIES", "0.0.0.0/0"),
    ],
)
def test_refuses_missing_weak_or_unsafe_values(monkeypatch, name, value):
    with pytest.raises(ValidationError):
        load(monkeypatch, **{name: value})


def test_startup_error_names_the_variable_but_not_the_value(monkeypatch):
    monkeypatch.setenv("JWT_SECRET", "hunter2-hunter2")
    get_settings.cache_clear()
    try:
        with pytest.raises(ConfigError) as caught:
            get_settings()
    finally:
        monkeypatch.undo()
        get_settings.cache_clear()
    assert "JWT_SECRET" in str(caught.value)
    assert "hunter2" not in str(caught.value)


def test_server_process_exits_when_a_variable_is_missing():
    code = "from app.main import create_app; create_app()"
    result = subprocess.run(
        [sys.executable, "-c", code], env={"PATH": "/usr/bin"}, capture_output=True, text=True
    )
    assert result.returncode != 0
    assert "Refusing to start" in result.stderr
