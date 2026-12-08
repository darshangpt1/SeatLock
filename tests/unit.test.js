import { test } from "node:test";
import assert from "node:assert/strict";
import {
  seatsInput,
  fingerprint,
  identifier,
  latency,
  viewSeat,
} from "../src/core.js";
test("seat sort canonical", () =>
  assert.deepEqual(seatsInput(["S2", "S1"]), ["S1", "S2"]));
test("duplicate seats rejected", () =>
  assert.throws(() => seatsInput(["S1", "S1"])));
test("empty selection rejected", () => assert.throws(() => seatsInput([])));
test("too many seats rejected", () =>
  assert.throws(() =>
    seatsInput(Array.from({ length: 9 }, (_, i) => "S" + i)),
  ));
test("invalid seat rejected", () => assert.throws(() => seatsInput(["bad"])));
test("identifier validation", () => assert.throws(() => identifier("a:b")));
test("fingerprint canonical", () =>
  assert.equal(
    fingerprint("e", ["S1", "S2"], "t"),
    fingerprint("e", ["S2", "S1"], "t"),
  ));
test("fingerprint detects changes", () =>
  assert.notEqual(
    fingerprint("e", ["S1"], "t"),
    fingerprint("e", ["S1"], "u"),
  ));
test("nearest rank percentiles", () =>
  assert.deepEqual(latency([3, 1, 2]), {
    n: 3,
    mean: 2,
    p50: 2,
    p95: 3,
    p99: 3,
  }));
test("empty latency", () => assert.equal(latency([]).p95, null));
test("seat status prioritizes booking", () =>
  assert.equal(
    viewSeat({ booked: true, holdUntil: new Date(9999) }, 0),
    "booked",
  ));
test("hold expires", () => {
  assert.equal(viewSeat({ holdUntil: new Date(100) }, 0), "held");
  assert.equal(viewSeat({ holdUntil: new Date(100) }, 100), "available");
});
