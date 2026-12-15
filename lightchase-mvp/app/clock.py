"""Single place to get the current time, so tests can move the clock."""
from datetime import datetime, timezone


def now() -> datetime:
    return datetime.now(timezone.utc)
