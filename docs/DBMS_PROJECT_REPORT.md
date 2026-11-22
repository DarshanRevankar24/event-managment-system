# Multi-Event Booking & Reservation Platform
## Comprehensive Database Management Systems (DBMS) Project Report & Technical Architecture

---

## 1. Executive Summary & Project Overview

### 1.1 Project Description
The **Multi-Event Booking & Reservation Platform** is a full-stack, enterprise-grade ticketing and event management system inspired by platforms like **BookMyShow** and **District**. The platform enables end-to-end event discovery, multi-tier seat reservations, simulated payment processing, and audit tracking.

The application serves four distinct actors:
1. **End Users (Customers):** Browse active events filtered by category or city, view dynamic venue seating layouts or general admission passes, place real-time reservations, and track booking history.
2. **Organizers:** Create and schedule events, assign venues, configure tiered ticket pricing or assigned seat prices, and monitor sales metrics.
3. **Venue Owners:** Register physical venue properties, configure floor plans, define sections (e.g., Balcony, VIP, Stalls), and specify inventory modes (`assigned` seating vs `general` admission).
4. **Platform Administrators:** Oversee platform-wide integrity, user activations, and operational health.

### 1.2 The Core Engineering & DBMS Challenge
Ticketing systems represent one of the most demanding problems in database engineering because they sit at the intersection of:
- **High-Contention Concurrency:** Thousands of users attempting to book the exact same limited inventory (e.g., front-row seats or early-bird passes) simultaneously.
- **Strict ACID Requirements:** Financial and inventory transactions cannot tolerate duplicate seat allocations, phantom reads, or lost updates.
- **Heterogeneous Event Metadata:** A rock concert requires lineup and age-restriction data; a movie requires director, cast, and censor ratings; an academic conference requires presentation schedules and speaker bios.
- **High-Volume Telemetry:** User access logs, search telemetry, and booking audit trails must be recorded without degrading transactional checkout throughput.

To resolve these opposing requirements, this project implements a **Polyglot Persistence Architecture** combining **PostgreSQL** (relational database engine) and **MongoDB Atlas** (cloud document store).

---

## 2. Technology Stack & Technical Justifications

### 2.1 Complete Technology Matrix

| Layer | Technology | Key Capabilities / Role |
| :--- | :--- | :--- |
| **Relational Database** | **PostgreSQL 15+** | Relational transactional engine, ACID guarantees, constraint enforcement, row-level locking. |
| **Document Store** | **MongoDB Atlas** | Cloud NoSQL document store, polymorphic event metadata, high-velocity append-only activity logging. |
| **Backend Framework** | **FastAPI (Python 3.10+)** | High-concurrency ASGI web framework, strict schema validation via Pydantic v2, OpenAPI/Swagger generation. |
| **Relational ORM** | **SQLAlchemy 2.0** | Object-Relational Mapping, query compilation, explicit connection session pooling. |
| **Database Drivers** | **Psycopg 3 & PyMongo** | Low-level C/Python drivers for PostgreSQL and MongoDB with fail-fast connection timeouts. |
| **Authentication & Security** | **OAuth2, JWT, Passlib (Bcrypt)** | Cryptographic salt-and-hash password storage, stateless JSON Web Tokens. |
| **Frontend UI** | **Vanilla HTML5, CSS3, ES6+ JavaScript** | Lightweight single-page interface with interactive SVG/DOM visual seat-grid selection. |
| **Testing & Verification** | **Pytest & HTTPX** | Automated concurrency stress testing, ACID boundary verification, unit tests. |

---

### 2.2 Why PostgreSQL for the Core Engine?

PostgreSQL was chosen as the **single source of truth** for identity, catalog structure, seat inventory, bookings, and financial records due to fundamental DBMS principles:

#### 1. Full ACID Compliance
- **Atomicity:** When a customer books 3 seats, either all 3 are reserved and the booking header is created, or the entire operation rolls back. Partial bookings are structurally impossible.
- **Consistency:** Declarative schema constraints (Foreign Keys, Unique constraints, Check constraints, and Enums) guarantee that invalid states cannot be committed to disk, regardless of application-layer bugs.
- **Isolation:** Through PostgreSQL's Multi-Version Concurrency Control (MVCC) and explicit row locking mechanisms, competing transactions are isolated to prevent dirty reads, non-repeatable reads, and write skew.
- **Durability:** Write-Ahead Logging (WAL) ensures committed bookings survive hardware or power crashes.

#### 2. Deterministic Concurrency Control (Zero Double-Booking)
In a ticketing application, the primary failure mode is **overbooking** (selling the same seat twice). PostgreSQL provides atomic conditional row updates:
```sql
UPDATE event_seats
SET status = 'HELD'
WHERE id = :seat_id AND status = 'AVAILABLE'
RETURNING id;
```
If two concurrent worker threads execute this simultaneously, PostgreSQL's row-level lock ensures that the first transaction evaluates `status = 'AVAILABLE'` and succeeds; the second transaction blocks or sees the updated status and returns zero rows, triggering an immediate `HTTP 409 Conflict`.

#### 3. Strict Relational Integrity
- Cascading rules (`ON DELETE CASCADE`, `ON DELETE SET NULL`) maintain referential consistency automatically.
- Check constraints enforce business rules at the storage engine level (e.g., ticket prices cannot be negative; sold tickets plus held tickets cannot exceed maximum capacity).

#### 4. Complex Relational Joins & Financial Aggregations
Querying customer order history requires joining `bookings`, `booking_items`, `event_seats`, `seats`, `venues`, and `events`. Relational query optimizers utilize B-Tree indices and hash joins to compute these results with minimal latency.

---

### 2.3 Why MongoDB Atlas for Metadata & Audit Logging?

While PostgreSQL handles structured, transactional data, storing heterogeneous event attributes and audit logs in a purely relational schema introduces known database anti-patterns:
- **EAV (Entity-Attribute-Value) Anti-Pattern:** Storing sparse key-value pairs in SQL tables leads to complex joins, loss of typing, and poor query performance.
- **Wide Nullable Tables:** Creating 50 columns in an `events` table where 80% are NULL depending on event category wastes storage and degrades cache locality.
- **Write-Contention from Telemetry:** Inserting append-only audit records into the transactional database competes for buffer pool memory and disk I/O against critical checkout transactions.

MongoDB Atlas solves these issues through:

#### 1. Polymorphic Document Schemas (`event_metadata`)
Different event categories have completely divergent attribute structures:
- **Movie:** `{ "director": "Christopher Nolan", "cast": ["Cillian Murphy", "Emily Blunt"], "imdb_rating": 8.9, "censor_rating": "PG-13", "subtitles": ["English", "Hindi"] }`
- **Music Concert:** `{ "artist_lineup": ["Coldplay"], "gates_open": "17:00", "age_limit": 16, "prohibited_items": ["Cameras", "Bottles"] }`
- **Workshop:** `{ "prerequisites": ["Laptop", "Python 3"], "materials_included": true, "instructor_bio": "..." }`

In MongoDB, each event is represented as a BSON document linked by the integer `event_id`. Attributes can be added or mutated without executing `ALTER TABLE` DDL migrations or locking the PostgreSQL database.

#### 2. High-Throughput Append-Only Audit Logging (`activity_logs`)
Every user action (`booking_created`, `payment_succeeded`, `payment_failed`, `booking_cancelled`, `booking_expired`) is logged with an immutable timestamp. MongoDB handles high-velocity writes effortlessly without locking transactional tables.

#### 3. Fault-Tolerant Boundary Isolation
The MongoDB integration is intentionally designed to be **non-blocking** to core commerce:
- If MongoDB Atlas experiences network latency or downtime, the transaction in PostgreSQL proceeds uninterrupted.
- Fail-fast timeouts (`serverSelectionTimeoutMS = 3000`) ensure checkout never hangs due to metadata delays.

---

### 2.4 Why Polyglot Persistence? (Relational vs Document Database Boundary)

| Architectural Dimension | PostgreSQL (Relational) | MongoDB Atlas (Document) |
| :--- | :--- | :--- |
| **Domain Ownership** | Identity, Inventory, Bookings, Payments | Event Metadata, Audit & Activity Telemetry |
| **Data Structure** | Highly structured, normalized tables (3NF) | Flexible, semi-structured BSON documents |
| **Consistency Model** | Immediate Consistency (ACID) | Eventual Consistency / High Availability (CAP) |
| **Concurrency Mechanism** | Row-level locks, `UPDATE ... RETURNING`, Foreign Keys | Atomic document updates (`$set`), append-only inserts |
| **Failure Impact** | System stops checkout if down (Safety first) | Graceful degradation: users can still book if down |

---

## 3. Relational Schema Architecture & Table Formats

The PostgreSQL relational database contains 11 core tables and 4 custom enumeration types.

```
                           +------------------+
                           |      users       |
                           +------------------+
                             /        |     \
               (organizes)  /         |      \  (places)
                           v          |       v
                      +--------+      |     +----------+
                      | events |      |     | bookings |
                      +--------+      |     +----------+
                       /   |   \      |       |      \
     (categorizes)    /    |    \     |       |       \ (attempts)
  +------------------+     |     \    |       |        v
  | event_categories |     |      \   |       |    +----------+
  +------------------+     |       \  |       |    | payments |
                           |        v v       |    +----------+
                           |      +--------+  |
                           |      | venues |  |
                           |      +--------+  |
                           |          |       |
                           |          v       |
                           |   +----------------+
                           |   | venue_sections |
                           |   +----------------+
                           |          |
                           |          v
                           |      +-------+
                           |      | seats |
                           |      +-------+
                           v          |
                  +-----------------+ |
                  | event_schedules | |
                  +-----------------+ |
                    /        \        |
      (offers)     /          \       v
                  v            v  +-------------+
  +--------------------+       |  | event_seats |
  | event_ticket_types |       |  +-------------+
  +--------------------+       |    /
              \                |   /
               v               v  v
              +----------------------+
              |    booking_items     |
              +----------------------+
```

### 3.1 Enumerations
1. `user_role`: `'user'`, `'organizer'`, `'venue_owner'`, `'admin'`
2. `seat_status`: `'AVAILABLE'`, `'HELD'`, `'BOOKED'`
3. `booking_status`: `'PENDING'`, `'CONFIRMED'`, `'FAILED'`, `'CANCELLED'`
4. `payment_status`: `'PENDING'`, `'SUCCESS'`, `'FAILED'`, `'REFUNDED'`

---

### 3.2 Detailed Relational Table Specifications

#### 1. `users` Table
Stores authenticated account records across all system personas.
```sql
CREATE TABLE users (
    id               SERIAL PRIMARY KEY,
    name             VARCHAR(100) NOT NULL,
    email            VARCHAR(255) NOT NULL UNIQUE,
    hashed_password  VARCHAR(255) NOT NULL,
    phone            VARCHAR(30),
    business_name    VARCHAR(200),
    role             user_role    NOT NULL DEFAULT 'user',
    is_active        BOOLEAN      NOT NULL DEFAULT TRUE,
    created_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
```

#### 2. `event_categories` Table
Look-up classification table preventing category text duplication in event rows.
```sql
CREATE TABLE event_categories (
    id          SERIAL PRIMARY KEY,
    name        VARCHAR(100) NOT NULL UNIQUE,
    description TEXT
);
```

#### 3. `venues` Table
Physical or outdoor locations managed by venue owners.
```sql
CREATE TABLE venues (
    id                 SERIAL PRIMARY KEY,
    name               VARCHAR(200) NOT NULL,
    address            TEXT,
    city               VARCHAR(100),
    capacity           INTEGER CHECK (capacity > 0),
    venue_type         VARCHAR(40) NOT NULL DEFAULT 'other',
    layout_description TEXT,
    banner_color       VARCHAR(20),
    image_url          VARCHAR(1000),
    owner_user_id      INTEGER REFERENCES users(id) ON DELETE SET NULL
);
```

#### 4. `venue_sections` Table
Logical architectural zones within a venue (e.g., "Orchestra", "VIP Lounge", "Standing Lawn").
```sql
CREATE TABLE venue_sections (
    id             SERIAL PRIMARY KEY,
    venue_id       INTEGER NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
    name           VARCHAR(100) NOT NULL,
    total_seats    INTEGER NOT NULL CHECK (total_seats > 0),
    inventory_mode VARCHAR(20) NOT NULL DEFAULT 'assigned'
                   CHECK (inventory_mode IN ('assigned', 'general'))
);
```

#### 5. `seats` Table
Persistent physical seat registry within a venue section.
```sql
CREATE TABLE seats (
    id          SERIAL PRIMARY KEY,
    section_id  INTEGER NOT NULL REFERENCES venue_sections(id) ON DELETE CASCADE,
    seat_number VARCHAR(20) NOT NULL,
    UNIQUE (section_id, seat_number)
);
```

#### 6. `events` Table
Top-level event listing associated with an organizer, category, and venue.
```sql
CREATE TABLE events (
    id           SERIAL PRIMARY KEY,
    title        VARCHAR(200) NOT NULL,
    description  TEXT,
    banner_color VARCHAR(20),
    category_id  INTEGER NOT NULL REFERENCES event_categories(id),
    venue_id     INTEGER NOT NULL REFERENCES venues(id),
    organizer_id INTEGER NOT NULL REFERENCES users(id),
    is_active    BOOLEAN NOT NULL DEFAULT TRUE,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

#### 7. `event_schedules` Table
Specific showtime instances of an event. Enables recurring daily/weekly shows.
```sql
CREATE TABLE event_schedules (
    id         SERIAL PRIMARY KEY,
    event_id   INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    start_time TIMESTAMPTZ NOT NULL,
    end_time   TIMESTAMPTZ,
    base_price NUMERIC(10,2) NOT NULL CHECK (base_price >= 0)
);
```

#### 8. `event_seats` Table (Assigned Seating Inventory)
Associates a reusable physical seat with a specific schedule instance to maintain reservation state and schedule-specific pricing.
```sql
CREATE TABLE event_seats (
    id          SERIAL PRIMARY KEY,
    schedule_id INTEGER NOT NULL REFERENCES event_schedules(id) ON DELETE CASCADE,
    seat_id     INTEGER NOT NULL REFERENCES seats(id) ON DELETE CASCADE,
    status      seat_status NOT NULL DEFAULT 'AVAILABLE',
    price       NUMERIC(10,2) NOT NULL CHECK (price >= 0),
    UNIQUE (schedule_id, seat_id)
);
```

#### 9. `event_ticket_types` Table (General Admission / Tiered Capacity)
Manages general admission tiers (e.g., "Silver", "Gold", "Early Bird") for events without assigned physical seats.
```sql
CREATE TABLE event_ticket_types (
    id             SERIAL PRIMARY KEY,
    schedule_id    INTEGER NOT NULL REFERENCES event_schedules(id) ON DELETE CASCADE,
    name           VARCHAR(100) NOT NULL,
    price          NUMERIC(10,2) NOT NULL CHECK (price >= 0),
    quantity       INTEGER NOT NULL CHECK (quantity > 0),
    reserved_count INTEGER NOT NULL DEFAULT 0 CHECK (reserved_count >= 0),
    sold_count     INTEGER NOT NULL DEFAULT 0 CHECK (sold_count >= 0),
    CHECK (reserved_count + sold_count <= quantity),
    UNIQUE (schedule_id, name)
);
```

#### 10. `bookings` Table
Transaction header placed by a customer.
```sql
CREATE TABLE bookings (
    id           SERIAL PRIMARY KEY,
    user_id      INTEGER NOT NULL REFERENCES users(id),
    status       booking_status NOT NULL DEFAULT 'PENDING',
    total_amount NUMERIC(10,2) NOT NULL CHECK (total_amount >= 0),
    booking_ref  VARCHAR(20)    NOT NULL UNIQUE,
    created_at   TIMESTAMPTZ    NOT NULL DEFAULT NOW()
);
```

#### 11. `booking_items` Table
Polymorphic line items for a booking. Can reference either an assigned seat or general admission passes.
```sql
CREATE TABLE booking_items (
    id             SERIAL PRIMARY KEY,
    booking_id     INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
    event_seat_id  INTEGER REFERENCES event_seats(id),
    ticket_type_id INTEGER REFERENCES event_ticket_types(id),
    schedule_id    INTEGER NOT NULL REFERENCES event_schedules(id),
    quantity       INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
    price_paid     NUMERIC(10,2) NOT NULL CHECK (price_paid >= 0),
    CHECK (
        (event_seat_id IS NOT NULL AND ticket_type_id IS NULL AND quantity = 1)
        OR (event_seat_id IS NULL AND ticket_type_id IS NOT NULL AND quantity > 0)
    )
);
```

#### 12. `payments` Table
Maintains simulated payment attempts and audit history per booking.
```sql
CREATE TABLE payments (
    id           SERIAL PRIMARY KEY,
    booking_id   INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
    amount       NUMERIC(10,2) NOT NULL CHECK (amount >= 0),
    status       payment_status NOT NULL DEFAULT 'PENDING',
    method       VARCHAR(50),
    attempted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

---

## 4. In-Depth Normalization Analysis (1NF to BCNF)

A primary objective of this DBMS project is the systematic elimination of **update anomalies**, **insertion anomalies**, and **deletion anomalies** using formal database normalization theory.

---

### 4.1 Theoretical Foundation & Anomalies
Consider an unnormalized, flat spreadsheet representation of bookings:

| BookingRef | CustName | CustEmail | EventTitle | CatName | VenueName | VenueCity | StartTime | SeatNo | SeatPrice | TotalAmt | PayStatus |
|:---|:---|:---|:---|:---|:---|:---|:---|:---|:---|:---|:---|
| BK-001 | Alice | a@ex.com | Rock Fest | Music | Arena X | Mumbai | 2026-12-01 | A1, A2 | 100, 100 | 200 | SUCCESS |
| BK-002 | Bob | b@ex.com | Rock Fest | Music | Arena X | Mumbai | 2026-12-01 | A3 | 100 | 100 | PENDING |

**Anomalies in this unnormalized state:**
1. **Insertion Anomaly:** A venue owner cannot register physical seats in a venue without scheduling an event and booking a ticket.
2. **Update Anomaly:** If the venue city changes from "Mumbai" to "Navi Mumbai", every single past and future booking row must be modified. Any missed row causes inconsistent data.
3. **Deletion Anomaly:** If Alice cancels `BK-001` and the row is deleted, the fact that seat `A1` and `A2` exist in "Arena X" is permanently erased from the database.

---

### 4.2 First Normal Form (1NF)
> **Definition:** A relation $R$ is in 1NF if and only if all underlying domains contain only **atomic (indivisible) values**, and there are no repeating groups or multivalued attributes.

#### Violations Resolved:
- **No Multi-Valued Attributes:** In the flat model, seats were stored as comma-separated lists (`"A1, A2"`). This violates atomicity and prevents indexing or foreign key constraints.
- **Resolution:**
  - Individual physical seats are stored as atomic rows in `seats`.
  - Individual reservation line items are stored as atomic single rows in `booking_items`.
  - Event categories are not comma-separated arrays on the `events` table; each event links to a single `category_id`.

---

### 4.3 Second Normal Form (2NF)
> **Definition:** A relation $R$ is in 2NF if and only if it is in 1NF and **no non-prime attribute is partially dependent on any candidate key** of the relation (i.e., complete functional dependency on the entire candidate key).

#### Violations Resolved:
Consider a composite candidate key `(schedule_id, seat_id)`:
- In an unnormalized table, attributes like `venue_name`, `venue_city`, and `seat_number` depend only on `seat_id` (or `venue_id`), not on the full key `(schedule_id, seat_id)`.
- **Resolution:**
  - The schema uses **Surrogate Primary Keys** (`id SERIAL PRIMARY KEY`) for every primary entity.
  - Attributes describe solely that entity's key:
    - Physical seat details (`seat_number`) reside in `seats` and depend solely on `seats.id`.
    - Section attributes (`total_seats`, `inventory_mode`) depend solely on `venue_sections.id`.
    - Natural multi-column uniqueness constraints are maintained:
      $$\text{UNIQUE}(section\_id, seat\_number) \text{ on } seats$$
      $$\text{UNIQUE}(schedule\_id, seat\_id) \text{ on } event\_seats$$

---

### 4.4 Third Normal Form (3NF)
> **Definition:** A relation $R$ is in 3NF if and only if it is in 2NF and **no non-prime attribute is transitively dependent on the primary key** (i.e., for every functional dependency $X \rightarrow Y$, either $X$ is a superkey, or $Y$ is a prime attribute).

#### Violations Resolved:
Transitive dependencies exist whenever $A \rightarrow B$ and $B \rightarrow C$ (where $A$ is the primary key and $B$ is a non-prime attribute):

1. **Category Transitive Dependency:**
   - *Violation:* `event_id -> category_name, category_description`
   - *Dependency Chain:* `event_id -> category_id`, `category_id -> category_name`
   - *Resolution:* Extracted to `event_categories(id, name, description)`. `events` retains only `category_id FK`.

2. **Venue Location Transitive Dependency:**
   - *Violation:* `event_id -> venue_address, venue_city, venue_capacity`
   - *Dependency Chain:* `event_id -> venue_id`, `venue_id -> city, address, capacity`
   - *Resolution:* Extracted to `venues(id, name, address, city, capacity, owner_user_id)`.

3. **Physical Seat vs. Showtime Inventory Transitive Dependency:**
   - *Violation:* Storing `seat_status` or `seat_price` directly on `seats`.
   - *Problem:* A physical seat (Row A, Seat 12) is static and physical. Its status is not static: it may be AVAILABLE on Friday at 6 PM, BOOKED on Friday at 9 PM, and cost \$20 for a matinee but \$50 for a premiere.
   - *Resolution:* Decomposed into two independent entities:
     - `seats`: Physical structure (`id`, `section_id`, `seat_number`).
     - `event_seats`: Dynamic showtime inventory (`id`, `schedule_id`, `seat_id`, `status`, `price`).

4. **Booking Header vs. Line Items:**
   - *Violation:* Storing seat references and line prices on `bookings`.
   - *Resolution:* Decomposed into `bookings` (order header) and `booking_items` (order line items).

---

### 4.5 Boyce-Codd Normal Form (BCNF) Analysis
> **Definition:** A relation $R$ is in BCNF if and only if for every non-trivial functional dependency $X \rightarrow Y$, **$X$ is a superkey**.

- In all schema tables (`users`, `venues`, `venue_sections`, `seats`, `events`, `event_schedules`, `event_seats`, `bookings`, `booking_items`, `payments`), the left-hand side of every functional dependency is either the table's surrogate primary key (`id`) or an enforced unique candidate key (e.g., `email` on `users`, `(section_id, seat_number)` on `seats`, `booking_ref` on `bookings`).
- Because every determinant is a superkey, the relational schema satisfies **BCNF**.

---

### 4.6 Controlled Pragmatic Design Decisions
In database engineering, purely theoretical normalization is balanced against transactional performance:
1. **General Admission Tier Counters:**
   - In `event_ticket_types`, `reserved_count` and `sold_count` are stored as integers alongside `quantity`.
   - *Pure Normalization View:* One could derive `sold_count` by executing `COUNT(*)` across `booking_items`.
   - *DBMS Engineering Decision:* Running `COUNT(*)` across millions of rows during peak ticket sales causes read-locks and severe disk I/O bottlenecks. Storing atomic counters protected by:
     $$\text{CHECK } (reserved\_count \ge 0 \text{ AND } sold\_count \ge 0 \text{ AND } reserved\_count + sold\_count \le quantity)$$
     allows single-statement atomic decrement/increment updates (`UPDATE ... SET sold_count = sold_count + Q WHERE ...`) in constant time $O(1)$.

---

## 5. Concurrency Control & Transaction Isolation

The most critical database challenge in an event ticketing system is the **Double-Booking Race Condition**.

### 5.1 The Race Condition Illustrated
```
Time   User A Transaction                        User B Transaction
----+-----------------------------------------+-----------------------------------------
T1   SELECT status FROM event_seats            |
     WHERE id = 42; -> 'AVAILABLE'             |
T2   |                                         SELECT status FROM event_seats
     |                                         WHERE id = 42; -> 'AVAILABLE'
T3   UPDATE event_seats SET status = 'HELD'    |
     WHERE id = 42;                            |
T4   |                                         UPDATE event_seats SET status = 'HELD'
     |                                         WHERE id = 42; -- OVERWRITES! DOUBLE BOOKING!
```

### 5.2 The Project's Solution: Atomic Conditional Row-Locking
The backend avoids naive read-then-write anti-patterns by executing an atomic update statement with qualification filters:

```python
claimed_ids = db.execute(
    update(EventSeat)
    .where(
        EventSeat.id.in_(body.event_seat_ids),
        EventSeat.status == SeatStatus.available,
    )
    .values(status=SeatStatus.held)
    .returning(EventSeat.id)
).scalars().all()

if len(claimed_ids) != len(body.event_seat_ids):
    db.rollback()
    raise HTTPException(status_code=409, detail="Seats already taken")
```

#### How PostgreSQL Handles This:
1. When User A and User B issue the update simultaneously, PostgreSQL places an exclusive row-level lock (`X-Lock`) on row `id = 42` for the first transaction that reaches the engine.
2. User A's transaction updates the status to `'HELD'`.
3. When User B's statement executes on that row, PostgreSQL's Read Committed isolation level re-evaluates the `WHERE` condition. Because `status` is now `'HELD'` (no longer `'AVAILABLE'`), the row is omitted from the update.
4. `claimed_ids` returns empty for User B.
5. The application detects the mismatch, issues an immediate `db.rollback()`, and returns `HTTP 409 Conflict`. Zero duplicate bookings occur.

### 5.3 General Admission Tier Concurrency
For general admission tickets, the exact same mathematical atomicity is enforced:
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
```
If the remaining inventory is less than `selection.quantity`, the query returns `None`, rolling back the transaction.

### 5.4 Pessimistic Locking with `FOR UPDATE`
During booking payment execution and booking cancellation, rows are locked explicitly to prevent concurrent modification:
```python
booking = db.execute(
    select(Booking).where(Booking.id == booking_id).with_for_update()
).scalar_one_or_none()
```
This guarantees that no two concurrent requests can confirm, cancel, or refund the same booking simultaneously.

---

## 6. MongoDB Atlas Schema & Document Models

### 6.1 Collection: `event_metadata`
Stores category-specific, unconstrained metadata documents referenced by the relational `event_id`.

```json
{
  "_id": {"$oid": "6719b0f4e1234567890abcd1"},
  "event_id": 1,
  "artist_lineup": ["Arijit Singh", "Prateek Kuhad"],
  "doors_open": "17:30",
  "age_limit": 12,
  "dress_code": "Smart Casual",
  "tags": ["live", "acoustic", "concert"],
  "faq": [
    {"q": "Is parking available?", "a": "Yes, valet parking is available at Gate 2."},
    {"q": "Are cameras allowed?", "a": "Professional DSLRs are strictly prohibited."}
  ],
  "social_links": {
    "instagram": "https://instagram.com/livefest",
    "spotify_playlist": "https://open.spotify.com/playlist/xyz"
  },
  "updated_at": {"$date": "2026-11-20T11:49:00.000Z"}
}
```

### 6.2 Collection: `activity_logs`
High-speed append-only audit trail for compliance, security analysis, and user activity timelines.

```json
{
  "_id": {"$oid": "6719b13ae1234567890abcd2"},
  "action": "booking_created",
  "user_id": 5,
  "booking_id": 142,
  "created_at": {"$date": "2026-11-22T05:15:20.123Z"}
}
```

---

## 7. Sample Core SQL Queries (Relational Evidence)

These queries demonstrate practical SQL techniques implemented in the platform:

### Query 1: Active Event Search with Multi-Table Joins & Pattern Matching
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

### Query 2: Real-Time Seat Map & Pricing for an Event Showtime
```sql
SELECT es.id AS event_seat_id, sec.name AS section, s.seat_number,
       es.status, es.price
FROM event_seats AS es
JOIN seats AS s ON s.id = es.seat_id
JOIN venue_sections AS sec ON sec.id = s.section_id
WHERE es.schedule_id = :schedule_id
ORDER BY sec.name, s.seat_number;
```

### Query 3: Financial Aggregation & Sales Metrics Grouped by Event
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

---

## 8. DBMS Viva & Defense Questions Guide

This section prepares project presenters for technical questions typically asked during academic evaluations:

### Q1: Why did you split seats into two tables (`seats` and `event_seats`)?
**Answer:**
This is an application of **Third Normal Form (3NF)**. A physical seat (`seats`) is immutable: Seat B12 in Section 'Balcony' exists physically in the venue regardless of whether an event is scheduled. However, `event_seats` represents the availability and price of that seat for a **specific event schedule**. If we stored status on `seats`, Seat B12 could never be booked for Friday at 6 PM while remaining available for Saturday at 2 PM. Splitting them enables multi-showtime scheduling for the same physical infrastructure.

### Q2: Why not store everything in MongoDB?
**Answer:**
MongoDB is an eventual-consistency document store optimized for unstructured data. Ticketing requires strict transactional ACID guarantees and high-contention concurrency control. Handling composite unique keys, foreign-key cascade deletions, and atomic cross-table inventory checkouts in MongoDB requires custom application logic that is prone to race conditions and data anomalies. PostgreSQL guarantees ACID properties at the database engine level.

### Q3: How do you prevent overbooking when two users click "Book" at the same millisecond?
**Answer:**
We use PostgreSQL's row-level locking via an atomic `UPDATE ... WHERE status = 'AVAILABLE' RETURNING id` statement. The database engine serializes write access to that specific row lock. The first request changes the status to `'HELD'` and receives the returned row ID; the second request fails the `WHERE status = 'AVAILABLE'` filter, returns 0 affected rows, and triggers an immediate transaction rollback with an `HTTP 409 Conflict` response.

### Q4: How is MongoDB linked to PostgreSQL without foreign keys?
**Answer:**
MongoDB documents store the relational primary key (`event_id`, `user_id`, or `booking_id`) as an indexed integer attribute. This creates an application-managed cross-database reference. Authoritative business rules and transactional integrity remain strictly inside PostgreSQL; MongoDB stores secondary metadata and append-only activity telemetry.

### Q5: What normal form does your database achieve?
**Answer:**
The schema achieves **Boyce-Codd Normal Form (BCNF)**:
1. **1NF:** All column values are atomic; no repeating groups or comma-separated lists.
2. **2NF:** Every non-prime attribute is fully functionally dependent on the entire primary key; no partial dependencies.
3. **3NF:** No transitive dependencies ($X \rightarrow Y$ and $Y \rightarrow Z$). Non-key attributes describe only their direct primary key.
4. **BCNF:** For every non-trivial functional dependency $X \rightarrow Y$, $X$ is a superkey (either surrogate primary keys or candidate unique keys).
