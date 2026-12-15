"""Airline-side controls: set fixed upgrade prices and see what SeatJump has sold."""
from . import clock, db
from .errors import BadRequest, NotFound
from .seatjump import UPGRADE_TARGETS, UPGRADEABLE_FROM


def set_upgrade_price(origin, dest, from_cabin, to_cabin, price_pence):
    if from_cabin not in UPGRADEABLE_FROM or to_cabin not in UPGRADE_TARGETS:
        raise BadRequest("Upgrades go from Economy/Premium Economy to Business/First")
    if price_pence <= 0:
        raise BadRequest("Price must be positive")
    with db.LOCK, db.conn() as c:
        if not c.execute("SELECT 1 FROM flights WHERE origin=? AND dest=? LIMIT 1",
                         (origin.upper(), dest.upper())).fetchone():
            raise NotFound("Unknown route")
        c.execute("INSERT OR REPLACE INTO upgrade_prices VALUES (?,?,?,?,?)",
                  (origin.upper(), dest.upper(), from_cabin, to_cabin, price_pence))
    return {"origin": origin.upper(), "dest": dest.upper(), "from_cabin": from_cabin,
            "to_cabin": to_cabin, "price_pence": price_pence}


def airline_report():
    c = db.conn()
    rows = c.execute(
        "SELECT f.origin, f.dest, u.to_cabin, COUNT(*) AS n, SUM(u.price_pence) AS gross,"
        " SUM(u.seatjump_fee_pence) AS fees FROM upgrades u"
        " JOIN bookings b ON b.id=u.booking_id JOIN flights f ON f.id=b.flight_id"
        " GROUP BY f.origin, f.dest, u.to_cabin ORDER BY gross DESC"
    ).fetchall()
    by_route = [dict(r) for r in rows]
    gross = sum(r["gross"] for r in by_route)
    fees = sum(r["fees"] for r in by_route)
    src = c.execute(
        "SELECT b.source, COUNT(*) AS n FROM upgrades u JOIN bookings b ON b.id=u.booking_id GROUP BY b.source"
    ).fetchall()
    rev = c.execute("SELECT kind, SUM(amount_pence) AS total FROM revenue_ledger GROUP BY kind").fetchall()
    return {
        "generated_at": clock.now().isoformat(),
        "upgrades_sold": sum(r["n"] for r in by_route),
        "gross_upgrade_revenue_pence": gross,
        "seatjump_fees_pence": fees,
        "net_to_airline_pence": gross - fees,
        "upgrades_by_booking_source": {r["source"]: r["n"] for r in src},
        "by_route": by_route,
        "lightchase_revenue_pence": {r["kind"]: r["total"] for r in rev},
    }
