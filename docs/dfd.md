# Data-Flow Diagrams

## Context diagram

```mermaid
flowchart LR
    Guest[Guest] -->|search and event requests| Platform((Event Booking Platform))
    Customer[Customer] -->|credentials, seat selection, simulated payment| Platform
    Organizer[Organizer] -->|event, schedule, metadata changes| Platform
    Platform -->|events, seat availability, booking status| Guest
    Platform -->|tokens, booking confirmation, history| Customer
    Platform -->|event management results| Organizer
    Platform <-->|transactional data| PostgreSQL[(PostgreSQL)]
    Platform <-->|flexible metadata and audit events| MongoDB[(MongoDB)]
```

## Level 1 booking flow

```mermaid
flowchart TD
    Customer[Customer] --> P1[1. Authenticate]
    P1 <-->|user and password hash| PG[(PostgreSQL)]
    Customer --> P2[2. Select schedule and seats]
    P2 <-->|events and inventory| PG
    P2 --> P3[3. Claim seats and create pending booking]
    P3 -->|conditional seat updates and booking rows| PG
    P3 --> P4[4. Simulate payment]
    P4 -->|payment attempt and final booking status| PG
    P4 -->|non-sensitive audit event| Mongo[(MongoDB)]
    P4 -->|confirmation or failure| Customer
    Organizer[Organizer] --> P5[5. Manage event and metadata]
    P5 <-->|events and schedules| PG
    P5 <-->|event metadata document| Mongo
```

PostgreSQL commits a booking and its seat state together. MongoDB is not part of that transaction: audit writes are best-effort and report failures in server logs; metadata endpoints return an explicit service-unavailable response if MongoDB cannot be reached.
