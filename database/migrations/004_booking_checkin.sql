-- Migration 004: Add checked_in_at timestamp to bookings for venue gate check-in
-- Safe to run multiple times (IF NOT EXISTS guards the column)

ALTER TABLE bookings ADD COLUMN IF NOT EXISTS checked_in_at TIMESTAMPTZ;
