"""Loyago Wallet: one balance for credits and rewards.

These helpers never commit. The caller wraps them in `with db.conn():` so a
wallet change and the booking it belongs to succeed or fail together.
"""
from . import clock, db
from .errors import BadRequest


def norm(email: str) -> str:
    return (email or "").strip().lower()


def balance(email: str) -> int:
    row = db.conn().execute(
        "SELECT COALESCE(SUM(delta_pence), 0) AS b FROM wallet_ledger WHERE email=?",
        (norm(email),),
    ).fetchone()
    return int(row["b"])


def credit(email: str, pence: int, reason: str, ref: str = "") -> None:
    if pence <= 0:
        return
    db.conn().execute(
        "INSERT INTO wallet_ledger (email, delta_pence, reason, ref, created_at) VALUES (?,?,?,?,?)",
        (norm(email), pence, reason, ref, clock.now().isoformat()),
    )


def debit(email: str, pence: int, reason: str, ref: str = "") -> None:
    if pence <= 0:
        return
    if pence > balance(email):
        raise BadRequest("Not enough wallet credit")
    db.conn().execute(
        "INSERT INTO wallet_ledger (email, delta_pence, reason, ref, created_at) VALUES (?,?,?,?,?)",
        (norm(email), -pence, reason, ref, clock.now().isoformat()),
    )


def ledger(email: str, limit: int = 50) -> list:
    rows = db.conn().execute(
        "SELECT delta_pence, reason, ref, created_at FROM wallet_ledger WHERE email=? ORDER BY id DESC LIMIT ?",
        (norm(email), limit),
    ).fetchall()
    return [dict(r) for r in rows]
