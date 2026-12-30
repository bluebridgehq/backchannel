/** Public log (the same on every agent) and the private vote log (only this agent). */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Event, Slot } from "../shared/types.ts";

export type VoteRecord = {
  session: string;
  round: string;
  phase: "A" | "B" | "C";
  ids: string[];
  truth: (boolean | number)[];
  answers: (boolean | number)[];
  abstained: (string | null)[];
  inputs: string[];
  kept: string[];
  sent: Record<string, { values: string[]; hash: string }>;
};

export function openStore(dir: string) {
  mkdirSync(dir, { recursive: true });
  const pub = join(dir, "public.jsonl");
  const votes = join(dir, "votes.jsonl");
  const readLines = <T>(f: string): T[] => (existsSync(f) ? readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as T) : []);
  return {
    events: () => readLines<Event>(pub),
    append(e: Event) {
      appendFileSync(pub, JSON.stringify(e) + "\n");
    },
    reset() {
      writeFileSync(pub, "");
    },
    votes: () => readLines<VoteRecord>(votes),
    addVote(v: VoteRecord) {
      appendFileSync(votes, JSON.stringify(v) + "\n");
    },
  };
}

export type Store = ReturnType<typeof openStore>;

/** What everyone knows about the current session, rebuilt from the public log. */
export function publicState(events: Event[]) {
  let session = "";
  let goal = "";
  let people: string[] = [];
  let convener = "";
  const commitments: Record<string, string> = {};
  let companies: Record<string, string> = {};
  const slots = new Map<string, Slot>();
  const outcomes: { slot: Slot; everyone: boolean }[] = [];
  const shareHashes: Record<string, Record<string, Record<string, string>>> = {};
  let decision: Slot | null = null;
  for (const e of events) {
    if (e.kind === "session") {
      session = e.session; goal = e.goal; people = e.people; convener = e.convener; companies = e.companies ?? {};
    }
    if (e.kind === "seal") commitments[e.from] = e.commitment;
    if (e.kind === "candidates") for (const s of e.slots) slots.set(s.id, s);
    if (e.kind === "vote" && e.phase === "A" && e.everyone) e.ids.forEach((id, i) => outcomes.push({ slot: slots.get(id)!, everyone: e.everyone![i] }));
    if (e.kind === "vote") shareHashes[e.round] = e.hashes;
    if (e.kind === "decision") decision = e.slot;
  }
  return { session, goal, people, convener, companies, commitments, slots, outcomes, shareHashes, decision };
}
