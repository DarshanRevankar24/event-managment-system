-- =============================================================
-- Multi-Event Booking Platform — repeatable local demo seed
-- Run after database/schema.sql:
--   psql -U <user> -d event_booking -f database/seed.sql
-- Demo users all use password "secret"; local development only.
-- =============================================================

BEGIN;

INSERT INTO event_categories (name, description) VALUES
  ('Movies', 'Film screenings and premieres'),
  ('Concerts', 'Live music events'),
  ('Sports', 'Sporting events and matches'),
  ('Workshops', 'Educational workshops and training'),
  ('Stand-up Comedy', 'Live comedy performances')
ON CONFLICT (name) DO NOTHING;

INSERT INTO venues (name, address, city, capacity)
SELECT seed.name, seed.address, seed.city, seed.capacity
FROM (VALUES
  ('Grand Cinema Hall', '12 MG Road', 'Bangalore', 300),
  ('City Sports Arena', '45 Ring Road', 'Bangalore', 5000),
  ('Workshop Hub', '7 Tech Park', 'Pune', 80)
) AS seed(name, address, city, capacity)
WHERE NOT EXISTS (
  SELECT 1 FROM venues v WHERE v.name = seed.name AND v.city = seed.city
);

INSERT INTO venue_sections (venue_id, name, total_seats)
SELECT v.id, section_seed.name, section_seed.total_seats
FROM (VALUES
  ('Grand Cinema Hall', 'Front Row', 30),
  ('Grand Cinema Hall', 'Middle', 150),
  ('Grand Cinema Hall', 'Balcony', 120)
) AS section_seed(venue_name, name, total_seats)
JOIN venues v ON v.name = section_seed.venue_name AND v.city = 'Bangalore'
WHERE NOT EXISTS (
  SELECT 1
  FROM venue_sections existing
  WHERE existing.venue_id = v.id AND existing.name = section_seed.name
);

INSERT INTO seats (section_id, seat_number)
SELECT vs.id, 'A' || seat.number
FROM venue_sections vs
JOIN venues v ON v.id = vs.venue_id
CROSS JOIN generate_series(1, 10) AS seat(number)
WHERE v.name = 'Grand Cinema Hall'
  AND vs.name = 'Front Row'
ON CONFLICT (section_id, seat_number) DO NOTHING;

INSERT INTO seats (section_id, seat_number)
SELECT vs.id, 'B' || seat.number
FROM venue_sections vs
JOIN venues v ON v.id = vs.venue_id
CROSS JOIN generate_series(1, 20) AS seat(number)
WHERE v.name = 'Grand Cinema Hall'
  AND vs.name = 'Middle'
ON CONFLICT (section_id, seat_number) DO NOTHING;

INSERT INTO users (name, email, hashed_password, role) VALUES
  ('Admin User', 'admin@example.com',
   '$2b$12$EixZaYVK1fsbw1ZfbX3OXePaWxn96p36WQoeG6Lruj3vjPGga31lW', 'admin'),
  ('Event Organizer', 'organizer@example.com',
   '$2b$12$EixZaYVK1fsbw1ZfbX3OXePaWxn96p36WQoeG6Lruj3vjPGga31lW', 'organizer'),
  ('Test User', 'user@example.com',
   '$2b$12$EixZaYVK1fsbw1ZfbX3OXePaWxn96p36WQoeG6Lruj3vjPGga31lW', 'user')
ON CONFLICT (email) DO NOTHING;

INSERT INTO events (title, description, category_id, venue_id, organizer_id)
SELECT
  'Bangalore Jazz Night',
  'An evening of smooth jazz featuring local artists.',
  category.id,
  venue.id,
  organizer.id
FROM event_categories category
JOIN venues venue ON venue.name = 'Grand Cinema Hall' AND venue.city = 'Bangalore'
JOIN users organizer ON organizer.email = 'organizer@example.com'
WHERE category.name = 'Concerts'
  AND NOT EXISTS (
    SELECT 1
    FROM events existing
    WHERE existing.title = 'Bangalore Jazz Night'
      AND existing.venue_id = venue.id
      AND existing.organizer_id = organizer.id
  );

INSERT INTO event_schedules (event_id, start_time, end_time, base_price)
SELECT
  evt.id,
  date_trunc('day', now() + INTERVAL '7 days') + INTERVAL '18 hours',
  date_trunc('day', now() + INTERVAL '7 days') + INTERVAL '21 hours',
  499.00
FROM events evt
WHERE evt.title = 'Bangalore Jazz Night'
  AND NOT EXISTS (
    SELECT 1
    FROM event_schedules existing
    WHERE existing.event_id = evt.id
      AND existing.start_time::date = (now() + INTERVAL '7 days')::date
  );

INSERT INTO event_seats (schedule_id, seat_id, status, price)
SELECT schedule.id, seat.id, 'AVAILABLE', 499.00
FROM events evt
JOIN event_schedules schedule ON schedule.event_id = evt.id
JOIN venues venue ON venue.id = evt.venue_id
JOIN venue_sections vs ON vs.venue_id = venue.id AND vs.name = 'Front Row'
JOIN seats seat ON seat.section_id = vs.id
WHERE evt.title = 'Bangalore Jazz Night'
  AND schedule.start_time::date = (now() + INTERVAL '7 days')::date
ON CONFLICT (schedule_id, seat_id) DO NOTHING;

COMMIT;
