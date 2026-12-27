"""Usage: python -m app.cli create-admin"""

import argparse
import getpass
import sys

from pydantic import TypeAdapter, ValidationError
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.core.config import ConfigError
from app.core.database import session_factory
from app.core.security import hash_password, password_problem
from app.models import Role, User
from app.schemas.access import Email, Name
from app.services import audit


def create_admin(db: Session, name: str, email: str, password: str) -> str | None:
    """Create the first Admin. Return a problem to show, or None when it worked."""
    try:
        name = TypeAdapter(Name).validate_python(name.strip())
        email = TypeAdapter(Email).validate_python(email.strip())
    except ValidationError:
        return "Enter a name and a valid email address."
    if problem := password_problem(password, [name, email]):
        return problem
    db.execute(text("SELECT pg_advisory_xact_lock(4201978)"))
    if db.scalar(select(User.id).where(User.role == Role.ADMIN).limit(1)):
        return "An Admin already exists. Sign in as an Admin to add more accounts."
    if db.scalar(select(User.id).where(User.email == email)):
        return "An account with this email already exists."
    user = User(name=name, email=email, role=Role.ADMIN, password_hash=hash_password(password))
    db.add(user)
    db.flush()
    audit.record(db, audit.Actor(), "FIRST_ADMIN_CREATED", "user", user.id, after={"email": email})
    db.commit()
    return None


def main() -> int:
    parser = argparse.ArgumentParser(prog="python -m app.cli")
    commands = parser.add_subparsers(dest="command", required=True)
    admin = commands.add_parser("create-admin", help="Create the first Admin account")
    admin.add_argument("--name")
    admin.add_argument("--email")
    admin.add_argument("--password-stdin", action="store_true", help="Read the password from stdin")
    args = parser.parse_args()

    name = args.name or input("Name: ")
    email = args.email or input("Email: ")
    if args.password_stdin:
        password = sys.stdin.readline().rstrip("\n")
    else:
        password = getpass.getpass("Password (12 characters or more): ")
        if password != getpass.getpass("Repeat the password: "):
            print("The passwords do not match.", file=sys.stderr)
            return 1
    try:
        with session_factory()() as db:
            problem = create_admin(db, name, email, password)
    except ConfigError as exc:
        print(exc, file=sys.stderr)
        return 1
    if problem:
        print(problem, file=sys.stderr)
        return 1
    print("Admin account created. You can sign in now.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
