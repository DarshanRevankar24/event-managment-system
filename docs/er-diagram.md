# Entity-Relationship Diagram

The relational database owns identity, event inventory, bookings, and simulated payments. MongoDB documents are associated by integer `event_id` or booking/user IDs and do not control seat status.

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

Additional relational constraints are defined in [`../database/schema.sql`](../database/schema.sql) and [`../backend/app/models/models.py`](../backend/app/models/models.py).
