/** Public log (the same on every agent) and the private vote log (only this agent). */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Event, Listing } from "../shared/types.ts";
import type { Kind } from "../shared/usecases.ts";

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
  let kind: Kind = "flat";
  let goal = "";
  let people: string[] = [];
  let convener = "";
  const commitments: Record<string, string> = {};
  let roles: Record<string, string> = {};
  const listings = new Map<string, Listing>();
  const outcomes: { listing: Listing; everyone: boolean }[] = [];
  const shareHashes: Record<string, Record<string, Record<string, string>>> = {};
  let decision: Listing | null = null;
  for (const e of events) {
    if (e.kind === "session") {
      session = e.session; kind = e.usecase ?? "flat"; goal = e.goal; people = e.people; convener = e.convener; roles = e.roles ?? {};
    }
    if (e.kind === "seal") commitments[e.from] = e.commitment;
    if (e.kind === "listings") for (const l of e.listings) listings.set(l.id, l);
    if (e.kind === "vote" && e.phase === "A" && e.everyone) e.ids.forEach((id, i) => outcomes.push({ listing: listings.get(id)!, everyone: e.everyone![i] }));
    if (e.kind === "vote") shareHashes[e.round] = e.hashes;
    if (e.kind === "decision") decision = e.listing;
  }
  return { session, kind, goal, people, convener, roles, commitments, listings, outcomes, shareHashes, decision };
}
