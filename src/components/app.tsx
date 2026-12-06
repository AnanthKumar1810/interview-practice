"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Access, Brand, api, type User } from "./common";
type Problem = {
  id: string;
  title: string;
  topic: string;
  difficulty: string;
  statement: string;
  starterCode: string;
  examples: { args: unknown; expected: unknown }[];
};
type Feedback = {
  kind: string;
  snapshotVersion: number;
  hintLevel: number;
  observations: { area: string; present: boolean; note: string }[];
  evidence: { field: string; excerpt: string }[];
  tests: { passed: number; total: number } | null;
  note: string;
};
type Session = {
  id: string;
  stage: string;
  version: number;
  code: string;
  answers: Record<string, string>;
  hintLevel: number;
  hints: string[];
  deadline: string;
  serverTime: string;
  problem: Problem;
  feedback: Feedback | null;
};
type Run = {
  id: string;
  state: string;
  snapshot_version: number;
  results:
    | {
        index: number;
        hidden: boolean;
        passed: boolean;
        status: string;
        actual?: unknown;
      }[]
    | null;
  error: string | null;
};
type Question = {
  provider: string;
  source_version: number;
  payload: { question: string; evidenceField: string; quote: string };
};
const stages = ["intro", "approach", "coding", "followup", "finished"],
  stageNames: Record<string, string> = {
    intro: "Read the problem",
    approach: "Explain your approach",
    coding: "Write your solution",
    followup: "Reason it through",
    finished: "Review your evidence",
  };
export default function App() {
  return (
    <Access
      name="InterviewPractice"
      tagline="Practice your thinking. Keep the evidence."
    >
      {(user, logout) => <Practice user={user} logout={logout} />}
    </Access>
  );
}
function Practice({
  user,
  logout,
}: {
  user: User;
  logout: () => Promise<void>;
}) {
  const [problems, setProblems] = useState<Problem[]>([]),
    [history, setHistory] = useState<
      { id: string; title: string; stage: string; created_at: string }[]
    >([]),
    [session, setSession] = useState<Session | null>(null),
    [topic, setTopic] = useState("");
  const [code, setCode] = useState(""),
    [answers, setAnswers] = useState<Record<string, string>>({}),
    [dirty, setDirty] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [capability, setCapability] = useState(false),
    [run, setRun] = useState<Run | null>(null),
    [question, setQuestion] = useState<Question | null>(null),
    [now, setNow] = useState(Date.now());
  const offset = useRef(0),
    runRequestKey = useRef<string | null>(null);
  const loadHome = useCallback(async () => {
    const [p, h, c] = await Promise.all([
      api<{ problems: Problem[] }>("problems"),
      api<{ sessions: typeof history }>("sessions"),
      api<{ runnerAvailable: boolean }>("capabilities"),
    ]);
    setProblems(p.problems);
    setHistory(h.sessions);
    setCapability(c.runnerAvailable);
  }, []);
  useEffect(() => {
    void loadHome().catch((e) => setError(e.message));
  }, [loadHome]);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!dirty) return;
    const handler = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);
  function restore(next: Session) {
    setSession(next);
    setCode(next.code);
    setAnswers(next.answers);
    setDirty(false);
    offset.current = new Date(next.serverTime).valueOf() - Date.now();
  }
  async function openSession(id: string) {
    if (
      dirty &&
      !window.confirm(
        "Discard your unsaved changes and open the saved interview?",
      )
    )
      return;
    setBusy(true);
    setError("");
    try {
      const result = await api<{ session: Session }>(`sessions/${id}`);
      restore(result.session);
      setRun(null);
      setQuestion(null);
      runRequestKey.current = null;
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function start(problemId: string) {
    setBusy(true);
    setError("");
    try {
      const result = await api<{ session: Session }>("sessions", "POST", {
        problemId,
      });
      restore(result.session);
      setRun(null);
      setQuestion(null);
      await loadHome();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function save(): Promise<Session> {
    if (!session) throw Error("No active interview");
    if (!dirty) return session;
    const result = await api<{ session: Session }>(
      `sessions/${session.id}`,
      "PUT",
      {
        version: session.version,
        code,
        answers: {
          approach: answers.approach ?? "",
          complexity: answers.complexity ?? "",
          edgeCases: answers.edgeCases ?? "",
          reflection: answers.reflection ?? "",
        },
      },
    );
    restore(result.session);
    setNotice("Progress saved to your account.");
    return result.session;
  }
  async function action(
    kind: "save" | "advance" | "hint" | "finish" | "run" | "question",
  ) {
    if (!session) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      let current = session;
      const expired =
        new Date(session.deadline).valueOf() <= Date.now() + offset.current;
      if (kind !== "finish" || !expired) current = await save();
      if (kind === "run") {
        runRequestKey.current ??= crypto.randomUUID();
        const result = await api<{ submissionId: string }>(
          `sessions/${current.id}/submit`,
          "POST",
          { version: current.version, requestKey: runRequestKey.current },
        );
        setRun({
          id: result.submissionId,
          state: "queued",
          snapshot_version: current.version,
          results: null,
          error: null,
        });
        runRequestKey.current = null;
      } else if (kind === "question") {
        const result = await api<{ question: Question }>(
          `sessions/${current.id}/question`,
          "POST",
          {},
        );
        setQuestion(result.question);
      } else if (kind !== "save") {
        const result = await api<{ session: Session }>(
          `sessions/${current.id}/${kind}`,
          "POST",
          { version: current.version },
        );
        restore(result.session);
        if (kind === "finish") await loadHome();
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    if (!run || !["queued", "running"].includes(run.state)) return;
    let active = true;
    const timer = setInterval(() => {
      void api<{ submission: Run }>(`submissions/${run.id}`)
        .then((r) => {
          if (active) setRun(r.submission);
        })
        .catch((e) => {
          if (active) setError(e.message);
        });
    }, 1500);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [run?.id, run?.state]);
  async function cancelRun() {
    if (!run) return;
    setBusy(true);
    try {
      await api(`submissions/${run.id}/cancel`, "POST", {});
      setRun({ ...run, state: "cancelled" });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function answer(field: string, value: string) {
    setAnswers((previous) => ({ ...previous, [field]: value }));
    setDirty(true);
  }
  const remaining = session
      ? Math.max(
          0,
          Math.ceil(
            (new Date(session.deadline).valueOf() - now - offset.current) /
              1000,
          ),
        )
      : 0,
    expired = Boolean(session) && remaining === 0,
    finished = session?.stage === "finished",
    pending = Boolean(run && ["queued", "running"].includes(run.state));
  const filtered = problems.filter((p) => !topic || p.topic === topic);
  return (
    <div className="practice-app">
      <header className="practice-header">
        <Brand name="InterviewPractice" />
        <nav>
          <button
            className="text-button"
            onClick={() => {
              if (
                !dirty ||
                window.confirm("Leave without saving these changes?")
              ) {
                setSession(null);
                setDirty(false);
                void loadHome().catch((e) => setError(e.message));
              }
            }}
          >
            Problem library
          </button>
          <span className="username">{user.username}</span>
          <button
            className="button secondary small"
            onClick={() => void logout().catch((e) => setError(e.message))}
          >
            Sign out
          </button>
        </nav>
      </header>
      <main className="practice-main">
        {error && (
          <div className="alert" role="alert">
            {error}
            {session && (
              <button
                className="text-button"
                onClick={() => void openSession(session.id)}
              >
                Reload saved interview
              </button>
            )}
          </div>
        )}
        {notice && (
          <div className="toast" role="status">
            {notice}
          </div>
        )}
        {!session ? (
          <>
            <section className="library-hero">
              <div>
                <span className="eyebrow">
                  ONE PROBLEM. TWENTY FOCUSED MINUTES.
                </span>
                <h1>
                  Practice the conversation
                  <br />
                  behind the code.
                </h1>
                <p>
                  Explain your approach, write a solution, and reflect on the
                  evidence.
                  <br />
                  Ten original problems. No inflated readiness scores.
                </p>
              </div>
              <div className="hero-note">
                <span>01 / THINK</span>
                <span>02 / BUILD</span>
                <span>03 / EXPLAIN</span>
              </div>
            </section>
            <div className="library-heading">
              <h2>Choose your next challenge</h2>
              <label>
                Topic
                <select
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                >
                  <option value="">All topics</option>
                  {[...new Set(problems.map((p) => p.topic))].map((t) => (
                    <option key={t} value={t}>
                      {t.replaceAll("_", " ")}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <section className="problem-grid">
              {filtered.map((p) => (
                <article className="card problem-card" key={p.id}>
                  <div className="problem-meta">
                    <span>{p.topic.replaceAll("_", " ")}</span>
                    <span className={`difficulty ${p.difficulty}`}>
                      {p.difficulty}
                    </span>
                  </div>
                  <h3>{p.title}</h3>
                  <p>20 minutes · Python · Saved progress</p>
                  <button
                    className="button secondary full"
                    disabled={busy}
                    onClick={() => void start(p.id)}
                  >
                    Start practice
                  </button>
                </article>
              ))}
            </section>
            {history.length > 0 && (
              <section className="history-section">
                <h2>Your recent interviews</h2>
                <div className="card table-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>Problem</th>
                        <th>Stage</th>
                        <th>Started</th>
                        <th>Open</th>
                      </tr>
                    </thead>
                    <tbody>
                      {history.map((h) => (
                        <tr key={h.id}>
                          <td>{h.title}</td>
                          <td>{stageNames[h.stage]}</td>
                          <td>{new Date(h.created_at).toLocaleDateString()}</td>
                          <td>
                            <button
                              className="text-button"
                              disabled={busy}
                              onClick={() => void openSession(h.id)}
                            >
                              {h.stage === "finished" ? "Review" : "Resume"}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}
          </>
        ) : (
          <>
            <div className="interview-heading">
              <div>
                <span className="eyebrow">
                  {session.problem.topic.replaceAll("_", " ")}
                </span>
                <h1>{session.problem.title}</h1>
                <p>
                  {stageNames[session.stage]} · saved version {session.version}
                </p>
              </div>
              <div
                className={`timer ${expired ? "expired" : ""}`}
                role="timer"
                aria-label="Interview time remaining"
              >
                <strong>
                  {finished
                    ? "Finished"
                    : `${Math.floor(remaining / 60)
                        .toString()
                        .padStart(
                          2,
                          "0",
                        )}:${(remaining % 60).toString().padStart(2, "0")}`}
                </strong>
                <span>
                  {finished
                    ? "Evidence preserved"
                    : expired
                      ? "Time is up"
                      : "Time remaining"}
                </span>
              </div>
            </div>
            <ol className="stage-strip" aria-label="Interview stages">
              {stages.map((stage, index) => (
                <li
                  key={stage}
                  className={`${session.stage === stage ? "current" : ""} ${stages.indexOf(session.stage) > index ? "complete" : ""}`}
                  aria-current={session.stage === stage ? "step" : undefined}
                >
                  <span>{index + 1}</span>
                  {stageNames[stage]}
                </li>
              ))}
            </ol>
            {expired && !finished && (
              <div className="alert">
                Your interview time has ended. Finish to review the progress
                saved before the deadline. Unsaved changes cannot be added after
                time is up.
              </div>
            )}
            {finished && session.feedback ? (
              <section className="feedback-grid">
                <article className="card feedback-panel">
                  <span className="eyebrow">
                    EVIDENCE CHECKLIST · SAVED SNAPSHOT{" "}
                    {session.feedback.snapshotVersion}
                  </span>
                  <h2>Make the next attempt better.</h2>
                  <p>{session.feedback.note}</p>
                  <div className="feedback-stat">
                    <strong>
                      {session.feedback.tests
                        ? `${session.feedback.tests.passed} / ${session.feedback.tests.total}`
                        : "Not evaluated"}
                    </strong>
                    <span>
                      {session.feedback.tests
                        ? "test cases passed"
                        : "No matching completed code run"}
                    </span>
                  </div>
                  {session.feedback.observations.map((o) => (
                    <div className="feedback-observation" key={o.area}>
                      <span className={o.present ? "recorded" : "missing"}>
                        {o.present ? "Recorded" : "Missing"}
                      </span>
                      <h3>{o.area}</h3>
                      <p>{o.note}</p>
                    </div>
                  ))}
                  <p className="form-hint">
                    Hints requested: {session.feedback.hintLevel} / 3. A
                    recorded answer is evidence of an explanation, not a
                    verified correctness score.
                  </p>
                </article>
                <article className="card feedback-panel">
                  <h2>Your explanation, preserved</h2>
                  {session.feedback.evidence.map((e) => (
                    <blockquote key={e.field}>
                      <span>{e.field}</span>
                      <p>{e.excerpt}</p>
                    </blockquote>
                  ))}
                  <label>
                    Saved solution
                    <textarea
                      className="code-editor"
                      value={session.code}
                      readOnly
                      spellCheck={false}
                    />
                  </label>
                </article>
              </section>
            ) : (
              <div className="interview-grid">
                <section className="card problem-panel">
                  <span className="difficulty">
                    {session.problem.difficulty}
                  </span>
                  <h2>The task</h2>
                  <p className="problem-statement">
                    {session.problem.statement}
                  </p>
                  <h3>Visible examples</h3>
                  {session.problem.examples.map((example, index) => (
                    <div className="example" key={index}>
                      <span>Input arguments</span>
                      <pre>{JSON.stringify(example.args, null, 2)}</pre>
                      <span>Expected output</span>
                      <pre>{JSON.stringify(example.expected)}</pre>
                    </div>
                  ))}
                  <div className="hint-panel">
                    <h3>Need a nudge?</h3>
                    {session.hints.map((hint, index) => (
                      <p key={index}>
                        <strong>Hint {index + 1}.</strong> {hint}
                      </p>
                    ))}
                    <button
                      className="button secondary small"
                      disabled={busy || expired || session.hintLevel >= 3}
                      onClick={() => void action("hint")}
                    >
                      Reveal hint {Math.min(3, session.hintLevel + 1)}
                    </button>
                    <p className="form-hint">
                      Hints are recorded as part of your practice evidence.
                    </p>
                  </div>
                </section>
                <section className="card work-panel">
                  <div className="work-panel-heading">
                    <h2>{stageNames[session.stage]}</h2>
                    <span className={`save-status ${dirty ? "unsaved" : ""}`}>
                      {dirty ? "Unsaved changes" : "Saved"}
                    </span>
                  </div>
                  {session.stage === "intro" && (
                    <div className="stage-instructions">
                      <h3>Read first. Ask yourself:</h3>
                      <ul>
                        <li>What exactly should solve return?</li>
                        <li>What assumptions are given?</li>
                        <li>
                          Which example would you use to check your
                          understanding?
                        </li>
                      </ul>
                      <p>
                        The timer has started. Move to the approach stage when
                        you can restate the task.
                      </p>
                    </div>
                  )}
                  {session.stage !== "intro" && (
                    <label>
                      Explain your approach
                      <textarea
                        rows={4}
                        maxLength={3000}
                        value={answers.approach ?? ""}
                        disabled={busy || expired}
                        onChange={(e) => answer("approach", e.target.value)}
                        placeholder="What would you do, and why should it work?"
                      />
                    </label>
                  )}
                  {["coding", "followup"].includes(session.stage) && (
                    <>
                      <label>
                        Your Python solution
                        <textarea
                          className="code-editor"
                          aria-label="Python solution"
                          spellCheck={false}
                          maxLength={30000}
                          value={code}
                          disabled={busy || expired}
                          onChange={(e) => {
                            setCode(e.target.value);
                            setDirty(true);
                          }}
                        />
                      </label>
                      <div className="runner-toolbar">
                        <button
                          className="button secondary small"
                          disabled={busy || expired || pending || !capability}
                          onClick={() => void action("run")}
                        >
                          {pending ? "Run in progress…" : "Run saved solution"}
                        </button>
                        <span>Python · isolated execution</span>
                      </div>
                      {!capability && (
                        <p className="runner-notice">
                          Code execution is currently unavailable. You can save
                          your solution and complete the discussion; feedback
                          will say that code was not evaluated.
                        </p>
                      )}
                      {run && (
                        <div className="run-results" aria-live="polite">
                          <div>
                            <strong>Run: {run.state}</strong>
                            <span>Saved snapshot {run.snapshot_version}</span>
                            {pending && (
                              <button
                                className="text-button"
                                disabled={busy}
                                onClick={() => void cancelRun()}
                              >
                                Cancel run
                              </button>
                            )}
                          </div>
                          {run.results?.map((result) => (
                            <p key={result.index}>
                              <span
                                className={result.passed ? "passed" : "failed"}
                              >
                                {result.passed ? "PASS" : "FAIL"}
                              </span>{" "}
                              Case {result.index + 1}{" "}
                              {result.hidden ? "· hidden" : "· visible"}
                              <span>{result.status.replaceAll("_", " ")}</span>
                            </p>
                          ))}
                          {run.error && (
                            <p>
                              The execution service could not complete this run.
                              No correctness conclusion was recorded.
                            </p>
                          )}
                        </div>
                      )}
                      <label>
                        Time and space complexity
                        <textarea
                          rows={3}
                          maxLength={3000}
                          disabled={busy || expired}
                          value={answers.complexity ?? ""}
                          onChange={(e) => answer("complexity", e.target.value)}
                          placeholder="State your claim and justify it."
                        />
                      </label>
                      <label>
                        Edge cases
                        <textarea
                          rows={3}
                          maxLength={3000}
                          disabled={busy || expired}
                          value={answers.edgeCases ?? ""}
                          onChange={(e) => answer("edgeCases", e.target.value)}
                          placeholder="Which boundaries and unusual inputs matter?"
                        />
                      </label>
                    </>
                  )}
                  {session.stage === "followup" && (
                    <>
                      <div className="coach-panel">
                        <h3>A follow-up for your reasoning</h3>
                        <button
                          className="button secondary small"
                          disabled={busy || expired}
                          onClick={() => void action("question")}
                        >
                          Ask a follow-up
                        </button>
                        {question && (
                          <>
                            <span className="provider-label">
                              {question.provider === "ollama"
                                ? "AI follow-up"
                                : "Guided prompt"}{" "}
                              · snapshot {question.source_version}
                            </span>
                            <p>{question.payload.question}</p>
                            {question.payload.quote && (
                              <blockquote>{question.payload.quote}</blockquote>
                            )}
                          </>
                        )}
                      </div>
                      <label>
                        Reflection
                        <textarea
                          rows={4}
                          maxLength={3000}
                          disabled={busy || expired}
                          value={answers.reflection ?? ""}
                          onChange={(e) => answer("reflection", e.target.value)}
                          placeholder="Answer the follow-up. What would you improve?"
                        />
                      </label>
                    </>
                  )}
                  <div className="interview-actions">
                    <button
                      className="button secondary"
                      disabled={busy || expired || !dirty}
                      onClick={() => void action("save")}
                    >
                      {busy ? "Working…" : "Save progress"}
                    </button>
                    {session.stage !== "followup" && !expired ? (
                      <button
                        className="button primary"
                        disabled={busy}
                        onClick={() => void action("advance")}
                      >
                        Continue
                      </button>
                    ) : (
                      <button
                        className="button primary"
                        disabled={busy || pending}
                        onClick={() => void action("finish")}
                      >
                        Finish interview
                      </button>
                    )}
                  </div>
                  <p className="form-hint">
                    Save before leaving. Reloading restores the last saved
                    version. The server enforces the deadline.
                  </p>
                </section>
              </div>
            )}
          </>
        )}
        <footer className="page-footer">
          <span>Practice with evidence, not predictions.</span>
          <span>InterviewPractice · Early access</span>
        </footer>
      </main>
    </div>
  );
}
