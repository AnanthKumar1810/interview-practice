# InterviewPractice

## Review the project

**Take one interview practice question.** Follow the local app and PostgreSQL setup. Create a local account, open a practice question and inspect the saved session. The optional code runner has its own setup.

[Run the app](#run-the-app) · [Verification](VERIFICATION.md)

One learner, one DSA problem, twenty minutes. Read, explain, code, answer a follow-up, and review saved evidence.

**Implemented and locally verified. No deployment or GitHub push has been performed for this project.** The interview/discussion flow works without a model or execution worker. Code evaluation requires the separately configured Docker worker described below.

## Version 1

- Private accounts, recent interview history and saved-session recovery.
- Ten original problems across arrays, hash maps, stacks, binary search and sliding windows.
- A server-authoritative twenty-minute deadline and controlled stage transitions.
- A plain Python code editor; manual Save progress plus save-before-continue/run.
- Approach, complexity, edge-case and reflection notes, with versioned saves.
- Three progressively revealed hints per problem; requested hints are recorded.
- Guided follow-up prompts, or an optional Ollama question grounded in an exact saved excerpt.
- Evidence-checklist feedback. It distinguishes a recorded explanation from verified code correctness.
- Durable code-submission queue, retry deduplication, worker heartbeats, leased claims, fencing and cancellation.
- Hidden-case redaction and evaluation tied to the exact saved code hash.

## Run the app

Use Node.js 24. Copy `.env.example` to `.env.local`, retaining local values initially:

```bash
npm ci
docker compose up -d
# Alternative database, in a terminal kept open:
# npm run db:local
```

In another terminal:

```bash
npm run db:migrate
npm run dev
```

Open http://localhost:3000, create an account and choose a problem. `RUNNER_ENABLED=false` is the default. You can complete the timed interview and save/review your explanation; feedback explicitly says the code was not evaluated.

The database is `interview_practice` on local port 55432. Keep a separate database/schema from Meal Ledger and SprintDesk. Adjust ports if running several local database servers together.

## Verify

```bash
npm test
npm run build
npm run test:production
```

Tests use real disposable PostgreSQL. Queue tests simulate trusted worker completion to test ownership, leases, fencing and feedback matching; they do **not** execute candidate code or prove Docker isolation. The compiled-server HTTP suite verifies the actual Next.js route integration and the honest unavailable-runner flow. See `VERIFICATION.md`.

The ten reference implementations and sixty expected problem cases were checked locally, including through the Python entrypoint with `python3 scripts/check-bank.py` (trusted fixtures only; not a learner-code execution mode). Reference implementations exist only in the operator/source problem-bank file and are never returned by the API. Hidden tests remain server-side.

## Enable code evaluation separately

On a dedicated Linux worker host with Docker installed, from the project root:

```bash
docker build -t interview-practice-runner:local runner/
npm run runner:selftest
```

After the runner checks pass, set `RUNNER_ENABLED=true` on both the app and the worker environment. The worker needs the same project's database connection, but candidate containers receive neither that URL nor any other application secret. Start:

```bash
npm run worker
```

Use a trusted worker host separate from the web runtime and other sensitive workloads. The worker can access Docker; do not expose its Docker socket to the Next.js app or to candidate containers. Pin a reviewed runner-image digest before external use. Docker containers are a resource/isolation boundary, not a certification against host-kernel escapes.

**This environment has no Docker executable, so the runner image, six Docker self-tests and malicious-code behavior have not been executed here. Keep coding execution disabled until those checks pass on the intended host.** The app requires both the enable flag and a fresh worker heartbeat before accepting a new evaluation.

## Optional AI follow-up

Set `OLLAMA_URL` and `OLLAMA_MODEL` server-side. Local Ollama at `http://127.0.0.1:11434` is supported; other remote model endpoints require HTTPS. The application sends saved code/answers to that configured model server, so tell pilot users before enabling it. A remotely deployed Vercel app cannot call localhost on your laptop.

The output schema requires a question, an evidence-field name and an exact quote from that saved field. Invented quotes or provider failures fall back to an explicitly labelled guided prompt. No hidden tests or expected answers are sent to the model. No model-generated hiring or readiness score is produced.

## Deploy later

Follow `docs/DEPLOYMENT.md`. The Vercel build gate checks database configuration and migrations before building. The Next.js web app can run on Vercel with Neon; the Docker worker must run on a separate host that supports Docker. Worker deployment is not bundled into a serverless Next.js function.

## Scope and attribution

Independently implemented from the user's own portfolio foundation. The completed Hack Days in Delhi PS41 names mock interviews as an example use case: https://www.commudle.com/communities/cdn-commudle-developer-network/hackathons/hack-days-in-delhi/tracks. This text/coding practice product is an adaptation; it does not claim compliance with the original TruGen/video requirement or participation in that event.

## Known limits

Invited pilot only until hosted/browser and Docker checks are complete. No password reset, email verification, self-service account deletion, voice/video, real-time collaboration, automatic offline recovery, plagiarism detection or verified asymptotic-complexity grading. Save manually before leaving; unsaved changes cannot be submitted after the deadline. Recent history shows fifty sessions. The visible editor is a native textarea rather than Monaco. Broad public execution additionally needs operator quotas, abuse handling, operational monitoring and review of the isolation host.
