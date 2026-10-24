# Validation Record

Validation was run locally against the project's isolated SQLite API-test database. It does not use or mutate the configured PostgreSQL or Atlas databases.

| Check | Result |
|---|---|
| Backend API tests | 18 passed |
| Concurrent booking attempts for one seat | Exactly one request succeeded; the other received HTTP 409 |
| Concurrent payment attempts for one pending booking | Exactly one request succeeded; the other received HTTP 409 |
| Expired pending booking | Seat returned to `AVAILABLE`; booking moved to `FAILED` |
| Inactive event access | Event details, schedules, and seat inventory returned HTTP 404 |
| Registration, password hashing, login, and `/api/auth/me` | Passed |
| Organizer-created schedule inventory | Venue seats appeared at the configured price |
| Venue-owner signup and venue ownership | Owner-only venue was created with assigned and general-admission sections |
| General-admission ticket tiers | Tier prices/capacity enforced; successful checkout updated sold/available totals |
| Customer/owner access control | Role-specific APIs and owner inventory endpoints exercised |
| MongoDB metadata ownership and size validation | Passed with a mocked collection |
| Frontend JavaScript syntax | `node --check` passed |
| Browser smoke check | API connected; seeded event rendered; event schedule opened and ten seat buttons rendered |
| Browser screenshot | [`seat-selection.png`](seat-selection.png) |

The only test warning is a deprecation warning from the installed Starlette/TestClient dependency combination. MongoDB metadata tests mock the collection; the local application health check separately confirmed PostgreSQL and Atlas connectivity during browser validation.

## Known limits

- Payment is simulated; there is no real payment gateway.
- Cancellation/refund workflows, waitlists, coupons, reviews, and organizer analytics are future extensions.
- The test concurrency checks use SQLite conditional updates. Run a dedicated PostgreSQL integration test before production deployment.
- No production deployment configuration or automated CI pipeline is included.
