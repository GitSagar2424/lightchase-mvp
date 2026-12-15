"""Business constants. All money is stored as integer pence (GBP).

The rates below are PLACEHOLDERS for the demo. Replace them with the real
commercial terms once they are agreed.
"""
import os

QUOTE_TTL_MINUTES = 15            # SeatJump price lock
LOYAGO_COMMISSION_RATE = 0.05     # Loyago commission on the fare
SEATJUMP_FEE_RATE = 0.15          # SeatJump fee on each upgrade sold (airline pays only on sale)
WALLET_EARN_RATE = 0.02           # wallet credit earned on cash spend
AIRLINE_API_KEY = os.environ.get("AIRLINE_API_KEY", "demo-airline-key")
