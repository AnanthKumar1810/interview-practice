import { createHash } from "node:crypto";
export const codeHash = (code: string) =>
  createHash("sha256").update(code).digest("hex");
export type TestResult = {
  index: number;
  hidden: boolean;
  passed: boolean;
  status: string;
  actual?: unknown;
};
export function publicResults(
  results: TestResult[] | null,
): TestResult[] | null {
  return (
    results?.map((r) => ({
      index: r.index,
      hidden: r.hidden,
      passed: r.passed,
      status: r.status,
      ...(!r.hidden && Object.hasOwn(r, "actual") ? { actual: r.actual } : {}),
    })) ?? null
  );
}
export function feedback(
  session: {
    version: number;
    code: string;
    answers: Record<string, string>;
    hint_level: number;
  },
  results: TestResult[] | null,
) {
  const evidence = Object.entries(session.answers)
    .filter(([, answer]) => answer.trim())
    .map(([field, answer]) => ({
      kind: "answer",
      field,
      excerpt: answer.slice(0, 220),
    }));
  const observations = [
    {
      area: "Approach",
      present: Boolean(session.answers.approach?.trim()),
      note: session.answers.approach?.trim()
        ? "You recorded an approach. Check whether it explains your invariant and why it works."
        : "Explain your approach and the invariant before writing code.",
    },
    {
      area: "Complexity",
      present: Boolean(session.answers.complexity?.trim()),
      note: session.answers.complexity?.trim()
        ? "You supplied a complexity claim. This checklist does not verify its correctness."
        : "State time and auxiliary-space complexity, and justify both.",
    },
    {
      area: "Edge cases",
      present: Boolean(session.answers.edgeCases?.trim()),
      note: session.answers.edgeCases?.trim()
        ? "You listed edge cases. Compare them with input constraints and test failures."
        : "Discuss empty input, boundaries, repeated values and other relevant edge cases.",
    },
  ];
  return {
    kind: "evidence_checklist",
    snapshotVersion: session.version,
    codeHash: codeHash(session.code),
    hintLevel: session.hint_level,
    observations,
    evidence,
    tests: results
      ? {
          passed: results.filter((r) => r.passed).length,
          total: results.length,
          results: publicResults(results),
        }
      : null,
    note: results
      ? "Test results apply to the saved code hash. Passing these cases does not prove correctness or complexity."
      : "No completed evaluation matches the current saved code. Code correctness has not been assessed.",
  };
}
