import logging

from fastapi import APIRouter, FastAPI
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from starlette.middleware.cors import CORSMiddleware

from app.api import (
    audit,
    auth,
    calibration,
    evaluation,
    hackathons,
    plagiarism,
    problem,
    queue,
    results,
    reviews,
    rubrics,
    search,
    settings,
    submissions,
    usage,
    users,
)
from app.api.deps import Db
from app.core.config import get_settings
from app.core.errors import AppError, install_error_handlers
from app.core.middleware import RequestGuard

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")


def create_app() -> FastAPI:
    config = get_settings()
    app = FastAPI(
        title="Calibo Hackathon Evaluation",
        docs_url=None,
        redoc_url=None,
        openapi_url=None if config.is_production else "/api/v1/openapi.json",
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=config.cors_origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
        allow_headers=["content-type", "x-csrf-token", "x-team-name", "x-file-name"],
        expose_headers=["x-request-id", "retry-after"],
    )
    app.add_middleware(RequestGuard)  # Added last, so it runs first.
    install_error_handlers(app)

    api = APIRouter(prefix="/api/v1")

    @api.get("/health", tags=["health"])
    def health(db: Db) -> dict[str, str]:
        try:
            db.execute(text("SELECT 1"))
        except SQLAlchemyError:
            raise AppError(503, "NOT_READY", "The service is not ready yet.") from None
        return {"status": "ok"}

    for module in (
        auth,
        users,
        hackathons,
        problem,
        rubrics,
        submissions,
        plagiarism,
        evaluation,
        reviews,
        results,
        calibration,
        usage,
        queue,
        audit,
        search,
        settings,
    ):
        api.include_router(module.router)
    app.include_router(api)
    return app
