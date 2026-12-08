# SeatLock — Concurrent Ticket Reservation Engine

A local, JavaScript MERN reservation application with Redis atomic multi-seat leases, MongoDB replica-set transactions and optimistic version checks, idempotent booking confirmations, a transactional outbox, BullMQ and Socket.IO invalidation. No payment or external service/API key is required.

## Windows quick start

Start Docker Desktop. Extract this ZIP, open its SeatLock folder in VS Code and run PowerShell:

```powershell
Copy-Item .env.example .env
# Edit JWT_SECRET in .env to a long random secret before use.
docker compose up -d --build --wait
Start-Process http://localhost:8082
```

Register, choose seats, hold them for 15 seconds and confirm or release. To see live updates, open an incognito window with another account. Expired seats become available via the UI polling fallback. Port 8082 can be changed with WEB_PORT in .env. Stop with `docker compose down` (without `-v` to preserve data).

## Automated validation

```powershell
powershell -ExecutionPolicy Bypass -File .\validate.ps1 test
powershell -ExecutionPolicy Bypass -File .\validate.ps1 experiments
powershell -ExecutionPolicy Bypass -File .\validate.ps1 benchmark
```

The test command already runs the correctness experiments, so the standalone experiments command is optional. All validation uses a separate Compose project, database and Redis volume; the validation volumes are removed when the command finishes. Do not use production credentials or data. A single test takes at least one lease duration because expiry is real. The benchmark uses 200 distinct two-seat bookings at each of 1, 10, 25 and 50 parallel clients, plus a 50-way contention experiment. Configure `BENCH_REQUESTS` and `BENCH_CONCURRENCIES` in PowerShell before the benchmark if needed. k6 separately measures **seat-map GET** throughput, not booking throughput. Expected 409 conflicts are not double bookings or system failures. Reports are generated locally in `reports/` (JSON and readable summaries). Preserve them before reruns; do not publish raw reports because they may contain authentication tokens or other sensitive data.

## API

All reservation endpoints require Bearer JWT. `POST /auth/register` and `/auth/login` accept email/password. `GET /events`, `GET /events/:event/seats`, `GET /bookings`. `POST /events/:event/hold` takes `{seats:["S1","S2"]}` and returns token and expiry. `POST /events/:event/book` takes `{seats:[...],token}` with `Idempotency-Key` header; returns 201 for first commit and 200 for replay, 409 for conflicts. `POST /events/:event/release` takes seats and token. `GET /health` checks both stores. Socket.IO authenticates using JWT and subscribes to demo event; updates invalidate seat maps rather than transferring private booking data.

## Architecture

```mermaid
flowchart LR
    Browser --> Nginx --> API[Express API]
    API --> Redis[(Redis leases)]
    API --> Mongo[(MongoDB replica set)]
    Mongo --> Worker[Outbox dispatcher / worker]
    Worker --> Queue[BullMQ jobs]
    Queue --> PubSub[Redis Pub/Sub]
    PubSub --> API
    API -->|Socket.IO invalidations| Browser
```

MongoDB is the durable source of truth. Redis Lua scripts acquire all requested seat leases or none; token-checked release avoids deleting a different lease. MongoDB transactions commit seat state, booking and outbox record together. Version checks and idempotency keys protect concurrent writes and repeated confirmations. Notifications may be duplicated or missed; clients refresh on invalidation and poll as a fallback.

## Measured local results

The following are from the December 7, 2026 local validation run (Node 22, AMD Ryzen 7 4800H, 16 logical CPUs, approximately 7.44 GiB available memory in Docker).

| Parallel clients | Completed bookings | Bookings/s | End-to-end p95 |
|---:|---:|---:|---:|
| 1 | 200/200 | 8.96 | 270 ms |
| 10 | 200/200 | 30.93 | 737 ms |
| 25 | 200/200 | 20.53 | 5,738 ms |
| 50 | 200/200 | 10.22 | 8,922 ms |

- Across the four synthetic two-seat booking workloads: 800 bookings, 1,600 booked seats, zero duplicate seats detected by database verification.
- In a separate 50-way overlapping hold experiment: one winner, 49 expected conflicts and one confirmed two-seat booking.
- Concurrent idempotency test: 20 confirmation requests, one booking created, 19 replays.
- All 11 correctness experiments passed. Separate k6 seat-map read test: 1,723 completed iterations, approximately 100 requests/s, p95 155.65 ms and zero HTTP failures.

These are local synthetic workloads, not production capacity guarantees. Peak booking throughput occurred at 10 clients; higher concurrency increased latency and reduced throughput. The seat-map read test is not a booking-write benchmark. No payment provider or external API was involved.

## Limitations and deployment

This is a local development application with a single-member MongoDB replica set, standalone Redis, no payment processing, and no production security hardening. Configure a unique JWT secret in your local `.env` and keep the frontend bound to localhost. Do not deploy the example configuration publicly. See [architecture and correctness](docs/ARCHITECTURE.md) for failure modes, retry semantics and consistency guarantees. Raw local reports, credentials and personal preparation notes are excluded from version control.
