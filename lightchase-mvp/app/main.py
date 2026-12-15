"""Lightchase MVP API: Loyago booking + SeatJump upgrades, on mock inventory."""
import os
from contextlib import asynccontextmanager
from typing import Literal, Optional

from fastapi import FastAPI, Header, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import bookings, config, db, pricesense, reports, seatjump, seed, wallet
from .errors import AppError, Forbidden

Cabin = Literal["economy", "premium_economy", "business", "first"]
STATIC = os.path.join(os.path.dirname(__file__), "static")


@asynccontextmanager
async def lifespan(app: FastAPI):
    db.init()
    if not db.conn().execute("SELECT 1 FROM flights LIMIT 1").fetchone():
        seed.seed()
    yield


app = FastAPI(title="Lightchase MVP (Loyago + SeatJump)", lifespan=lifespan)


@app.exception_handler(AppError)
async def app_error(_: Request, exc: AppError):
    return JSONResponse(status_code=exc.status, content={"detail": exc.message})


def require_airline(key: Optional[str]):
    if key != config.AIRLINE_API_KEY:
        raise Forbidden("Invalid airline API key")


# ---------- request bodies ----------
class QuoteIn(BaseModel):
    to_cabin: Literal["business", "first"]
    pnr: Optional[str] = None
    flight_id: Optional[str] = None
    from_cabin: Optional[Cabin] = None


class AcceptIn(BaseModel):
    pnr: str
    use_credits_pence: int = Field(0, ge=0)
    payment_token: str = "tok_demo"


class BookingIn(BaseModel):
    flight_id: str
    cabin: Cabin
    passenger_name: str
    email: str
    quote_id: Optional[str] = None
    use_credits_pence: int = Field(0, ge=0)
    payment_token: str = "tok_demo"


class ExternalBookingIn(BaseModel):
    flight_id: Optional[str] = None
    origin: Optional[str] = None
    dest: Optional[str] = None
    cabin: Literal["economy", "premium_economy"] = "economy"
    passenger_name: str = "Demo Passenger"
    email: str = "demo@example.com"


class PriceIn(BaseModel):
    origin: str
    dest: str
    from_cabin: Literal["economy", "premium_economy"]
    to_cabin: Literal["business", "first"]
    price_pence: int = Field(..., gt=0)


# ---------- Loyago ----------
@app.get("/api/health")
def health():
    return {"ok": True}


@app.get("/api/flights")
def flights(origin: Optional[str] = None, dest: Optional[str] = None, date: Optional[str] = None):
    return bookings.search(origin, dest, date)


@app.get("/api/flights/{flight_id}")
def flight(flight_id: str):
    return bookings.get_flight_view(flight_id)


@app.post("/api/bookings")
def book(body: BookingIn):
    return bookings.create_booking(body.flight_id, body.cabin, body.passenger_name, body.email,
                                   body.quote_id, body.use_credits_pence, body.payment_token)


@app.get("/api/bookings")
def my_bookings(email: str):
    return bookings.list_for_email(email)


@app.get("/api/bookings/{pnr}")
def booking(pnr: str):
    return bookings.get_view(pnr)


@app.get("/api/wallet")
def wallet_view(email: str):
    return {"email": wallet.norm(email), "balance_pence": wallet.balance(email),
            "ledger": wallet.ledger(email)}


@app.get("/api/travel-sense/{airport}")
def travel_sense(airport: str):
    return pricesense.travel_sense(airport)


# ---------- SeatJump (works for any booking source) ----------
@app.post("/api/external-bookings")
def external_booking(body: ExternalBookingIn):
    return bookings.create_external_booking(body.flight_id, body.origin, body.dest, body.cabin,
                                            body.passenger_name, body.email)


@app.post("/api/seatjump/quotes")
def quote(body: QuoteIn):
    return seatjump.create_quote(body.flight_id, body.from_cabin, body.to_cabin, body.pnr)


@app.post("/api/seatjump/quotes/{quote_id}/accept")
def accept(quote_id: str, body: AcceptIn):
    return seatjump.accept_quote(quote_id, body.pnr, body.use_credits_pence, body.payment_token)


# ---------- Airline side ----------
@app.put("/api/airline/upgrade-prices")
def set_price(body: PriceIn, x_airline_key: Optional[str] = Header(None)):
    require_airline(x_airline_key)
    return reports.set_upgrade_price(body.origin, body.dest, body.from_cabin, body.to_cabin, body.price_pence)


@app.get("/api/airline/report")
def airline_report(x_airline_key: Optional[str] = Header(None)):
    require_airline(x_airline_key)
    return reports.airline_report()


# ---------- UI ----------
@app.get("/")
def index():
    return FileResponse(os.path.join(STATIC, "index.html"))


app.mount("/static", StaticFiles(directory=STATIC), name="static")
