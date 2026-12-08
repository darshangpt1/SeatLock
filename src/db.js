import { MongoClient } from "mongodb";
import Redis from "ioredis";
import { uid } from "./core.js";
export const cfg = {
  mongo: process.env.MONGO_URL || "mongodb://localhost:27017/?replicaSet=rs0",
  redis: process.env.REDIS_URL || "redis://localhost:6379",
  db: process.env.DB_NAME || "seatlock",
  holdMs: Number(process.env.HOLD_MS || 15000),
  secret: process.env.JWT_SECRET || "local-dev-only",
  concurrency: Number(process.env.WORKER_CONCURRENCY || 4),
};
export const mongo = new MongoClient(cfg.mongo, { maxPoolSize: 40 });
export const db = mongo.db(cfg.db);
export const redis = new Redis(cfg.redis, { maxRetriesPerRequest: null });
export const queueName = `${cfg.db}-outbox`;
export const channel = `${cfg.db}-events`;
export const c = (n) => db.collection(n);
export async function init() {
  await mongo.connect();
  await redis.ping();
  await Promise.all([
    c("users").createIndex({ email: 1 }, { unique: true }),
    c("seats").createIndex({ event: 1, seat: 1 }, { unique: true }),
    c("bookings").createIndex({ owner: 1, key: 1 }, { unique: true }),
    c("outbox").createIndex({ dispatched: 1, createdAt: 1 }),
  ]);
  await seed("demo", 120);
}
export async function seed(event, count = 120) {
  await c("events").updateOne(
    { _id: event },
    {
      $setOnInsert: {
        title: event === "demo" ? "SeatLock Live Concert" : event,
        count,
      },
    },
    { upsert: true },
  );
  await c("seats").bulkWrite(
    Array.from({ length: count }, (_, i) => ({
      updateOne: {
        filter: { event, seat: `S${i + 1}` },
        update: {
          $setOnInsert: {
            event,
            seat: `S${i + 1}`,
            version: 0,
            booked: false,
            holdUntil: new Date(0),
          },
        },
        upsert: true,
      },
    })),
    { ordered: false },
  );
}
export async function transaction(fn) {
  const s = mongo.startSession();
  try {
    return await s.withTransaction(() => fn(s), {
      readConcern: { level: "snapshot" },
      writeConcern: { w: "majority" },
      readPreference: "primary",
      maxCommitTimeMS: 10000,
    });
  } finally {
    await s.endSession();
  }
}
export async function enqueueEvent(session, event, type, extra = {}) {
  const id = uid();
  await c("outbox").insertOne(
    {
      _id: id,
      event,
      type,
      ...extra,
      dispatched: false,
      createdAt: new Date(),
    },
    { session },
  );
  return id;
}
export const log = (event, data = {}) =>
  console.log(
    JSON.stringify({ time: new Date().toISOString(), event, ...data }),
  );
export async function close() {
  await redis.quit();
  await mongo.close();
}
