import logging

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy.exc import DataError
from starlette.exceptions import HTTPException

log = logging.getLogger("app.error")


class AppError(Exception):
    def __init__(
        self, status: int, code: str, message: str, headers: dict[str, str] | None = None
    ) -> None:
        super().__init__(message)
        self.status, self.code, self.message, self.headers = status, code, message, headers


def unauthenticated() -> AppError:
    return AppError(401, "NOT_AUTHENTICATED", "Please sign in to continue.")


def forbidden(message: str = "You do not have permission to do this.") -> AppError:
    return AppError(403, "FORBIDDEN", message)


def not_found(what: str = "item") -> AppError:
    return AppError(404, "NOT_FOUND", f"We could not find that {what}.")


def error_response(
    request: Request,
    status: int,
    code: str,
    message: str,
    headers: dict[str, str] | None = None,
    fields: list[dict[str, str]] | None = None,
) -> JSONResponse:
    body: dict[str, object] = {
        "code": code,
        "message": message,
        "request_id": getattr(request.state, "request_id", ""),
    }
    if fields:
        body["fields"] = fields
    return JSONResponse({"error": body}, status_code=status, headers=headers)


_HTTP_MESSAGES = {
    404: ("NOT_FOUND", "We could not find that page."),
    405: ("METHOD_NOT_ALLOWED", "This action is not available here."),
}


def install_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(AppError)
    async def _app_error(request: Request, exc: AppError) -> JSONResponse:
        return error_response(request, exc.status, exc.code, exc.message, exc.headers)

    @app.exception_handler(HTTPException)
    async def _http_error(request: Request, exc: HTTPException) -> JSONResponse:
        code, message = _HTTP_MESSAGES.get(
            exc.status_code, ("REQUEST_FAILED", "The request could not be completed.")
        )
        headers = dict(exc.headers) if exc.headers else None
        return error_response(request, exc.status_code, code, message, headers)

    @app.exception_handler(RequestValidationError)
    async def _validation_error(request: Request, exc: RequestValidationError) -> JSONResponse:
        # Never echo the submitted value: it may be a password.
        fields = [
            {
                "field": ".".join(str(p) for p in err["loc"][1:]),
                "message": err["msg"].removeprefix("Value error, "),
            }
            for err in exc.errors()
        ]
        return error_response(
            request, 422, "INVALID_INPUT", "Some fields need attention.", fields=fields
        )

    @app.exception_handler(DataError)
    async def _impossible_value(request: Request, exc: DataError) -> JSONResponse:
        """A value that PostgreSQL cannot hold, such as a NUL character or a huge number."""
        # Only the kind of the problem: the value may be a password.
        log.warning(
            "refused by the database: %s request_id=%s",
            type(exc.orig).__name__,
            getattr(request.state, "request_id", ""),
        )
        return error_response(
            request, 422, "INVALID_INPUT", "This value cannot be used. Please change it."
        )
