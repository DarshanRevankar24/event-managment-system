-- Apply once to an existing PostgreSQL database before starting the updated app.
-- psql -U <user> -d event_booking -f database/migrations/001_venue_owner_ticket_inventory.sql

ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'venue_owner';

ALTER TABLE users
    ADD COLUMN IF NOT EXISTS phone VARCHAR(30),
    ADD COLUMN IF NOT EXISTS business_name VARCHAR(200);

ALTER TABLE venues
    ADD COLUMN IF NOT EXISTS venue_type VARCHAR(40) NOT NULL DEFAULT 'other',
    ADD COLUMN IF NOT EXISTS layout_description TEXT,
    ADD COLUMN IF NOT EXISTS owner_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL;

ALTER TABLE venue_sections
    ADD COLUMN IF NOT EXISTS inventory_mode VARCHAR(20) NOT NULL DEFAULT 'assigned';

ALTER TABLE venue_sections
    ADD CONSTRAINT ck_venue_section_inventory_mode
    CHECK (inventory_mode IN ('assigned', 'general'));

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

ALTER TABLE booking_items
    ALTER COLUMN event_seat_id DROP NOT NULL,
    ADD COLUMN IF NOT EXISTS ticket_type_id INTEGER REFERENCES event_ticket_types(id),
    ADD COLUMN IF NOT EXISTS quantity INTEGER NOT NULL DEFAULT 1;

ALTER TABLE booking_items
    ADD CONSTRAINT ck_booking_item_inventory_source
    CHECK (
        (event_seat_id IS NOT NULL AND ticket_type_id IS NULL AND quantity = 1)
        OR (event_seat_id IS NULL AND ticket_type_id IS NOT NULL AND quantity > 0)
    );
