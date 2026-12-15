import os
import sqlite3
import threading

LOCK = threading.RLock()
_conn = None

SCHEMA = """
CREATE TABLE IF NOT EXISTS flights (
  id TEXT PRIMARY KEY, airline TEXT, flight_no TEXT,
  origin TEXT, dest TEXT, depart_at TEXT, arrive_at TEXT
);
CREATE TABLE IF NOT EXISTS cabins (
  flight_id TEXT, cabin TEXT, fare_pence INTEGER,
  seats_total INTEGER, seats_sold INTEGER,
  PRIMARY KEY (flight_id, cabin)
);
CREATE TABLE IF NOT EXISTS route_benchmarks (
  origin TEXT, dest TEXT, cabin TEXT, median_pence INTEGER,
  PRIMARY KEY (origin, dest, cabin)
);
CREATE TABLE IF NOT EXISTS upgrade_prices (
  origin TEXT, dest TEXT, from_cabin TEXT, to_cabin TEXT, price_pence INTEGER,
  PRIMARY KEY (origin, dest, from_cabin, to_cabin)
);
CREATE TABLE IF NOT EXISTS bookings (
  id INTEGER PRIMARY KEY AUTOINCREMENT, pnr TEXT UNIQUE,
  source TEXT,                       -- 'loyago' or 'external'
  flight_id TEXT, passenger_name TEXT, email TEXT,
  cabin TEXT, original_cabin TEXT, fare_pence INTEGER,
  status TEXT, upgraded INTEGER DEFAULT 0, created_at TEXT
);
CREATE TABLE IF NOT EXISTS quotes (
  id TEXT PRIMARY KEY, flight_id TEXT, from_cabin TEXT, to_cabin TEXT,
  price_pence INTEGER, booking_id INTEGER, email TEXT,
  expires_at TEXT, status TEXT, created_at TEXT
);
CREATE TABLE IF NOT EXISTS upgrades (
  id INTEGER PRIMARY KEY AUTOINCREMENT, booking_id INTEGER, quote_id TEXT,
  from_cabin TEXT, to_cabin TEXT, price_pence INTEGER,
  credits_used_pence INTEGER, card_charged_pence INTEGER,
  seatjump_fee_pence INTEGER, created_at TEXT
);
CREATE TABLE IF NOT EXISTS wallet_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT, delta_pence INTEGER,
  reason TEXT, ref TEXT, created_at TEXT
);
CREATE TABLE IF NOT EXISTS revenue_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT, amount_pence INTEGER,
  ref TEXT, created_at TEXT
);
"""


def path() -> str:
    return os.environ.get("LIGHTCHASE_DB", "lightchase.db")


def init(reset: bool = False) -> sqlite3.Connection:
    """Open (and optionally wipe) the database and make sure tables exist."""
    global _conn
    with LOCK:
        if _conn is not None:
            _conn.close()
            _conn = None
        p = path()
        if reset and p != ":memory:" and os.path.exists(p):
            os.remove(p)
        _conn = sqlite3.connect(p, check_same_thread=False)
        _conn.row_factory = sqlite3.Row
        _conn.executescript(SCHEMA)
        _conn.commit()
        return _conn


def conn() -> sqlite3.Connection:
    if _conn is None:
        init()
    return _conn
