"""Flights search and bookings (Loyago booking flow, plus tickets bought elsewhere)."""
import secrets
from datetime import datetime

from . import clock, config, db, payments, pricesense, seatjump, wallet
from .airline import get_adapter
from .errors import BadRequest, Conflict, NotFound

CABINS = ("economy", "premium_economy", "business", "first")
_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"


def _pnr(c):
    while True:
        p = "".join(secrets.choice(_ALPHABET) for _ in range(6))
        if not c.execute("SELECT 1 FROM bookings WHERE pnr=?", (p,)).fetchone():
            return p


def flight_view(c, f):
    cabins = []
    for r in c.execute("SELECT * FROM cabins WHERE flight_id=?", (f["id"],)).fetchall():
        cabins.append({"cabin": r["cabin"], "fare_pence": r["fare_pence"],
                       "seats_left": r["seats_total"] - r["seats_sold"],
                       "price_sense": pricesense.assess(f["origin"], f["dest"], r["cabin"], r["fare_pence"])})
    order = {k: i for i, k in enumerate(CABINS)}
    cabins.sort(key=lambda x: order[x["cabin"]])
    offers = []
    for cab in ("economy", "premium_economy"):
        offers += seatjump.offers_for(c, f["id"], cab)
    return {"id": f["id"], "airline": f["airline"], "flight_no": f["flight_no"], "origin": f["origin"],
            "dest": f["dest"], "depart_at": f["depart_at"], "arrive_at": f["arrive_at"],
            "cabins": cabins, "upgrade_offers": offers}


def search(origin=None, dest=None, date=None):
    c = db.conn()
    sql, args = "SELECT * FROM flights WHERE 1=1", []
    if origin:
        sql += " AND origin=?"; args.append(origin.upper())
    if dest:
        sql += " AND dest=?"; args.append(dest.upper())
    if date:
        sql += " AND depart_at LIKE ?"; args.append(f"{date}%")
    sql += " ORDER BY depart_at LIMIT 40"
    return [flight_view(c, f) for f in c.execute(sql, args).fetchall()]


def get_flight_view(flight_id):
    c = db.conn()
    return flight_view(c, seatjump.get_flight(c, flight_id))


def booking_view(c, row):
    f = seatjump.get_flight(c, row["flight_id"])
    offers = []
    if row["status"] == "confirmed" and not row["upgraded"]:
        offers = seatjump.offers_for(c, row["flight_id"], row["cabin"])
    return {"pnr": row["pnr"], "source": row["source"], "status": row["status"],
            "passenger_name": row["passenger_name"], "email": row["email"],
            "cabin": row["cabin"], "original_cabin": row["original_cabin"],
            "fare_pence": row["fare_pence"], "upgraded": bool(row["upgraded"]),
            "flight": {"id": f["id"], "airline": f["airline"], "flight_no": f["flight_no"],
                       "origin": f["origin"], "dest": f["dest"], "depart_at": f["depart_at"]},
            "upgrade_offers": offers}


def get_view(pnr):
    c = db.conn()
    return booking_view(c, seatjump.get_booking(c, pnr))


def list_for_email(email):
    c = db.conn()
    rows = c.execute("SELECT * FROM bookings WHERE email=? ORDER BY id DESC", (wallet.norm(email),)).fetchall()
    return [booking_view(c, r) for r in rows]


def _insert_booking(c, source, flight_id, cabin, name, email):
    row = c.execute("SELECT * FROM cabins WHERE flight_id=? AND cabin=?", (flight_id, cabin)).fetchone()
    if not row:
        raise NotFound("That cabin does not exist on this flight")
    if row["seats_total"] - row["seats_sold"] <= 0:
        raise Conflict(f"{cabin.replace('_', ' ').title()} is sold out on this flight")
    pnr = _pnr(c)
    c.execute("UPDATE cabins SET seats_sold = seats_sold + 1 WHERE flight_id=? AND cabin=?", (flight_id, cabin))
    cur = c.execute(
        "INSERT INTO bookings (pnr, source, flight_id, passenger_name, email, cabin, original_cabin,"
        " fare_pence, status, upgraded, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
        (pnr, source, flight_id, name.strip(), wallet.norm(email), cabin, cabin,
         row["fare_pence"], "confirmed", 0, clock.now().isoformat()),
    )
    return c.execute("SELECT * FROM bookings WHERE id=?", (cur.lastrowid,)).fetchone()


def create_booking(flight_id, cabin, passenger_name, email, quote_id=None,
                   use_credits_pence=0, payment_token="tok_demo"):
    """Book through Loyago, optionally adding a locked-price upgrade at checkout."""
    if cabin not in CABINS:
        raise BadRequest("Unknown cabin")
    if not passenger_name.strip() or "@" not in email:
        raise BadRequest("Passenger name and a valid email are required")
    with db.LOCK, db.conn() as c:
        seatjump.get_flight(c, flight_id)
        fare_row = c.execute("SELECT fare_pence FROM cabins WHERE flight_id=? AND cabin=?",
                             (flight_id, cabin)).fetchone()
        if not fare_row:
            raise NotFound("That cabin does not exist on this flight")
        fare = fare_row["fare_pence"]
        quote = None
        if quote_id:
            quote = c.execute("SELECT * FROM quotes WHERE id=?", (quote_id,)).fetchone()
            if not quote:
                raise NotFound("Quote not found")
            seatjump.ensure_open(quote)
            if quote["booking_id"] is not None or quote["flight_id"] != flight_id or quote["from_cabin"] != cabin:
                raise BadRequest("This price does not match the flight and cabin you are booking")
        total = fare + (quote["price_pence"] if quote else 0)
        credits = seatjump.credits_to_use(email, use_credits_pence, total)
        card = total - credits

        booking = _insert_booking(c, "loyago", flight_id, cabin, passenger_name, email)
        if quote:
            # Credits are applied to the fare first, so the upgrade is recorded as card-paid.
            seatjump.apply_upgrade(c, booking, quote, 0, quote["price_pence"])
        payments.charge(card, payment_token)              # a failure rolls back everything above
        wallet.debit(email, credits, "Spent on booking", booking["pnr"])
        wallet.credit(email, int(card * config.WALLET_EARN_RATE), "Booking reward", booking["pnr"])
        c.execute("INSERT INTO revenue_ledger (kind, amount_pence, ref, created_at) VALUES (?,?,?,?)",
                  ("loyago_commission", int(fare * config.LOYAGO_COMMISSION_RATE),
                   booking["pnr"], clock.now().isoformat()))
        view = booking_view(c, c.execute("SELECT * FROM bookings WHERE id=?", (booking["id"],)).fetchone())
        view["total_pence"] = total
        view["credits_used_pence"] = credits
        view["card_charged_pence"] = card
        return view


def create_external_booking(flight_id=None, origin=None, dest=None, cabin="economy",
                            passenger_name="Demo Passenger", email="demo@example.com"):
    """Simulate a ticket bought through another channel (an OTA, the airline site, a travel agent).

    SeatJump can still sell this passenger an upgrade. No Loyago commission or reward applies.
    """
    if cabin not in ("economy", "premium_economy"):
        raise BadRequest("Demo external tickets are Economy or Premium Economy")
    with db.LOCK, db.conn() as c:
        if not flight_id:
            row = c.execute("SELECT id FROM flights WHERE origin=? AND dest=? ORDER BY depart_at LIMIT 1",
                            ((origin or "").upper(), (dest or "").upper())).fetchone()
            if not row:
                raise NotFound("No flight found for that route")
            flight_id = row["id"]
        seatjump.get_flight(c, flight_id)
        b = _insert_booking(c, "external", flight_id, cabin, passenger_name, email)
        return booking_view(c, b)
