# Requirements and Use Cases

## Actors

- **Guest:** searches public events, views schedules, and checks seat availability.
- **Customer:** registers, signs in, books or cancels tickets, and views personal bookings.
- **Venue owner:** registers venue profiles and layouts, publishes events and schedules, configures ticket prices/caps, manages event metadata, and views sales/inventory.
- **Administrator:** has organizer permissions across events and can inspect all organizer events.

## Functional requirements

1. The frontend requires sign-in/signup before showing the customer marketplace or owner dashboard.
2. Signup allows a customer or venue-owner account; clients cannot self-register as organizers/admins.
3. Authenticated event discovery supports title/description search, city, category, and pagination.
4. Event details show schedule, venue type/location/capacity/layout, assigned seats, priced general-admission tiers, and optional MongoDB metadata.
5. Venue owners register venue profiles with section capacity and either generated assigned seats or general admission inventory.
6. Owners can publish schedules with section-level assigned seat prices and multiple named general-admission price/capacity tiers.
7. Customers can book up to ten available seats/tickets from one schedule in a booking. The customer UI confirms bookings using a demo payment bypass and clearly states that no money is charged.
8. A seat or general-admission unit can be claimed by at most one booking. Inventory claims and booking rows are transactional. Unpaid API holds expire after the configured `BOOKING_HOLD_MINUTES` timeout and are released on inventory access or a later booking attempt.
9. Customers may cancel pending or confirmed bookings before their schedule starts. Cancellation releases held/booked seats or reserved/sold ticket inventory; no refund is issued for the no-charge demo.
10. The API's optional simulated-payment endpoint supports pending-booking success/failure tests. No card details are collected and no real payment processor is connected.
11. Customers can inspect and cancel only their own bookings; venue owners can manage only their own venues/events.
12. Creating a schedule copies assigned seat inventory from venue sections and validates ticket tier totals against general-section capacity.
13. Owners can store up to 16 KB of flexible metadata per event in MongoDB.
14. Booking, cancellation, and simulated-payment audit events are written to MongoDB without making PostgreSQL booking outcomes depend on MongoDB availability.
15. Health reports PostgreSQL readiness and MongoDB connectivity separately; MongoDB failure does not make the core API unready.

## Non-functional requirements

- Store transactional data in PostgreSQL and flexible metadata/audit events in MongoDB.
- Store passwords as bcrypt hashes and issue expiring signed bearer tokens.
- Validate request bodies, prices, timezones, pagination, and role access at the API boundary.
- Keep credentials in ignored local environment files.
- Avoid logging passwords, tokens, payment credentials, or MongoDB connection strings.
- Keep booking seat state authoritative in PostgreSQL.

## Out of scope for this milestone

Real payment processing and refunds, waitlists, coupons, reviews, venue verification, and organizer analytics are future extensions listed in the project README.
