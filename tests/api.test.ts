import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer as netServer } from "node:net";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import EmbeddedPostgres from "embedded-postgres";
import { database, query } from "../src/lib/db";
import { handleApi } from "../src/lib/api";
import { claimJob, finishJob } from "../src/lib/queue";
import { codeHash } from "../src/lib/feedback";
import { followup } from "../src/lib/coach";
Object.assign(process.env, {
  NODE_ENV: "test",
  APP_ORIGIN: "http://localhost:3000",
  DATABASE_SSL: "disable",
  RUNNER_ENABLED: "false",
});
delete process.env.OLLAMA_URL;
let db: EmbeddedPostgres,
  dir: string,
  alice = "",
  bob = "";
const password = "test-password-at-least-twelve";
async function call(
  path: string,
  method = "GET",
  payload?: unknown,
  cookie = alice,
  origin = "http://localhost:3000",
) {
  return handleApi(
    new Request(`http://localhost:3000/api/${path}`, {
      method,
      headers: {
        Origin: origin,
        Cookie: cookie,
        "Content-Type": "application/json",
      },
      body: payload === undefined ? undefined : JSON.stringify(payload),
    }),
    path.split("?")[0].split("/"),
  );
}
async function register(username: string) {
  const response = await call(
    "auth/register",
    "POST",
    { username, password },
    "",
  );
  assert.equal(response.status, 201);
  return response.headers.get("set-cookie")!.split(";")[0];
}
async function start() {
  const response = await call("sessions", "POST", { problemId: "pair-exists" });
  assert.equal(response.status, 201);
  return (await response.json()).session;
}
async function stage(s: any) {
  const response = await call(`sessions/${s.id}/advance`, "POST", {
    version: s.version,
  });
  assert.equal(response.status, 200, await response.clone().text());
  return (await response.json()).session;
}
async function coding() {
  let s = await start();
  s = await stage(s);
  s = await stage(s);
  return s;
}
async function save(s: any, code = "def solve(nums,target): return False") {
  const response = await call(`sessions/${s.id}`, "PUT", {
    version: s.version,
    code,
    answers: {
      approach: "Use a set of previous values",
      complexity: "O(n) time and O(n) space",
      edgeCases: "Empty input, repeated values",
      reflection: "",
    },
  });
  assert.equal(response.status, 200, await response.clone().text());
  return (await response.json()).session;
}
async function enable() {
  process.env.RUNNER_ENABLED = "true";
  await query(
    "INSERT INTO runner_heartbeats(id,seen_at) VALUES('test-worker',now()) ON CONFLICT(id) DO UPDATE SET seen_at=now()",
  );
}
async function submit(s: any, key = randomUUID()) {
  return call(`sessions/${s.id}/submit`, "POST", {
    version: s.version,
    requestKey: key,
  });
}
before(
  async () => {
    const port = await new Promise<number>((r) => {
      const server = netServer();
      server.listen(0, "127.0.0.1", () => {
        const p = (server.address() as { port: number }).port;
        server.close(() => r(p));
      });
    });
    dir = await mkdtemp(join(tmpdir(), "interview-test-"));
    db = new EmbeddedPostgres({
      databaseDir: join(dir, "db"),
      user: "meal",
      password: "test",
      port,
      persistent: false,
      initdbFlags: ["--encoding=UTF8", "--locale=C"],
      postgresFlags: ["-c", "unix_socket_directories="],
      onLog: () => {},
      onError: () => {},
    });
    await db.initialise();
    await db.start();
    await db.createDatabase("interview_test");
    process.env.DATABASE_URL = `postgresql://meal:test@127.0.0.1:${port}/interview_test`;
    for (const name of (await readdir("db"))
      .filter((n) => n.endsWith(".sql"))
      .sort())
      await query(await readFile(`db/${name}`, "utf8"));
    alice = await register("alice");
    bob = await register("bob");
  },
  { timeout: 60000 },
);
after(async () => {
  await database().end();
  await db.stop();
  await rm(dir, { recursive: true, force: true });
});
test("bank has ten original problems and no hidden examples in public responses", async () => {
  const problems = await (await call("problems")).json();
  assert.equal(problems.problems.length, 10);
  const s = await start();
  assert.equal(s.problem.examples.length, 2);
  assert.equal(s.problem.cases, undefined);
  assert.equal(s.problem.hints, undefined);
  assert.deepEqual(s.hints, []);
});
test("authentication and cross-origin boundaries are enforced", async () => {
  assert.equal((await call("problems", "GET", undefined, "")).status, 401);
  assert.equal(
    (
      await call(
        "sessions",
        "POST",
        { problemId: "pair-exists" },
        alice,
        "https://evil.example",
      )
    ).status,
    403,
  );
});
test("another account cannot view or modify a session", async () => {
  const s = await start();
  assert.equal(
    (await call(`sessions/${s.id}`, "GET", undefined, bob)).status,
    404,
  );
  assert.equal(
    (
      await call(
        `sessions/${s.id}/advance`,
        "POST",
        { version: s.version },
        bob,
      )
    ).status,
    404,
  );
});
test("saved code and answers survive fetching the session", async () => {
  const s = await save(await coding());
  const restored = (await (await call(`sessions/${s.id}`)).json()).session;
  assert.equal(restored.code, s.code);
  assert.equal(restored.answers.approach, "Use a set of previous values");
});
test("stale simultaneous saves cannot overwrite each other", async () => {
  const s = await coding(),
    payload = {
      version: s.version,
      code: "def solve(*args): return 1",
      answers: {},
    };
  const results = await Promise.all([
    call(`sessions/${s.id}`, "PUT", payload),
    call(`sessions/${s.id}`, "PUT", {
      ...payload,
      code: "def solve(*args): return 2",
    }),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
});
test("stage transitions are server-controlled", async () => {
  const s = await start();
  assert.equal(
    (
      await call(`sessions/${s.id}/advance`, "POST", {
        version: s.version,
        stage: "finished",
      })
    ).status,
    400,
  );
  assert.equal(
    (await call(`sessions/${s.id}/finish`, "POST", { version: s.version }))
      .status,
    409,
  );
});
test("hints are revealed one at a time and bounded at three", async () => {
  let s = await start();
  for (let level = 1; level <= 3; level++) {
    const response = await call(`sessions/${s.id}/hint`, "POST", {
      version: s.version,
    });
    assert.equal(response.status, 200);
    s = (await response.json()).session;
    assert.equal(s.hints.length, level);
  }
  assert.equal(
    (await call(`sessions/${s.id}/hint`, "POST", { version: s.version }))
      .status,
    409,
  );
});
test("server deadline rejects writes while allowing an honest final review", async () => {
  const s = await coding();
  await query(
    "UPDATE interview_sessions SET deadline=now()-interval '1 second' WHERE id=$1",
    [s.id],
  );
  assert.equal(
    (
      await call(`sessions/${s.id}`, "PUT", {
        version: s.version,
        code: "late",
        answers: {},
      })
    ).status,
    409,
  );
  assert.equal(
    (await call(`sessions/${s.id}/advance`, "POST", { version: s.version }))
      .status,
    409,
  );
  const response = await call(`sessions/${s.id}/finish`, "POST", {
    version: s.version,
  });
  assert.equal(response.status, 200);
  const final = (await response.json()).session;
  assert.equal(final.feedback.tests, null);
  assert.match(final.feedback.note, /not been assessed/);
});
test("no worker means no fake evaluation", async () => {
  const s = await coding();
  assert.equal(
    (await (await call("capabilities")).json()).runnerAvailable,
    false,
  );
  assert.equal((await submit(s)).status, 503);
});
test("a heartbeat is required even when execution is enabled", async () => {
  process.env.RUNNER_ENABLED = "true";
  assert.equal(
    (await (await call("capabilities")).json()).runnerAvailable,
    false,
  );
  await enable();
  assert.equal(
    (await (await call("capabilities")).json()).runnerAvailable,
    true,
  );
  await query("UPDATE runner_heartbeats SET seen_at=now()-interval '1 minute'");
  assert.equal(
    (await (await call("capabilities")).json()).runnerAvailable,
    false,
  );
  await enable();
});
test("submissions require an active coding stage", async () => {
  const s = await start();
  assert.equal((await submit(s)).status, 409);
});
test("submission retries are idempotent and active runs are bounded", async () => {
  const s = await save(await coding()),
    key = randomUUID();
  const results = await Promise.all([submit(s, key), submit(s, key)]);
  assert.ok(results.every((r) => [200, 202].includes(r.status)));
  const first = await results[0].json(),
    second = await results[1].json();
  assert.equal(first.submissionId, second.submissionId);
  assert.equal((await submit(s)).status, 409);
  await call(`submissions/${first.submissionId}/cancel`, "POST", {});
});
test("two workers cannot claim the same queued job", async () => {
  const s = await save(await coding());
  const response = await submit(s);
  assert.equal(response.status, 202);
  const claims = await Promise.all([claimJob(), claimJob()]);
  assert.equal(claims.filter(Boolean).length, 1);
  const job = claims.find(Boolean)!;
  assert.equal(job.cases.length, 6);
  assert.equal(
    (await call(`submissions/${job.id}`, "GET", undefined, bob)).status,
    404,
  );
  await finishJob(
    job,
    job.cases.map((c, index) => ({
      index,
      hidden: c.hidden,
      passed: true,
      status: "passed",
    })),
  );
});
test("expired leases are reclaimed and stale workers cannot publish results", async () => {
  const s = await save(await coding());
  await submit(s);
  const old = await claimJob();
  assert.ok(old);
  await query(
    "UPDATE submissions SET lease_until=now()-interval '1 second' WHERE id=$1",
    [old.id],
  );
  const next = await claimJob();
  assert.ok(next);
  assert.notEqual(next.lease_token, old.lease_token);
  assert.equal(await finishJob(old, []), false);
  assert.equal(await finishJob(next, []), true);
});
test("cancelled runs reject late worker completion", async () => {
  const s = await save(await coding());
  await submit(s);
  const job = await claimJob();
  assert.ok(job);
  assert.equal(
    (await call(`submissions/${job.id}/cancel`, "POST", {})).status,
    200,
  );
  assert.equal(await finishJob(job, []), false);
});
test("hidden result payloads are independently sanitized by the API", async () => {
  const s = await save(await coding());
  await submit(s);
  const job = await claimJob();
  assert.ok(job);
  await finishJob(job, [
    {
      index: 0,
      hidden: true,
      passed: false,
      status: "wrong_answer",
      actual: "hidden secret",
      expected: "secret",
    },
  ]);
  const result = await (await call(`submissions/${job.id}`)).json();
  assert.equal(result.submission.results[0].actual, undefined);
  assert.equal(result.submission.results[0].expected, undefined);
});
test("final feedback cites saved answers and matches the exact code hash", async () => {
  let s = await save(await coding());
  await submit(s);
  const job = await claimJob();
  assert.ok(job);
  await finishJob(
    job,
    job.cases.map((c, index) => ({
      index,
      hidden: c.hidden,
      passed: index < 2,
      status: index < 2 ? "passed" : "wrong_answer",
    })),
  );
  s = await stage(s);
  const response = await call(`sessions/${s.id}/finish`, "POST", {
    version: s.version,
  });
  assert.equal(response.status, 200);
  const result = (await response.json()).session;
  assert.equal(result.feedback.tests.passed, 2);
  assert.equal(result.feedback.tests.total, 6);
  assert.equal(result.feedback.codeHash, codeHash(s.code));
  assert.ok(result.feedback.evidence.some((e: any) => e.field === "approach"));
  assert.equal(
    (
      await call(`sessions/${s.id}`, "PUT", {
        version: result.version,
        code: "changed",
        answers: {},
      })
    ).status,
    409,
  );
});
test("changed code never inherits older test results", async () => {
  let s = await save(await coding());
  await submit(s);
  const job = await claimJob();
  assert.ok(job);
  await finishJob(job, [
    { index: 0, hidden: false, passed: true, status: "passed" },
  ]);
  s = await save(s, "def solve(nums,target): return True");
  s = await stage(s);
  const final = await (
    await call(`sessions/${s.id}/finish`, "POST", { version: s.version })
  ).json();
  assert.equal(final.session.feedback.tests, null);
});
test("guided prompts are labelled, and fabricated AI evidence is rejected", async () => {
  const base = await followup("def solve(): pass", { approach: "Use a set" });
  assert.equal(base.provider, "guided_prompt");
  const server = createServer((req, res) => {
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        message: {
          content: JSON.stringify({
            question: "Why is this O(1)?",
            evidenceField: "approach",
            quote: "a fabricated statement",
          }),
        },
      }),
    );
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  process.env.OLLAMA_URL = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  process.env.OLLAMA_MODEL = "test";
  try {
    assert.equal(
      (await followup("def solve(): pass", { approach: "Use a set" })).provider,
      "guided_prompt",
    );
  } finally {
    delete process.env.OLLAMA_URL;
    delete process.env.OLLAMA_MODEL;
    await new Promise<void>((r) => server.close(() => r()));
  }
});
test("follow-up questions preserve their source version", async () => {
  const s = await save(await coding());
  const result = await (
    await call(`sessions/${s.id}/question`, "POST", {})
  ).json();
  assert.equal(result.question.source_version, s.version);
  assert.equal(result.question.provider, "guided_prompt");
});
