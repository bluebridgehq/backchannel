/**
 * Runs the "same answers, same record" check many times and writes the results to
 * docs/proof/same-record.json. Uses the scripted model, so it costs nothing.
 * npm run prove:record -- 30   (pairs per use case)
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { sameRecord } from "../src/sim/samerecord.ts";
import { KINDS } from "../src/shared/usecases.ts";

const pairs = Number(process.argv[2] ?? 30);
const t0 = Date.now();
const results = await sameRecord({
  kinds: KINDS,
  pairs,
  port: 7760,
  onPair: (r) => console.log(`${r.same ? "same" : "DIFFERENT"}  ${r.kind.padEnd(7)} answers ${r.table}  ${r.same ? "" : r.diff}`),
});
const by = Object.fromEntries(KINDS.map((k) => [k, { pairs: results.filter((r) => r.kind === k).length, same: results.filter((r) => r.kind === k && r.same).length, tables: new Set(results.filter((r) => r.kind === k).map((r) => r.table)).size }]));
mkdirSync("docs/proof", { recursive: true });
writeFileSync("docs/proof/same-record.json", JSON.stringify({ ran: new Date().toISOString(), pairsPerUseCase: pairs, summary: by, results }, null, 1) + "\n");
const same = results.filter((r) => r.same).length;
console.log(`\n${same} of ${results.length} pairs left the same public record (${((Date.now() - t0) / 1000).toFixed(0)}s).`);
for (const [k, s] of Object.entries(by)) console.log(`  ${k}: ${s.same} of ${s.pairs}, over ${s.tables} different answer tables`);
process.exit(same === results.length ? 0 : 1);
