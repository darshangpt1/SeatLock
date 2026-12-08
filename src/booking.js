import {
  c,
  cfg,
  redis,
  transaction,
  enqueueEvent,
  channel,
  log,
} from "./db.js";
import {
  HttpError,
  seatsInput,
  identifier,
  uid,
  fingerprint,
  ACQUIRE,
  RELEASE,
  VERIFY,
} from "./core.js";
const keys = (event, seats) =>
  seats.map((seat) => `${cfg.db}:hold:{${event}}:${seat}`);
async function unlock(event, seats, token) {
  try {
    await redis.eval(RELEASE, seats.length, ...keys(event, seats), token);
  } catch (e) {
    log("unlock_failed", { name: e.name });
  }
}
const conflict = () =>
  new HttpError(409, "One or more seats are unavailable or hold expired");
export async function hold(owner, event, input) {
  identifier(event);
  const seats = seatsInput(input),
    token = uid(),
    k = keys(event, seats);
  const started = Date.now();
  if (!(await redis.eval(ACQUIRE, k.length, ...k, token, cfg.holdMs)))
    throw conflict();
  const until = new Date(started + cfg.holdMs);
  try {
    await transaction(async (session) => {
      const now = new Date();
      if (now >= until) throw conflict();
      const rows = await c("seats")
        .find({ event, seat: { $in: seats } }, { session })
        .toArray();
      if (rows.length !== seats.length) throw conflict();
      for (const r of rows) {
        const result = await c("seats").updateOne(
          {
            _id: r._id,
            version: r.version,
            booked: false,
            holdUntil: { $lte: now },
          },
          {
            $set: {
              holdOwner: owner,
              holdToken: token,
              holdSize: seats.length,
              holdUntil: until,
            },
            $inc: { version: 1 },
          },
          { session },
        );
        if (result.modifiedCount !== 1) throw conflict();
      }
      await enqueueEvent(session, event, "hold");
    });
    return { token, seats, expiresAt: until.toISOString() };
  } catch (e) {
    await unlock(event, seats, token);
    throw e;
  }
}
export async function book(owner, event, input, token, key) {
  identifier(event);
  identifier(token);
  identifier(key);
  const seats = seatsInput(input),
    hash = fingerprint(event, seats, token);
  const existing = () => c("bookings").findOne({ owner, key });
  const check = (b) => {
    if (b.fingerprint !== hash)
      throw new HttpError(
        409,
        "Idempotency key already used for different request",
      );
    return { ...b, replayed: true };
  };
  let old = await existing();
  if (old) return check(old);
  if (!(await redis.eval(VERIFY, seats.length, ...keys(event, seats), token))) {
    old = await existing();
    if (old) return check(old);
    throw conflict();
  }
  try {
    const result = await transaction(async (session) => {
      const prior = await c("bookings").findOne({ owner, key }, { session });
      if (prior) return check(prior);
      const now = new Date();
      const rows = await c("seats")
        .find({ event, seat: { $in: seats } }, { session })
        .toArray();
      if (rows.length !== seats.length) throw conflict();
      const booking = {
        _id: uid(),
        owner,
        key,
        fingerprint: hash,
        event,
        seats,
        createdAt: now,
      };
      for (const r of rows) {
        const changed = await c("seats").updateOne(
          {
            _id: r._id,
            version: r.version,
            booked: false,
            holdOwner: owner,
            holdToken: token,
            holdSize: seats.length,
            holdUntil: { $gt: now },
          },
          {
            $set: {
              booked: true,
              bookingId: booking._id,
              holdUntil: new Date(0),
            },
            $unset: { holdOwner: "", holdToken: "", holdSize: "" },
            $inc: { version: 1 },
          },
          { session },
        );
        if (changed.modifiedCount !== 1) throw conflict();
      }
      await c("bookings").insertOne(booking, { session });
      await enqueueEvent(session, event, "booking", { bookingId: booking._id });
      return { ...booking, replayed: false };
    });
    await unlock(event, seats, token);
    return result;
  } catch (e) {
    if (e.code === 11000 || e.status === 409) {
      old = await existing();
      if (old) return check(old);
    }
    throw e;
  }
}
export async function release(owner, event, input, token) {
  identifier(event);
  identifier(token);
  const seats = seatsInput(input);
  const released = await transaction(async (session) => {
    const rows = await c("seats")
      .find(
        {
          event,
          seat: { $in: seats },
          booked: false,
          holdOwner: owner,
          holdToken: token,
          holdSize: seats.length,
        },
        { session },
      )
      .toArray();
    if (rows.length !== seats.length) throw conflict();
    await c("seats").updateMany(
      {
        _id: { $in: rows.map((r) => r._id) },
        holdOwner: owner,
        holdToken: token,
        booked: false,
      },
      {
        $set: { holdUntil: new Date(0) },
        $unset: { holdOwner: "", holdToken: "", holdSize: "" },
        $inc: { version: 1 },
      },
      { session },
    );
    await enqueueEvent(session, event, "release");
    return rows.length;
  });
  await unlock(event, seats, token);
  return { released };
}
