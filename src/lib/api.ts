import { randomUUID } from "node:crypto";
import { z } from "zod";
import { query, transaction } from "./db";
import { currentUser } from "./auth";
import { account } from "./account";
import { ApiError, body, endpoint, json } from "./http";
import { codeHash, feedback, publicResults, type TestResult } from "./feedback";
import { followup } from "./coach";
const id = z.uuid();
const answers = z.strictObject({
  approach: z.string().max(3000).default(""),
  complexity: z.string().max(3000).default(""),
  edgeCases: z.string().max(3000).default(""),
  reflection: z.string().max(3000).default(""),
});
const stages = ["intro", "approach", "coding", "followup", "finished"];
async function runnerAvailable() {
  if (process.env.RUNNER_ENABLED !== "true") return false;
  const [row] = await query(
    "SELECT EXISTS(SELECT 1 FROM runner_heartbeats WHERE seen_at>now()-interval '30 seconds') AS ready",
  );
  return Boolean(row.ready);
}
function publicProblem(row: Record<string, any>) {
  return {
    id: row.id,
    title: row.title,
    topic: row.topic,
    difficulty: row.difficulty,
    statement: row.statement,
    starterCode: row.starter_code,
    examples: row.cases
      .filter((c: { hidden: boolean }) => !c.hidden)
      .map((c: { args: unknown; expected: unknown }) => ({
        args: c.args,
        expected: c.expected,
      })),
  };
}
async function sessionFor(sessionId: string, userId: string) {
  const [session] = await query(
    "SELECT s.*,p.title,p.topic,p.statement,p.starter_code,p.cases,p.hints,p.difficulty FROM interview_sessions s JOIN problems p ON p.id=s.problem_id WHERE s.id=$1 AND s.user_id=$2",
    [sessionId, userId],
  );
  if (!session) throw new ApiError(404, "Interview not found");
  return session;
}
function sessionView(s: Record<string, any>) {
  return {
    id: s.id,
    stage: s.stage,
    version: s.version,
    code: s.code,
    answers: s.answers,
    hintLevel: s.hint_level,
    hints: s.hints.slice(0, s.hint_level),
    deadline: s.deadline,
    serverTime: new Date().toISOString(),
    feedback: s.feedback,
    problem: publicProblem({ ...s, id: s.problem_id }),
  };
}
export const handleApi = endpoint(async (request, path) => {
  const method = request.method,
    route = path.join("/");
  if (route === "health" && method === "GET") {
    try {
      const [r] = await query("SELECT count(*)::int AS n FROM problems");
      if (!r.n) throw Error("empty bank");
      return json({ status: "ok" });
    } catch {
      throw new ApiError(503, "Database and problem bank are not ready");
    }
  }
  const auth = await account(request, path);
  if (auth) return auth;
  const user = await currentUser(request);
  if (!user) throw new ApiError(401, "Please sign in");
  if (route === "capabilities" && method === "GET")
    return json({
      runnerAvailable: await runnerAvailable(),
      language: "Python",
      feedback: "evidence_checklist",
    });
  if (route === "problems" && method === "GET") {
    const rows = await query(
      "SELECT id,title,topic,difficulty FROM problems ORDER BY difficulty,id",
    );
    return json({ problems: rows });
  }
  if (route === "sessions" && method === "GET")
    return json({
      sessions: await query(
        "SELECT s.id,s.stage,s.created_at,s.deadline,p.title,p.topic FROM interview_sessions s JOIN problems p ON p.id=s.problem_id WHERE s.user_id=$1 ORDER BY s.created_at DESC LIMIT 50",
        [user.id],
      ),
    });
  if (route === "sessions" && method === "POST") {
    const input = z
      .strictObject({ problemId: z.string().min(1).max(60) })
      .parse(await body(request));
    const [problem] = await query("SELECT * FROM problems WHERE id=$1", [
      input.problemId,
    ]);
    if (!problem) throw new ApiError(404, "Problem not found");
    const [s] = await query(
      "INSERT INTO interview_sessions(id,user_id,problem_id,code) VALUES($1,$2,$3,$4) RETURNING id",
      [randomUUID(), user.id, problem.id, problem.starter_code],
    );
    return json({ session: sessionView(await sessionFor(s.id, user.id)) }, 201);
  }
  if (path[0] === "sessions" && path.length >= 2) {
    const sid = id.parse(path[1]);
    const session = await sessionFor(sid, user.id);
    if (path.length === 2 && method === "GET")
      return json({ session: sessionView(session) });
    if (path.length === 2 && method === "PUT") {
      const input = z
        .strictObject({
          version: z.number().int().positive(),
          code: z.string().max(30000),
          answers,
        })
        .parse(await body(request));
      const updated = await query(
        "UPDATE interview_sessions SET code=$1,answers=$2,version=version+1,updated_at=now() WHERE id=$3 AND user_id=$4 AND version=$5 AND stage<>'finished' AND deadline>now() RETURNING id",
        [
          input.code,
          JSON.stringify(input.answers),
          sid,
          user.id,
          input.version,
        ],
      );
      if (!updated.length)
        throw new ApiError(
          409,
          "This interview changed, ended or ran out of time. Reload the saved session.",
        );
      return json({ session: sessionView(await sessionFor(sid, user.id)) });
    }
    if (path.length === 3 && path[2] === "advance" && method === "POST") {
      const input = z
        .strictObject({ version: z.number().int().positive() })
        .parse(await body(request));
      const index = stages.indexOf(session.stage);
      if (index >= 3)
        throw new ApiError(409, "Use Finish interview to complete this stage");
      const updated = await query(
        "UPDATE interview_sessions SET stage=$1,version=version+1,updated_at=now() WHERE id=$2 AND user_id=$3 AND version=$4 AND stage=$5 AND deadline>now() RETURNING id",
        [stages[index + 1], sid, user.id, input.version, session.stage],
      );
      if (!updated.length)
        throw new ApiError(
          409,
          "The session changed or time is up. Reload before continuing.",
        );
      return json({ session: sessionView(await sessionFor(sid, user.id)) });
    }
    if (path.length === 3 && path[2] === "hint" && method === "POST") {
      const input = z
        .strictObject({ version: z.number().int().positive() })
        .parse(await body(request));
      const updated = await query(
        "UPDATE interview_sessions SET hint_level=hint_level+1,version=version+1,updated_at=now() WHERE id=$1 AND user_id=$2 AND version=$3 AND hint_level<3 AND stage<>'finished' AND deadline>now() RETURNING id",
        [sid, user.id, input.version],
      );
      if (!updated.length)
        throw new ApiError(
          409,
          "No more hints, session changed, or time is up",
        );
      return json({ session: sessionView(await sessionFor(sid, user.id)) });
    }
    if (path.length === 3 && path[2] === "submit" && method === "POST") {
      const input = z
        .strictObject({ version: z.number().int().positive(), requestKey: id })
        .parse(await body(request));
      // Replay an accepted request even if the worker subsequently became unavailable.
      const [old] = await query(
        "SELECT id,session_id FROM submissions WHERE user_id=$1 AND request_key=$2",
        [user.id, input.requestKey],
      );
      if (old) {
        if (old.session_id !== sid)
          throw new ApiError(409, "Request key already used");
        return json({ submissionId: old.id, replayed: true });
      }
      if (!(await runnerAvailable()))
        throw new ApiError(
          503,
          "Code execution is temporarily unavailable. You can continue the interview and save your solution.",
        );
      const submissionId = await transaction(async (c) => {
        const s = (
          await c.query(
            "SELECT *,deadline>now() AS live FROM interview_sessions WHERE id=$1 AND user_id=$2 FOR UPDATE",
            [sid, user.id],
          )
        ).rows[0];
        if (
          !s.live ||
          s.stage === "finished" ||
          !["coding", "followup"].includes(s.stage)
        )
          throw new ApiError(
            409,
            "Code can run only during an active coding or follow-up stage",
          );
        if (s.version !== input.version)
          throw new ApiError(
            409,
            "Save and reload the latest code before running",
          );
        if (!s.code.trim()) throw new ApiError(400, "Write a solution first");
        const existing = await c.query(
          "SELECT id FROM submissions WHERE user_id=$1 AND request_key=$2",
          [user.id, input.requestKey],
        );
        if (existing.rows[0]) return existing.rows[0].id;
        const { rows } = await c.query(
          "INSERT INTO submissions(id,user_id,session_id,code,code_hash,snapshot_version,cases,request_key) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id",
          [
            randomUUID(),
            user.id,
            sid,
            s.code,
            codeHash(s.code),
            s.version,
            JSON.stringify(session.cases),
            input.requestKey,
          ],
        );
        return rows[0].id;
      });
      return json({ submissionId, replayed: false }, 202);
    }
    if (path.length === 3 && path[2] === "question" && method === "POST") {
      if (
        session.stage === "finished" ||
        new Date(session.deadline).valueOf() <= Date.now()
      )
        throw new ApiError(409, "The interview has ended");
      const question = await followup(session.code, session.answers);
      const rows = await query(
        "INSERT INTO coach_questions(id,session_id,source_version,payload,provider,model) SELECT $1,id,version,$2,$3,$4 FROM interview_sessions WHERE id=$5 AND user_id=$6 AND version=$7 AND stage<>'finished' AND deadline>now() RETURNING *",
        [
          randomUUID(),
          JSON.stringify(question.payload),
          question.provider,
          question.model,
          sid,
          user.id,
          session.version,
        ],
      );
      if (!rows.length)
        throw new ApiError(
          409,
          "The session changed. Save and request a new question.",
        );
      return json({ question: rows[0] });
    }
    if (path.length === 3 && path[2] === "finish" && method === "POST") {
      const input = z
        .strictObject({ version: z.number().int().positive() })
        .parse(await body(request));
      await transaction(async (c) => {
        const s = (
          await c.query(
            "SELECT *,deadline<=now() AS expired FROM interview_sessions WHERE id=$1 AND user_id=$2 FOR UPDATE",
            [sid, user.id],
          )
        ).rows[0];
        if (s.version !== input.version)
          throw new ApiError(409, "Session changed. Reload before finishing.");
        if (s.stage === "finished")
          throw new ApiError(409, "Interview already finished");
        if (s.stage !== "followup" && !s.expired)
          throw new ApiError(
            409,
            "Complete the interview stages before finishing",
          );
        const pending = await c.query(
          "SELECT id FROM submissions WHERE session_id=$1 AND state IN ('queued','running')",
          [sid],
        );
        if (pending.rows.length)
          throw new ApiError(
            409,
            "Wait for the current run, or cancel it before finishing",
          );
        const run = await c.query(
          "SELECT results FROM submissions WHERE session_id=$1 AND state='complete' AND code_hash=$2 ORDER BY finished_at DESC LIMIT 1",
          [sid, codeHash(s.code)],
        );
        const result = feedback(
          s,
          (run.rows[0]?.results as TestResult[]) ?? null,
        );
        await c.query(
          "UPDATE interview_sessions SET stage='finished',version=version+1,feedback=$1,updated_at=now() WHERE id=$2",
          [JSON.stringify(result), sid],
        );
      });
      return json({ session: sessionView(await sessionFor(sid, user.id)) });
    }
  }
  if (path[0] === "submissions" && path.length >= 2) {
    const jid = id.parse(path[1]);
    const [job] = await query(
      "SELECT id,state,results,error,session_id,snapshot_version FROM submissions WHERE id=$1 AND user_id=$2",
      [jid, user.id],
    );
    if (!job) throw new ApiError(404, "Run not found");
    if (path.length === 2 && method === "GET")
      return json({
        submission: { ...job, results: publicResults(job.results) },
      });
    if (path.length === 3 && path[2] === "cancel" && method === "POST") {
      const rows = await query(
        "UPDATE submissions SET state='cancelled',lease_token=NULL,lease_until=NULL,finished_at=now() WHERE id=$1 AND user_id=$2 AND state IN ('queued','running') RETURNING id",
        [jid, user.id],
      );
      if (!rows.length) throw new ApiError(409, "This run already ended");
      return json({ ok: true });
    }
  }
  throw new ApiError(404, "Endpoint not found");
});
