# InterviewPractice engineering notes

## Boundaries

Browser → Next.js REST API → PostgreSQL. A separate trusted worker polls PostgreSQL and starts a disposable, constrained Docker container **for each test input**. The expected result stays in the worker; neither expected hidden outputs nor application/database credentials are sent into candidate containers.

The web app never executes candidate code. No API field chooses a shell command, container image, provider URL or filesystem path. Those are operator-owned configuration, not learner input.

## Persistent state

| Table                          | Role                                                                                        |
| ------------------------------ | ------------------------------------------------------------------------------------------- |
| users / sessions / auth_limits | Shared private account/session implementation                                               |
| problems                       | Statements, starter code, private test cases and progressively revealed hints               |
| interview_sessions             | Owner, deadline, stage, code, answers, hint count and optimistic revision                   |
| submissions                    | Frozen code/hash/cases, request key, queue state, lease/fencing token and sanitized results |
| runner_heartbeats              | Recent availability of explicitly enabled execution workers                                 |
| coach_questions                | Provider/model, question/evidence and source session revision                               |

Stages advance only `intro → approach → coding → followup → finished`. The client does not choose the next stage. The server rejects editing, hints and new evaluations after the deadline. A timed-out session can finish from any unfinished stage using its already-saved evidence.

## Evaluation correctness

- One active queue entry per session, enforced by a partial unique index.
- A per-user request UUID deduplicates accepted requests; replays work after a temporary worker outage.
- Claim operations use row locks and `SKIP LOCKED`. A running claim lasts ninety seconds and has a random fencing token.
- An expired lease can be reclaimed up to three attempts. Final writes require the same active token and an unexpired lease.
- Cancellation clears the token and prevents a late worker result from publishing.
- Results are matched to the code's SHA-256 hash. Changing the code prevents older passing results from appearing in final feedback.
- Hidden cases expose case number, passed/status only. The worker omits actual values for hidden cases; the API independently reconstructs/whitelists result fields and strips them again.

## Execution container controls

`src/lib/docker-runner.ts` invokes Docker through argument arrays, not a shell. It uses a generated container name, no networking, read-only root filesystem, uid/gid 65534, dropped capabilities, no-new-privileges, 128 MiB memory/swap cap, one CPU, sixteen PIDs, bounded file descriptors and a 16 MiB no-exec tmpfs. The trusted entrypoint starts one Python process with CPU/address-space/file limits and a timeout. Node bounds stdout/stderr and enforces a six-second wall limit including startup; cleanup force-removes the named container.

The one-input container does not know expected outputs or other inputs. It receives the candidate code and that one JSON argument list only. Runtime failures are classified without returning raw tracebacks or host details.

These controls are implemented but have not been exercised against Docker here. The provided self-test checks basic success, infinite loops, network denial, read-only root, output bounding and large allocations. It is not proof against container/kernel vulnerabilities. Run it on the intended isolated host before enabling execution for external users.

## REST surface

| Endpoint                           | Purpose                                                                        |
| ---------------------------------- | ------------------------------------------------------------------------------ |
| Account routes                     | Register/login/session/logout                                                  |
| GET `/api/problems`                | Public problem metadata for signed-in users                                    |
| GET/POST `/api/sessions`           | Own recent sessions / start one problem                                        |
| GET/PUT `/api/sessions/:id`        | Restore / save code and answer fields with version                             |
| POST `/api/sessions/:id/advance`   | Advance the server-owned stage                                                 |
| POST `/api/sessions/:id/hint`      | Reveal next hint with version check                                            |
| POST `/api/sessions/:id/question`  | Evidence-grounded optional AI or guided follow-up                              |
| POST `/api/sessions/:id/submit`    | Queue saved snapshot; requires version/requestKey and a healthy enabled worker |
| POST `/api/sessions/:id/finish`    | Finalize deterministic evidence checklist                                      |
| GET `/api/submissions/:id`         | Read sanitized state/results of own run                                        |
| POST `/api/submissions/:id/cancel` | Cancel own queued/running evaluation                                           |
| GET `/api/capabilities`            | Honest execution availability                                                  |
| GET `/api/health`                  | Schema and seeded-bank readiness                                               |

Write bodies require JSON, exact configured origin and valid session cookies. Domain records are always scoped to the account. Errors use safe text and a request ID. Sessions/code/answers do not enter server logs.

## Feedback boundary

The final checklist cites saved answers/excerpts, snapshot revision, code hash, requested hints and matching completed test counts if available. It does not certify an explanation, prove complexity, assign employability scores or make hiring decisions. The optional AI only asks follow-up questions; validated evidence and deterministic test results remain separate.
