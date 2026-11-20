-- Migration 002: Add banner_color to venues and events, image_url to venues
-- Safe to run multiple times (IF NOT EXISTS guards each statement)
-- Applied: 2026-11-20

ALTER TABLE venues ADD COLUMN IF NOT EXISTS banner_color VARCHAR(20);
ALTER TABLE venues ADD COLUMN IF NOT EXISTS image_url VARCHAR(1000);
ALTER TABLE events ADD COLUMN IF NOT EXISTS banner_color VARCHAR(20);
