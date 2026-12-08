import http from "k6/http";
import { check } from "k6";
import exec from "k6/execution";
export const options = {
  vus: 10,
  duration: "15s",
  thresholds: { http_req_failed: ["rate==0"], checks: ["rate==1"] },
};
const base = __ENV.API_URL || "http://api:3000";
export function setup() {
  const r = http.post(
    base + "/auth/register",
    JSON.stringify({
      email: `load-${Date.now()}@test.invalid`,
      password: "load-password-123",
    }),
    { headers: { "Content-Type": "application/json" } },
  );
  if (r.status !== 201) throw new Error("register failed");
  return { token: r.json("token") };
}
export default function (d) {
  const r = http.get(base + "/events/demo/seats", {
    headers: { Authorization: "Bearer " + d.token },
  });
  check(r, {
    "seat map 200": (x) => x.status === 200,
    "120 seats": (x) => {
      try {
        return x.json().length === 120;
      } catch {
        return false;
      }
    },
  });
}
export function handleSummary(data) {
  return {
    "/reports/k6.json": JSON.stringify(data, null, 2),
    stdout: JSON.stringify(data.metrics, null, 2),
  };
}
