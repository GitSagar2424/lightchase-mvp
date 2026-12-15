# Lightchase MVP: Loyago + SeatJump

A thin, working end-to-end demo of the two products in the pitch deck, running on **mock data**.
Proprietary and confidential. Copyright Lightchase Ltd (replace this line with your licence terms).

## What it does

**Loyago (traveller side)**
- Search flights (fictional airlines, 5 premium routes, next 14 days).
- **Price Sense**: each fare is labelled good value / fair / high against the route's typical fare.
- **Travel Sense**: short destination tips.
- **Fixed-price upgrade at checkout**: add Business or First to an Economy / Premium Economy fare. The price is locked for **15 minutes**.
- **Loyago Wallet**: earns credit on cash spend and can be spent on flights and upgrades.

**SeatJump (airline side)**
- Fixed upgrade prices set by the airline per route and cabin (no bidding).
- Works for tickets **booked through any channel**: the "SeatJump: any booking source" tab simulates a ticket bought elsewhere, then upgrades it.
- Inventory is checked when the upgrade is bought; seats move between cabins atomically.
- **Airline pays only when an upgrade sells**: the airline panel shows upgrades sold, gross revenue, SeatJump fees and net.
- Price lock survives airline price changes made after the quote.

## Run it

Requires Python 3.10+.

```bash
python -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -r requirements.txt
uvicorn app.main:app --reload
```

Open http://localhost:8000. The database (`lightchase.db`) is created and seeded on first start.
Reseed from scratch with `python -m app.seed --reset`. API docs are at http://localhost:8000/docs.

Run the tests: `pytest`

Demo airline key (for the airline panel and `/api/airline/*`): `demo-airline-key`
(override with the `AIRLINE_API_KEY` environment variable). Test card tokens: `tok_demo` succeeds, `tok_fail` is declined.

## How it is built

```
app/
  main.py        FastAPI routes
  bookings.py    flight search, booking, tickets bought elsewhere
  seatjump.py    quotes, 15-minute price lock, upgrade purchase
  airline.py     AirlineAdapter: the ONLY place SeatJump talks to an airline (mock today)
  wallet.py      wallet ledger and balance
  payments.py    mock card payments
  pricesense.py  Price Sense and Travel Sense (rule-based stand-ins)
  reports.py     airline price setting and sales report
  seed.py        mock flights, fares, benchmarks, upgrade prices
  config.py      commercial constants (placeholders)
  static/        demo web UI
tests/           pytest suite
```

Money is stored as integer pence (GBP). SQLite is used for simplicity.

## What is mocked, and what real launch needs

| Area | In this MVP | For real use |
|---|---|---|
| Airline | `MockAirlineAdapter` reads and writes the local DB | A real adapter calling the carrier's NDC / reservation APIs (offers, orders, upgrade confirmation) |
| Flights and hotels | Generated flights; **no hotels yet** | Supply via aggregator/consolidator and hotel APIs |
| Payments | `payments.charge` always succeeds (except `tok_fail`) | A real provider, refunds, and the 4-step cancel/refund flow |
| Accounts | Email only, no login | Authentication, password or magic link |
| Price Sense / Travel Sense | Simple rules on seeded benchmarks | Real fare history and a model/LLM-based guide |
| Pricing and fees | Placeholder rates in `config.py` | Agreed commercial terms |
| Database | SQLite file | Postgres, migrations, backups |
| Compliance and security | None | Travel regulation (e.g. ATOL / ticketing route), UK GDPR, security review, rate limiting, audit logs |

Not built yet: WhatsApp chat, share-and-earn, review points, hotel upgrades, events, chauffeurs, cancel and refund.

## Suggested next steps

1. Review the commercial constants in `app/config.py` with your finance model.
2. Replace `MockAirlineAdapter` with the first pilot carrier's integration.
3. Add authentication, a real payments provider, and Postgres.
4. Add hotels and the cancel/refund flow, then run a security review before any real money moves.
