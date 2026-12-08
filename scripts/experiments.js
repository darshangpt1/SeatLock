import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { io } from "socket.io-client";
import { init, c, cfg, redis, close } from "../src/db.js";
import { uid, ACQUIRE, RELEASE } from "../src/core.js";
import { request, user, hold, book, base } from "./http.js";
import { report } from "./report.js";
export async function experiments() {
  const cases = [];
  const check = async (name, fn) => {
    try {
      const detail = await fn();
      cases.push({ name, passed: true, detail });
      console.log("PASS", name);
    } catch (e) {
      cases.push({ name, passed: false, error: String(e) });
      console.log("FAIL", name, String(e));
    }
  };
  const { seed } = await import("../src/db.js");
  const e = "test-" + uid();
  await seed(e, 40);
  const a = await user(),
    b = await user();
  await check("health, authentication and validation", async () => {
    assert.equal((await request("/health")).status, 200);
    assert.equal((await request(`/events/${e}/seats`)).status, 401);
    assert.equal((await hold(e, a, ["S1", "S1"])).status, 400);
  });
  await check(
    "40 simultaneous overlapping holds: exactly one winner",
    async () => {
      const rows = await Promise.all(
        Array.from({ length: 40 }, (_, i) =>
          hold(e, i % 2 ? a : b, ["S1", "S2"]),
        ),
      );
      const ok = rows.filter((x) => x.status === 201);
      assert.equal(ok.length, 1);
      assert.equal(rows.filter((x) => x.status === 409).length, 39);
      const winner = rows.indexOf(ok[0]) % 2 ? a : b;
      const r = await book(e, winner, ok[0].data.seats, ok[0].data.token);
      assert.equal(r.status, 201);
      assert.equal(
        await c("seats").countDocuments({ event: e, booked: true }),
        2,
      );
      assert.equal(await c("bookings").countDocuments({ event: e }), 1);
      return { requests: 40, winners: 1, conflicts: 39, bookedSeats: 2 };
    },
  );
  await check("all-or-none lock with partially overlapping sets", async () => {
    const h = await hold(e, a, ["S3", "S4"]);
    assert.equal(h.status, 201);
    assert.equal((await hold(e, b, ["S4", "S5"])).status, 409);
    assert.equal(await redis.exists(`${cfg.db}:hold:{${e}}:S5`), 0);
    const h2 = await hold(e, b, ["S5"]);
    assert.equal(h2.status, 201);
  });
  await check("owner and exact seat set enforcement", async () => {
    const h = await hold(e, a, ["S6", "S7"]);
    assert.equal(h.status, 201);
    assert.equal((await book(e, b, h.data.seats, h.data.token)).status, 409);
    assert.equal((await book(e, a, ["S6"], h.data.token)).status, 409);
    assert.equal(
      (
        await request(`/events/${e}/release`, b, {
          seats: h.data.seats,
          token: h.data.token,
        })
      ).status,
      409,
    );
    assert.equal((await book(e, a, h.data.seats, h.data.token)).status, 201);
  });
  await check("20 concurrent idempotent confirmations", async () => {
    const h = await hold(e, a, ["S8", "S9"]);
    assert.equal(h.status, 201);
    const key = uid();
    const rows = await Promise.all(
      Array.from({ length: 20 }, () =>
        book(e, a, h.data.seats, h.data.token, key),
      ),
    );
    assert.equal(rows.filter((x) => x.status === 201).length, 1);
    assert.equal(rows.filter((x) => x.status === 200).length, 19);
    assert.equal(new Set(rows.map((x) => x.data._id)).size, 1);
    assert.equal(await c("bookings").countDocuments({ event: e, key }), 1);
    assert.equal((await book(e, a, ["S8"], h.data.token, key)).status, 409);
    return { requests: 20, created: 1, replayed: 19 };
  });
  await check("Mongo transaction rollback on unavailable seat", async () => {
    const h = await hold(e, a, ["S10", "S1"]);
    assert.equal(h.status, 409);
    const r = await c("seats").findOne({ event: e, seat: "S10" });
    assert.equal(r.booked, false);
    assert.equal(r.holdUntil.getTime(), 0);
    assert.equal(await redis.exists(`${cfg.db}:hold:{${e}}:S10`), 0);
  });
  await check("token-safe Redis release after expiration", async () => {
    const k = `${cfg.db}:test:${uid()}`;
    assert.equal(await redis.eval(ACQUIRE, 1, k, "old", 100), 1);
    await sleep(180);
    assert.equal(await redis.eval(ACQUIRE, 1, k, "new", 3000), 1);
    assert.equal(await redis.eval(RELEASE, 1, k, "old"), 0);
    assert.equal(await redis.get(k), "new");
    await redis.del(k);
  });
  await check("expired hold cannot book; seat can be reacquired", async () => {
    const h = await hold(e, a, ["S11"]);
    assert.equal(h.status, 201);
    await sleep(Math.max(0, Date.parse(h.data.expiresAt) - Date.now()) + 300);
    assert.equal((await book(e, a, h.data.seats, h.data.token)).status, 409);
    const h2 = await hold(e, b, ["S11"]);
    assert.equal(h2.status, 201);
    assert.equal((await book(e, b, h2.data.seats, h2.data.token)).status, 201);
  });
  await check("explicit release makes seats available", async () => {
    const h = await hold(e, a, ["S12", "S13"]);
    assert.equal(h.status, 201);
    assert.equal(
      (
        await request(`/events/${e}/release`, a, {
          seats: h.data.seats,
          token: h.data.token,
        })
      ).status,
      200,
    );
    assert.equal((await hold(e, b, h.data.seats)).status, 201);
  });
  await check("outbox delivery and real-time socket invalidation", async () => {
    const socket = io(base, {
      auth: { token: a },
      transports: ["websocket"],
      reconnection: false,
    });
    try {
      await new Promise((res, rej) => {
        const timer = setTimeout(
          () => rej(Error("socket connect timeout")),
          5000,
        );
        socket.once("connect", () => {
          clearTimeout(timer);
          res();
        });
        socket.once("connect_error", (e) => {
          clearTimeout(timer);
          rej(e);
        });
      });
      socket.emit("subscribe", "demo");
      await sleep(150);
      const seat = "S" + (100 + Math.floor(Math.random() * 20));
      const h = await hold("demo", a, [seat]);
      assert.equal(h.status, 201);
      const received = await new Promise((res, rej) => {
        const timer = setTimeout(
          () => rej(Error("outbox event timeout")),
          7000,
        );
        socket.on("seat-update", (x) => {
          if (x.event === "demo" && x.type === "booking") {
            clearTimeout(timer);
            res(x);
          }
        });
        book("demo", a, h.data.seats, h.data.token)
          .then((r) => {
            if (r.status !== 201) {
              clearTimeout(timer);
              rej(Error("booking failed " + r.status));
            }
          })
          .catch(rej);
      });
      assert.ok(received.id);
      for (let i = 0; i < 20; i++) {
        if ((await c("outbox").findOne({ _id: received.id }))?.deliveredAt)
          break;
        await sleep(100);
      }
      assert.ok((await c("outbox").findOne({ _id: received.id })).deliveredAt);
    } finally {
      socket.disconnect();
    }
  });
  await check(
    "database invariant: each booked seat belongs to exactly one booking",
    async () => {
      const bookings = await c("bookings").find({ event: e }).toArray();
      const ids = bookings.flatMap((b) => b.seats);
      assert.equal(ids.length, new Set(ids).size);
      const booked = await c("seats")
        .find({ event: e, booked: true })
        .toArray();
      assert.equal(booked.length, ids.length);
      for (const r of booked)
        assert.ok(
          bookings.some(
            (b) => b._id === r.bookingId && b.seats.includes(r.seat),
          ),
        );
      return {
        bookings: bookings.length,
        bookedSeats: booked.length,
        doubleBookings: 0,
      };
    },
  );
  const result = {
    passed: cases.filter((x) => x.passed).length,
    failed: cases.filter((x) => !x.passed).length,
    cases,
  };
  await report("experiments", result);
  return result;
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    await init();
    const r = await experiments();
    if (r.failed) process.exitCode = 1;
  } finally {
    await close();
  }
}
