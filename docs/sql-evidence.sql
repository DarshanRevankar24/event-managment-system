-- 1. Search active events by optional city/category and text.
SELECT e.id, e.title, c.name AS category, v.name AS venue, v.city
FROM events AS e
JOIN event_categories AS c ON c.id = e.category_id
JOIN venues AS v ON v.id = e.venue_id
WHERE e.is_active
  AND (:category_id IS NULL OR e.category_id = :category_id)
  AND (:city IS NULL OR v.city ILIKE '%' || :city || '%')
  AND (:search IS NULL OR e.title ILIKE '%' || :search || '%'
       OR e.description ILIKE '%' || :search || '%')
ORDER BY e.created_at DESC
LIMIT :limit OFFSET :skip;

-- 2. Schedule inventory and its current availability.
SELECT es.id AS event_seat_id, sec.name AS section, s.seat_number,
       es.status, es.price
FROM event_seats AS es
JOIN seats AS s ON s.id = es.seat_id
JOIN venue_sections AS sec ON sec.id = s.section_id
WHERE es.schedule_id = :schedule_id
ORDER BY sec.name, s.seat_number;

-- 3. A customer's booking history with purchased seats.
SELECT b.booking_ref, b.status, b.total_amount, b.created_at,
       bi.schedule_id, s.seat_number, bi.price_paid
FROM bookings AS b
JOIN booking_items AS bi ON bi.booking_id = b.id
JOIN event_seats AS es ON es.id = bi.event_seat_id
JOIN seats AS s ON s.id = es.seat_id
WHERE b.user_id = :user_id
ORDER BY b.created_at DESC, bi.id;

-- 4. Confirmed simulated sales grouped by event.
SELECT e.id, e.title, COUNT(DISTINCT b.id) AS confirmed_bookings,
       SUM(bi.price_paid) AS simulated_revenue
FROM events AS e
JOIN event_schedules AS sch ON sch.event_id = e.id
JOIN booking_items AS bi ON bi.schedule_id = sch.id
JOIN bookings AS b ON b.id = bi.booking_id AND b.status = 'CONFIRMED'
JOIN payments AS p ON p.booking_id = b.id AND p.status = 'SUCCESS'
GROUP BY e.id, e.title
ORDER BY simulated_revenue DESC;
