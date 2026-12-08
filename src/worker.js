import { Queue, Worker } from "bullmq";
import { init, c, cfg, redis, queueName, channel, log, close } from "./db.js";
await init();
const queue = new Queue(queueName, { connection: redis });
const worker = new Worker(
  queueName,
  async (job) => {
    const e = job.data;
    await redis.publish(
      channel,
      JSON.stringify({ id: e._id, event: e.event, type: e.type }),
    );
    await c("outbox").updateOne(
      { _id: e._id },
      { $set: { deliveredAt: new Date() } },
    );
  },
  { connection: redis.duplicate(), concurrency: cfg.concurrency },
);
worker.on("failed", (job, e) =>
  log("job_failed", { job: job?.id, name: e.name }),
);
worker.on("error", (e) => log("worker_error", { name: e.name }));
let busy = false;
async function dispatch() {
  if (busy) return;
  busy = true;
  try {
    const rows = await c("outbox")
      .find({ dispatched: false })
      .sort({ createdAt: 1 })
      .limit(100)
      .toArray();
    for (const row of rows) {
      await queue.add("seat-update", row, {
        jobId: row._id,
        attempts: 5,
        backoff: { type: "exponential", delay: 500 },
      });
      await c("outbox").updateOne(
        { _id: row._id },
        { $set: { dispatched: true } },
      );
    }
  } catch (e) {
    log("dispatch_error", { name: e.name });
  } finally {
    busy = false;
  }
}
const timer = setInterval(dispatch, 250);
await dispatch();
log("worker_started");
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, async () => {
    clearInterval(timer);
    await worker.close();
    await queue.close();
    await close();
    process.exit(0);
  });
