# Lightchase Duffel pilot
Private, mobile-friendly **test-only** distribution integration. It is separate from the existing static investor MVP. No orders, checkout, payment, real travellers or live tokens are supported.

## Deploy
Render native Node web service; root directory: \`duffel-pilot\`; build: \`npm test\`; start: \`npm start\`; health path: \`/healthz\`. Set these two secrets in the Render Dashboard Environment section, not in Git:
- \`DUFFEL_ACCESS_TOKEN\`: an access token generated in Duffel Developer test mode (must start with \`duffel_test_\`). A live token is rejected.
- \`PILOT_ACCESS_CODE\`: a private, strong passphrase of at least 10 characters. Share separately only with intended testers. The public UI holds this only in memory and sends it in a same-origin request header over HTTPS.

The status endpoint checks configuration but does not claim credentials are validated. Submit a test search after deployment to verify authentication and provider availability. API requests are restricted: single-adult future journeys, provider-owned opaque offer handles, at most 20 returned offers, 40 provider requests/hour per service process, throttled access attempts, no order or payment endpoint. In-memory state resets on restart; this is not production auth or infrastructure.

## Flow
1. POST /api/search creates a Duffel offer request with an adult passenger, date, cabin and route. Returns normalized test offers with operating carriers and expiration.
2. POST /api/upsells obtains eligible same-itinerary upsell offers before booking from Duffel. An unsupported source/expired offer is handled as such.
3. POST /api/seats retrieves and displays supported seat maps and optional seat service amounts. Seat choice is illustrative only; it is never sent as an order.
4. Source is visibly labelled: Duffel sandbox versus a clearly fictional offline example.
5. No hypothetical fare is represented as live pricing; any premium fare difference is shown only when the returned currencies match. Duffel controls offer validity.

Docs: https://duffel.com/docs/api/overview/test-mode ; https://duffel.com/docs/api/offer-requests/create-offer-request ; https://duffel.com/docs/api/v2/offers ; https://duffel.com/docs/api/v2/seat-maps/get-seat-maps .
Run locally with \`npm test\` and \`npm start\`. No dependencies beyond Node 20+. Tests use mocked HTTP responses, not a real Duffel token.
