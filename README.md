# SeatLock

A ticket reservation app built around a common concurrency problem: two users trying to book the same seats at the same time. Users can select multiple seats, hold them temporarily and confirm a booking.

**Stack:** React, Node.js, Express, MongoDB, Redis, Lua, BullMQ, Socket.IO, Docker.

## Features

- Atomic multi-seat holds using Redis Lua scripts, with a 15-second lease by default.
- MongoDB transactions and optimistic version checks for booking consistency.
- Idempotent booking confirmation to handle repeated requests safely.
- Transactional outbox and BullMQ workers for asynchronous event delivery.
- Live seat-map updates through Socket.IO, with polling as a fallback.
- JWT authentication and ownership checks on reservations.

## Architecture

```mermaid
flowchart LR
    UI[React] --> Nginx --> API[Express]
    API --> Redis[(Redis)]
    API --> Mongo[(MongoDB)]
    Mongo --> Worker[Outbox dispatcher]
    Worker --> Queue[BullMQ]
    Queue --> PubSub[Redis Pub/Sub]
    PubSub --> API
    API -->|Socket.IO| UI
```

Redis acquires all requested seat locks or none. MongoDB remains the source of truth: seat changes, the booking and its outbox event are committed in one transaction. Lock release checks the owner token so an expired lease cannot delete a newer one.

## Getting started

Requires Docker Desktop with Compose. From PowerShell:

```powershell
git clone https://github.com/anonymatee/SeatLock.git
cd SeatLock
Copy-Item .env.example .env
```

Set a unique `JWT_SECRET` in `.env`, then start the app:

```powershell
docker compose up -d --build --wait
```

Open [localhost:8082](http://localhost:8082), register and select seats. Open another browser session to see availability updates. Run `docker compose down` to stop the app while preserving data.

## Benchmarks

Local synthetic workload: 200 distinct two-seat bookings per configuration, using Node.js 22, MongoDB and Redis in Docker (Ryzen 7 4800H, 16 logical CPUs, 7.44 GiB Docker memory).

| Concurrent clients | Bookings completed | Bookings/s | End-to-end p95 |
|---:|---:|---:|---:|
| 1 | 200/200 | 8.96 | 270 ms |
| 10 | 200/200 | 30.93 | 737 ms |
| 25 | 200/200 | 20.53 | 5,738 ms |
| 50 | 200/200 | 10.22 | 8,922 ms |

- Zero double bookings detected across 800 bookings covering 1,600 seats.
- 50 competing hold requests: one successful hold and 49 expected conflicts.
- 20 concurrent confirmations with the same idempotency key: one booking and 19 replays.
- Separate k6 seat-map read test: approximately 100 requests/s, p95 of 156 ms and zero HTTP failures.

All 11 correctness experiments passed. Throughput peaked at 10 clients and declined at higher concurrency.

## Testing

```powershell
powershell -ExecutionPolicy Bypass -File .\validate.ps1 test
powershell -ExecutionPolicy Bypass -File .\validate.ps1 benchmark
```

Tests use isolated MongoDB and Redis volumes and check lock expiry, transaction rollback, concurrent reservations, idempotency and event delivery. Reports are written to `reports/` locally. Keep raw reports private because they can contain authentication tokens.

## API

The frontend proxies these routes under `/api`. Reservation routes require a Bearer JWT.

| Method | Route | Purpose |
|---|---|---|
| POST | `/auth/register`, `/auth/login` | Account access |
| GET | `/events` | List events |
| GET | `/events/:event/seats` | Seat availability |
| POST | `/events/:event/hold` | Hold selected seats |
| POST | `/events/:event/book` | Confirm a hold |
| POST | `/events/:event/release` | Release a hold |
| GET | `/bookings` | List user's bookings |
| GET | `/health` | Service health |

Booking confirmation requires the hold token, selected seats and an `Idempotency-Key` header. Conflicts return HTTP 409.

## Limitations

Designed for local use: single-member MongoDB replica set, standalone Redis, no payment integration or production security hardening. Benchmarks are local measurements, not production capacity guarantees. Keep the app bound to localhost. See [architecture notes](docs/ARCHITECTURE.md) for consistency and failure-handling details.
