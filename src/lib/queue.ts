import { randomUUID } from "node:crypto";
import { query, transaction } from "./db";
export type Case = { args: unknown[]; expected: unknown; hidden: boolean };
export type Job = {
  id: string;
  code: string;
  cases: Case[];
  lease_token: string;
  attempt: number;
};
export async function claimJob(): Promise<Job | null> {
  return transaction(async (c) => {
    // A bounded number of leases prevents permanent retry loops after repeated worker crashes.
    await c.query(
      "UPDATE submissions SET state='failed',error='execution_failed',finished_at=now(),lease_token=NULL,lease_until=NULL WHERE state='running' AND lease_until<now() AND attempt>=3",
    );
    const { rows } = await c.query(
      "SELECT id FROM submissions WHERE state='queued' OR (state='running' AND lease_until<now() AND attempt<3) ORDER BY created_at,id FOR UPDATE SKIP LOCKED LIMIT 1",
    );
    if (!rows[0]) return null;
    const result = await c.query(
      "UPDATE submissions SET state='running',lease_token=$1,lease_until=now()+interval '90 seconds',attempt=attempt+1 WHERE id=$2 RETURNING id,code,cases,lease_token,attempt",
      [randomUUID(), rows[0].id],
    );
    return result.rows[0] as Job;
  });
}
export async function finishJob(job: Job, results: unknown) {
  const rows = await query(
    "UPDATE submissions SET state='complete',results=$1,finished_at=now(),lease_until=NULL WHERE id=$2 AND state='running' AND lease_token=$3 AND lease_until>now() RETURNING id",
    [JSON.stringify(results), job.id, job.lease_token],
  );
  return Boolean(rows.length);
}
export async function failJob(job: Job) {
  await query(
    "UPDATE submissions SET state='failed',error='execution_failed',finished_at=now(),lease_until=NULL WHERE id=$1 AND state='running' AND lease_token=$2",
    [job.id, job.lease_token],
  );
}
