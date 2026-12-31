/**
 * Runs inside an audit fork of a sealed checkpoint. Recomputes this agent's votes from its sealed
 * budget and rules and the public log, and answers only PASS or FAIL with a reason code.
 */
import { commitment, sha256 } from "../shared/commit.ts";
import { decode, sumVectors } from "../shared/mpc.ts";
import { fits, score } from "./judge.ts";
import { decide } from "./ledger.ts";
import type { Listing } from "../shared/types.ts";
import { publicState, type Store } from "./store.ts";
import { rulesFor, type Vault } from "./vault.ts";
import { useCase } from "../shared/usecases.ts";

export const shareHash = (round: string, from: string, to: string, values: string[]) => sha256(`${round}|${from}|${to}|${values.join(",")}`);

export function verify(vault: Vault, store: Store, session: string): string {
  const v = vault.get();
  const events = store.events();
  const st = publicState(events);
  const c = rulesFor(v, st.kind);
  if (!c) return "FAIL no_constraints";
  if (st.session !== session) return "FAIL unknown_session";
  if (st.commitments[v.name] !== commitment(v.salt, c)) return "FAIL commitment_mismatch";

  const asked: Listing[] = [];
  const voteEvents = events.filter((e) => e.kind === "vote");
  const records = store.votes().filter((r) => r.session === session);
  for (const e of voteEvents) {
    if (e.kind !== "vote") continue;
    const rec = records.find((r) => r.round === e.round);
    if (!rec) return `FAIL missing_vote_record ${e.round}`;
    const flats = e.ids.map((id) => st.listings.get(id));
    if (flats.some((p) => !p)) return "FAIL unknown_listing";
    if (e.phase === "A") {
      const truth = flats.map((p) => fits(c, p!));
      const expect = decide(c, asked, flats as Listing[], truth, useCase(st.kind).minStep).map((a) => a.ok);
      if (JSON.stringify(expect) !== JSON.stringify(rec.answers)) return "FAIL vote_mismatch";
      const inputs = decode(rec.inputs);
      if (inputs.some((x, i) => (x === 0n) !== expect[i])) return "FAIL input_mismatch";
      asked.push(...(flats as Listing[]));
    }
    if (e.phase === "B") {
      const expect = flats.map((p) => score(c, p!));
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
