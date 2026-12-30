# DBMS Lab Exam Project Writeup

## 1. Title
**Design and Implementation of a Concurrency-Safe Multi-Event Booking & Reservation Platform Using Polyglot Persistence (PostgreSQL + MongoDB Atlas)**

---

## 2. Objective
1. To design and implement a **normalized relational database schema (up to BCNF)** in **PostgreSQL** for managing users, venues, venue sections, physical seats, events, showtime schedules, bookings, itemized line items, and payments.
2. To eliminate **insertion, update, and deletion anomalies** through systematic decomposition across First (1NF), Second (2NF), Third (3NF), and Boyce-Codd Normal Forms (BCNF).
3. To enforce **declarative data integrity** at the storage-engine level using `PRIMARY KEY`, `FOREIGN KEY` (`CASCADE`, `SET NULL`, `RESTRICT`), `UNIQUE`, `NOT NULL`, `CHECK`, custom `ENUM` types, and exact `NUMERIC(10,2)` currency types.
4. To prevent **double-booking race conditions** under high concurrency using **ACID transactions**, **deterministic lock ordering**, **Pessimistic Row-Level Locking (`SELECT ... FOR UPDATE`)**, and **atomic conditional updates (`UPDATE ... WHERE ... RETURNING`)**.
5. To implement **Polyglot Persistence** by pairing **PostgreSQL** (ACID transactional system of record) with **MongoDB Atlas** (schema-less `event_metadata`, `event_reviews`, `activity_logs`, and `chat_logs`) while isolating transactional integrity from document-store availability.
6. To optimize query performance using **composite B-Tree indexes** and validate concurrency and integrity through automated **SQLite + live PostgreSQL multi-threaded tests**.

---

## 3. Entity-Relationship (ER) Diagram

### 3.1 Entities & Attributes
- **USERS** (`id` PK, `name`, `email` UK, `hashed_password`, `phone`, `business_name`, `role`, `is_active`, `created_at`)
- **EVENT_CATEGORIES** (`id` PK, `name` UK, `description`)
- **VENUES** (`id` PK, `name`, `address`, `city`, `capacity`, `venue_type`, `layout_description`, `banner_color`, `image_url`, `owner_user_id` FK)
- **VENUE_SECTIONS** (`id` PK, `venue_id` FK, `name`, `total_seats`, `inventory_mode`)
- **SEATS** (`id` PK, `section_id` FK, `seat_number`) — `UNIQUE(section_id, seat_number)`
- **EVENTS** (`id` PK, `title`, `description`, `banner_color`, `category_id` FK, `venue_id` FK, `organizer_id` FK, `is_active`, `created_at`)
- **EVENT_SCHEDULES** (`id` PK, `event_id` FK, `start_time`, `end_time`, `base_price`)
- **EVENT_SEATS** (`id` PK, `schedule_id` FK, `seat_id` FK, `status`, `price`) — `UNIQUE(schedule_id, seat_id)`
- **EVENT_TICKET_TYPES** (`id` PK, `schedule_id` FK, `name`, `price`, `quantity`, `reserved_count`, `sold_count`) — `UNIQUE(schedule_id, name)`
- **BOOKINGS** (`id` PK, `user_id` FK, `status`, `total_amount`, `booking_ref` UK, `created_at`, `checked_in_at`)
- **BOOKING_ITEMS** (`id` PK, `booking_id` FK, `event_seat_id` FK, `ticket_type_id` FK, `schedule_id` FK, `quantity`, `price_paid`)
- **PAYMENTS** (`id` PK, `booking_id` FK, `amount`, `status`, `method`, `attempted_at`)

### 3.2 Mermaid ER Diagram
```mermaid
erDiagram
    USERS ||--o{ EVENTS : organizes
    USERS ||--o{ VENUES : owns
    USERS ||--o{ BOOKINGS : places
    EVENT_CATEGORIES ||--o{ EVENTS : categorizes
    VENUES ||--o{ EVENTS : hosts
    VENUES ||--o{ VENUE_SECTIONS : contains
    VENUE_SECTIONS ||--o{ SEATS : defines
    EVENTS ||--o{ EVENT_SCHEDULES : schedules
    EVENT_SCHEDULES ||--o{ EVENT_SEATS : offers
    SEATS ||--o{ EVENT_SEATS : mapped_to
    EVENT_SCHEDULES ||--o{ EVENT_TICKET_TYPES : offers_tiers
    BOOKINGS ||--|{ BOOKING_ITEMS : contains
    EVENT_SEATS ||--o{ BOOKING_ITEMS : reserved_as
    EVENT_TICKET_TYPES ||--o{ BOOKING_ITEMS : booked_as
    EVENT_SCHEDULES ||--o{ BOOKING_ITEMS : for_schedule
    BOOKINGS ||--o{ PAYMENTS : attempts
```

---

## 4. Relational Schema & All 16 Relations

### 4.1 Relational Mapping (12 Tables + 4 Custom `ENUM` Types)
- **Custom `ENUM` Types:**
  - `user_role`: `'user' | 'organizer' | 'venue_owner' | 'admin'`
  - `seat_status`: `'AVAILABLE' | 'HELD' | 'BOOKED'`
  - `booking_status`: `'PENDING' | 'CONFIRMED' | 'FAILED' | 'CANCELLED'`
  - `payment_status`: `'PENDING' | 'SUCCESS' | 'FAILED' | 'REFUNDED'`

### 4.2 Complete Relations Table (Cardinality, Keys, Referential Actions)

| # | Parent Relation | Child Relation | Foreign Key Mapping | Cardinality | `ON DELETE` Rule | Purpose |
|---|---|---|---|---|---|---|
| 1 | `users` | `events` | `events.organizer_id -> users.id` | `1 : N` | `RESTRICT` | Identifies event creator; prevents deleting organizers with events. |
| 2 | `users` | `venues` | `venues.owner_user_id -> users.id` | `1 : N` | `SET NULL` | Tracks venue ownership; preserves venues/history if owner deleted. |
| 3 | `users` | `bookings` | `bookings.user_id -> users.id` | `1 : N` | `RESTRICT` | Binds each order to a customer; protects financial audit trail. |
| 4 | `event_categories` | `events` | `events.category_id -> event_categories.id` | `1 : N` | `RESTRICT` | Lookup table avoiding category text duplication. |
| 5 | `venues` | `venue_sections` | `venue_sections.venue_id -> venues.id` | `1 : N` | `CASCADE` | Splits a venue into `assigned` or `general` zones. |
| 6 | `venues` | `events` | `events.venue_id -> venues.id` | `1 : N` | `RESTRICT` | Links an event to its physical location & city. |
| 7 | `venue_sections` | `seats` | `seats.section_id -> venue_sections.id` | `1 : N` | `CASCADE` | Stores physical chairs; `UNIQUE(section_id, seat_number)`. |
| 8 | `events` | `event_schedules` | `event_schedules.event_id -> events.id` | `1 : N` | `CASCADE` | Supports multiple showtimes (`start_time`, `end_time`, `base_price`). |
| 9 | `event_schedules` | `event_seats` | `event_seats.schedule_id -> event_schedules.id` | `1 : N` | `CASCADE` | Per-showtime seat inventory (`AVAILABLE`, `HELD`, `BOOKED`). |
| 10 | `seats` | `event_seats` | `event_seats.seat_id -> seats.id` | `1 : N` | `CASCADE` | Resolves `M:N` between `event_schedules` and `seats` (`UNIQUE(schedule_id, seat_id)`). |
| 11 | `event_schedules` | `event_ticket_types` | `event_ticket_types.schedule_id -> event_schedules.id` | `1 : N` | `CASCADE` | General-admission tiers with `CHECK(reserved_count + sold_count <= quantity)`. |
| 12 | `bookings` | `booking_items` | `booking_items.booking_id -> bookings.id` | `1 : N` | `CASCADE` | Master-Detail order header to itemized lines. |
| 13 | `event_seats` | `booking_items` | `booking_items.event_seat_id -> event_seats.id` | `1 : N` | `RESTRICT` | References an assigned seat (`quantity = 1`). |
| 14 | `event_ticket_types` | `booking_items` | `booking_items.ticket_type_id -> event_ticket_types.id` | `1 : N` | `RESTRICT` | References a GA tier (`quantity > 0`) via XOR `CHECK` constraint. |
| 15 | `event_schedules` | `booking_items` | `booking_items.schedule_id -> event_schedules.id` | `1 : N` | `RESTRICT` | Ensures all items in a booking belong to one schedule & speeds revenue SQL. |
| 16 | `bookings` | `payments` | `payments.booking_id -> bookings.id` | `1 : N` | `CASCADE` | Tracks every payment attempt (`amount`, `status`, `method`, `attempted_at`). |

---

## 5. Normalization (1NF $\rightarrow$ BCNF) & Controlled Denormalization

1. **First Normal Form (1NF — Atomic Domains, No Repeating Groups):**
   - *Resolved:* A booking never stores a comma-separated list of seats (e.g., `"A1, A2"`). Each physical chair is an atomic tuple in `seats`, each booked item is an atomic tuple in `booking_items`, and event categories are single foreign keys (`category_id`), not arrays.
2. **Second Normal Form (2NF — No Partial Dependencies):**
   - *Resolved:* Every table uses a single-column surrogate primary key (`id SERIAL PRIMARY KEY`). Natural composite candidate keys—`(section_id, seat_number)` in `seats` and `(schedule_id, seat_id)` in `event_seats`—are enforced via `UNIQUE` constraints. Static seat attributes (`seat_number`) reside in `seats`, while schedule-dependent attributes (`status`, `price`) reside in `event_seats`.
3. **Third Normal Form (3NF — No Transitive Dependencies):**
   - *Resolved:*
     - `event_id -> category_id -> category_name` decomposed into `event_categories`.
     - `event_id -> venue_id -> (address, city, capacity)` decomposed into `venues`.
     - **Physical Seat vs. Showtime Inventory:** `seats` (physical chair) is separated from `event_seats` (showtime availability & price), allowing one chair to be `BOOKED` for Friday 6 PM and `AVAILABLE` for Saturday 9 PM.
     - `bookings` (order header) is separated from `booking_items` (line items) and `payments` (payment attempts).
4. **Boyce-Codd Normal Form (BCNF — Every Determinant is a Superkey):**
   - *Resolved:* Across all 12 tables, every non-trivial functional dependency $X \rightarrow Y$ has either the table's surrogate primary key `id` or an enforced `UNIQUE` candidate key (`users.email`, `bookings.booking_ref`, `(section_id, seat_number)`, `(schedule_id, seat_id)`, `(schedule_id, name)`) as its determinant $X$.
5. **Controlled Denormalization:**
   - `event_ticket_types` stores `reserved_count` and `sold_count` for $O(1)$ atomic updates instead of scanning `booking_items` with `COUNT(*)`, protected by:
     `CHECK (reserved_count >= 0 AND sold_count >= 0 AND reserved_count + sold_count <= quantity)`.

---

## 6. Core DBMS Concepts Implemented

1. **ACID Transactions:** `create_booking`, `process_payment`, `cancel_booking`, and `check_in_booking` execute inside explicit PostgreSQL transactions (`db.commit()` / `db.rollback()`), guaranteeing all-or-nothing atomicity.
2. **Concurrency Control & Deadlock Prevention:**
   - **Deterministic Lock Ordering:** Requested `event_seat_ids` and `ticket_type_ids` are sorted in ascending order before acquiring locks to prevent circular-wait deadlocks.
   - **Pessimistic Row-Level Locking:** `SELECT ... FOR UPDATE OF event_seats` and `SELECT ... FOR UPDATE` on `bookings` serialize concurrent writes.
   - **Atomic Conditional Updates:** `UPDATE event_seats SET status = 'HELD' WHERE id IN (...) AND status = 'AVAILABLE' RETURNING id` prevents lost updates and double-bookings (`HTTP 409 Conflict` on mismatch).
3. **B-Tree Indexing (`003_production_indexes.sql`):** Composite indexes on `events(is_active, category_id)`, `event_schedules(event_id, start_time)`, `event_seats(schedule_id, status)`, `bookings(user_id, created_at DESC)`, and `booking_items(booking_id)`.
4. **Polymorphic XOR Check Constraint:** `booking_items` enforces `(event_seat_id IS NOT NULL AND ticket_type_id IS NULL AND quantity = 1) OR (event_seat_id IS NULL AND ticket_type_id IS NOT NULL AND quantity > 0)`.
5. **Temporal Integrity & Hold Expiry:** Uses UTC `TIMESTAMPTZ`, blocks bookings on closed/started schedules (`start_time <= NOW()`), and runs a background `asyncio` hold-expiry worker to release abandoned `PENDING` holds.
6. **Polyglot Persistence (PostgreSQL + MongoDB Atlas):** MongoDB stores schema-less `event_metadata`, `event_reviews` (with NLP sentiment), `activity_logs`, and `chat_logs` (with non-blocking 3s fail-fast timeout).

---

## 7. Outcomes
1. Successfully designed and deployed a **12-table BCNF-compliant PostgreSQL schema** paired with **4 MongoDB collections** (`event_metadata`, `activity_logs`, `chat_logs`, `event_reviews`).
2. Eliminated double-booking race conditions under concurrent load: multi-threaded PostgreSQL tests verify that two simultaneous requests for the same seat or the last general-admission ticket consistently yield **exactly one `201 Created` and one `409 Conflict`**.
3. Verified **37 automated tests** (`test_api.py` + `test_postgres_concurrency.py`) covering ACID rollbacks, `FOR UPDATE` locking, hold expiration, cancellation rules, real-time `AVAILABLE` / `EVENT_CLOSED` transitions, organizer gate check-in, and AI/NLP database grounding.
4. Achieved a production-ready, containerized architecture (`Dockerfile`, `docker-compose.yml`, GitHub Actions CI) demonstrating practical mastery of relational database design, normalization, indexing, concurrency control, and polyglot persistence.
