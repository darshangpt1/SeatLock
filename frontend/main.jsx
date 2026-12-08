import React, { useEffect, useState, useRef } from "react";
import { createRoot } from "react-dom/client";
import { io } from "socket.io-client";
import "./style.css";
function App() {
  const [token, T] = useState(sessionStorage.getItem("sl_token") || ""),
    [email, E] = useState(""),
    [pw, P] = useState(""),
    [seats, S] = useState([]),
    [selected, Q] = useState([]),
    [hold, H] = useState(null),
    [bookings, B] = useState([]),
    [msg, M] = useState(""),
    [busy, U] = useState(false),
    [now, N] = useState(Date.now()),
    [live, L] = useState(false);
  const idem = useRef(null);
  async function api(path, body, headers = {}) {
    const r = await fetch("/api" + path, {
      method: body ? "POST" : "GET",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
        ...headers,
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const d = await r.json();
    if (!r.ok) throw Error(d.error || "Request failed");
    return d;
  }
  async function refresh() {
    try {
      S(await api("/events/demo/seats"));
      B(await api("/bookings"));
    } catch (e) {
      M(e.message);
    }
  }
  useEffect(() => {
    if (!token) return;
    refresh();
    const socket = io({ auth: { token } });
    socket.on("connect", () => {
      L(true);
      socket.emit("subscribe", "demo");
      refresh();
    });
    socket.on("disconnect", () => L(false));
    socket.on("seat-update", refresh);
    const timer = setInterval(refresh, 3000),
      clock = setInterval(() => N(Date.now()), 250);
    return () => {
      socket.disconnect();
      clearInterval(timer);
      clearInterval(clock);
    };
  }, [token]);
  useEffect(() => {
    if (hold && now >= Date.parse(hold.expiresAt)) {
      H(null);
      Q([]);
      M("Hold expired. Choose seats again.");
      refresh();
    }
  }, [now, hold]);
  async function act(fn) {
    U(true);
    M("");
    try {
      await fn();
    } catch (e) {
      M(e.message);
    } finally {
      U(false);
    }
  }
  async function login(mode) {
    await act(async () => {
      const d = await api("/auth/" + mode, { email, password: pw });
      sessionStorage.setItem("sl_token", d.token);
      T(d.token);
    });
  }
  return (
    <main>
      <header>
        <div>
          <small>CONCURRENT RESERVATION ENGINE</small>
          <h1>
            SeatLock<span>.</span>
          </h1>
        </div>
        {token && (
          <button
            className="secondary"
            onClick={() => {
              sessionStorage.removeItem("sl_token");
              T("");
              H(null);
              Q([]);
            }}
          >
            Sign out
          </button>
        )}
      </header>
      {!token ? (
        <section className="panel auth">
          <h2>Book your next event</h2>
          <input
            placeholder="Email"
            value={email}
            onChange={(e) => E(e.target.value)}
          />
          <input
            type="password"
            placeholder="Password (8+ characters)"
            value={pw}
            onChange={(e) => P(e.target.value)}
          />
          <div className="actions">
            <button disabled={busy} onClick={() => login("login")}>
              Sign in
            </button>
            <button
              className="secondary"
              disabled={busy}
              onClick={() => login("register")}
            >
              Register
            </button>
          </div>
        </section>
      ) : (
        <div className="layout">
          <section className="panel">
            <div className="top">
              <div>
                <small>EVENT / 01</small>
                <h2>SeatLock Live Concert</h2>
              </div>
              <span className="live">
                {live ? "● Live updates" : "○ Polling"}
              </span>
            </div>
            <div className="stage">STAGE</div>
            <div className="legend">
              <span>□ Available</span>
              <span>■ Selected</span>
              <span>◩ Held</span>
              <span>■ Booked</span>
            </div>
            <div className="grid">
              {seats.map((s) => (
                <button
                  key={s.seat}
                  title={s.state}
                  className={
                    "seat " + (selected.includes(s.seat) ? "selected" : s.state)
                  }
                  disabled={busy || !!hold || s.state !== "available"}
                  onClick={() =>
                    Q((old) =>
                      old.includes(s.seat)
                        ? old.filter((x) => x !== s.seat)
                        : old.length < 8
                          ? [...old, s.seat]
                          : old,
                    )
                  }
                >
                  {s.seat.slice(1)}
                </button>
              ))}
            </div>
          </section>
          <aside>
            <section className="panel">
              <h2>Your selection</h2>
              <p>{selected.join(", ") || "Select up to eight seats."}</p>
              {hold ? (
                <>
                  <p className="timer">
                    {Math.max(
                      0,
                      Math.ceil((Date.parse(hold.expiresAt) - now) / 1000),
                    )}
                    s remaining
                  </p>
                  <button
                    disabled={busy}
                    onClick={() =>
                      act(async () => {
                        const b = await api(
                          "/events/demo/book",
                          { seats: hold.seats, token: hold.token },
                          { "Idempotency-Key": idem.current },
                        );
                        H(null);
                        Q([]);
                        M("Booking confirmed: " + b._id);
                        await refresh();
                      })
                    }
                  >
                    Confirm booking
                  </button>
                  <button
                    className="secondary"
                    disabled={busy}
                    onClick={() =>
                      act(async () => {
                        await api("/events/demo/release", {
                          seats: hold.seats,
                          token: hold.token,
                        });
                        H(null);
                        Q([]);
                        await refresh();
                      })
                    }
                  >
                    Release hold
                  </button>
                </>
              ) : (
                <button
                  disabled={busy || !selected.length}
                  onClick={() =>
                    act(async () => {
                      const h = await api("/events/demo/hold", {
                        seats: selected,
                      });
                      idem.current = crypto.randomUUID();
                      H(h);
                      await refresh();
                    })
                  }
                >
                  Hold seats
                </button>
              )}
              <small>Reservation only — no payment processing.</small>
            </section>
            <section className="panel">
              <h2>My bookings</h2>
              {bookings.length ? (
                bookings.map((b) => (
                  <p key={b._id}>{b.seats.join(", ")} · Confirmed</p>
                ))
              ) : (
                <p>No bookings yet.</p>
              )}
            </section>
          </aside>
        </div>
      )}
      {msg && (
        <div role="status" className="message">
          {msg}
        </div>
      )}
    </main>
  );
}
createRoot(document.getElementById("root")).render(<App />);
