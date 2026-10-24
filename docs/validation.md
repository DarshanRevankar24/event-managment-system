# Validation Record

Validation was run locally against both the project's isolated SQLite API-test database and the configured PostgreSQL database. The PostgreSQL concurrency test creates uniquely named temporary test records and removes them after the run. MongoDB activity logging is mocked by the test.

| Check | Result |
|---|---|
| Backend API tests (SQLite) | 22 passed |
| PostgreSQL concurrent booking attempts for one seat | 1 passed; exactly one request succeeded and the other received HTTP 409 |
| PostgreSQL integration test when database is unreachable | Skips with a clear reason |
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

The only test warning is a deprecation warning from the installed Starlette/TestClient dependency combination. MongoDB metadata tests mock the collection; the PostgreSQL concurrency test also mocks MongoDB activity logging so it validates PostgreSQL behavior independently of Atlas connectivity.

## Known limits

- Payment is simulated; there is no real payment gateway.
- Cancellation/refund workflows, waitlists, coupons, reviews, and organizer analytics are future extensions.
- PostgreSQL concurrency coverage verifies competing claims for the same assigned seat. Extend integration coverage for general-admission capacity and production payment-provider behavior before deployment.
- No production deployment configuration or automated CI pipeline is included.
