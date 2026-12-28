from urllib.parse import urlsplit

from fastapi import APIRouter

from app.api.deps import AdminUser
from app.core.config import get_settings
from app.core.security import MIN_PASSWORD_LENGTH
from app.schemas.overview import (
    JudgeSettings,
    ScoringSettings,
    SettingsOut,
    SignInSettings,
    UploadSettings,
)
from app.services.plagiarism import SIMILAR_FROM
from app.services.publishing import KEEP_FILES_DAYS
from app.services.scoring import EVIDENCE_LIMIT, GAP_LIMIT

router = APIRouter(prefix="/settings", tags=["settings"])


@router.get("")
def show_settings(_: AdminUser) -> SettingsOut:
    """What the server was started with. Read-only: nothing here can be changed in the app."""
    s = get_settings()
    return SettingsOut(
        mode=s.llm_mode,
        environment=s.app_env,
        judges=[
            JudgeSettings(
                judge=j.name,
                model=j.model,
                server=urlsplit(j.url).hostname or "",
                context=j.context,
                price_in=float(j.price_in),
                price_out=float(j.price_out),
                tokens_per_minute=j.tokens_per_minute,
                tokens_per_day=j.tokens_per_day,
            )
            for j in s.judges
        ],
        scoring=ScoringSettings(
            second_round=s.reevaluation_round,
            gap_limit=float(GAP_LIMIT),
            evidence_percent=int(EVIDENCE_LIMIT * 100),
            project_tokens=s.packed_token_limit,
            problem_tokens=s.problem_token_limit,
            answer_tokens=s.judge_max_output_tokens,
            similar_from=SIMILAR_FROM,
        ),
        uploads=UploadSettings(
            zip_mb=s.max_zip_mb,
            unpacked_mb=s.max_unpacked_mb,
            ratio=s.max_zip_ratio,
            entries=s.max_zip_entries,
            problem_file_mb=s.problem_file_mb,
            problem_files=s.problem_max_files,
            problem_pages=s.problem_max_pages,
            keep_days=KEEP_FILES_DAYS,
        ),
        sign_in=SignInSettings(
            password_length=MIN_PASSWORD_LENGTH,
            access_minutes=s.access_token_minutes,
            session_days=s.refresh_token_days,
            login_per_minute=s.rate_limit_login_per_minute,
            api_per_minute=s.rate_limit_api_per_minute,
            uploads_per_hour=s.rate_limit_upload_per_hour,
            secure_cookies=s.cookie_secure,
        ),
    )
