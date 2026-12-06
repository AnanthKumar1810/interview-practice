import nextEnv from "@next/env";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { isDeepStrictEqual } from "node:util";
import { database, query } from "../src/lib/db";
import { claimJob, finishJob, failJob } from "../src/lib/queue";
import { execute } from "../src/lib/docker-runner";
import type { TestResult } from "../src/lib/feedback";
nextEnv.loadEnvConfig(process.cwd());
const image = process.env.RUNNER_IMAGE ?? "interview-practice-runner:local";
if (process.env.RUNNER_ENABLED !== "true")
  throw Error(
    "Set RUNNER_ENABLED=true only on a configured isolated worker host",
  );
if (
  spawnSync("docker", ["image", "inspect", image], { stdio: "ignore" })
    .status !== 0
)
  throw Error(
    "Runner image unavailable. Build and verify it before starting the worker.",
  );
const workerId = randomUUID();
let stopping = false;
process.on("SIGINT", () => {
  stopping = true;
});
process.on("SIGTERM", () => {
  stopping = true;
});
const heartbeat = async () => {
  await query(
    "INSERT INTO runner_heartbeats(id,seen_at) VALUES($1,now()) ON CONFLICT(id) DO UPDATE SET seen_at=now()",
    [workerId],
  );
};
await heartbeat();
const timer = setInterval(() => {
  void heartbeat().catch(() => {
    stopping = true;
  });
}, 10000);
console.log("Isolated runner worker started");
try {
  while (!stopping) {
    const job = await claimJob();
    if (!job) {
      await new Promise((r) => setTimeout(r, 1000));
      continue;
    }
    try {
      const results: TestResult[] = [];
      for (let index = 0; index < job.cases.length; index++) {
        const [current] = await query(
          "SELECT state,lease_token FROM submissions WHERE id=$1",
          [job.id],
        );
        if (
          current?.state !== "running" ||
          current.lease_token !== job.lease_token
        )
          break;
        const test = job.cases[index],
          result = await execute(job.code, test.args);
        if (!result.ok && result.status === "runner_error")
          throw Error("Runner unavailable");
        const passed =
          result.ok && isDeepStrictEqual(result.value, test.expected);
        results.push({
          index,
          hidden: test.hidden,
          passed,
          status: passed
            ? "passed"
            : result.ok
              ? "wrong_answer"
              : result.status,
          ...(!test.hidden && result.ok ? { actual: result.value } : {}),
        });
      }
      if (results.length === job.cases.length) await finishJob(job, results);
    } catch {
      await failJob(job);
      console.error(
        "A run failed; no candidate code or credentials are logged",
      );
    }
  }
} finally {
  clearInterval(timer);
  await query("DELETE FROM runner_heartbeats WHERE id=$1", [workerId]);
  await database().end();
}
