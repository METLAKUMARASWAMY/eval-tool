import logging
import re
import time
import uuid
from ipaddress import ip_address, ip_network

from fastapi import Request
from starlette.datastructures import Headers, MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.core.config import get_settings
from app.core.errors import AppError, error_response
from app.core.rate_limit import window

access_log = logging.getLogger("app.access")
error_log = logging.getLogger("app.error")
_ID = re.compile(r"^[0-9a-f]{32}$")
# The only addresses that accept a file. Their body is not kept in memory.
_UPLOAD = re.compile(r"^/api/v1/(?:hackathons/[^/]+/(?:submissions|starter)|problem-files)$")
_PROBLEM_FILES = "/api/v1/problem-files"

SECURITY_HEADERS = {
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
    "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Cache-Control": "no-store",
}


def client_ip(peer: str, forwarded: str | None, trusted: list[str]) -> str:
    """Believe X-Real-IP only when the direct peer is our own proxy."""
    try:
        address = ip_address(peer)
        if forwarded and any(address in ip_network(net) for net in trusted):
            return str(ip_address(forwarded.strip()))
    except ValueError:
        pass
    return peer


class RequestGuard:
    """Request ID, client IP, size limit, per-IP rate limit, headers and access log."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        settings = get_settings()
        headers = Headers(scope=scope)
        supplied = headers.get("x-request-id", "")
        request_id = supplied if _ID.match(supplied) else uuid.uuid4().hex
        peer = scope["client"][0] if scope.get("client") else "unknown"
        ip = client_ip(peer, headers.get("x-real-ip"), settings.trusted_proxies)
        state = scope.setdefault("state", {})
        state["request_id"], state["client_ip"] = request_id, ip
        upload = scope["method"] in ("POST", "PUT") and bool(_UPLOAD.match(scope["path"]))
        state["is_upload"] = upload
        file_mb = (
            settings.problem_file_mb if scope["path"] == _PROBLEM_FILES else settings.max_zip_mb
        )
        limit = file_mb * 1_048_576 if upload else settings.max_request_bytes
        started, status, responded = time.perf_counter(), 500, False

        async def send_with_headers(message: Message) -> None:
            nonlocal status, responded
            if message["type"] == "http.response.start":
                status, responded = message["status"], True
                out = MutableHeaders(scope=message)
                for name, value in SECURITY_HEADERS.items():
                    out[name] = value
                out["X-Request-ID"] = request_id
            await send(message)

        async def refuse(error: AppError) -> None:
            response = error_response(
                Request(scope), error.status, error.code, error.message, error.headers
            )
            await response(scope, receive, send_with_headers)

        too_large = AppError(
            413,
            "TOO_LARGE",
            f"This file is larger than {file_mb} MB." if upload else "This request is too large.",
        )
        try:
            if upload:
                window.check(f"upload-ip:{ip}", settings.rate_limit_upload_per_hour, 3600)
            elif scope["path"] != "/api/v1/health":
                window.check(f"ip:{ip}", settings.rate_limit_api_per_minute, 60)
            length = headers.get("content-length", "0")
            if not length.isdigit() or int(length) > limit:
                raise too_large
            # Read the body here and count real bytes; the header can lie or be missing.
            body = bytearray()
            more = not upload and scope["method"] not in ("GET", "HEAD", "OPTIONS")
            while more:
                message = await receive()
                if message["type"] == "http.disconnect":
                    return
                body.extend(message.get("body", b""))
                if len(body) > limit:
                    raise too_large
                more = message.get("more_body", False)
        except AppError as error:
            await refuse(error)
        else:
            sent, received = False, 0

            async def count_upload() -> Message:
                nonlocal received
                message = await receive()
                received += len(message.get("body", b""))
                if received > limit:
                    raise too_large
                return message

            async def replay() -> Message:
                nonlocal sent
                if sent:
                    return await receive()
                sent = True
                return {"type": "http.request", "body": bytes(body), "more_body": False}

            try:
                await self.app(scope, count_upload if upload else replay, send_with_headers)
            except Exception:
                # Stack traces stay in the server log. The browser gets a general message.
                error_log.exception("unhandled error request_id=%s", request_id)
                if responded:
                    raise
                await refuse(
                    AppError(
                        500,
                        "SERVER_ERROR",
                        "Something went wrong on our side. Please try again.",
                    )
                )
        finally:
            # The path only: never the query string, body, cookies or tokens.
            access_log.info(
                "request_id=%s ip=%s %s %s status=%s ms=%.0f",
                request_id,
                ip,
                scope["method"],
                scope["path"].encode("unicode_escape").decode(),
                status,
                (time.perf_counter() - started) * 1000,
            )
