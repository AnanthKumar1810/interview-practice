import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import EmbeddedPostgres from "embedded-postgres";

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = createServer();
    s.listen(0, "127.0.0.1", () => {
      const port = (s.address() as { port: number }).port;
      s.close(() => resolve(port));
    });
  });
const directory = await mkdtemp(join(tmpdir(), "meal-production-smoke-"));
const dbPort = await freePort(),
  appPort = await freePort();
const origin = `http://127.0.0.1:${appPort}`;
const db = new EmbeddedPostgres({
  databaseDir: join(directory, "db"),
  user: "meal",
  password: "disposable-smoke-only",
  port: dbPort,
  persistent: false,
  initdbFlags: ["--encoding=UTF8", "--locale=C"],
  postgresFlags: ["-c", "unix_socket_directories="],
  onLog: () => {},
  onError: () => {},
});
const env: NodeJS.ProcessEnv = {
  ...process.env,
  DATABASE_URL: `postgresql://meal:disposable-smoke-only@127.0.0.1:${dbPort}/meal_smoke`,
  DATABASE_SSL: "disable",
  APP_ORIGIN: origin,
  NODE_ENV: "production",
  NEXT_TELEMETRY_DISABLED: "1",
  RUNNER_ENABLED: "false",
  OLLAMA_URL: "",
  OLLAMA_MODEL: "",
};
let app: ChildProcess | undefined;
let cookie = "";
let checks = 0;
function check(condition: unknown, label: string) {
  assert.ok(condition, label);
  checks++;
  console.log(`PASS ${label}`);
}
async function command(args: string[]) {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(process.execPath, args, { env, stdio: "inherit" });
    child.once("error", reject);
    child.once("exit", (code) =>
      code === 0 ? resolve() : reject(new Error(`Command exited ${code}`)),
    );
  });
}
async function call(path: string, method = "GET", body?: unknown) {
  return fetch(`${origin}/api/${path}`, {
    method,
    headers: {
      Origin: origin,
      Cookie: cookie,
      "Content-Type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  });
}
try {
  await db.initialise();
  await db.start();
  await db.createDatabase("meal_smoke");
  await command(["--import", "tsx", "scripts/migrate.ts"]);
  await command(["--import", "tsx", "scripts/migrate.ts"]);
  await command(["--import", "tsx", "scripts/deployment-check.ts"]);
  const server = spawn(
    process.execPath,
    [
      "node_modules/next/dist/bin/next",
      "start",
      "--hostname",
      "127.0.0.1",
      "--port",
      String(appPort),
    ],
    { env, stdio: ["ignore", "pipe", "pipe"] },
  );
  app = server;
  server.stdout?.on("data", () => {});
  server.stderr?.on("data", (data) => process.stderr.write(data));
  let ready = false;
  for (let i = 0; i < 100; i++) {
    try {
      ready = (await call("health")).ok;
      if (ready) break;
    } catch {}
    if (server.exitCode !== null) throw Error("Server exited");
    await new Promise((r) => setTimeout(r, 100));
  }
  check(ready, "production HTTP server and migrated database are ready");
  check(
    (await (await fetch(origin)).text()).includes("InterviewPractice"),
    "production page is served",
  );
  const password = "production-smoke-password-123";
  const signup = await call("auth/register", "POST", {
    username: "smoke_alice",
    password,
  });
  check(signup.status === 201, "production registration works");
  const header = signup.headers.get("set-cookie")!;
  check(
    header.includes("HttpOnly") &&
      header.includes("Secure") &&
      header.includes("SameSite=Strict"),
    "production cookie flags are set",
  );
  cookie = header.split(";")[0];
  const bank = await (await call("problems")).json();
  check(bank.problems.length === 10, "all ten seeded problems are available");
  const started = await call("sessions", "POST", { problemId: "pair-exists" });
  check(started.status === 201, "interview starts");
  let session = (await started.json()).session;
  check(
    session.problem.examples.length === 2 && !session.problem.cases,
    "hidden tests are excluded from session responses",
  );
  for (let i = 0; i < 2; i++) {
    const r = await call(`sessions/${session.id}/advance`, "POST", {
      version: session.version,
    });
    check(r.ok, "server advances the interview stage");
    session = (await r.json()).session;
  }
  const saved = await call(`sessions/${session.id}`, "PUT", {
    version: session.version,
    code: "def solve(nums,target): return False",
    answers: {
      approach: "Use a set",
      complexity: "O(n)",
      edgeCases: "Empty input",
      reflection: "",
    },
  });
  check(saved.ok, "code and explanation can be saved");
  session = (await saved.json()).session;
  const restored = await (await call(`sessions/${session.id}`)).json();
  check(restored.session.code === session.code, "saved code is recoverable");
  check(
    (
      await call(`sessions/${session.id}/submit`, "POST", {
        version: session.version,
        requestKey: randomUUID(),
      })
    ).status === 503,
    "unavailable execution is reported honestly",
  );
  const q = await (
    await call(`sessions/${session.id}/question`, "POST", {})
  ).json();
  check(
    q.question.source_version === session.version,
    "follow-up cites its saved snapshot",
  );
  session = (
    await (
      await call(`sessions/${session.id}/advance`, "POST", {
        version: session.version,
      })
    ).json()
  ).session;
  const finished = await call(`sessions/${session.id}/finish`, "POST", {
    version: session.version,
  });
  check(finished.ok, "interview can finish without a worker");
  session = (await finished.json()).session;
  check(
    session.feedback.tests === null && session.feedback.evidence.length > 0,
    "feedback records evidence without inventing test success",
  );
  const bob = await call("auth/register", "POST", {
    username: "smoke_bob",
    password,
  });
  cookie = bob.headers.get("set-cookie")!.split(";")[0];
  check(
    (await call(`sessions/${session.id}`)).status === 404,
    "another account cannot access the interview",
  );
  await writeFile(
    "production-smoke-results.json",
    JSON.stringify(
      {
        date: new Date().toISOString(),
        scope:
          "Local compiled Next.js HTTP server and disposable PostgreSQL; no hosted deployment or Docker execution",
        passed: checks,
      },
      null,
      2,
    ),
  );
  console.log(`${checks} production HTTP checks passed.`);
} finally {
  if (app && app.exitCode === null) {
    const stopped = new Promise<void>((r) => app!.once("exit", () => r()));
    app.kill("SIGTERM");
    await stopped;
  }
  await db.stop();
  await rm(directory, { recursive: true, force: true });
}
