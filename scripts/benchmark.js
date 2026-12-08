import { performance } from "node:perf_hooks";
import { init, seed, c, close } from "../src/db.js";
import { uid, latency } from "../src/core.js";
import { user, hold, book } from "./http.js";
import { report } from "./report.js";
const n = Number(process.env.BENCH_REQUESTS || 200),
  concurrencies = (process.env.BENCH_CONCURRENCIES || "1,10,25,50")
    .split(",")
    .map(Number);
if (
  !Number.isInteger(n) ||
  n < 1 ||
  n > 5000 ||
  concurrencies.some((x) => !Number.isInteger(x) || x < 1 || x > 200)
)
  throw Error("Invalid benchmark config");
try {
  await init();
  const t = await user();
  const results = [];
  for (const concurrency of concurrencies) {
    const event = "bench-" + uid();
    await seed(event, n * 2);
    const holdTimes = [],
      bookingTimes = [],
      e2e = [],
      errors = [];
    let next = 0,
      success = 0;
    const begin = performance.now();
    await Promise.all(
      Array.from({ length: concurrency }, async () => {
        for (;;) {
          const i = next++;
          if (i >= n) break;
          const seats = ["S" + (2 * i + 1), "S" + (2 * i + 2)],
            start = performance.now();
          try {
            const h = await hold(event, t, seats);
            if (h.status !== 201) {
              errors.push({ i, stage: "hold", status: h.status });
              continue;
            }
            holdTimes.push(h.ms);
            const b = await book(event, t, seats, h.data.token);
            if (b.status !== 201) {
              errors.push({ i, stage: "book", status: b.status });
              continue;
            }
            bookingTimes.push(b.ms);
            e2e.push(performance.now() - start);
            success++;
          } catch (e) {
            errors.push({ i, error: String(e) });
          }
        }
      }),
    );
    const seconds = (performance.now() - begin) / 1000;
    const bookings = await c("bookings").find({ event }).toArray();
    const seatIds = bookings.flatMap((x) => x.seats);
    const booked = await c("seats").find({ event, booked: true }).toArray();
    const duplicateSeats = seatIds.length - new Set(seatIds).size;
    const verified =
      duplicateSeats === 0 &&
      bookings.length === success &&
      booked.length === seatIds.length &&
      booked.every((s) =>
        bookings.some((b) => b._id === s.bookingId && b.seats.includes(s.seat)),
      );
    const result = {
      concurrency,
      attempts: n,
      success,
      errors,
      seconds,
      bookingsPerSecond: success / seconds,
      holdMs: latency(holdTimes),
      bookingMs: latency(bookingTimes),
      endToEndMs: latency(e2e),
      database: {
        bookingCount: bookings.length,
        bookedSeats: booked.length,
        duplicateSeats,
        verified,
      },
    };
    results.push(result);
    console.log(JSON.stringify(result));
  }
  const event = "contended-" + uid();
  await seed(event, 2);
  const start = performance.now();
  const competing = await Promise.all(
    Array.from({ length: 50 }, () => hold(event, t, ["S1", "S2"])),
  );
  const winners = competing.filter((x) => x.status === 201);
  let confirmed = 0;
  if (winners.length === 1)
    confirmed =
      (await book(event, t, winners[0].data.seats, winners[0].data.token))
        .status === 201
        ? 1
        : 0;
  const contention = {
    requests: 50,
    winners: winners.length,
    conflicts: competing.filter((x) => x.status === 409).length,
    confirmed,
    elapsedMs: performance.now() - start,
    dbBookings: await c("bookings").countDocuments({ event }),
    dbBookedSeats: await c("seats").countDocuments({ event, booked: true }),
  };
  const passed =
    results.every((x) => x.database.verified && x.errors.length === 0) &&
    contention.winners === 1 &&
    contention.conflicts === 49 &&
    contention.confirmed === 1 &&
    contention.dbBookings === 1 &&
    contention.dbBookedSeats === 2;
  await report("benchmark", {
    passed,
    workload:
      "synthetic distinct two-seat bookings and overlapping hold contention; local single replica set; no payment or external APIs",
    results,
    contention,
  });
  if (!passed) process.exitCode = 1;
} finally {
  await close();
}
