import { createServer } from "node:http";
import { Server } from "socket.io";
import jwt from "jsonwebtoken";
import { app } from "./app.js";
import { init, cfg, redis, channel, log, close } from "./db.js";
await init();
const server = createServer(app);
const io = new Server(server);
io.use((s, next) => {
  try {
    jwt.verify(s.handshake.auth.token, cfg.secret, { algorithms: ["HS256"] });
    next();
  } catch {
    next(new Error("Unauthorized"));
  }
});
io.on("connection", (s) => {
  s.on("subscribe", (event) => {
    if (event === "demo") s.join(event);
  });
});
const sub = redis.duplicate();
await sub.subscribe(channel);
sub.on("message", (_, message) => {
  try {
    const event = JSON.parse(message);
    io.to(event.event).emit("seat-update", event);
  } catch {}
});
server.listen(3000, "0.0.0.0", () => log("api_started"));
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, async () => {
    io.close();
    await sub.quit();
    await close();
    process.exit(0);
  });
