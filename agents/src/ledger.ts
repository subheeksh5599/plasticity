// The AI trader's decision log is hash-chained: each record carries `prev`, the SHA-256 of the
// record before it, and the record's own SHA-256 is committed on chain before the trader acts.
// So a record dropped from the feed, reordered or rewritten breaks the chain, even though each
// commit on its own only proves that one record.
import { createHash } from "node:crypto";

export type LoggedRecord = { raw: string; hash: string };

export const sha256hex = (s: string) => createHash("sha256").update(s).digest("hex");

/** The `prev` the next record must carry: the hash of the last logged record, or null for the first. */
export const nextPrev = (log: LoggedRecord[]) => (log.length ? log[log.length - 1].hash : null);

/** Every way the log, oldest first, fails to be one chain. Records before v2 carry no `prev`
 *  and are only checked against their own hash; the chain starts at the first v2 record, and
 *  every record after it must be v2 too. A record that is not a JSON object is reported, not thrown. */
export function chainProblems(log: LoggedRecord[]): string[] {
  const problems: string[] = [];
  let started = false;
  log.forEach((e, i) => {
    if (sha256hex(e.raw) !== e.hash) problems.push(`record ${i}: does not hash to its stated value`);
    let r: { v?: number; prev?: string | null } | null = null;
    try {
      r = JSON.parse(e.raw);
    } catch { /* reported below */ }
    if (r === null || typeof r !== "object") {
      problems.push(`record ${i}: is not a JSON record`);
      return;
    }
    if ((r.v ?? 1) < 2) {
      // a record without `prev` after the chain started would hide a gap before it
      if (started) problems.push(`record ${i}: has no prev after the chain started`);
      return;
    }
    started = true;
    // the first record shown has nothing before it to compare with (the feed may start mid-chain)
    if (i === 0) return;
    if (r.prev !== log[i - 1].hash) problems.push(`record ${i}: prev ${String(r.prev).slice(0, 12)}… is not the hash of record ${i - 1}`);
  });
  return problems;
}
