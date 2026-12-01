-- Migration 003: Production performance indexes
-- Safe to run multiple times (IF NOT EXISTS guards each index)

CREATE INDEX IF NOT EXISTS idx_events_active_category
    ON events (is_active, category_id);

CREATE INDEX IF NOT EXISTS idx_event_schedules_event_start
    ON event_schedules (event_id, start_time);

CREATE INDEX IF NOT EXISTS idx_event_seats_schedule_status
    ON event_seats (schedule_id, status);

CREATE INDEX IF NOT EXISTS idx_bookings_user_created
    ON bookings (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_booking_items_booking
    ON booking_items (booking_id);
