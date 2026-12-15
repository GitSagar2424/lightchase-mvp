"""Price Sense (is this fare good value?) and Travel Sense (destination tips).

Both are simple rule-based stand-ins for the AI features in the pitch deck.
"""
from . import db


def assess(origin: str, dest: str, cabin: str, fare_pence: int) -> dict:
    row = db.conn().execute(
        "SELECT median_pence FROM route_benchmarks WHERE origin=? AND dest=? AND cabin=?",
        (origin, dest, cabin),
    ).fetchone()
    if not row:
        return {"verdict": "unknown", "message": "No fare history for this route yet."}
    ratio = fare_pence / row["median_pence"]
    pct = round(abs(1 - ratio) * 100)
    if ratio <= 0.93:
        return {"verdict": "good_value", "message": f"{pct}% below the typical fare for this route."}
    if ratio >= 1.07:
        return {"verdict": "high", "message": f"{pct}% above the typical fare. Consider another day."}
    return {"verdict": "fair", "message": "In line with the typical fare for this route."}


TRAVEL_TIPS = {
    "JFK": ["New York is 4 or 5 hours behind the UK depending on the season.",
            "Allow extra time for US immigration on arrival."],
    "DXB": ["Dubai is 4 hours ahead of the UK in winter and has no daylight saving.",
            "Carry a light layer: indoor air conditioning is strong."],
    "SIN": ["Singapore is 8 hours ahead of the UK (7 in summer).",
            "Warm and humid all year, so pack light clothing."],
    "DEL": ["Delhi is 5.5 hours ahead of the UK (4.5 in summer).",
            "Check visa and e-visa requirements well before travel."],
    "LAX": ["Los Angeles is 8 hours behind the UK (7 in summer).",
            "Allow extra time for US immigration on arrival."],
    "LHR": ["Heathrow has four terminals; check yours before you leave."],
}


def travel_sense(airport: str) -> dict:
    code = airport.upper()
    return {"airport": code, "tips": TRAVEL_TIPS.get(code, ["No tips available for this destination yet."])}
