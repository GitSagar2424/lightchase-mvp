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
