import { test, beforeAll, afterAll, expect } from "@jest/globals";
import request from "supertest";
import { app } from "../src/app.js";
import { init, close } from "../src/db.js";
import { experiments } from "../scripts/experiments.js";
beforeAll(init);
afterAll(close);
test("Supertest rejects anonymous requests and invalid registration", async () => {
  expect((await request(app).get("/events")).status).toBe(401);
  expect(
    (
      await request(app)
        .post("/auth/register")
        .send({ email: "bad", password: "x" })
    ).status,
  ).toBe(400);
});
test("real replica set, Redis, worker and socket correctness", async () => {
  const r = await experiments();
  expect(r.failed).toBe(0);
}, 90000);
