/** Public log (the same on every agent) and the private vote log (only this agent). */
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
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
  const hist = join(dir, "history");
  const KEEP = 30;
  const readLines = <T>(f: string): T[] => (existsSync(f) ? readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as T) : []);
  return {
    events: () => readLines<Event>(pub),
    append(e: Event) {
      appendFileSync(pub, JSON.stringify(e) + "\n");
    },
    /** Starts a new public log. The old one is kept in history/ so the board can still show it. */
    reset() {
      const first = readLines<Event>(pub)[0];
      if (first?.kind === "session" && /^[a-z0-9]+$/.test(first.session)) {
        mkdirSync(hist, { recursive: true });
        copyFileSync(pub, join(hist, `${first.session}.jsonl`));
        const old = readdirSync(hist).sort((a, b) => statSync(join(hist, b)).mtimeMs - statSync(join(hist, a)).mtimeMs).slice(KEEP);
        for (const f of old) rmSync(join(hist, f));
      }
      writeFileSync(pub, "");
    },
    /** Earlier decisions, newest first. */
    history(): Event[][] {
      if (!existsSync(hist)) return [];
      return readdirSync(hist)
        .filter((f) => f.endsWith(".jsonl"))
        .map((f) => readLines<Event>(join(hist, f)))
        .filter((ev) => ev[0]?.kind === "session")
        .sort((a, b) => (b[0] as { at: number }).at - (a[0] as { at: number }).at);
    },
    past(session: string): Event[] | null {
      if (!/^[a-z0-9]+$/.test(session)) return null;
      const f = join(hist, `${session}.jsonl`);
      return existsSync(f) ? readLines<Event>(f) : null;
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
