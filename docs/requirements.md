# Requirements and Use Cases

## Actors

- **Guest:** searches public events, views schedules, and checks seat availability.
- **Customer:** registers, signs in, books seats, simulates payment, and views personal bookings.
- **Organizer:** creates events and schedules, manages event metadata, and views their own events.
- **Administrator:** has organizer permissions across events and can inspect all organizer events.

## Functional requirements

1. Public event discovery supports title/description search, city, category, and pagination.
2. Public event details expose schedules, venue seat inventory, prices, and optional MongoDB metadata.
3. Registration creates customer accounts only; role assignment is restricted to trusted database administration.
4. Authenticated customers can reserve up to ten available seats for one booking.
5. A seat can be claimed by at most one active booking. Claiming seats and creating booking rows is transactional. Unpaid holds expire after the configured `BOOKING_HOLD_MINUTES` timeout and are released on inventory access or a later booking attempt.
6. Payment is simulated only. Success confirms the booking; failure releases its seats. Card details are never collected.
7. Customers can inspect only their own bookings; organizers can create events and schedules only for their own events.
8. Creating a schedule creates inventory rows for the venue's existing seats.
9. Organizers can store up to 16 KB of flexible metadata per event in MongoDB.
10. Booking and simulated-payment audit events are written to MongoDB without making PostgreSQL booking outcomes depend on MongoDB availability.
11. Health reports PostgreSQL readiness and MongoDB connectivity separately; MongoDB failure does not make the core API unready.

## Non-functional requirements

- Store transactional data in PostgreSQL and flexible metadata/audit events in MongoDB.
- Store passwords as bcrypt hashes and issue expiring signed bearer tokens.
- Validate request bodies, prices, timezones, pagination, and role access at the API boundary.
- Keep credentials in ignored local environment files.
- Avoid logging passwords, tokens, payment credentials, or MongoDB connection strings.
- Keep booking seat state authoritative in PostgreSQL.

## Out of scope for this milestone

Real payment processing, cancellations/refunds, waitlists, coupons, reviews, and organizer analytics are future extensions listed in the project README.
