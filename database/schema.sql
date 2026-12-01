-- =============================================================
-- Multi-Event Booking Platform — PostgreSQL Schema
-- Run: psql -U <user> -d event_booking -f database/schema.sql
-- =============================================================

-- Enumerations
CREATE TYPE user_role     AS ENUM ('user', 'organizer', 'venue_owner', 'admin');
CREATE TYPE seat_status   AS ENUM ('AVAILABLE', 'HELD', 'BOOKED');
CREATE TYPE booking_status AS ENUM ('PENDING', 'CONFIRMED', 'FAILED', 'CANCELLED');
CREATE TYPE payment_status AS ENUM ('PENDING', 'SUCCESS', 'FAILED', 'REFUNDED');

-- Users
CREATE TABLE IF NOT EXISTS users (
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

-- Event categories
CREATE TABLE IF NOT EXISTS event_categories (
    id          SERIAL PRIMARY KEY,
    name        VARCHAR(100) NOT NULL UNIQUE,
    description TEXT
);

-- Venues
CREATE TABLE IF NOT EXISTS venues (
    id       SERIAL PRIMARY KEY,
    name     VARCHAR(200) NOT NULL,
    address  TEXT,
    city     VARCHAR(100),
    capacity INTEGER CHECK (capacity > 0),
    venue_type VARCHAR(40) NOT NULL DEFAULT 'other',
    layout_description TEXT,
    owner_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL
);

-- Venue sections / zones
CREATE TABLE IF NOT EXISTS venue_sections (
    id          SERIAL PRIMARY KEY,
    venue_id    INTEGER NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
    name        VARCHAR(100) NOT NULL,
    total_seats INTEGER NOT NULL CHECK (total_seats > 0),
    inventory_mode VARCHAR(20) NOT NULL DEFAULT 'assigned'
        CHECK (inventory_mode IN ('assigned', 'general'))
);

-- Physical seats
CREATE TABLE IF NOT EXISTS seats (
    id          SERIAL PRIMARY KEY,
    section_id  INTEGER NOT NULL REFERENCES venue_sections(id) ON DELETE CASCADE,
    seat_number VARCHAR(20) NOT NULL,
    UNIQUE (section_id, seat_number)
);

-- Events
CREATE TABLE IF NOT EXISTS events (
    id           SERIAL PRIMARY KEY,
    title        VARCHAR(200) NOT NULL,
    description  TEXT,
    category_id  INTEGER NOT NULL REFERENCES event_categories(id),
    venue_id     INTEGER NOT NULL REFERENCES venues(id),
    organizer_id INTEGER NOT NULL REFERENCES users(id),
    is_active    BOOLEAN NOT NULL DEFAULT TRUE,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Event schedules (specific date/time instances)
CREATE TABLE IF NOT EXISTS event_schedules (
    id         SERIAL PRIMARY KEY,
    event_id   INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    start_time TIMESTAMPTZ NOT NULL,
    end_time   TIMESTAMPTZ,
    base_price NUMERIC(10,2) NOT NULL CHECK (base_price >= 0)
);

-- Seat inventory per schedule
CREATE TABLE IF NOT EXISTS event_seats (
    id          SERIAL PRIMARY KEY,
    schedule_id INTEGER NOT NULL REFERENCES event_schedules(id) ON DELETE CASCADE,
    seat_id     INTEGER NOT NULL REFERENCES seats(id) ON DELETE CASCADE,
    status      seat_status NOT NULL DEFAULT 'AVAILABLE',
    price       NUMERIC(10,2) NOT NULL CHECK (price >= 0),
    UNIQUE (schedule_id, seat_id)
);

-- General-admission tiers and their capacity for a specific schedule
CREATE TABLE IF NOT EXISTS event_ticket_types (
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

-- Bookings
CREATE TABLE IF NOT EXISTS bookings (
    id           SERIAL PRIMARY KEY,
    user_id      INTEGER NOT NULL REFERENCES users(id),
    status       booking_status NOT NULL DEFAULT 'PENDING',
    total_amount NUMERIC(10,2) NOT NULL CHECK (total_amount >= 0),
    booking_ref  VARCHAR(20)   NOT NULL UNIQUE,
    created_at   TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    checked_in_at TIMESTAMPTZ
);

-- Booking line items
CREATE TABLE IF NOT EXISTS booking_items (
    id             SERIAL PRIMARY KEY,
    booking_id     INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
    event_seat_id  INTEGER REFERENCES event_seats(id),
    ticket_type_id INTEGER REFERENCES event_ticket_types(id),
    schedule_id    INTEGER NOT NULL REFERENCES event_schedules(id),
    quantity       INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
    price_paid     NUMERIC(10,2) NOT NULL CHECK (price_paid >= 0),
    CHECK (
        (event_seat_id IS NOT NULL AND ticket_type_id IS NULL AND quantity = 1)
        OR (event_seat_id IS NULL AND ticket_type_id IS NOT NULL)
    )
);

-- Payments
CREATE TABLE IF NOT EXISTS payments (
    id           SERIAL PRIMARY KEY,
    booking_id   INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
    amount       NUMERIC(10,2) NOT NULL CHECK (amount >= 0),
    status       payment_status NOT NULL DEFAULT 'PENDING',
    method       VARCHAR(50),
    attempted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
