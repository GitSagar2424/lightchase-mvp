"""Mock flight inventory (fictional airlines) so the demo works with no real airline.

Run `python -m app.seed --reset` to wipe and reseed the database.
"""
import sys
import zlib
from datetime import datetime, timedelta, timezone

from . import clock, db

# base fares in pence: economy, premium economy, business, first; flight hours
ROUTES = {
    ("LHR", "JFK"): dict(eco=45000, prem=78000, bus=240000, first=520000, hours=8),
    ("LHR", "DXB"): dict(eco=38000, prem=68000, bus=210000, first=450000, hours=7),
    ("LHR", "SIN"): dict(eco=62000, prem=105000, bus=310000, first=640000, hours=13),
    ("LHR", "DEL"): dict(eco=48000, prem=82000, bus=230000, first=480000, hours=9),
    ("LHR", "LAX"): dict(eco=52000, prem=90000, bus=260000, first=560000, hours=11),
}
CARRIERS = [("AW", "Aurora Airways", 9, 10), ("MA", "Meridian Air", 18, 40)]
SEATS = dict(economy=150, premium_economy=40, business=28, first=8)


def _h(text: str) -> int:
    return zlib.crc32(text.encode())


def _round_pounds(pence: float) -> int:
    return int(round(pence / 1000.0)) * 1000


def seed(days: int = 14) -> int:
    c = db.conn()
    today = clock.now().date()
    n = 0
    with db.LOCK, c:
        for (o, d), r in ROUTES.items():
            for cabin, key in (("economy", "eco"), ("premium_economy", "prem"),
                               ("business", "bus"), ("first", "first")):
                c.execute("INSERT OR REPLACE INTO route_benchmarks VALUES (?,?,?,?)", (o, d, cabin, r[key]))
            for frm, to, share in (("economy", "business", 0.40), ("premium_economy", "business", 0.30),
                                   ("economy", "first", 0.55), ("premium_economy", "first", 0.45)):
                base = r["bus"] if to == "business" else r["first"]
                c.execute("INSERT OR REPLACE INTO upgrade_prices VALUES (?,?,?,?,?)",
                          (o, d, frm, to, _round_pounds(base * share)))
            for i in range(days):
                day = today + timedelta(days=1 + i)
                for code, name, hh, mm in CARRIERS:
                    fid = f"{code}{100 + (_h(o + d + code) % 800)}-{o}{d}-{day:%Y%m%d}"
                    dep = datetime(day.year, day.month, day.day, hh, mm, tzinfo=timezone.utc)
                    arr = dep + timedelta(hours=r["hours"])
                    c.execute("INSERT OR REPLACE INTO flights VALUES (?,?,?,?,?,?,?)",
                              (fid, name, fid.split("-")[0], o, d, dep.isoformat(), arr.isoformat()))
                    h = _h(fid)
                    factor = 0.88 + 0.24 * ((h % 100) / 100.0)
                    sold = dict(economy=60 + h % 60, premium_economy=10 + h % 20,
                                business=12 + h % 12, first=2 + h % 4)
                    for cabin, key in (("economy", "eco"), ("premium_economy", "prem"),
                                       ("business", "bus"), ("first", "first")):
                        fare = int(round(r[key] * factor / 100.0)) * 100
                        c.execute("INSERT OR REPLACE INTO cabins VALUES (?,?,?,?,?)",
                                  (fid, cabin, fare, SEATS[cabin], sold[cabin]))
                    n += 1
    return n


if __name__ == "__main__":
    db.init(reset="--reset" in sys.argv)
    print(f"Seeded {seed()} flights into {db.path()}")
