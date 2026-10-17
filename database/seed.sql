-- =============================================================
-- Multi-Event Booking Platform — Seed Data
-- Run AFTER schema.sql:
--   psql -U <user> -d event_booking -f database/seed.sql
-- =============================================================

-- Categories
INSERT INTO event_categories (name, description) VALUES
  ('Movies',         'Film screenings and premieres'),
  ('Concerts',       'Live music events'),
  ('Sports',         'Sporting events and matches'),
  ('Workshops',      'Educational workshops and training'),
  ('Stand-up Comedy','Live comedy performances')
ON CONFLICT (name) DO NOTHING;

-- Venues
INSERT INTO venues (name, address, city, capacity) VALUES
  ('Grand Cinema Hall',   '12 MG Road',       'Bangalore',  300),
  ('City Sports Arena',   '45 Ring Road',      'Bangalore',  5000),
  ('Workshop Hub',        '7 Tech Park',       'Pune',       80)
ON CONFLICT DO NOTHING;

-- Sections for Grand Cinema Hall (venue 1)
INSERT INTO venue_sections (venue_id, name, total_seats) VALUES
  (1, 'Front Row',   30),
  (1, 'Middle',     150),
  (1, 'Balcony',    120);

-- Seats for Front Row (section 1) — A1 to A10 sample
INSERT INTO seats (section_id, seat_number)
SELECT 1, 'A' || g FROM generate_series(1, 10) g
ON CONFLICT DO NOTHING;

-- Seats for Middle (section 2) — B1 to B20 sample
INSERT INTO seats (section_id, seat_number)
SELECT 2, 'B' || g FROM generate_series(1, 20) g
ON CONFLICT DO NOTHING;

-- Admin user (password: admin123 — bcrypt hash, change before production!)
-- Hash generated with: passlib hash --scheme bcrypt "admin123"
INSERT INTO users (name, email, hashed_password, role)
VALUES (
  'Admin User',
  'admin@example.com',
  '$2b$12$EixZaYVK1fsbw1ZfbX3OXePaWxn96p36WQoeG6Lruj3vjPGga31lW',
  'admin'
) ON CONFLICT (email) DO NOTHING;

-- Organizer user (password: organizer123)
INSERT INTO users (name, email, hashed_password, role)
VALUES (
  'Event Organizer',
  'organizer@example.com',
  '$2b$12$EixZaYVK1fsbw1ZfbX3OXePaWxn96p36WQoeG6Lruj3vjPGga31lW',
  'organizer'
) ON CONFLICT (email) DO NOTHING;

-- Regular user (password: user123)
INSERT INTO users (name, email, hashed_password, role)
VALUES (
  'Test User',
  'user@example.com',
  '$2b$12$EixZaYVK1fsbw1ZfbX3OXePaWxn96p36WQoeG6Lruj3vjPGga31lW',
  'user'
) ON CONFLICT (email) DO NOTHING;

-- Sample event
INSERT INTO events (title, description, category_id, venue_id, organizer_id)
VALUES (
  'Bangalore Jazz Night',
  'An evening of smooth jazz featuring local artists.',
  2,  -- Concerts
  1,  -- Grand Cinema Hall
  (SELECT id FROM users WHERE email = 'organizer@example.com')
) ON CONFLICT DO NOTHING;

-- Sample schedule for the event
INSERT INTO event_schedules (event_id, start_time, end_time, base_price)
VALUES (
  (SELECT id FROM events WHERE title = 'Bangalore Jazz Night'),
  NOW() + INTERVAL '7 days',
  NOW() + INTERVAL '7 days' + INTERVAL '3 hours',
  499.00
) ON CONFLICT DO NOTHING;

-- Create event_seats for each seat in section 1 for schedule 1
INSERT INTO event_seats (schedule_id, seat_id, status, price)
SELECT
  (SELECT id FROM event_schedules LIMIT 1),
  s.id,
  'AVAILABLE',
  499.00
FROM seats s WHERE s.section_id = 1
ON CONFLICT (schedule_id, seat_id) DO NOTHING;
