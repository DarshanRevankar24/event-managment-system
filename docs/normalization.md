# Normalization Notes

The PostgreSQL design separates independently managed entities and uses foreign keys rather than repeating descriptive data in booking rows.

## First normal form (1NF)

Each field stores one value. Seats are individual rows in `seats`; booking seat selections are individual rows in `booking_items`. A booking does not store a comma-separated list of seats, and event categories are not stored as arrays in `events`.

## Second normal form (2NF)

The main entities use single-column surrogate primary keys. Attributes describe the whole row's key. Natural multi-column uniqueness is enforced where relevant, including `(section_id, seat_number)` for physical seats and `(schedule_id, seat_id)` for schedule inventory.

## Third normal form (3NF)

Non-key attributes are stored with the entity they describe:

- Category names live in `event_categories`, not repeated on events.
- Venue city/address live in `venues`; section and seat details are separate.
- Schedule-specific price and status live in `event_seats`, not in the reusable physical seat.
- General-admission price tiers and capacities are in `event_ticket_types`, scoped to one schedule. Sold and held quantities cannot exceed the tier capacity.
- A booking stores its customer, reference, status, and total; each seat and captured price are in `booking_items`.
- A booking item references either one assigned seat or a quantity of one general-admission ticket type; its check constraint prevents both/neither inventory sources.
- Payment attempts are separate rows in `payments`.

The core relationships include `event_id -> category_id, venue_id, organizer_id`, `venue_id -> owner_user_id, type, location, capacity`, `schedule_id -> event_id, start_time, base_price`, `event_seat_id -> schedule_id, seat_id, status, price`, `ticket_type_id -> schedule_id, price, quantity, counts`, and `booking_id -> user_id, booking_ref, status, total_amount`.

## Document database boundary

MongoDB stores sparse event-specific attributes and append-only activity records. It does not store authoritative booking status or inventory. This prevents a cross-database consistency problem for seat reservation.
