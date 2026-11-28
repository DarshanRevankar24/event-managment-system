# Multi-Event Booking Platform

A full-stack event discovery and booking platform inspired by services such as BookMyShow and District. Users can explore events, view schedules and seat availability, make bookings, and review their booking history. Organizers can manage events and schedules, while administrators can oversee platform data.

> **Project status:** The core booking MVP and Phase 1–4 roadmap are implemented. Automated tests cover both SQLite API behavior and PostgreSQL concurrency for competing seat reservations.

## Table of Contents

- [Overview](#overview)
- [Objectives](#objectives)
- [Features](#features)
- [Technology Stack](#technology-stack)
- [System Architecture](#system-architecture)
- [Data-Flow Diagrams (DFD)](#data-flow-diagrams-dfd)
  - [DFD Level 0 — Context Diagram](#dfd-level-0--context-diagram)
  - [DFD Level 1 — Subsystems Breakdown](#dfd-level-1--subsystems-breakdown)
  - [DFD Level 1 — Booking Lifecycle Flow](#dfd-level-1--booking-lifecycle-flow)
  - [DFD Level 2 — Atomic Reservation Engine Deep Dive](#dfd-level-2--atomic-reservation-engine-deep-dive)
- [Database Design](#database-design)
  - [Entity-Relationship (ER) Diagram](#entity-relationship-er-diagram)
  - [Main PostgreSQL Entities](#main-postgresql-entities)
  - [Important Schema Decisions](#important-schema-decisions)
  - [MongoDB Collections](#mongodb-collections)
- [Project Visuals & Screenshots](#project-visuals--screenshots)
- [Project Structure](#project-structure)
- [Prerequisites](#prerequisites)
- [Getting Started](#getting-started)
- [Environment Variables](#environment-variables)
- [Running the Application](#running-the-application)
- [Core Booking Workflow](#core-booking-workflow)
- [API Roadmap](#api-roadmap)
- [Testing and Data Integrity](#testing-and-data-integrity)
- [Team Responsibilities](#team-responsibilities)
- [Development Roadmap](#development-roadmap)
- [Contribution Guidelines](#contribution-guidelines)
- [Future Enhancements](#future-enhancements)
- [Learning Resources](#learning-resources)

## Overview

The platform centralizes the discovery and booking of multiple event types in one application:

- Movies
- Concerts and music events
- Sports events
- Workshops
- Stand-up comedy and live performances

The project focuses on both application development and database engineering. In particular, it demonstrates relational database design, normalization, SQL queries, transaction management, concurrency control, and the use of a document database for flexible metadata.

## Objectives

1. Build a usable end-to-end event booking application.
2. Design a normalized relational schema and document the ER model.
3. Prevent duplicate seat bookings when multiple users book concurrently.
4. Use PostgreSQL for transactional data and MongoDB for flexible event metadata and activity logs.
5. Build REST APIs using FastAPI and connect them to a responsive frontend.
6. Validate the system with realistic sample data, SQL queries, and automated tests.
7. Document the requirements, ER diagram, DFD, normalization, and test results for the DBMS project.

## Features

### Minimum viable product (MVP)

- [x] User registration and login
- [x] Browse, search, and filter events
- [x] View event details, venues, schedules, and prices
- [x] Venue-owner registration and protected owner dashboard
- [x] Venue profiles, venue type, capacity, layout sections, and generated seat maps
- [x] Assigned seating and general-admission ticket tiers with independent prices and caps
- [x] Owner inventory views for allocated, held, sold, and available tickets
- [x] Create a booking and reserve available seats
- [x] Demo checkout that bypasses payment and clearly records no real charge
- [x] Booking confirmation and booking history
- [x] Cancel a pending or confirmed booking before its event starts and release its inventory
- [x] Role-based access for users, organizers, and administrators

### Planned extensions

- [ ] Refund records and refund processing (cancellation currently releases inventory only)
- [ ] Waitlist for unavailable events
- [ ] Coupons and discounts
- [ ] Ratings and reviews
- [ ] Organizer dashboards and booking reports
- [x] Activity logging and flexible event metadata in MongoDB

The customer UI uses a **demo payment bypass**: bookings are confirmed immediately without charging money. The API retains a simulated payment endpoint for testing pending-booking flows. Cancellations release seats or ticket capacity before the event starts; no refund is issued because no real payment is taken.

## Technology Stack

| Layer | Technology | Purpose |
|---|---|---|
| Frontend | HTML, CSS, JavaScript | Responsive user interface |
| Backend | Python, FastAPI | REST API and business logic |
| Primary database | PostgreSQL | Users, events, schedules, seats, bookings, and payments |
| Document database | MongoDB | Flexible event metadata and activity logs |
| API testing | Postman or Bruno | Manual endpoint testing |
| Version control | Git and GitHub | Collaboration and source history |

## System Architecture

```text
┌───────────────────────────────┐
│       Frontend (Web UI)       │
│       HTML + CSS + JS         │
└───────────────┬───────────────┘
                │ HTTP / JSON
                ▼
┌───────────────────────────────┐
│        FastAPI Backend        │
│ Routes · Validation · Services│
└───────────┬───────────┬───────┘
            │           │
            ▼           ▼
┌─────────────────┐  ┌──────────────────┐
│   PostgreSQL    │  │     MongoDB      │
│ Transactional   │  │ Flexible metadata│
│ source of truth │  │ and activity logs│
└─────────────────┘  └──────────────────┘
```

### Data ownership rule

**PostgreSQL is the source of truth for booking and seat status.** MongoDB must not independently decide whether a seat is available, held, or booked. This avoids conflicting booking states across databases.

## Data-Flow Diagrams (DFD)

### DFD Level 0 — Context Diagram

The Context Diagram defines the high-level system boundary, human/system actors, and the core transactional and document data stores.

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

### DFD Level 1 — Subsystems Breakdown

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

### DFD Level 1 — Booking Lifecycle Flow

The procedural view of a customer booking from authentication to seat selection, checkout, payment simulation, and cancellation.

```mermaid
flowchart TD
    Customer[Customer] --> P1[1. Authenticate]
    P1 <-->|user and password hash| PG[(PostgreSQL)]
    Customer --> P2[2. Select schedule and inventory]
    P2 <-->|events and inventory| PG
    P2 --> P3[3. Confirm demo booking or create pending API hold]
    P3 -->|atomic inventory and booking updates; bypass payment record| PG
    P3 -->|booking audit event| Mongo[(MongoDB)]
    P3 -->|confirmation| Customer
    P3 --> P4[4. Optional simulated payment for pending API booking]
    P4 -->|payment attempt and final booking status| PG
    P4 -->|non-sensitive audit event| Mongo
    P4 -->|confirmation or failure| Customer
    Customer --> P5[5. Cancel booking before schedule starts]
    P5 -->|cancel status and inventory release| PG
    P5 -->|cancellation audit event| Mongo
    P5 -->|cancellation result| Customer
    Organizer[Organizer] --> P6[6. Manage event and metadata]
    P6 <-->|events and schedules| PG
    P6 <-->|event metadata document| Mongo
```

### DFD Level 2 — Atomic Reservation Engine Deep Dive

Detailed transaction isolation and error-handling steps inside the reservation engine (`Process 5.0`).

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

## Database Design

### Entity-Relationship (ER) Diagram

The relational schema strictly models identity, physical venue structure, event scheduling, dynamic inventory, bookings, and payments in PostgreSQL.

```mermaid
erDiagram
    USERS ||--o{ EVENTS : organizes
    USERS ||--o{ BOOKINGS : places
    EVENT_CATEGORIES ||--o{ EVENTS : categorizes
    VENUES ||--o{ EVENTS : hosts
    VENUES ||--o{ VENUE_SECTIONS : contains
    VENUE_SECTIONS ||--o{ SEATS : defines
    EVENTS ||--o{ EVENT_SCHEDULES : schedules
    EVENT_SCHEDULES ||--o{ EVENT_SEATS : offers
    SEATS ||--o{ EVENT_SEATS : assigned_to
    BOOKINGS ||--|{ BOOKING_ITEMS : contains
    EVENT_SEATS ||--o{ BOOKING_ITEMS : reserved_as
    EVENT_SCHEDULES ||--o{ BOOKING_ITEMS : for_schedule
    BOOKINGS ||--o{ PAYMENTS : attempts

    USERS {
        int id PK
        string email UK
        string hashed_password
        enum role
        boolean is_active
    }
    EVENT_CATEGORIES {
        int id PK
        string name UK
    }
    VENUES {
        int id PK
        string name
        string city
    }
    VENUE_SECTIONS {
        int id PK
        int venue_id FK
        string name
        int total_seats
    }
    SEATS {
        int id PK
        int section_id FK
        string seat_number
    }
    EVENTS {
        int id PK
        int category_id FK
        int venue_id FK
        int organizer_id FK
        string title
    }
    EVENT_SCHEDULES {
        int id PK
        int event_id FK
        datetime start_time
        decimal base_price
    }
    EVENT_SEATS {
        int id PK
        int schedule_id FK
        int seat_id FK
        enum status
        decimal price
    }
    BOOKINGS {
        int id PK
        int user_id FK
        string booking_ref UK
        enum status
        decimal total_amount
    }
    BOOKING_ITEMS {
        int id PK
        int booking_id FK
        int event_seat_id FK
        int schedule_id FK
        decimal price_paid
    }
    PAYMENTS {
        int id PK
        int booking_id FK
        enum status
        decimal amount
        string method
    }
```

### Main PostgreSQL entities

| Entity | Purpose |
|---|---|
| `users` | Customer, venue-owner, legacy organizer, and administrator accounts |
| `event_categories` | Categories such as movies, concerts, and sports |
| `events` | Event title, description, category, and organizer |
| `venues` | Venue owner, type, location, capacity, and layout description |
| `venue_sections` | Named assigned-seat or general-admission areas |
| `seats` | Generated assigned physical seats |
| `event_schedules` | Specific date and time instances of an event |
| `event_seats` | Seat inventory and status for each schedule |
| `event_ticket_types` | Priced general-admission tiers and their capacity/sales counters |
| `bookings` | Booking reference, user, status, and totals |
| `booking_items` | Seats or tickets included in a booking |
| `payments` | Simulated payment attempts and outcomes |

Possible later tables include `cancellations`, `refunds`, `waitlist_entries`, `reviews`, and `coupons`.

### Important schema decisions

- A physical seat is different from its availability for a particular event schedule.
- `event_seats` should associate a seat with a schedule and enforce a unique constraint on `(schedule_id, seat_id)`.
- General-admission tickets are schedule-specific inventory with per-tier price, capacity, held, and sold counts. Their cap is atomically enforced when reservations are placed.
- Venue owners select assigned seating, general admission, or a mix by defining each section. Assigned sections generate a seat map using the configured row prefix and seats per row.
- Venue capacity is the sum of section capacities; a schedule's total general-admission tier allocation cannot exceed its general-area capacity.
- Use primary keys, foreign keys, `NOT NULL`, `CHECK`, and `UNIQUE` constraints where appropriate.
- Store money using an exact numeric type such as `NUMERIC`, not floating-point types.
- Store timestamps consistently and document the timezone policy.
- Define booking, payment, and seat statuses explicitly, for example `PENDING`, `CONFIRMED`, `FAILED`, `HELD`, `AVAILABLE`, and `BOOKED`.
- Use transactions for operations that update multiple related booking records.

### MongoDB collections

- `event_metadata`: optional flexible fields such as performer details, language, age guidance, tags, or event-specific attributes.
- `activity_logs`: application activity records useful for debugging and auditing.

Avoid duplicating critical transactional booking state in MongoDB.

## Project Visuals & Screenshots

### Seat-Selection & Booking UI
The interactive seat layout grid allows customers to view real-time available, held, and booked seats, select desired spots, and proceed with instant reservation:

![Seat Selection UI](docs/seat-selection.png)

## Project Structure

The following is a suggested structure. Adapt filenames as implementation evolves.

```text
multi-event-booking/
├── backend/
│   ├── app/
│   │   ├── main.py
│   │   ├── core/
│   │   │   └── config.py
│   │   ├── db/
│   │   │   ├── postgres.py
│   │   │   └── mongodb.py
│   │   ├── models/
│   │   ├── schemas/
│   │   ├── api/
│   │   │   └── routes/
│   │   └── services/
│   ├── tests/
│   └── requirements.txt
├── frontend/
│   ├── index.html
│   └── src/
│       ├── js/
│       └── css/
├── database/
│   ├── schema.sql
│   ├── seed.sql
│   └── queries.sql
├── docs/
│   ├── requirements.md
│   ├── er-diagram.md
│   ├── dfd.md
│   ├── normalization.md
│   ├── sql-evidence.sql
│   └── validation.md
├── .env.example
├── .gitignore
└── README.md
```

## Prerequisites

Install the following before starting:

- Python 3.11 or newer
- PostgreSQL and a client such as pgAdmin
- MongoDB Community Server or MongoDB Atlas, plus MongoDB Compass if desired
- Git
- VS Code or another code editor
- Postman or Bruno for API testing
- A modern web browser

## Getting Started

### 1. Clone the repository

Replace the placeholder URL with your team's actual GitHub repository URL.

```bash
git clone https://github.com/<your-username>/<your-repository>.git
cd <your-repository>
```

### 2. Create and activate a Python virtual environment

From the repository root:

**Windows (PowerShell)**

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
```

**macOS / Linux**

```bash
python3 -m venv .venv
source .venv/bin/activate
```

### 3. Install backend dependencies

From the repository root:

```powershell
cd backend
pip install -r requirements.txt
```

The requirements file includes the packages needed by the current API, including `email-validator` for validating registration email addresses. Add future backend dependencies there so setup stays reproducible.

### 4. Create the PostgreSQL database

Start PostgreSQL, then create a database. For example, in `psql`:

```sql
CREATE DATABASE event_booking;
```

Configure a database role with only the permissions required by the application. Do not use a database superuser as the application's production account.

For a new database, run the schema and seed commands. For an existing database from the previous project version, run only the additive migration once before restarting the updated backend:

Example with `psql`:

```bash
psql -U <db_user> -d event_booking -f database/schema.sql
psql -U <db_user> -d event_booking -f database/seed.sql
```

Existing database only:

```bash
psql -U <db_user> -d event_booking -f database/migrations/001_venue_owner_ticket_inventory.sql
```

Run these commands from the repository root; adjust paths if your files are located elsewhere.

### 5. Configure MongoDB

Run MongoDB locally or create a database in MongoDB Atlas. Put `MONGODB_URI` in the ignored root-level `atlas-credentials.env` to override the URI in `.env`, or configure it in `.env` directly. The app creates the `event_metadata` and `activity_logs` collections as needed. Metadata endpoints require MongoDB; booking transactions remain in PostgreSQL if MongoDB is unavailable.

MongoDB is optional for core booking operations. `GET /health` reports its connection separately without making MongoDB a readiness requirement.

### 6. Configure environment variables

Create a local `.env` file based on `.env.example`. The Atlas connection can be kept in `atlas-credentials.env`; when both files define `MONGODB_URI`, the Atlas file wins. Never commit `.env`, `atlas-credentials.env`, or real credentials.

See [Environment Variables](#environment-variables) for the expected names.

## Environment Variables

Example `.env.example`:

```dotenv
APP_NAME=Multi-Event Booking Platform
APP_ENV=development
APP_HOST=127.0.0.1
APP_PORT=8000

POSTGRES_HOST=localhost
POSTGRES_PORT=5432
POSTGRES_DB=event_booking
POSTGRES_USER=your_db_user
POSTGRES_PASSWORD=change_me

MONGODB_URI=mongodb://localhost:27017
MONGODB_DB=event_booking_logs
BOOKING_HOLD_MINUTES=15

# Set a strong local-only value.
SECRET_KEY=replace_with_a_long_random_secret
```

Adapt the names to match `backend/app/core/config.py`. Do not place real passwords, API keys, tokens, or production secrets in GitHub. If a secret is accidentally committed, revoke or rotate it.

## Running the Application

After configuring PostgreSQL and MongoDB, start the API from the `backend` directory:

```powershell
..\.venv\Scripts\Activate.ps1
uvicorn app.main:app --reload
```

Expected local URLs, if using the default configuration:

- API base: `http://127.0.0.1:8000`
- Interactive Swagger documentation: `http://127.0.0.1:8000/docs`
- ReDoc documentation: `http://127.0.0.1:8000/redoc`

`GET /health` reports PostgreSQL readiness and MongoDB connectivity without exposing credentials.

### Run the frontend

Start the API first, then open a second PowerShell terminal at the repository root:

```powershell
cd frontend
python -m http.server 5500
```

Open `http://127.0.0.1:5500` in your browser. The frontend calls the API at `http://127.0.0.1:8000`; change `API_BASE_URL` in `frontend/src/js/app.js` if you run the API on another address. Sign in or create an account first, then choose customer or venue owner during signup. Customers can search events, select assigned seats or priced ticket tiers, confirm a demo booking without payment, cancel it before the event starts, and review bookings. Venue owners can create a venue profile and layout, publish events/schedules, configure prices and ticket caps, add metadata, and see inventory/sales totals.

For a local demo, `database/seed.sql` creates admin, organizer, and customer accounts whose password is `secret`. These fixed demo credentials are for a local development database only; change or remove them before exposing the application.

## Core Booking Workflow

A booking must be protected by backend validation and database transactions—not just by disabling a button in the frontend.

1. The user selects an event schedule and available seats.
2. The backend conditionally updates each requested schedule-specific seat only while its status is `AVAILABLE`.
3. If every seat is not claimed, the transaction rolls back and the API returns a conflict.
4. It creates a pending booking and associated booking items in the same transaction.
5. In the customer UI, demo checkout bypasses payment and confirms the booking while marking seats booked or tickets sold in the same transaction. The API's optional simulated payment endpoint remains available for testing pending, success, and failure behavior.
6. A customer may cancel a pending or confirmed booking before the event starts; the transaction changes its status and releases held/booked seats or reserved/sold ticket quantities.
7. No real payment or refund is processed.

### Concurrency and double-booking prevention

- Enforce uniqueness for each `(schedule_id, seat_id)` inventory record and `(schedule_id, ticket tier name)`.
- Use transactions and suitable row locks or conditional updates.
- Check that the number of seats successfully claimed equals the number requested; otherwise roll back the operation.
- Prevent duplicate payment processing and confirmation when a pending booking is submitted concurrently.
- Define and test a hold-expiration policy.
- Never trust availability data previously shown by the frontend.
- Add tests in which two concurrent requests attempt to book the same seat; only one should succeed.

Seat claims use conditional `UPDATE ... WHERE status = AVAILABLE` statements, and general-admission tiers use a conditional capacity update. If the full requested inventory is not claimed, the transaction rolls back. The concurrency regression test verifies only one overlapping reservation can claim each unit of inventory.

## Project Documentation

- [Requirements and use cases](docs/requirements.md)
- [ER diagram](docs/er-diagram.md)
- [Data-flow diagrams](docs/dfd.md)
- [Normalization notes](docs/normalization.md)
- [SQL query evidence](docs/sql-evidence.sql)
- [Validation record and known limits](docs/validation.md)
- [Seat-selection browser screenshot](docs/seat-selection.png)

## Demo walkthrough

1. Configure the local `.env` and `atlas-credentials.env`, create a PostgreSQL database, then run `database/schema.sql` once and `database/seed.sql` (existing installations run the migration instead of re-running the schema).
2. Start FastAPI and the static frontend using the commands in [Running the Application](#running-the-application).
3. Browse the seeded Bangalore Jazz Night, open a schedule, and inspect the available seats.
4. Sign up as a customer, confirm an assigned-seat or general-admission demo booking without payment, then cancel it before the event starts to verify inventory is released.
5. Create another account as a venue owner. Register a venue by defining assigned/general sections, create an event and a schedule, set section prices and general-admission ticket tiers, then review sales/availability in the owner dashboard.
6. Review customer booking history and confirm service connectivity at `/health`.

The local seed accounts are documented in [Running the Application](#running-the-application). Do not use them outside a local development database.



## API Roadmap

The current API provides these endpoints:

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/health` | Health check |
| `GET` | `/api/categories` | List event categories |
| `GET` | `/api/venues` | List venues |
| `GET` | `/api/venues/{venue_id}` | Venue profile, layout, and sections |
| `POST` | `/api/auth/register` | Register a user |
| `POST` | `/api/auth/login` | Authenticate a user |
| `GET` | `/api/auth/me` | Current user profile |
| `GET` | `/api/events` | List and filter events |
| `GET` | `/api/events/{event_id}` | Event details |
| `GET` | `/api/events/{event_id}/schedules` | List event schedules |
| `GET` | `/api/events/{event_id}/metadata` | Read optional MongoDB metadata |
| `GET` | `/api/schedules/{schedule_id}/seats` | View schedule-specific seat availability |
| `GET` | `/api/schedules/{schedule_id}/tickets` | View priced ticket tiers and availability |
| `POST` | `/api/bookings` | Create a booking / claim seats; `bypass_payment: true` confirms immediately without a charge |
| `GET` | `/api/bookings/me` | View the authenticated user's bookings |
| `GET` | `/api/bookings/{booking_id}` | View a booking |
| `POST` | `/api/bookings/{booking_id}/cancel` | Cancel before the event starts and release inventory |
| `POST` | `/api/bookings/{booking_id}/payment` | Simulate a payment outcome or bypass payment for a pending booking |
| `GET` | `/api/organizer/events/me` | List the organizer's events |
| `POST` | `/api/organizer/events` | Create an event (organizer role) |
| `GET` | `/api/organizer/venues/me` | List venues owned by the current owner |
| `POST` | `/api/organizer/venues` | Create venue profile and assigned/general sections |
| `POST` | `/api/organizer/events/{event_id}/schedules` | Create a schedule (organizer role) |
| `GET` | `/api/organizer/schedules/{schedule_id}/inventory` | View schedule capacity, holds, sold, and available tickets |
| `PUT` | `/api/organizer/events/{event_id}/metadata` | Save optional MongoDB metadata |

Private endpoints use bearer-token authentication and role-based authorization. Request data is validated using Pydantic schemas.

## Testing and Data Integrity

Run the API tests from `backend`:

```powershell
$env:PYTEST_DISABLE_PLUGIN_AUTOLOAD = "1"
..\.venv\Scripts\python.exe -m pytest tests\test_api.py tests\test_postgres_concurrency.py -q
```

The PostgreSQL concurrency test uses the database configured in the root `.env` file. It skips if PostgreSQL cannot be reached; make sure the server is running and the configured credentials are valid before treating the full validation as complete.

The suite covers:

- User registration, login, and authorization
- Event creation, listing, filtering, and schedule management
- Foreign-key and uniqueness constraints
- Booking available seats successfully
- Rejecting unavailable or invalid seats
- Two concurrent requests attempting to book the same seat
- Two concurrent requests attempting payment for the same pending booking
- Payment success, failure, and retry behavior
- Releasing expired holds
- Preventing users from viewing or changing another user's bookings
- API input validation and expected HTTP status codes

Suggested tools:

- `pytest` for automated tests
- FastAPI `TestClient` or HTTPX for API tests
- Postman or Bruno for manual API checks
- PostgreSQL transactions and SQL constraints for database-level integrity

Keep test data separate from real data. Record expected and actual results in the project report.


## Development Roadmap

### Phase 1 — Design and database

- [x] Finalize requirements and use cases
- [x] Review the ER diagram and relational schema
- [x] Create PostgreSQL tables and constraints
- [x] Insert sample users, events, venues, schedules, and seats
- [x] Write SQL query evidence
- [x] Implement and test the core booking transaction

### Phase 2 — Backend APIs

- [x] Set up the FastAPI application structure
- [x] Configure environment-based settings and database connections
- [x] Implement event and schedule endpoints
- [x] Implement authentication and role authorization
- [x] Implement booking, demo payment bypass, simulated payment, and cancellation endpoints
- [x] Add validation and automated tests

### Phase 3 — MongoDB and frontend

- [x] Store flexible event metadata in MongoDB
- [x] Add appropriate activity logs
- [x] Build event discovery and details pages
- [x] Build schedule and seat-selection UI
- [x] Build checkout, booking confirmation, and booking history
- [x] Integrate frontend and backend

### Phase 4 — Validation and submission

- [x] Test concurrent booking and payment attempts
- [x] Verify core booking rollback and payment failure behavior
- [x] Add sample data and setup instructions
- [x] Prepare ER diagram, DFD, normalization, and SQL query evidence
- [x] Record limitations and future improvements
- [x] Complete README and demonstration walkthrough
- [x] Save a browser screenshot for project submission

## Contribution Guidelines

1. Create a branch for each feature or bug fix.
2. Use descriptive commits, such as `feat: add event listing endpoint` or `fix: prevent duplicate seat claims`.
3. Keep secrets and local environment files out of Git.
4. Update tests and documentation when changing behavior.
5. Open a pull request and request a teammate's review before merging.
6. Do not commit generated virtual environments, cache folders, database dumps containing private data, or local IDE settings.

Example `.gitignore` entries:

```gitignore
.venv/
venv/
__pycache__/
*.py[cod]
.env
.env.*
!.env.example
.pytest_cache/
.coverage
htmlcov/
.vscode/
.DS_Store
```

Review the ignore rules before committing to ensure that required project files are not excluded.

## Future Enhancements

- Real payment gateway integration using a provider's official sandbox
- Email or SMS booking notifications
- Seat-hold expiry worker and background jobs
- Redis caching for frequently accessed event listings
- Observability, structured logging, and metrics
- Deployment with Docker and a CI pipeline
- Accessibility improvements and mobile-first UI
- Analytics dashboard for organizers
- Load testing and documented performance measurements

## Learning Resources

- [FastAPI Documentation](https://fastapi.tiangolo.com/)
- [PostgreSQL Documentation](https://www.postgresql.org/docs/)
- [MongoDB Documentation](https://www.mongodb.com/docs/)
- [SQLAlchemy Documentation](https://docs.sqlalchemy.org/)
- [Pydantic Documentation](https://docs.pydantic.dev/)
- [MDN CSS Documentation](https://developer.mozilla.org/docs/Web/CSS)
- [Git Documentation](https://git-scm.com/doc)

---

## Project Information

- **Project:** Multi-Event Booking Platform
- **Project type:** DBMS PBL / Full-stack application
- **Status:** In development
- **Primary focus:** Database design, reliable booking transactions, and full-stack integration


