import { createHash, randomUUID } from "node:crypto";
export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
export function seatsInput(input) {
  if (
    !Array.isArray(input) ||
    input.length < 1 ||
    input.length > 8 ||
    input.some((s) => typeof s !== "string" || !/^S[0-9]{1,6}$/.test(s)) ||
    new Set(input).size !== input.length
  )
    throw new HttpError(400, "Select 1–8 distinct seats");
  return [...input].sort();
}
export function identifier(s) {
  if (typeof s !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(s))
    throw new HttpError(400, "Invalid identifier");
  return s;
}
export const fingerprint = (event, seats, token) =>
  createHash("sha256")
    .update(JSON.stringify([event, seatsInput(seats), token]))
    .digest("hex");
export const uid = () => randomUUID();
export function latency(samples) {
  const a = [...samples].sort((x, y) => x - y);
  const q = (p) => (a.length ? a[Math.ceil(a.length * p) - 1] : null);
  return {
    n: a.length,
    mean: a.length ? a.reduce((x, y) => x + y, 0) / a.length : null,
    p50: q(0.5),
    p95: q(0.95),
    p99: q(0.99),
  };
}
export function viewSeat(s, now = Date.now()) {
  return s.booked
    ? "booked"
    : s.holdUntil?.getTime() > now
      ? "held"
      : "available";
}
export const ACQUIRE = `for i=1,#KEYS do if redis.call('EXISTS',KEYS[i])==1 then return 0 end end for i=1,#KEYS do redis.call('SET',KEYS[i],ARGV[1],'PX',ARGV[2]) end return 1`;
export const RELEASE = `local n=0 for i=1,#KEYS do if redis.call('GET',KEYS[i])==ARGV[1] then redis.call('DEL',KEYS[i]); n=n+1 end end return n`;
export const VERIFY = `for i=1,#KEYS do if redis.call('GET',KEYS[i])~=ARGV[1] then return 0 end end return 1`;
