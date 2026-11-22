# Multi-Event Booking & Reservation Platform
## Final Technical Report & Database Management Systems (DBMS) Documentation

---

# Table of Contents
1. [Exact Demarcation: Where PostgreSQL and MongoDB Atlas Are Used](#1-exact-demarcation-where-postgresql-and-mongodb-atlas-are-used)
   - [1.1 Where PostgreSQL is Used (Database, Tables, Workflows, APIs)](#11-where-postgresql-is-used)
   - [1.2 Where MongoDB Atlas is Used (Collections, Fields, Endpoints, Logging)](#12-where-mongodb-atlas-is-used)
   - [1.3 Cross-Database Integration Architecture](#13-cross-database-integration-architecture)
2. [Exhaustive Relational Architecture & Relations Breakdown](#2-exhaustive-relational-architecture--relations-breakdown)
   - [2.1 Relational Schema Tables & Attributes](#21-relational-schema-tables--attributes)
   - [2.2 In-Depth Breakdown of Every Single Relation (16 Relations)](#22-in-depth-breakdown-of-every-single-relation)
3. [Normalization: Where and How Each Normal Form is Resolved](#3-normalization-where-and-how-each-normal-form-is-resolved)
   - [3.1 Where and How 1NF is Resolved](#31-where-and-how-1nf-is-resolved)
   - [3.2 Where and How 2NF is Resolved](#32-where-and-how-2nf-is-resolved)
   - [3.3 Where and How 3NF is Resolved](#33-where-and-how-3nf-is-resolved)
   - [3.4 Where and How BCNF is Resolved](#34-where-and-how-bcnf-is-resolved)
   - [3.5 Deliberate Denormalization & Integrity Guardrails](#35-deliberate-denormalization--integrity-guardrails)
4. [Concurrency Control & Transaction Safety Mechanics](#4-concurrency-control--transaction-safety-mechanics)
   - [4.1 Assigned Seat Atomic Conditional Locking](#41-assigned-seat-atomic-conditional-locking)
   - [4.2 General Admission Tier Capacity Concurrency](#42-general-admission-tier-capacity-concurrency)
   - [4.3 Pessimistic Row Locking (`SELECT ... FOR UPDATE`)](#43-pessimistic-row-locking-select--for-update)
   - [4.4 Auto-Expiry & Background Inventory Cleanup](#44-auto-expiry--background-inventory-cleanup)
5. [Data Flow Diagrams (DFD)](#5-data-flow-diagrams-dfd)
   - [5.1 DFD Level 0 (Context Diagram)](#51-dfd-level-0-context-diagram)
   - [5.2 DFD Level 1 (System Subsystems Breakdown)](#52-dfd-level-1-system-subsystems-breakdown)
   - [5.3 DFD Level 2 (Reservation & Checkout Engine Deep Dive)](#53-dfd-level-2-reservation--checkout-engine-deep-dive)
6. [SQL Evidence Queries & Operational Scripts](#6-sql-evidence-queries--operational-scripts)

---

# 1. Exact Demarcation: Where PostgreSQL and MongoDB Atlas Are Used

The system implements a strict **Polyglot Persistence Architecture**. Below is the exact mapping of where each database engine is deployed, which files interact with it, and which application workflows it governs.

---

## 1.1 Where PostgreSQL is Used

PostgreSQL acts as the **primary transactional engine and authoritative source of truth**. Every financial transaction, seat reservation, security credential, and structural entity is stored in PostgreSQL.

### Specific Workflows, Tables, and Files:
1. **User Authentication & Identity (`users` table):**
   - *File:* `backend/app/api/routes/auth.py`, `backend/app/models/models.py`
   - *Where:* Registration (`POST /api/auth/register`), Login (`POST /api/auth/login`), Profile retrieval (`GET /api/auth/me`).
   - *What it handles:* User roles (`user`, `organizer`, `venue_owner`, `admin`), Bcrypt password hashes, and active status.
2. **Venue Physical Hierarchy (`venues`, `venue_sections`, `seats` tables):**
   - *File:* `backend/app/api/routes/events.py`
   - *Where:* Venue setup (`POST /api/venues`), layout inspection (`GET /api/venues/{venue_id}`).
   - *What it handles:* Physical seat layout. When a venue owner configures a venue with 50 seats in Section "Orchestra", PostgreSQL inserts 1 row in `venues`, 1 row in `venue_sections`, and 50 discrete rows in `seats`.
3. **Event Catalog & Showtimes (`events`, `event_categories`, `event_schedules` tables):**
   - *File:* `backend/app/api/routes/events.py`
   - *Where:* Event browsing (`GET /api/events`), Event creation (`POST /api/events`), Showtime creation (`POST /api/events/{event_id}/schedules`).
   - *What it handles:* Linking organizers, categories, venues, and specific start/end timestamps.
4. **Showtime Inventory (`event_seats`, `event_ticket_types` tables):**
   - *File:* `backend/app/api/routes/events.py`, `backend/app/api/routes/bookings.py`
   - *Where:* Schedule generation (`POST /api/events/{event_id}/schedules`), seat map inspection (`GET /api/schedules/{schedule_id}/seats`).
   - *What it handles:* Replicating physical seats into schedule-specific inventory instances (`event_seats`) with status (`AVAILABLE`, `HELD`, `BOOKED`) and price. For general admission, it tracks `quantity`, `reserved_count`, and `sold_count` in `event_ticket_types`.
5. **Reservation & Checkout Transactions (`bookings`, `booking_items`, `payments` tables):**
   - *File:* `backend/app/api/routes/bookings.py`
   - *Where:* Booking creation (`POST /api/bookings`), checkout confirmation (`POST /api/bookings/{booking_id}/pay`), booking cancellation (`POST /api/bookings/{booking_id}/cancel`), booking cleanup (`cleanup_expired_bookings`).
   - *What it handles:* Atomic seat status transition from `AVAILABLE` to `HELD` or `BOOKED`, creation of line items in `booking_items` with prices paid, generating unique `booking_ref` strings, and recording payment records.

---

## 1.2 Where MongoDB Atlas is Used

MongoDB Atlas is deployed strictly for **non-relational, flexible document storage** and **high-speed, append-only operational telemetry**. It never participates in ACID reservation locks.

### Specific Collections, Fields, and Files:
1. **`event_metadata` Collection:**
   - *File:* `backend/app/db/mongodb.py`, `backend/app/api/routes/events.py`
   - *Where:* `GET /api/events/{event_id}/metadata`, `PUT /api/organizer/events/{event_id}/metadata`.
   - *Document Schema:*
     ```json
     {
       "_id": ObjectId("6719b0f4e1234567890abcd1"),
       "event_id": 1,
       "artist_lineup": ["Coldplay", "Radiohead"],
       "doors_open": "18:00",
       "age_limit": 18,
       "dress_code": "Casual",
       "tags": ["rock", "live", "festival"],
       "faq": [
         {"q": "Are cameras permitted?", "a": "Professional equipment is banned."}
       ],
       "social_links": {
         "website": "https://musicfest.example.com",
         "instagram": "https://instagram.com/musicfest"
       },
       "custom_notes": "Rain or shine outdoor venue. Bring raincoats.",
       "updated_at": ISODate("2026-11-20T11:49:00Z")
     }
     ```
   - *What it handles:* Storing unstructured, category-specific attributes that vary between concerts, movies, conferences, and sports. Storing this in PostgreSQL would require wide, sparse tables with dozens of `NULL` columns or the slow EAV anti-pattern.
2. **`activity_logs` Collection:**
   - *File:* `backend/app/db/mongodb.py`, called from `backend/app/api/routes/bookings.py`
   - *Where:* Triggered by `log_activity(action, user_id, booking_id)` inside:
     - Booking created: `log_activity("booking_created", current_user.id, booking.id)`
     - Payment success: `log_activity("payment_succeeded", current_user.id, booking.id)`
     - Payment failure: `log_activity("payment_failed", current_user.id, booking.id)`
     - Booking cancellation: `log_activity("booking_cancelled", current_user.id, booking.id)`
     - Booking expiration: `log_activity("booking_expired", user_id, booking_id)`
   - *Document Schema:*
     ```json
     {
       "_id": ObjectId("6719b13ae1234567890abcd2"),
       "action": "booking_created",
       "user_id": 14,
       "booking_id": 88,
       "created_at": ISODate("2026-11-22T05:15:20.123Z")
     }
     ```
   - *What it handles:* High-throughput audit trails. Because these events are append-only, writing them to MongoDB offloads heavy write-I/O from PostgreSQL's transactional write-ahead logs (WAL).

---

## 1.3 Cross-Database Integration Architecture

The integration between PostgreSQL and MongoDB is **loosely coupled via integer keys**:
- MongoDB documents reference PostgreSQL via the indexed integer field `"event_id": <int>`, `"user_id": <int>`, or `"booking_id": <int>`.
- **Fault-Isolation Rule:** If MongoDB Atlas goes down or network latency spikes, the PostgreSQL transaction proceeds without failure. `log_activity()` wraps MongoDB writes in a `try...except PyMongoError` block:
  ```python
  try:
      get_activity_logs_collection().insert_one({...})
  except PyMongoError:
      logger.exception("Could not persist MongoDB activity event")
  ```
- **Connection Guard:** The PyMongo client specifies `serverSelectionTimeoutMS=3000` so that API endpoints fail fast within 3 seconds instead of hanging the HTTP worker for 30 seconds if Atlas is unreachable.

---

# 2. Exhaustive Relational Architecture & Relations Breakdown

## 2.1 Relational Schema Tables & Attributes

```
[users] 1 -- * [events] (as organizer)
[users] 1 -- * [venues] (as owner)
[users] 1 -- * [bookings] (as customer)
[event_categories] 1 -- * [events]
[venues] 1 -- * [venue_sections]
[venues] 1 -- * [events]
[venue_sections] 1 -- * [seats]
[events] 1 -- * [event_schedules]
[event_schedules] 1 -- * [event_seats]
[seats] 1 -- * [event_seats]
[event_schedules] 1 -- * [event_ticket_types]
[bookings] 1 -- * [booking_items]
[event_seats] 1 -- * [booking_items]
[event_ticket_types] 1 -- * [booking_items]
[event_schedules] 1 -- * [booking_items]
[bookings] 1 -- * [payments]
```

---

## 2.2 In-Depth Breakdown of Every Single Relation (16 Relations)

Below is the complete analysis of all sixteen individual relationships in the schema:

### 1. `users` (Organizer) $\rightarrow$ `events`
- **Tables Involved:** `users` (Parent) and `events` (Child)
- **Keys:** `users.id` (PK) $\leftrightarrow$ `events.organizer_id` (FK)
- **Cardinality:** `1 : N` (One organizer can create many events; each event is owned by exactly one organizer user).
- **Referential Action:** Implicit `RESTRICT` / No Action. An organizer user cannot be deleted from `users` if they still own active events in the catalog.
- **Application Mechanics:**
  - When an organizer creates an event via `POST /api/events`, the server checks `current_user.role in ('organizer', 'admin')` and automatically assigns `events.organizer_id = current_user.id`.
  - When organizers view their dashboard, the query runs `SELECT * FROM events WHERE organizer_id = :user_id`.

### 2. `users` (Venue Owner) $\rightarrow$ `venues`
- **Tables Involved:** `users` (Parent) and `venues` (Child)
- **Keys:** `users.id` (PK) $\leftrightarrow$ `venues.owner_user_id` (FK)
- **Cardinality:** `1 : N` (One venue owner can own multiple venues; each venue is owned by at most one user).
- **Referential Action:** `ON DELETE SET NULL`. If a venue owner account is deleted, the physical venue remains in the system with `owner_user_id = NULL` to preserve historical events, seating charts, and audit records.
- **Application Mechanics:**
  - Enforced in `POST /api/venues`: only users with `role = 'venue_owner'` or `'admin'` can register a venue.
  - When editing a venue or updating metadata, the backend verifies `venue.owner_user_id == current_user.id`, returning `HTTP 403 Forbidden` if another user tries to modify it.

### 3. `users` (Customer) $\rightarrow$ `bookings`
- **Tables Involved:** `users` (Parent) and `bookings` (Child)
- **Keys:** `users.id` (PK) $\leftrightarrow$ `bookings.user_id` (FK)
- **Cardinality:** `1 : N` (One customer can place multiple bookings; each booking belongs to one customer).
- **Referential Action:** `RESTRICT`. A user with existing bookings cannot be deleted from the database, protecting financial audit compliance.
- **Application Mechanics:**
  - When a customer checks out via `POST /api/bookings`, the JWT token extracts `current_user.id`, binding the booking to their account.
  - On `GET /api/bookings`, the query executes `SELECT * FROM bookings WHERE user_id = :user_id ORDER BY created_at DESC`.

### 4. `event_categories` $\rightarrow$ `events`
- **Tables Involved:** `event_categories` (Parent) and `events` (Child)
- **Keys:** `event_categories.id` (PK) $\leftrightarrow$ `events.category_id` (FK)
- **Cardinality:** `1 : N` (One category contains many events; each event belongs to one primary category).
- **Referential Action:** `RESTRICT`. A category (e.g., "Concerts") cannot be deleted if there are events referencing it.
- **Application Mechanics:**
  - Prevents category spelling typos ("Concert", "concert", "Live Concert") by normalizing categories into a lookup table.
  - Powers category filtering on the homepage: `SELECT * FROM events WHERE category_id = :category_id`.

### 5. `venues` $\rightarrow$ `venue_sections`
- **Tables Involved:** `venues` (Parent) and `venue_sections` (Child)
- **Keys:** `venues.id` (PK) $\leftrightarrow$ `venue_sections.venue_id` (FK)
- **Cardinality:** `1 : N` (One venue has multiple sections; each section belongs to one venue).
- **Referential Action:** `ON DELETE CASCADE`. If a venue is deleted, all its structural sections are deleted automatically.
- **Application Mechanics:**
  - Allows venues to have diverse zones (e.g., "VIP Box", "Balcony", "General Standing Lawn").
  - Each section defines its own `inventory_mode` (`assigned` or `general`) and capacity (`total_seats`).

### 6. `venues` $\rightarrow$ `events`
- **Tables Involved:** `venues` (Parent) and `events` (Child)
- **Keys:** `venues.id` (PK) $\leftrightarrow$ `events.venue_id` (FK)
- **Cardinality:** `1 : N` (One venue can host multiple events across the year; each event is hosted at one venue).
- **Referential Action:** `RESTRICT`. A venue cannot be deleted if it is linked to scheduled events.
- **Application Mechanics:**
  - When an event is created, `venue_id` is validated to ensure the venue exists.
  - Enables city-based searching: `SELECT e.* FROM events e JOIN venues v ON v.id = e.venue_id WHERE v.city ILIKE :city`.

### 7. `venue_sections` $\rightarrow$ `seats`
- **Tables Involved:** `venue_sections` (Parent) and `seats` (Child)
- **Keys:** `venue_sections.id` (PK) $\leftrightarrow$ `seats.section_id` (FK)
- **Cardinality:** `1 : N` (One section contains many physical seats; each seat is fixed in one section).
- **Referential Action:** `ON DELETE CASCADE`. If a section is removed from a venue layout, all its physical seats are purged.
- **Constraint:** `UNIQUE (section_id, seat_number)` guarantees that within the same section, no two seats have the same number (e.g., only one "A-1" in Balcony).
- **Application Mechanics:**
  - When a venue owner defines a section with 100 seats, the system generates seats labeled "A-1" through "J-10" and bulk-inserts them into `seats`.

### 8. `events` $\rightarrow$ `event_schedules`
- **Tables Involved:** `events` (Parent) and `event_schedules` (Child)
- **Keys:** `events.id` (PK) $\leftrightarrow$ `event_schedules.event_id` (FK)
- **Cardinality:** `1 : N` (One event has multiple showtime schedules; each schedule is a time slot for one event).
- **Referential Action:** `ON DELETE CASCADE`. Deleting an event purges all associated showtimes.
- **Application Mechanics:**
  - Enables recurring events (e.g., a movie running at 2:00 PM, 6:00 PM, and 9:30 PM).
  - Each schedule record holds its own `start_time`, `end_time`, and `base_price`.

### 9. `event_schedules` $\rightarrow$ `event_seats`
- **Tables Involved:** `event_schedules` (Parent) and `event_seats` (Child)
- **Keys:** `event_schedules.id` (PK) $\leftrightarrow$ `event_seats.schedule_id` (FK)
- **Cardinality:** `1 : N` (One showtime schedule contains many inventory seat entries; each inventory seat entry belongs to one showtime).
- **Referential Action:** `ON DELETE CASCADE`. Deleting a schedule cleans up all its inventory rows.
- **Application Mechanics:**
  - When an organizer creates a schedule for an event in an assigned-seating venue, the system runs an `INSERT INTO event_seats (schedule_id, seat_id, price, status)` for every physical seat in that venue.
  - Represents the live bookable inventory for that specific performance.

### 10. `seats` $\rightarrow$ `event_seats`
- **Tables Involved:** `seats` (Parent) and `event_seats` (Child)
- **Keys:** `seats.id` (PK) $\leftrightarrow$ `event_seats.seat_id` (FK)
- **Cardinality:** `1 : N` (One physical chair is mapped to many showtimes across the year; each inventory row represents one physical chair at one showtime).
- **Referential Action:** `ON DELETE CASCADE`. Deleting a physical chair removes its future inventory instances.
- **Constraint:** `UNIQUE (schedule_id, seat_id)` prevents the database from ever creating duplicate inventory rows for the same physical seat in the same show.
- **Application Mechanics:**
  - Resolves the M:N relationship between `event_schedules` and `seats`.

### 11. `event_schedules` $\rightarrow$ `event_ticket_types`
- **Tables Involved:** `event_schedules` (Parent) and `event_ticket_types` (Child)
- **Keys:** `event_schedules.id` (PK) $\leftrightarrow$ `event_ticket_types.schedule_id` (FK)
- **Cardinality:** `1 : N` (One showtime can offer multiple general admission tiers; each tier belongs to one showtime).
- **Referential Action:** `ON DELETE CASCADE`.
- **Constraint:** `UNIQUE (schedule_id, name)` ensures tier names (e.g., "Early Bird", "VIP Pass") are unique within a showtime.
- **Application Mechanics:**
  - Used for non-assigned seating events (festivals, conferences).
  - Enforces `CHECK (reserved_count + sold_count <= quantity)`.

### 12. `bookings` $\rightarrow$ `booking_items`
- **Tables Involved:** `bookings` (Parent) and `booking_items` (Child)
- **Keys:** `bookings.id` (PK) $\leftrightarrow$ `booking_items.booking_id` (FK)
- **Cardinality:** `1 : N` (One booking contains 1 to 10 line items; each line item belongs to one booking order).
- **Referential Action:** `ON DELETE CASCADE`. If a booking is deleted, its individual line items are deleted.
- **Application Mechanics:**
  - Implements the Master-Detail pattern. When a user books 3 seats, 1 record is created in `bookings` ($total\_amount = \$300$), and 3 distinct rows are created in `booking_items` ($price\_paid = \$100$ each).

### 13. `event_seats` $\rightarrow$ `booking_items`
- **Tables Involved:** `event_seats` (Parent) and `booking_items` (Child)
- **Keys:** `event_seats.id` (PK) $\leftrightarrow$ `booking_items.event_seat_id` (FK)
- **Cardinality:** `1 : N` (One inventory seat can appear in historical booking line items; each assigned booking item references one seat).
- **Referential Action:** `RESTRICT` / Default. An inventory seat with booking records cannot be deleted.
- **Constraint:** In `booking_items`, `CHECK ((event_seat_id IS NOT NULL AND ticket_type_id IS NULL AND quantity = 1) OR ...)` guarantees that if `event_seat_id` is set, `quantity` is strictly 1.

### 14. `event_ticket_types` $\rightarrow$ `booking_items`
- **Tables Involved:** `event_ticket_types` (Parent) and `booking_items` (Child)
- **Keys:** `event_ticket_types.id` (PK) $\leftrightarrow$ `booking_items.ticket_type_id` (FK)
- **Cardinality:** `1 : N` (One ticket tier can be booked by multiple orders; each GA line item references one ticket tier).
- **Referential Action:** `RESTRICT`. Prevents deleting a ticket tier while orders exist for it.
- **Application Mechanics:**
  - Handles general admission orders where `quantity >= 1`.

### 15. `event_schedules` $\rightarrow$ `booking_items`
- **Tables Involved:** `event_schedules` (Parent) and `booking_items` (Child)
- **Keys:** `event_schedules.id` (PK) $\leftrightarrow$ `booking_items.schedule_id` (FK)
- **Cardinality:** `1 : N` (One showtime has many booking line items; each line item references its showtime).
- **Referential Action:** `RESTRICT`.
- **Application Mechanics:**
  - Enables direct joins between schedules and line items for sales reports without needing to join through `event_seats`.
  - The application validates that all items in a single booking belong to the exact same `schedule_id`.

### 16. `bookings` $\rightarrow$ `payments`
- **Tables Involved:** `bookings` (Parent) and `payments` (Child)
- **Keys:** `bookings.id` (PK) $\leftrightarrow$ `payments.booking_id` (FK)
- **Cardinality:** `1 : N` (One booking can have multiple payment attempts; each payment attempt belongs to one booking).
- **Referential Action:** `ON DELETE CASCADE`.
- **Application Mechanics:**
  - When payment is attempted (`POST /api/bookings/{id}/pay`), a row is inserted in `payments` with `amount`, `status` (`SUCCESS` or `FAILED`), and `method`.
  - If a user fails payment twice and succeeds on the third attempt, `payments` retains all 3 historical records for accounting audits, while `bookings.status` moves to `CONFIRMED`.

---

# 3. Normalization: Where and How Each Normal Form is Resolved

This section details **specifically where each Normal Form was violated in an unnormalized baseline design** and **how the schema resolves that violation**.

---

## 3.1 Where and How 1NF is Resolved

### The Flaw in an Unnormalized Design:
In a naive spreadsheet or flat relational design, developers frequently store multi-valued attributes:
1. Storing booked seats as a comma-separated string inside the booking table: `bookings(id, user_name, seat_numbers)`, where `seat_numbers = 'A1, A2, A3'`.
2. Storing category tags as an array or comma-separated string in events: `events(id, title, categories)`, where `categories = 'Concert, Live Music, Rock'`.

### Why This Fails:
- Values are non-atomic.
- Querying whether seat "A2" is already booked requires string operations (`LIKE '%A2%'`), which cannot use B-Tree indexes, causes full table scans, and produces false positive matches (e.g., matching "AA2" or "A20").
- Foreign key constraints cannot be applied to individual elements inside a delimited string.

### Where and How Our Schema Resolves 1NF:
1. **Atomic Seats:** Every single physical chair is an independent, atomic tuple in the `seats` table:
   ```sql
   INSERT INTO seats (section_id, seat_number) VALUES (1, 'A1'), (1, 'A2'), (1, 'A3');
   ```
2. **Atomic Booking Line Items:** Rather than a string list in `bookings`, every seat reserved creates an atomic line item in `booking_items`:
   ```sql
   -- User books A1 and A2 -> exactly two atomic rows in booking_items
   INSERT INTO booking_items (booking_id, event_seat_id, quantity, price_paid) VALUES (10, 101, 1, 50.00);
   INSERT INTO booking_items (booking_id, event_seat_id, quantity, price_paid) VALUES (10, 102, 1, 50.00);
   ```
3. **Atomic Category Linkage:** Each event row in `events` links to a single atomic foreign key `category_id REFERENCES event_categories(id)`.

---

## 3.2 Where and How 2NF is Resolved

### The Flaw in an Unnormalized Design:
2NF applies to tables with composite candidate keys. A violation occurs when a non-key attribute depends on **only a subset** of the composite key (Partial Dependency).

Consider a naive schedule inventory table using a natural composite primary key:
`inventory(schedule_id, seat_id, seat_number, section_name, venue_name, seat_price, seat_status)`
- Composite Candidate Key: `(schedule_id, seat_id)`
- `seat_price` and `seat_status` depend on the *entire* key: a price and availability are specific to *both* that showtime and that seat.
- However, `seat_number` and `section_name` depend **only on `seat_id`**, completely independent of `schedule_id`.

### Why This Fails:
- If a venue has 500 seats and hosts 100 shows, the string `seat_number = 'A1'` and `section_name = 'Balcony'` are repeated 100 times redundantly.
- If a section is renamed, 50,000 rows must be updated.

### Where and How Our Schema Resolves 2NF:
We decomposed the partial dependencies across three distinct entities:
1. **Surrogate Keys:** Every table is given an atomic surrogate primary key (`id SERIAL PRIMARY KEY`).
2. **Decomposition into Physical Structure vs. Showtime Inventory:**
   - Physical attributes (`seat_number`) are moved into `seats(id, section_id, seat_number)`. They depend exclusively on `seats.id`.
   - Section attributes (`name`, `total_seats`) are moved into `venue_sections(id, venue_id, name)`.
   - The associative table `event_seats(id, schedule_id, seat_id, status, price)` holds only attributes that depend on *both* the schedule and the seat.
3. Natural multi-column uniqueness is maintained without partial dependency:
   ```sql
   ALTER TABLE seats ADD CONSTRAINT uq_seat UNIQUE (section_id, seat_number);
   ALTER TABLE event_seats ADD CONSTRAINT uq_event_seat UNIQUE (schedule_id, seat_id);
   ```

---

## 3.3 Where and How 3NF is Resolved

### The Flaw in an Unnormalized Design:
3NF requires eliminating **Transitive Dependencies** ($A \rightarrow B$ and $B \rightarrow C$, therefore non-key attribute $C$ is transitively dependent on primary key $A$).

In a naive design, developers frequently store descriptive parent attributes in child tables for convenience:
1. In `events(id, title, category_id, category_name)`: `id -> category_id` and `category_id -> category_name`.
2. In `events(id, title, venue_id, venue_address, venue_city, venue_capacity)`: `id -> venue_id` and `venue_id -> (address, city, capacity)`.
3. In `seats(id, seat_number, status, price)`: Trying to store showtime price and availability directly on the physical chair.

### Why This Fails:
- **Update Anomaly:** If a venue's capacity or city changes, every single event ever held at that venue must be modified.
- **Insertion Anomaly:** You cannot create a category or record a venue address without scheduling an event.
- **Deletion Anomaly:** If you delete all events at a venue, the venue's address and seating chart are erased.
- **Physical Collision:** Storing `status` on `seats` means a chair cannot be `'BOOKED'` on Friday night and `'AVAILABLE'` on Saturday afternoon.

### Where and How Our Schema Resolves 3NF:
Every transitive dependency was eliminated by decomposing into dedicated relations:
1. **Category Normalization:** `event_categories(id, name, description)` stores category descriptions. `events` retains only the foreign key `category_id`.
2. **Venue Normalization:** `venues(id, name, address, city, capacity, venue_type, owner_user_id)` stores physical venue properties. `events` stores only `venue_id`.
3. **Physical Seat vs. Schedule Inventory Separation:**
   - `seats(id, section_id, seat_number)` stores physical chairs.
   - `event_seats(id, schedule_id, seat_id, status, price)` stores schedule-specific inventory.
   - Physical chair existence is completely decoupled from event scheduling.
4. **Order Header vs. Order Detail:**
   - `bookings(id, user_id, status, total_amount, booking_ref, created_at)` stores order-level metadata.
   - `booking_items(id, booking_id, event_seat_id, ticket_type_id, schedule_id, quantity, price_paid)` stores itemized lines.
5. **Payment Audit Separation:**
   - Rather than storing `payment_method` and `payment_status` directly inside `bookings`, all payment attempts are stored in `payments(id, booking_id, amount, status, method, attempted_at)`.

---

## 3.4 Where and How BCNF is Resolved

### Principle:
A relation is in Boyce-Codd Normal Form (BCNF) if for every non-trivial functional dependency $X \rightarrow Y$, $X$ is a **superkey**.

### Verification in Our Schema:
In every table in the database, the determinants (left side of functional dependencies) are either the surrogate primary key (`id`) or an enforced unique candidate key:
- In `users`: `id` is PK; `email` is UK. All attributes depend strictly on `id` or `email`.
- In `seats`: `id` is PK; `(section_id, seat_number)` is UK.
- In `event_seats`: `id` is PK; `(schedule_id, seat_id)` is UK.
- In `event_ticket_types`: `id` is PK; `(schedule_id, name)` is UK.
- In `bookings`: `id` is PK; `booking_ref` is UK.

Because every determinant is a superkey, the relational schema achieves **BCNF**.

---

## 3.5 Deliberate Denormalization & Integrity Guardrails

In pure relational theory, one could compute `sold_count` and `reserved_count` in `event_ticket_types` dynamically by running:
```sql
SELECT COUNT(*) FROM booking_items WHERE ticket_type_id = :tier_id;
```
### Why We Chose Controlled Denormalization:
During a high-concurrency ticket rush (e.g., concert tickets going on sale), executing an aggregate `COUNT(*)` across thousands of booking items locks tables and causes severe disk I/O bottlenecks.

### The Guardrail:
We maintain `reserved_count` and `sold_count` as denormalized counters directly on `event_ticket_types`, but protect them using an engine-level check constraint:
```sql
CHECK (reserved_count >= 0 AND sold_count >= 0 AND reserved_count + sold_count <= quantity)
```
This enables single-statement, constant-time $O(1)$ atomic updates while preventing overselling.

---

# 4. Concurrency Control & Transaction Safety Mechanics

The platform prevents duplicate bookings and maintains ACID guarantees through four specific mechanisms:

### 4.1 Assigned Seat Atomic Conditional Locking
When User 1 and User 2 select the same seat simultaneously:
```python
claimed_ids = db.execute(
    update(EventSeat)
    .where(
        EventSeat.id.in_(body.event_seat_ids),
        EventSeat.status == SeatStatus.available,  # Condition
    )
    .values(status=SeatStatus.held)
    .returning(EventSeat.id)
).scalars().all()

if len(claimed_ids) != len(body.event_seat_ids):
    db.rollback()
    raise HTTPException(status_code=409, detail="Seats already taken")
```
- PostgreSQL serializes execution using an exclusive row lock (`X-Lock`).
- The first transaction matches `status = 'AVAILABLE'`, updates it to `'HELD'`, and commits.
- The second transaction evaluates the row; because `status` is now `'HELD'`, the filter returns 0 rows.
- The backend verifies `len(claimed_ids) != len(requested)`, rolls back, and returns `HTTP 409 Conflict`.

### 4.2 General Admission Tier Capacity Concurrency
General admission capacity is reserved atomically using integer arithmetic in SQL:
```python
ticket_id = db.execute(
    update(EventTicketType)
    .where(
        EventTicketType.id == selection.ticket_type_id,
        EventTicketType.reserved_count + EventTicketType.sold_count + selection.quantity <= EventTicketType.quantity,
    )
    .values(reserved_count=EventTicketType.reserved_count + selection.quantity)
    .returning(EventTicketType.id)
).scalar_one_or_none()

if ticket_id is None:
    db.rollback()
    raise HTTPException(status_code=409, detail="Not enough tickets remain in a selected tier")
```

### 4.3 Pessimistic Row Locking (`SELECT ... FOR UPDATE`)
During payment confirmation and booking cancellations, the booking row is locked against concurrent mutations:
```python
booking = db.execute(
    select(Booking).where(Booking.id == booking_id).with_for_update()
).scalar_one_or_none()
```
This prevents race conditions where a customer cancels a booking at the exact millisecond a webhook confirms payment.

### 4.4 Auto-Expiry & Background Inventory Cleanup
- When a booking is placed without payment bypass, its seats are held in state `'HELD'`.
- A 10-minute hold window is enforced (`settings.BOOKING_HOLD_MINUTES = 10`).
- The background cleanup function `cleanup_expired_bookings(db)` identifies bookings created before `NOW() - 10 minutes` with status `'PENDING'`:
  1. Updates `bookings.status = 'FAILED'`.
  2. Updates all associated `event_seats.status = 'AVAILABLE'`.
  3. Decrements `event_ticket_types.reserved_count`.
  4. Commits the transaction and logs `"booking_expired"` to MongoDB.

---

# 5. Data Flow Diagrams (DFD)

The following Data Flow Diagrams illustrate how information enters, moves through, and is persisted across the system.

---

## 5.1 DFD Level 0 (Context Diagram)

The Context Diagram defines the system boundary, external human and system actors, and data stores.

```mermaid
flowchart TD
    Guest[Guest User]
    Customer[Authenticated Customer]
    Organizer[Event Organizer]
    VenueOwner[Venue Owner]
    Admin[Platform Admin]

    System((Multi-Event Booking Platform))

    PG[(PostgreSQL Database)]
    Mongo[(MongoDB Atlas)]

    Guest -->|1. Browse events & view schedules| System
    System -->|2. Event catalog & seat availability| Guest

    Customer -->|3. Register / Login credentials| System
    Customer -->|4. Seat / Tier reservation request| System
    Customer -->|5. Payment submission / Cancel booking| System
    System -->|6. Auth token, booking receipt, order history| Customer

    Organizer -->|7. Event & schedule creation| System
    Organizer -->|8. Custom event metadata| System
    System -->|9. Schedule status & sales metrics| Organizer

    VenueOwner -->|10. Register venue & section layouts| System
    System -->|11. Venue confirmation & inventory metrics| VenueOwner

    Admin -->|12. Platform management & user activation| System
    System -->|13. Health status & audit metrics| Admin

    System <-->|ACID Transactions, Inventory, Identity, Bookings| PG
    System <-->|Event Metadata & Activity Audit Logs| Mongo
```

---

## 5.2 DFD Level 1 (System Subsystems Breakdown)

Decomposes the platform into core functional subsystems and their interactions with PostgreSQL tables and MongoDB collections.

```mermaid
flowchart TD
    subgraph External Actors
        User[Customer / Organizer / Owner]
    end

    subgraph Platform Subsystems
        P1[1.0 User Authentication & Access Control]
        P2[2.0 Venue & Layout Configuration]
        P3[3.0 Event & Schedule Publishing]
        P4[4.0 Catalog Discovery & Availability Engine]
        P5[5.0 Atomic Reservation & Checkout Engine]
        P6[6.0 Payment Processing Subsystem]
        P7[7.0 Expiry & Cancellation Engine]
    end

    subgraph PostgreSQL Relational Store
        T_Users[(users)]
        T_Venues[(venues, venue_sections, seats)]
        T_Events[(events, event_categories, event_schedules)]
        T_Inventory[(event_seats, event_ticket_types)]
        T_Bookings[(bookings, booking_items)]
        T_Payments[(payments)]
    end

    subgraph MongoDB Atlas Store
        M_Meta[(event_metadata)]
        M_Audit[(activity_logs)]
    end

    User -->|Credentials| P1
    P1 <-->|Verify / Create account| T_Users

    User -->|Venue dimensions & section seats| P2
    P2 -->|Persist layouts| T_Venues

    User -->|Event details & showtimes| P3
    P3 -->|Store events & schedules| T_Events
    P3 -->|Generate show inventory| T_Inventory
    P3 -->|Store dynamic metadata| M_Meta

    User -->|Search filters / View seats| P4
    P4 <-->|Read live inventory & catalog| T_Events
    P4 <-->|Read live seats| T_Inventory
    P4 <-->|Read metadata| M_Meta

    User -->|Reserve seat IDs / GA tiers| P5
    P5 <-->|Atomic lock & status update| T_Inventory
    P5 -->|Create booking & items| T_Bookings
    P5 -->|Emit audit event| M_Audit

    User -->|Submit payment| P6
    P6 <-->|Verify booking status| T_Bookings
    P6 -->|Record payment attempt| T_Payments
    P6 -->|Confirm booking & sold inventory| T_Inventory
    P6 -->|Emit audit event| M_Audit

    P7 <-->|Scan pending bookings past hold cutoff| T_Bookings
    P7 -->|Release seat status to AVAILABLE| T_Inventory
    P7 -->|Log expiry / cancellation| M_Audit
```

---

## 5.3 DFD Level 2 (Reservation & Checkout Engine Deep Dive)

A microscopic view of **Process 5.0 (Atomic Reservation)** showing exact transaction isolation, rollback points, and dual-database communication.

```mermaid
flowchart TD
    Customer([Customer Client]) -->|1. POST /api/bookings {schedule_id, seat_ids}| V1[5.1 Pydantic Request Validation]
    
    V1 -->|Validation Failed| Err1[Return HTTP 422 Unprocessable]
    V1 -->|Validation OK| DB1[5.2 Start PostgreSQL DB Session]

    DB1 -->|2. Run cleanup| EXP[5.3 Expire stale pending holds]
    EXP --> PG_Exp[(Update expired bookings to FAILED)]

    DB1 -->|3. Query schedule & event active status| CHK[5.4 Verify Event is Active]
    CHK -->|Event Inactive| Err2[Rollback & Return HTTP 404]

    CHK -->|Event Active| LCK[5.5 Execute Atomic Conditional UPDATE]
    
    LCK -->|SQL: UPDATE event_seats SET status='HELD' WHERE id IN (...) AND status='AVAILABLE' RETURNING id| PG_Seats[(event_seats Table)]

    PG_Seats -->|Check returned claimed_ids count| EVAL{All seats claimed?}
    
    EVAL -->|Count Mismatch - Already Booked| RB1[5.6 Execute db.rollback]
    RB1 --> Err3[Return HTTP 409 Conflict: Seats Already Taken]

    EVAL -->|Count Matches| HDR[5.7 Generate Booking Header & Reference]
    HDR -->|INSERT INTO bookings| PG_B[(bookings Table)]

    HDR --> ITM[5.8 Insert Itemized Lines]
    ITM -->|INSERT INTO booking_items| PG_BI[(booking_items Table)]

    ITM --> CMT[5.9 Execute db.commit]
    CMT -->|ACID Transaction Complete| RES[5.10 Build Booking Response Payload]

    RES --> LOG[5.11 Asynchronous Audit Logging]
    LOG -->|insert_one: action='booking_created'| M_Log[(MongoDB activity_logs)]

    RES --> Customer
```

---

# 6. SQL Evidence Queries & Operational Scripts

These queries represent the core operational workloads run against the PostgreSQL database:

### Query 1: Active Event Search with Filtering and Pagination
```sql
SELECT e.id, e.title, c.name AS category, v.name AS venue, v.city
FROM events AS e
JOIN event_categories AS c ON c.id = e.category_id
JOIN venues AS v ON v.id = e.venue_id
WHERE e.is_active = TRUE
  AND (:category_id IS NULL OR e.category_id = :category_id)
  AND (:city IS NULL OR v.city ILIKE '%' || :city || '%')
  AND (:search IS NULL OR e.title ILIKE '%' || :search || '%' OR e.description ILIKE '%' || :search || '%')
ORDER BY e.created_at DESC
LIMIT :limit OFFSET :skip;
```

### Query 2: Real-Time Seat Availability Map for a Showtime
```sql
SELECT es.id AS event_seat_id, sec.name AS section, s.seat_number,
       es.status, es.price
FROM event_seats AS es
JOIN seats AS s ON s.id = es.seat_id
JOIN venue_sections AS sec ON sec.id = s.section_id
WHERE es.schedule_id = :schedule_id
ORDER BY sec.name, s.seat_number;
```

### Query 3: Customer Booking History with Itemized Breakdown
```sql
SELECT b.booking_ref, b.status, b.total_amount, b.created_at,
       bi.schedule_id, s.seat_number, bi.price_paid
FROM bookings AS b
JOIN booking_items AS bi ON bi.booking_id = b.id
LEFT JOIN event_seats AS es ON es.id = bi.event_seat_id
LEFT JOIN seats AS s ON s.id = es.seat_id
WHERE b.user_id = :user_id
ORDER BY b.created_at DESC, bi.id;
```

### Query 4: Financial Revenue & Sales Reporting Grouped by Event
```sql
SELECT e.id, e.title, COUNT(DISTINCT b.id) AS confirmed_bookings,
       SUM(bi.price_paid) AS total_revenue
FROM events AS e
JOIN event_schedules AS sch ON sch.event_id = e.id
JOIN booking_items AS bi ON bi.schedule_id = sch.id
JOIN bookings AS b ON b.id = bi.booking_id AND b.status = 'CONFIRMED'
JOIN payments AS p ON p.booking_id = b.id AND p.status = 'SUCCESS'
GROUP BY e.id, e.title
ORDER BY total_revenue DESC;
```
