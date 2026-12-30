/**
 * Runs inside an audit fork of a sealed checkpoint. Recomputes this agent's votes from its sealed
 * constraints and the public log, and answers only PASS or FAIL with a reason code.
 */
import { commitment, sha256 } from "../shared/commit.ts";
import { decode, sumVectors } from "../shared/mpc.ts";
import { fits, score } from "./judge.ts";
import { decide, type Outcome } from "./ledger.ts";
import { publicState, type Store } from "./store.ts";
import type { Vault } from "./vault.ts";

export const shareHash = (round: string, from: string, to: string, values: string[]) => sha256(`${round}|${from}|${to}|${values.join(",")}`);

export function verify(vault: Vault, store: Store, session: string): string {
  const v = vault.get();
  const c = v.constraints;
  if (!c) return "FAIL no_constraints";
  const events = store.events();
  const st = publicState(events);
  if (st.session !== session) return "FAIL unknown_session";
  if (st.commitments[v.name] !== commitment(v.salt, c)) return "FAIL commitment_mismatch";

  const history: Outcome[] = [];
  const voteEvents = events.filter((e) => e.kind === "vote");
  const records = store.votes().filter((r) => r.session === session);
  for (const e of voteEvents) {
    if (e.kind !== "vote") continue;
    const rec = records.find((r) => r.round === e.round);
    if (!rec) return `FAIL missing_vote_record ${e.round}`;
    const plans = e.ids.map((id) => st.plans.get(id));
    if (plans.some((p) => !p)) return "FAIL unknown_plan";
    if (e.phase === "A") {
      const truth = plans.map((p) => fits(c, p!));
      const expect = decide(c, history, [], plans as never, truth).map((a) => a.ok);
      if (JSON.stringify(expect) !== JSON.stringify(rec.answers)) return "FAIL vote_mismatch";
      const inputs = decode(rec.inputs);
      if (inputs.some((x, i) => (x === 0n) !== expect[i])) return "FAIL input_mismatch";
      e.ids.forEach((id, i) => history.push({ plan: st.plans.get(id)!, everyone: e.everyone![i] }));
    }
    if (e.phase === "B") {
      const expect = plans.map((p) => score(c, p!));
      if (JSON.stringify(expect) !== JSON.stringify(rec.answers)) return "FAIL score_mismatch";
      if (decode(rec.inputs).some((x, i) => x !== BigInt(expect[i]))) return "FAIL input_mismatch";
    }
    const total = sumVectors([decode(rec.kept), ...Object.values(rec.sent).map((s) => decode(s.values))]);
    if (JSON.stringify(total.map(String)) !== JSON.stringify(decode(rec.inputs).map(String))) return "FAIL shares_do_not_add_up";
    for (const [to, s] of Object.entries(rec.sent)) {
      if (shareHash(e.round, v.name, to, s.values) !== s.hash) return "FAIL share_hash_mismatch";
      if (e.hashes[to]?.[v.name] !== s.hash) return "FAIL share_not_as_received";
    }
  }
  return "PASS";
}
