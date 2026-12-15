import os
from datetime import timedelta

os.environ["LIGHTCHASE_DB"] = ":memory:"

import pytest
from fastapi.testclient import TestClient

from app import clock, config
from app.main import app

KEY = {"X-Airline-Key": config.AIRLINE_API_KEY}


@pytest.fixture()
def client():
    # The app's startup hook creates a fresh in-memory database and seeds the mock flights.
    with TestClient(app) as c:
        yield c


def first_flight(client, origin="LHR", dest="JFK"):
    return client.get("/api/flights", params={"origin": origin, "dest": dest}).json()[0]


def cabin(flight, name):
    return next(c for c in flight["cabins"] if c["cabin"] == name)


def offer(flight, frm, to):
    return next(o for o in flight["upgrade_offers"] if o["from_cabin"] == frm and o["to_cabin"] == to)


def book(client, flight_id, cabin_name="economy", **extra):
    body = {"flight_id": flight_id, "cabin": cabin_name, "passenger_name": "Asha Rao",
            "email": "asha@example.com", **extra}
    return client.post("/api/bookings", json=body)


def test_search_shows_price_sense_and_fixed_upgrade_price(client):
    f = first_flight(client)
    assert cabin(f, "economy")["price_sense"]["verdict"] in {"good_value", "fair", "high"}
    o = offer(f, "economy", "business")
    assert o["price_pence"] > 0 and o["available"] is True


def test_book_with_upgrade_at_checkout(client):
    f = first_flight(client)
    eco, bus_before = cabin(f, "economy"), cabin(f, "business")["seats_left"]
    price = offer(f, "economy", "business")["price_pence"]
    q = client.post("/api/seatjump/quotes", json={"flight_id": f["id"], "from_cabin": "economy",
                                                   "to_cabin": "business"}).json()
    assert q["price_pence"] == price and q["seconds_remaining"] > 14 * 60
    r = book(client, f["id"], quote_id=q["quote_id"])
    assert r.status_code == 200, r.text
    b = r.json()
    assert b["cabin"] == "business" and b["upgraded"] is True and b["original_cabin"] == "economy"
    assert b["total_pence"] == eco["fare_pence"] + price
    after = client.get(f"/api/flights/{f['id']}").json()
    assert cabin(after, "business")["seats_left"] == bus_before - 1
    assert cabin(after, "economy")["seats_left"] == eco["seats_left"]   # seat moved up, none lost
    wal = client.get("/api/wallet", params={"email": "asha@example.com"}).json()
    assert wal["balance_pence"] == int(b["card_charged_pence"] * config.WALLET_EARN_RATE)


def test_price_lock_survives_airline_price_change(client):
    f = first_flight(client)
    old = offer(f, "economy", "business")["price_pence"]
    q = client.post("/api/seatjump/quotes", json={"flight_id": f["id"], "from_cabin": "economy",
                                                   "to_cabin": "business"}).json()
    r = client.put("/api/airline/upgrade-prices", headers=KEY, json={
        "origin": "LHR", "dest": "JFK", "from_cabin": "economy", "to_cabin": "business",
        "price_pence": old * 2})
    assert r.status_code == 200
    b = book(client, f["id"], quote_id=q["quote_id"]).json()
    assert b["total_pence"] == cabin(f, "economy")["fare_pence"] + old      # locked price, not the new one
    new_quote = client.post("/api/seatjump/quotes", json={"flight_id": f["id"], "from_cabin": "economy",
                                                           "to_cabin": "business"}).json()
    assert new_quote["price_pence"] == old * 2


def test_quote_expires_after_15_minutes(client, monkeypatch):
    f = first_flight(client)
    ext = client.post("/api/external-bookings", json={"flight_id": f["id"]}).json()
    q = client.post("/api/seatjump/quotes", json={"pnr": ext["pnr"], "to_cabin": "business"}).json()
    real = clock.now
    monkeypatch.setattr(clock, "now", lambda: real() + timedelta(minutes=16))
    r = client.post(f"/api/seatjump/quotes/{q['quote_id']}/accept", json={"pnr": ext["pnr"]})
    assert r.status_code == 410


def test_any_booking_source_can_upgrade_and_airline_pays_only_on_sale(client):
    f = first_flight(client)
    rep0 = client.get("/api/airline/report", headers=KEY).json()
    assert rep0["upgrades_sold"] == 0 and rep0["seatjump_fees_pence"] == 0
    ext = client.post("/api/external-bookings", json={"flight_id": f["id"], "cabin": "premium_economy"}).json()
    assert ext["source"] == "external" and {o["to_cabin"] for o in ext["upgrade_offers"]} == {"business", "first"}
    q = client.post("/api/seatjump/quotes", json={"pnr": ext["pnr"], "to_cabin": "first"}).json()
    r = client.post(f"/api/seatjump/quotes/{q['quote_id']}/accept", json={"pnr": ext["pnr"]})
    assert r.status_code == 200, r.text
    rep = client.get("/api/airline/report", headers=KEY).json()
    assert rep["upgrades_sold"] == 1
    assert rep["seatjump_fees_pence"] == int(q["price_pence"] * config.SEATJUMP_FEE_RATE)
    assert rep["net_to_airline_pence"] == q["price_pence"] - rep["seatjump_fees_pence"]
    assert rep["upgrades_by_booking_source"] == {"external": 1}
    again = client.post("/api/seatjump/quotes", json={"pnr": ext["pnr"], "to_cabin": "first"})
    assert again.status_code == 409                       # already upgraded


def test_wallet_credit_reduces_card_charge_and_cannot_exceed_balance(client):
    f = first_flight(client)
    b1 = book(client, f["id"]).json()
    credit = client.get("/api/wallet", params={"email": "asha@example.com"}).json()["balance_pence"]
    assert credit > 0
    too_much = book(client, f["id"], use_credits_pence=credit + 1)
    assert too_much.status_code == 400
    b2 = book(client, f["id"], use_credits_pence=credit).json()
    assert b2["credits_used_pence"] == credit
    assert b2["card_charged_pence"] == b2["total_pence"] - credit
    assert b1["pnr"] != b2["pnr"]


def test_sold_out_cabin_returns_409(client):
    f = first_flight(client)
    left = cabin(f, "first")["seats_left"]
    for _ in range(left):
        assert book(client, f["id"], "first").status_code == 200
    assert book(client, f["id"], "first").status_code == 409
    assert offer(client.get(f"/api/flights/{f['id']}").json(), "economy", "first")["available"] is False


def test_failed_payment_rolls_everything_back(client):
    f = first_flight(client)
    q = client.post("/api/seatjump/quotes", json={"flight_id": f["id"], "from_cabin": "economy",
                                                   "to_cabin": "business"}).json()
    r = book(client, f["id"], quote_id=q["quote_id"], payment_token="tok_fail")
    assert r.status_code == 402
    after = client.get(f"/api/flights/{f['id']}").json()
    assert after["cabins"] == f["cabins"]                     # no seats consumed
    assert client.get("/api/bookings", params={"email": "asha@example.com"}).json() == []
    assert client.get("/api/wallet", params={"email": "asha@example.com"}).json()["balance_pence"] == 0
    ok = book(client, f["id"], quote_id=q["quote_id"])        # the same price lock is still usable
    assert ok.status_code == 200


def test_airline_endpoints_need_the_key(client):
    assert client.get("/api/airline/report").status_code == 403
    assert client.get("/api/airline/report", headers={"X-Airline-Key": "wrong"}).status_code == 403


def test_only_economy_tickets_can_be_upgraded(client):
    f = first_flight(client)
    r = client.post("/api/seatjump/quotes", json={"flight_id": f["id"], "from_cabin": "business",
                                                   "to_cabin": "first"})
    assert r.status_code == 400


def test_quote_must_match_flight_and_cabin(client):
    f = first_flight(client)
    q = client.post("/api/seatjump/quotes", json={"flight_id": f["id"], "from_cabin": "economy",
                                                   "to_cabin": "business"}).json()
    r = book(client, f["id"], "premium_economy", quote_id=q["quote_id"])
    assert r.status_code == 400
