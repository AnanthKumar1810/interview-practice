# InterviewPractice verification

Prepared 6 December 2026. No deployment was performed for this project.

| Check                                        | Result                                                              |
| -------------------------------------------- | ------------------------------------------------------------------- |
| Real PostgreSQL/API tests                    | 20 passed, 0 failed                                                 |
| Next.js 16.5.0 production build / TypeScript | Passed                                                              |
| Compiled-server production HTTP checks       | 16 passed                                                           |
| Real migration runner, first run and repeat  | Passed; repeat was a no-op                                          |
| Read-only deployment preflight               | Passed against disposable local database                            |
| Browser/mobile/keyboard interaction QA       | Pending                                                             |
| Hosted database / hosted application         | Not tested; deployment paused                                       |
| Real Ollama model                            | Not tested; provider behavior tested with controlled HTTP responses |

The production HTTP suite starts a compiled server and real disposable PostgreSQL. It does not publish or use a hosted service. The raw receipt is `production-smoke-results.json`. Test counts are checks, not user counts or performance measurements.

Tests cover session ownership/recovery, exact deadlines, server-owned stages, hint bounds, no-worker behavior, request deduplication, concurrent queue claims, lease reclamation/fencing, cancellation, hidden-case redaction, code-hash matching and rejected fabricated AI evidence. Queue completions in tests are trusted simulations; they are not real candidate-code runs.

Ten original reference implementations were checked against sixty expected cases. Docker is absent here: the runner image, six runner self-tests and real isolated-code execution remain UNVERIFIED. Keep RUNNER_ENABLED=false until they pass on the intended host.

Production dependency audit: `npm audit --omit=dev` reported **0 vulnerabilities** at preparation time. This is not a security certification.

The trusted repository-owned reference fixtures also passed **60 checks through `runner/entry.py` using Python 3.12.16**. This checks Python wrapping/serialization, not Docker boundaries or the target image’s Python 3.13 runtime. Candidate submissions are never executed on the host by the application.
