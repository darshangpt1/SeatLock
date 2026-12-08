import express from "express";
import jwt from "jsonwebtoken";
import { scryptSync, randomBytes, timingSafeEqual } from "node:crypto";
import { c, cfg, db, redis, log } from "./db.js";
import { hold, book, release } from "./booking.js";
import { HttpError, identifier, viewSeat, uid } from "./core.js";
export const app = express();
app.use(express.json({ limit: "32kb" }));
const route = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);
function auth(req, res, next) {
  try {
    req.owner = jwt.verify(
      req.headers.authorization?.replace(/^Bearer /, ""),
      cfg.secret,
      { algorithms: ["HS256"] },
    ).sub;
    next();
  } catch {
    next(new HttpError(401, "Authentication required"));
  }
}
const token = (u) =>
  jwt.sign({}, cfg.secret, {
    subject: u._id,
    algorithm: "HS256",
    expiresIn: "12h",
  });
app.get(
  "/health",
  route(async (req, res) => {
    await db.command({ ping: 1 });
    await redis.ping();
    res.json({ ok: true });
  }),
);
app.post(
  "/auth/register",
  route(async (req, res) => {
    const { email, password } = req.body;
    if (
      typeof email !== "string" ||
      email.length > 150 ||
      !/^\S+@\S+\.\S+$/.test(email) ||
      typeof password !== "string" ||
      password.length < 8 ||
      password.length > 128
    )
      throw new HttpError(
        400,
        "Valid email and password (8–128 chars) required",
      );
    const salt = randomBytes(16).toString("hex");
    const user = {
      _id: uid(),
      email: email.toLowerCase(),
      salt,
      hash: scryptSync(password, salt, 64).toString("hex"),
    };
    try {
      await c("users").insertOne(user);
    } catch (e) {
      if (e.code === 11000)
        throw new HttpError(409, "Email already registered");
      throw e;
    }
    res.status(201).json({ token: token(user) });
  }),
);
app.post(
  "/auth/login",
  route(async (req, res) => {
    const { email, password } = req.body;
    if (
      typeof email !== "string" ||
      typeof password !== "string" ||
      password.length > 128
    )
      throw new HttpError(400, "Invalid credentials");
    const u = await c("users").findOne({ email: email.toLowerCase() });
    if (
      !u ||
      !timingSafeEqual(
        Buffer.from(u.hash, "hex"),
        scryptSync(password, u.salt, 64),
      )
    )
      throw new HttpError(401, "Invalid credentials");
    res.json({ token: token(u) });
  }),
);
app.get(
  "/events",
  auth,
  route(async (req, res) =>
    res.json(await c("events").find({ _id: "demo" }).toArray()),
  ),
);
app.get(
  "/events/:event/seats",
  auth,
  route(async (req, res) => {
    const event = identifier(req.params.event);
    const rows = await c("seats").find({ event }).toArray();
    if (!rows.length) throw new HttpError(404, "Event not found");
    res.json(
      rows
        .map((s) => ({ seat: s.seat, state: viewSeat(s), version: s.version }))
        .sort((a, b) => Number(a.seat.slice(1)) - Number(b.seat.slice(1))),
    );
  }),
);
app.post(
  "/events/:event/hold",
  auth,
  route(async (req, res) =>
    res
      .status(201)
      .json(await hold(req.owner, req.params.event, req.body.seats)),
  ),
);
app.post(
  "/events/:event/book",
  auth,
  route(async (req, res) => {
    const b = await book(
      req.owner,
      req.params.event,
      req.body.seats,
      req.body.token,
      req.headers["idempotency-key"],
    );
    res
      .status(b.replayed ? 200 : 201)
      .json({
        _id: b._id,
        event: b.event,
        seats: b.seats,
        replayed: b.replayed,
      });
  }),
);
app.post(
  "/events/:event/release",
  auth,
  route(async (req, res) =>
    res.json(
      await release(
        req.owner,
        req.params.event,
        req.body.seats,
        req.body.token,
      ),
    ),
  ),
);
app.get(
  "/bookings",
  auth,
  route(async (req, res) =>
    res.json(
      await c("bookings")
        .find(
          { owner: req.owner },
          { projection: { fingerprint: 0, key: 0, owner: 0 } },
        )
        .toArray(),
    ),
  ),
);
app.use((req, res) => res.status(404).json({ error: "Not found" }));
app.use((e, req, res, next) => {
  const status = e.status || 500;
  log("request_error", { status, name: e.name, code: e.code });
  res
    .status(status)
    .json({ error: status >= 500 ? "Internal service error" : e.message });
});
