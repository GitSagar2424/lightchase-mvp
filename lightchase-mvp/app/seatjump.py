"""SeatJump: fixed-price Business/First upgrades with a 15-minute price lock.

A quote locks the price for QUOTE_TTL_MINUTES. It can be used either:
  * at booking time (pass the quote id to bookings.create_booking), or
  * after booking, for a ticket from ANY channel (accept_quote with the PNR).
The airline owns the price (upgrade_prices table) and pays a fee only when an
upgrade is sold.
"""
import uuid
from datetime import datetime, timedelta

from . import clock, config, db, payments, wallet
from .airline import get_adapter
from .errors import BadRequest, Conflict, Expired, NotFound

UPGRADEABLE_FROM = ("economy", "premium_economy")
UPGRADE_TARGETS = ("business", "first")


def get_flight(c, flight_id):
    row = c.execute("SELECT * FROM flights WHERE id=?", (flight_id,)).fetchone()
    if not row:
        raise NotFound("Flight not found")
    return row


def get_booking(c, pnr):
    row = c.execute("SELECT * FROM bookings WHERE pnr=?", ((pnr or "").strip().upper(),)).fetchone()
    if not row:
        raise NotFound("Booking not found")
    return row


def upgrade_price(c, origin, dest, from_cabin, to_cabin):
    row = c.execute(
        "SELECT price_pence FROM upgrade_prices WHERE origin=? AND dest=? AND from_cabin=? AND to_cabin=?",
        (origin, dest, from_cabin, to_cabin),
    ).fetchone()
    return int(row["price_pence"]) if row else None


def offers_for(c, flight_id, from_cabin):
    """Fixed upgrade prices shown to the traveller (at booking or after)."""
    if from_cabin not in UPGRADEABLE_FROM:
        return []
    f = get_flight(c, flight_id)
    adapter = get_adapter()
    out = []
    for to in UPGRADE_TARGETS:
        price = upgrade_price(c, f["origin"], f["dest"], from_cabin, to)
        if price is not None:
            out.append({"from_cabin": from_cabin, "to_cabin": to, "price_pence": price,
                        "available": adapter.seats_left(c, flight_id, to) > 0})
    return out


def _quote_view(q):
    exp = datetime.fromisoformat(q["expires_at"])
    return {"quote_id": q["id"], "flight_id": q["flight_id"], "from_cabin": q["from_cabin"],
            "to_cabin": q["to_cabin"], "price_pence": q["price_pence"],
            "expires_at": q["expires_at"],
            "seconds_remaining": max(0, int((exp - clock.now()).total_seconds())),
            "status": q["status"]}


def create_quote(flight_id=None, from_cabin=None, to_cabin=None, pnr=None):
    with db.LOCK, db.conn() as c:
        booking_id, email = None, None
        if pnr:
            b = get_booking(c, pnr)
            if b["status"] != "confirmed":
                raise Conflict("Booking is not active")
            if b["upgraded"]:
                raise Conflict("This booking has already been upgraded")
            flight_id, from_cabin, booking_id, email = b["flight_id"], b["cabin"], b["id"], b["email"]
        if not flight_id or not from_cabin:
            raise BadRequest("Provide a PNR, or a flight and the cabin being bought")
        if from_cabin not in UPGRADEABLE_FROM:
            raise BadRequest("Only Economy and Premium Economy tickets can be upgraded")
        if to_cabin not in UPGRADE_TARGETS:
            raise BadRequest("Upgrades are to Business or First")
        f = get_flight(c, flight_id)
        price = upgrade_price(c, f["origin"], f["dest"], from_cabin, to_cabin)
        if price is None:
            raise NotFound("No fixed upgrade price is set for this route")
        if get_adapter().seats_left(c, flight_id, to_cabin) <= 0:
            raise Conflict(f"No {to_cabin.replace('_', ' ')} seats left on this flight")
        now = clock.now()
        qid = uuid.uuid4().hex[:12]
        c.execute(
            "INSERT INTO quotes (id, flight_id, from_cabin, to_cabin, price_pence, booking_id, email,"
            " expires_at, status, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
            (qid, flight_id, from_cabin, to_cabin, price, booking_id, email,
             (now + timedelta(minutes=config.QUOTE_TTL_MINUTES)).isoformat(), "open", now.isoformat()),
        )
        return _quote_view(c.execute("SELECT * FROM quotes WHERE id=?", (qid,)).fetchone())


def ensure_open(q):
    if q["status"] != "open":
        raise Conflict("This price has already been used")
    if clock.now() > datetime.fromisoformat(q["expires_at"]):
        raise Expired("The 15-minute price lock has expired. Please get a new price.")


def credits_to_use(email, requested, cap):
    if requested < 0:
        raise BadRequest("Credits to use cannot be negative")
    if requested > wallet.balance(email):
        raise BadRequest("Not enough wallet credit")
    return min(requested, cap)


def apply_upgrade(c, booking, quote, credits_used, card_charged):
    """Move the passenger up a cabin and record the sale. Caller owns the transaction."""
    get_adapter().confirm_upgrade(c, booking["flight_id"], booking["pnr"],
                                  quote["from_cabin"], quote["to_cabin"])
    now = clock.now().isoformat()
    fee = int(quote["price_pence"] * config.SEATJUMP_FEE_RATE)
    c.execute("UPDATE bookings SET cabin=?, upgraded=1 WHERE id=?", (quote["to_cabin"], booking["id"]))
    c.execute("UPDATE quotes SET status='accepted', booking_id=? WHERE id=?", (booking["id"], quote["id"]))
    c.execute(
        "INSERT INTO upgrades (booking_id, quote_id, from_cabin, to_cabin, price_pence,"
        " credits_used_pence, card_charged_pence, seatjump_fee_pence, created_at) VALUES (?,?,?,?,?,?,?,?,?)",
        (booking["id"], quote["id"], quote["from_cabin"], quote["to_cabin"], quote["price_pence"],
         credits_used, card_charged, fee, now),
    )
    c.execute("INSERT INTO revenue_ledger (kind, amount_pence, ref, created_at) VALUES (?,?,?,?)",
              ("seatjump_upgrade_fee", fee, booking["pnr"], now))
    return fee


def accept_quote(quote_id, pnr, use_credits_pence=0, payment_token="tok_demo"):
    """Buy an upgrade for an existing booking, whichever channel it was booked through."""
    with db.LOCK, db.conn() as c:
        q = c.execute("SELECT * FROM quotes WHERE id=?", (quote_id,)).fetchone()
        if not q:
            raise NotFound("Quote not found")
        if q["booking_id"] is None:
            raise BadRequest("This price is for a new booking. Pass it when booking.")
        b = get_booking(c, pnr)
        if b["id"] != q["booking_id"]:
            raise BadRequest("This price belongs to a different booking")
        ensure_open(q)
        if b["status"] != "confirmed" or b["cabin"] != q["from_cabin"]:
            raise Conflict("Booking can no longer be upgraded with this price")
        price = q["price_pence"]
        credits = credits_to_use(b["email"], use_credits_pence, price)
        card = price - credits
        apply_upgrade(c, b, q, credits, card)
        payments.charge(card, payment_token)          # a failure rolls back the whole upgrade
        wallet.debit(b["email"], credits, "Spent on upgrade", b["pnr"])
        wallet.credit(b["email"], int(card * config.WALLET_EARN_RATE), "Upgrade reward", b["pnr"])
        return {"pnr": b["pnr"], "from_cabin": q["from_cabin"], "to_cabin": q["to_cabin"],
                "price_pence": price, "credits_used_pence": credits, "card_charged_pence": card}
