# Multi-Event Booking Platform

A full-stack event discovery and booking platform inspired by services such as BookMyShow and District. Users can explore events, view schedules and seat availability, make bookings, and review their booking history. Organizers can manage events and schedules, while administrators can oversee platform data.

> **Project status:** In development. This README describes the planned architecture and features; update the status and feature checklist as implementation progresses.

## Table of Contents

- [Overview](#overview)
- [Objectives](#objectives)
- [Features](#features)
- [Technology Stack](#technology-stack)
- [System Architecture](#system-architecture)
- [Database Design](#database-design)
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

- [ ] User registration and login
- [ ] Browse, search, and filter events
- [ ] View event details, venues, schedules, and prices
- [ ] Organizer event and schedule management
- [ ] Venue sections and seat inventory
- [ ] Create a booking and reserve available seats
- [ ] Simulated payment success/failure flow
- [ ] Booking confirmation and booking history
- [ ] Role-based access for users, organizers, and administrators

### Planned extensions

- [ ] Booking cancellation and refund records
- [ ] Waitlist for unavailable events
- [ ] Coupons and discounts
- [ ] Ratings and reviews
- [ ] Organizer dashboards and booking reports
- [ ] Activity logging and flexible event metadata in MongoDB

Payment processing is initially **simulated**. Do not store real card details or payment credentials.

## Technology Stack

| Layer | Technology | Purpose |
|---|---|---|
| Frontend | HTML, Tailwind CSS, JavaScript | Responsive user interface |
| Backend | Python, FastAPI | REST API and business logic |
| Primary database | PostgreSQL | Users, events, schedules, seats, bookings, and payments |
| Document database | MongoDB | Flexible event metadata and activity logs |
| API testing | Postman or Bruno | Manual endpoint testing |
| Version control | Git and GitHub | Collaboration and source history |

## System Architecture

```text
┌───────────────────────────────┐
│       Frontend (Web UI)       │
│     HTML + Tailwind + JS      │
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

## Database Design

### Main PostgreSQL entities

| Entity | Purpose |
|---|---|
| `users` | Customer, organizer, and administrator accounts |
| `event_categories` | Categories such as movies, concerts, and sports |
| `events` | Event title, description, category, and organizer |
| `venues` | Physical or virtual event venues |
| `venue_sections` | Sections, zones, or tiers within a venue |
| `seats` | Physical seats or defined capacity units |
| `event_schedules` | Specific date and time instances of an event |
| `event_seats` | Seat inventory and status for each schedule |
| `bookings` | Booking reference, user, status, and totals |
| `booking_items` | Seats or tickets included in a booking |
| `payments` | Simulated payment attempts and outcomes |

Possible later tables include `cancellations`, `refunds`, `waitlist_entries`, `reviews`, and `coupons`.

### Important schema decisions

- A physical seat is different from its availability for a particular event schedule.
- `event_seats` should associate a seat with a schedule and enforce a unique constraint on `(schedule_id, seat_id)`.
- Use primary keys, foreign keys, `NOT NULL`, `CHECK`, and `UNIQUE` constraints where appropriate.
- Store money using an exact numeric type such as `NUMERIC`, not floating-point types.
- Store timestamps consistently and document the timezone policy.
- Define booking, payment, and seat statuses explicitly, for example `PENDING`, `CONFIRMED`, `FAILED`, `HELD`, `AVAILABLE`, and `BOOKED`.
- Use transactions for operations that update multiple related booking records.

### MongoDB collections

- `event_metadata`: optional flexible fields such as performer details, language, age guidance, tags, or event-specific attributes.
- `activity_logs`: application activity records useful for debugging and auditing.

Avoid duplicating critical transactional booking state in MongoDB.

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
│   ├── er-diagram.png
│   ├── dfd.md
│   └── normalization.md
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

Once `database/schema.sql` is ready, run it against the new database using `psql` or pgAdmin. Then load sample data from `database/seed.sql`.

Example with `psql`:

```bash
psql -U <db_user> -d event_booking -f database/schema.sql
psql -U <db_user> -d event_booking -f database/seed.sql
```

Run these commands from the repository root; adjust paths if your files are located elsewhere.

### 5. Configure MongoDB

Run MongoDB locally or create a database in MongoDB Atlas. Configure the connection string in your local environment file. For Atlas credentials, you can put `MONGODB_URI` in the ignored root-level `atlas-credentials.env`; it overrides `MONGODB_URI` from `.env`. Create the planned collections when the backend initializes or through MongoDB Compass.

MongoDB is optional for the earliest database milestone, but should be connected before implementing the planned document-database features.

### 6. Configure environment variables

Create a local `.env` file based on `.env.example`. Never commit `.env`, `atlas-credentials.env`, or real credentials.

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

# Set a strong local-only value when authentication is implemented.
SECRET_KEY=replace_with_a_long_random_secret
```

Adapt the names to match `backend/app/core/config.py`. Do not place real passwords, API keys, tokens, or production secrets in GitHub. If a secret is accidentally committed, revoke or rotate it.

## Running the Application

After creating `backend/app/main.py` and configuring the database connections, start the API from the `backend` directory:

```bash
uvicorn app.main:app --reload
```

Expected local URLs, if using the default configuration:

- API base: `http://127.0.0.1:8000`
- Interactive Swagger documentation: `http://127.0.0.1:8000/docs`
- ReDoc documentation: `http://127.0.0.1:8000/redoc`

These URLs will work once the FastAPI application and its routes have been implemented.

For an initial health-check endpoint, consider `GET /health`. It should report application status and, if desired, database connectivity without exposing credentials or sensitive system information.

### Run the frontend

Start the API first, then open a second PowerShell terminal at the repository root:

```powershell
cd frontend
python -m http.server 5500
```

Open `http://127.0.0.1:5500` in your browser. The frontend calls the API at `http://127.0.0.1:8000`; change `API_BASE_URL` in `frontend/src/js/app.js` if you run the API on another address. The page supports event search, registration and login, schedule/seat selection, booking history, and simulated payment success or failure. MongoDB is not needed for these flows.

The current `GET /health` checks PostgreSQL, which is required by the API. MongoDB is optional and is not checked, so the health endpoint remains usable before MongoDB is installed or configured.

## Core Booking Workflow

A booking must be protected by backend validation and database transactions—not just by disabling a button in the frontend.

1. The user selects an event schedule and available seats.
2. The backend begins a PostgreSQL transaction.
3. It atomically claims the selected schedule-specific seats only if they are still available, or locks the relevant rows before checking and updating them.
4. It creates a pending booking and associated booking items.
5. The application simulates a payment attempt.
6. On success, the booking becomes confirmed and the seats become booked in the same transaction.
7. On failure, the booking is marked failed and the seats are released safely.
8. If temporary holds are implemented, expired holds must be released by a controlled expiry process.

### Concurrency and double-booking prevention

- Enforce uniqueness for each `(schedule_id, seat_id)` inventory record.
- Use transactions and suitable row locks or conditional updates.
- Check that the number of seats successfully claimed equals the number requested; otherwise roll back the operation.
- Make payment/confirmation operations idempotent so retries do not create duplicate confirmations.
- Define and test a hold-expiration policy.
- Never trust availability data previously shown by the frontend.
- Add tests in which two concurrent requests attempt to book the same seat; only one should succeed.

The exact SQL and transaction implementation should be documented in the database and backend code.

## API Roadmap

These are proposed endpoints, not a claim that they are already implemented.

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/health` | Health check |
| `POST` | `/api/auth/register` | Register a user |
| `POST` | `/api/auth/login` | Authenticate a user |
| `GET` | `/api/events` | List and filter events |
| `GET` | `/api/events/{event_id}` | Event details |
| `GET` | `/api/events/{event_id}/schedules` | List event schedules |
| `GET` | `/api/schedules/{schedule_id}/seats` | View schedule-specific seat availability |
| `POST` | `/api/bookings` | Create a booking / claim seats |
| `GET` | `/api/bookings/me` | View the authenticated user's bookings |
| `GET` | `/api/bookings/{booking_id}` | View a booking |
| `POST` | `/api/bookings/{booking_id}/payment` | Simulate payment outcome |
| `POST` | `/api/organizer/events` | Create an event (organizer role) |
| `POST` | `/api/organizer/events/{event_id}/schedules` | Create a schedule (organizer role) |

Protect private endpoints with authentication and role-based authorization. Validate all request data using Pydantic schemas and return consistent error responses.

## Testing and Data Integrity

The test plan should cover:

- User registration, login, and authorization
- Event creation, listing, filtering, and schedule management
- Foreign-key and uniqueness constraints
- Booking available seats successfully
- Rejecting unavailable or invalid seats
- Two concurrent users attempting to book the same seat
- Payment success, failure, and retry behavior
- Releasing expired holds and handling cancellations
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

- [ ] Finalize requirements and use cases
- [ ] Review the ER diagram and relational schema
- [ ] Create PostgreSQL tables and constraints
- [ ] Insert sample users, events, venues, schedules, and seats
- [ ] Write and test important SQL queries
- [ ] Implement and test the core booking transaction

### Phase 2 — Backend APIs

- [ ] Set up the FastAPI application structure
- [ ] Configure environment-based settings and database connections
- [ ] Implement event and schedule endpoints
- [ ] Implement authentication and role authorization
- [ ] Implement booking and simulated payment endpoints
- [ ] Add validation, consistent errors, and automated tests

### Phase 3 — MongoDB and frontend

- [ ] Store flexible event metadata in MongoDB
- [ ] Add appropriate activity logs
- [ ] Build event discovery and details pages
- [ ] Build schedule and seat-selection UI
- [ ] Build checkout, booking confirmation, and booking history
- [ ] Integrate frontend and backend

### Phase 4 — Validation and submission

- [ ] Test concurrent booking attempts
- [ ] Verify constraints, rollback behavior, and payment failure handling
- [ ] Add sample data and repeatable setup instructions
- [ ] Prepare ER diagram, DFD, normalization, SQL query evidence, and screenshots
- [ ] Record limitations and possible future improvements
- [ ] Complete README and demonstration walkthrough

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
- [Tailwind CSS Documentation](https://tailwindcss.com/docs)
- [Git Documentation](https://git-scm.com/doc)

---

## Project Information

- **Project:** Multi-Event Booking Platform
- **Project type:** DBMS PBL / Full-stack application
- **Status:** In development
- **Primary focus:** Database design, reliable booking transactions, and full-stack integration

*Update this README as features are implemented. Keep the setup instructions, screenshots, schema, and API list aligned with the actual repository.*
