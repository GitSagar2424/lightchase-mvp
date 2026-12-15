"""Mock card payments. Swap this for a real provider (e.g. Stripe) later.

Use the token "tok_fail" to simulate a declined card.
"""
from .errors import PaymentFailed


def charge(amount_pence: int, token: str = "tok_demo") -> str:
    if amount_pence <= 0:
        return "no-charge"
    if token == "tok_fail":
        raise PaymentFailed("Card declined")
    return f"ch_mock_{amount_pence}"
