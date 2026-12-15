"""The seam between SeatJump and an airline.

SeatJump only talks to an airline through this adapter. In the MVP the
"airline" is the local database. To connect a real carrier, write an adapter
with the same methods that calls the airline's NDC/PSS APIs, and return it
from `get_adapter()`.
"""
from .errors import Conflict


class MockAirlineAdapter:
    def seats_left(self, c, flight_id: str, cabin: str) -> int:
        row = c.execute(
            "SELECT seats_total - seats_sold AS left FROM cabins WHERE flight_id=? AND cabin=?",
            (flight_id, cabin),
        ).fetchone()
        return int(row["left"]) if row else 0

    def confirm_upgrade(self, c, flight_id: str, pnr: str, from_cabin: str, to_cabin: str) -> None:
        """Move one passenger from one cabin to another, or raise Conflict."""
        if self.seats_left(c, flight_id, to_cabin) <= 0:
            raise Conflict(f"No {to_cabin.replace('_', ' ')} seats left on this flight")
        c.execute(
            "UPDATE cabins SET seats_sold = seats_sold + 1 WHERE flight_id=? AND cabin=?",
            (flight_id, to_cabin),
        )
        c.execute(
            "UPDATE cabins SET seats_sold = seats_sold - 1 WHERE flight_id=? AND cabin=?",
            (flight_id, from_cabin),
        )


def get_adapter() -> MockAirlineAdapter:
    return MockAirlineAdapter()
