from uuid import UUID

from fastapi import APIRouter, Request, Response
from sqlalchemy import select

from app.api.deps import (
    ACCESS_COOKIE,
    CSRF_COOKIE,
    REFRESH_COOKIE,
    Db,
    SignedIn,
    actor_for,
    check_csrf,
    check_origin,
)
from app.core.config import get_settings
from app.core.errors import AppError, unauthenticated
from app.core.rate_limit import login_backoff, window
from app.core.security import (
    create_access_token,
    csrf_token_for,
    hash_password,
    needs_rehash,
    password_problem,
    verify_password,
)
from app.models import User
from app.schemas.access import LoginIn, MeOut, PasswordIn
from app.services import audit, sessions

router = APIRouter(prefix="/auth", tags=["auth"])
REFRESH_PATH = "/api/v1/auth"


def set_cookies(response: Response, user_id: UUID, session_id: UUID, refresh: str) -> None:
    settings = get_settings()
    days = settings.refresh_token_days * 86_400
    for name, value, age, path, http_only in (
        (
            ACCESS_COOKIE,
            create_access_token(user_id, session_id),
            settings.access_token_minutes * 60,
            "/api/v1",
            True,
        ),
        (REFRESH_COOKIE, refresh, days, REFRESH_PATH, True),
        # Readable on purpose: the page copies it into a header. It is not a credential.
        (CSRF_COOKIE, csrf_token_for(session_id), days, "/", False),
    ):
        response.set_cookie(
            name,
            value,
            max_age=age,
            path=path,
            httponly=http_only,
            secure=settings.cookie_secure,
            samesite="strict",
        )


def clear_cookies(response: Response) -> None:
    secure = get_settings().cookie_secure
    for name, path in ((ACCESS_COOKIE, "/api/v1"), (REFRESH_COOKIE, REFRESH_PATH)):
        response.delete_cookie(name, path=path, secure=secure, httponly=True, samesite="strict")
    response.delete_cookie(CSRF_COOKIE, path="/", secure=secure, samesite="strict")


@router.post("/login")
def login(body: LoginIn, request: Request, response: Response, db: Db) -> MeOut:
    check_origin(request)
    limit = get_settings().rate_limit_login_per_minute
    window.check(f"login-ip:{request.state.client_ip}", limit, 60)
    window.check(f"login-email:{body.email}", limit, 60)
    login_backoff.check(body.email)

    user = db.scalar(select(User).where(User.email == body.email))
    password = body.password.get_secret_value()
    correct = verify_password(password, user.password_hash if user else None)
    if user is None or not correct or not user.is_active:
        login_backoff.failed(body.email)
        # The typed email is not stored: people sometimes type a password there.
        audit.record(
            db,
            actor_for(request, None),
            "LOGIN_FAILED",
            "user",
            user.id if user else None,
        )
        db.commit()
        raise AppError(401, "LOGIN_FAILED", "The email or password is not correct.")

    login_backoff.succeeded(body.email)
    if needs_rehash(user.password_hash):
        user.password_hash = hash_password(password)
    row, refresh = sessions.start_session(db, user)
    audit.record(db, actor_for(request, user.id), "LOGIN", "user", user.id)
    db.commit()
    set_cookies(response, user.id, row.id, refresh)
    return MeOut.model_validate(user)


@router.post("/refresh")
def refresh(request: Request, response: Response, db: Db) -> MeOut:
    row, is_current = sessions.find_session(db, request.cookies.get(REFRESH_COOKIE, ""))
    if row is None:
        raise unauthenticated()
    check_csrf(request, row.id)
    if not is_current:
        if sessions.reused_after_grace(row):
            sessions.revoke(row, "TOKEN_REUSED")
            actor = actor_for(request, row.user_id)
            audit.record(db, actor, "SESSION_REVOKED", "user", row.user_id, reason="TOKEN_REUSED")
            db.commit()
        raise unauthenticated()
    user = db.get(User, row.user_id)
    if user is None or not user.is_active:
        raise unauthenticated()
    token = sessions.rotate(row)
    db.commit()
    set_cookies(response, user.id, row.id, token)
    return MeOut.model_validate(user)


@router.post("/logout", status_code=204)
def logout(request: Request, response: Response, db: Db) -> None:
    row, _ = sessions.find_session(db, request.cookies.get(REFRESH_COOKIE, ""))
    if row is None:
        raise unauthenticated()
    check_csrf(request, row.id)
    sessions.revoke(row, "LOGOUT")
    audit.record(db, actor_for(request, row.user_id), "LOGOUT", "user", row.user_id)
    db.commit()
    clear_cookies(response)


@router.get("/me")
def me(identity: SignedIn) -> MeOut:
    return MeOut.model_validate(identity.user)


@router.post("/password")
def change_password(body: PasswordIn, identity: SignedIn, response: Response, db: Db) -> MeOut:
    user = identity.user
    window.check(f"password:{user.id}", get_settings().rate_limit_login_per_minute, 60)
    new = body.new_password.get_secret_value()
    if not verify_password(body.current_password.get_secret_value(), user.password_hash):
        raise AppError(400, "WRONG_PASSWORD", "Your current password is not correct.")
    if verify_password(new, user.password_hash):
        raise AppError(400, "WEAK_PASSWORD", "Choose a password you are not using now.")
    if problem := password_problem(new, [user.name, user.email]):
        raise AppError(400, "WEAK_PASSWORD", problem)
    user.password_hash, user.must_change_password = hash_password(new), False
    sessions.revoke_all(db, user.id, "PASSWORD_CHANGED")
    row, refresh_token = sessions.start_session(db, user)
    audit.record(db, identity.actor, "PASSWORD_CHANGED", "user", user.id)
    db.commit()
    set_cookies(response, user.id, row.id, refresh_token)
    return MeOut.model_validate(user)
