# Data-Flow Diagrams

## Context diagram

```mermaid
flowchart LR
    Guest[Guest] -->|search and event requests| Platform((Event Booking Platform))
    Customer[Customer] -->|credentials, seat selection, booking or cancellation| Platform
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
    Customer --> P2[2. Select schedule and inventory]
    P2 <-->|events and inventory| PG
    P2 --> P3[3. Confirm demo booking or create pending API hold]
    P3 -->|atomic inventory and booking updates; bypass payment record| PG
    P3 -->|booking audit event| Mongo
    P3 -->|confirmation| Customer
    P3 --> P4[4. Optional simulated payment for pending API booking]
    P4 -->|payment attempt and final booking status| PG
    P4 -->|non-sensitive audit event| Mongo
    P4 -->|confirmation or failure| Customer
    Customer --> P5[5. Cancel booking before schedule starts]
    P5 -->|cancel status and inventory release| PG
    P5 -->|cancellation audit event| Mongo
    P5 -->|cancellation result| Customer
    Organizer[Organizer] --> P6[6. Manage event and metadata]
    P6 <-->|events and schedules| PG
    P6 <-->|event metadata document| Mongo
```

PostgreSQL commits a booking and its seat state together. MongoDB is not part of that transaction: audit writes are best-effort and report failures in server logs; metadata endpoints return an explicit service-unavailable response if MongoDB cannot be reached.
