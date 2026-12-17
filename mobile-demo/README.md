# Lightchase mobile investor demo

A standalone, mobile-first Progressive Web App for demonstrating Loyago and SeatJump. The desktop investor demo and original MVP are unaffected.

Run locally with `python -m http.server 8000 --directory mobile-demo`. Open http://localhost:8000. Render serves this directory statically over HTTPS.

- Home, Flights, Upgrade, Wallet and More are available in bottom navigation.
- Sample partner booking reference: LC7842.
- Bookings, transactions, airline pricing and wallet balances are fictional and persist only in browser local storage. Unfinished checkout and quotes reset when the page reloads. Use More → Reset demo to start again.
- Airline and investor portals share the mobile demo's local state. Desktop and mobile are independent.
- Prices, fees and rewards use representative assumptions; not commercial terms. No authentication, backend, live airline or AI connection, card entry or real transactions.
- Service worker caches the app shell. Remote company imagery needs internet access.
- Android/Chrome: use the install button if the browser exposes it, or the browser menu. iOS/Safari: Share → Add to Home Screen.

## MVP 3.0 workflows

- Select a fictional seat during a new cabin booking or SeatJump upgrade. Seat availability is consistent with the route-level upgrade inventory in this browser; the map is illustrative and is not a real aircraft.
- Rule-based TravelSense recommendations match available cabin offers to value, comfort or business preferences.
- Open a clearly marked demo boarding pass in Wallet → Your trips. It is not valid for travel.
- Open Hotel room upgrades (sample LH4102) to purchase a simulated fixed-price room upgrade using the same local wallet. The investor view records hotel revenue separately.
- Configure a fictional airline pilot in the Airline portal to demonstrate setting the business upgrade price and stock. No real airline or hotel is connected.

Run regression tests: `node tests/mobile-demo.test.cjs`.

## Luxury visual refresh
The mobile home page has an editorial flight hero, one-tap sample upgrade, a new fictional hotel concept image, route cards driven by the demo fares, a warm ivory and midnight/champagne design system and a premium ticket layout. The two original generated illustrations are illustrative, not photos of partner assets.
