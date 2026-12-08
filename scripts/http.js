import { performance } from "node:perf_hooks";
import { uid } from "../src/core.js";
export const base = process.env.API_URL || "http://localhost:3000";
export async function request(path, token, body, key) {
  const start = performance.now();
  const r = await fetch(base + path, {
    method: body ? "POST" : "GET",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
      ...(key ? { "Idempotency-Key": key } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return {
    status: r.status,
    data: await r.json(),
    ms: performance.now() - start,
  };
}
export async function user() {
  const r = await request("/auth/register", null, {
    email: uid() + "@test.invalid",
    password: "test-password-123",
  });
  if (r.status !== 201) throw Error("Registration failed " + r.status);
  return r.data.token;
}
export const hold = (e, t, seats) => request(`/events/${e}/hold`, t, { seats });
export const book = (e, t, seats, token, key = uid()) =>
  request(`/events/${e}/book`, t, { seats, token }, key);
