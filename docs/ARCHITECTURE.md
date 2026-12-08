# Architecture and correctness

Browser → Nginx → Express → Redis + MongoDB. API commits reservations and outbox entries together. Worker polls pending outbox entries, enqueues deterministic BullMQ jobs, then publishes invalidation events on Redis Pub/Sub. API subscribes and broadcasts via Socket.IO. The browser refreshes on events and polls every three seconds as recovery.

## Hold and confirm

1. The API canonicalizes the distinct seat IDs (1–8). The ACQUIRE Lua script checks every Redis key before writing any key, setting a random token and TTL on all keys atomically. All event keys share a hash tag, although this deployment uses one Redis server.
2. MongoDB transaction updates seats only when unbooked, expired/unheld and matching the observed version. All seats must update; otherwise the transaction aborts and token-checked Redis release runs. MongoDB records owner, token, hold size and expiry. A crash after Redis acquisition but before Mongo commit can leave a short-lived lock, not a booking. A Redis restart cannot authorize a booking without the matching database hold.
3. Confirmation first checks idempotency by `(owner,key)` with a request fingerprint. It verifies Redis token ownership, then performs a MongoDB transaction with owner/token/size/expiry and version predicates. Booking insert, seat state changes and outbox insert commit together. Redis unlock is best-effort after commit; the token script cannot delete a newer lease. MongoDB is the durable source of truth and write conflicts prevent two successful confirmations for the same seats. The driver may retry transient transactions; no external I/O occurs inside the transaction. Concurrent identical requests can replay the same booking. A changed request with the same key returns 409. Exact hold size prevents subset confirmations.
4. The deadline is checked at the start of each transaction callback, not guaranteed as a strict commit-time deadline. A confirmation admitted before expiry may finish just after it; competing writes are still serialized by MongoDB conflicts and predicates. No payment processing or external side effects are performed.
5. Expiry is evaluated on read and acquisition; no TTL index deletes seat records. Explicit release checks DB ownership and token and then uses compare-and-delete in Redis. An interrupted release can delay availability until TTL, without overselling.

## Data

`events` stores event metadata; `seats` has a unique `(event,seat)` index, hold fields, version and bookingId; `bookings` has unique `(owner,key)` and canonical request fingerprint; `outbox` has dispatch flag and creation timestamp; `users` has unique email and salted scrypt password hashes. JWTs are signed and expire. MongoDB runs a local one-member replica set to enable transactions, not a high-availability deployment.

## Outbox guarantees

Queue enqueue and outbox dispatch marking are not a distributed transaction. A crash between them may reenqueue, using the stable job ID for deduplication while jobs are retained. BullMQ retries failures and a publish/ack crash can duplicate notifications; clients treat updates as invalidation, so duplication is harmless. Pub/Sub is not durable delivery to disconnected browsers; polling and reconnect refresh repair stale views. Permanently failed BullMQ jobs and Redis data loss require operator recovery; no automatic dead-letter replay, retention policy, or exactly-once guarantee is claimed. Expiry notifications are supplied by polling rather than a delayed job per hold.

## Limitations

Local development deployment with internal unauthenticated MongoDB/Redis, localhost-only frontend, no payment, no TLS, no rate limiting, one demo event in UI, no distributed clock guarantees, no Redis HA, no production security hardening. Redis availability is required for new holds and first confirmations; the DB prevents overselling, but Redis failures may cause temporary unavailability. Socket authorization is checked at connection and demo subscription only; production token rotation and room authorization would need extension. No claim of production capacity.
