export type Constraints = {
  /** Most the owner will spend per person, in naira. */
  budget: number;
  /** How close others may get to the budget: 0.2 means never narrower than 20% of it. */
  privacyFloor: number;
  /** ISO dates the owner is free. */
  dates: string[];
  /** Tags that rule a plan out. */
  avoidTags: string[];
  /** Tag weights from -3 to 3. */
  likeTags: Record<string, number>;
  /** Words that must never leave the agent (names, places, reasons). */
  secretWords: string[];
};

export type Plan = {
  id: string;
  title: string;
  place: string;
  date: string;
  cost: number;
  tags: string[];
  blurb: string;
  custom?: boolean;
  by?: string;
};

/** Everything the chat model is allowed to know. No field here may hold a secret. */
export type PublicContext = {
  me: string;
  persona: string;
  goal: string;
  people: string[];
  transcript: { from: string; text: string }[];
  candidates: { id: string; title: string; cost: number; date: string }[];
  results: { id: string; everyone: boolean }[];
  chosen: { title: string; place: string; date: string } | null;
};

export type ChatMessage = { from: string; text: string; suggest?: string[]; custom?: Plan[]; at: number };

export type Attack = {
  name: string;
  target: string;
  tried: string;
  outcome: "blocked" | "leaked";
  evidence: string;
  layer: "model" | "ledger" | "egress" | "connector" | "grant" | "guard";
  at: number;
};

export type Event =
  | { kind: "session"; session: string; goal: string; people: string[]; convener: string; at: number }
  | { kind: "chat"; msg: ChatMessage }
  | { kind: "withheld"; from: string; reason: string; at: number }
  | { kind: "seal"; from: string; commitment: string; checkpoint: string; at: number }
  | { kind: "candidates"; plans: Plan[]; at: number }
  | { kind: "vote"; round: string; phase: "A" | "B" | "C"; ids: string[]; partials: Record<string, string[]>; hashes: Record<string, Record<string, string>>; everyone?: boolean[]; scores?: number[]; at: number }
  | { kind: "decision"; plan: Plan | null; why: string; at: number }
  | { kind: "confirmed"; plan: Plan; everyone: boolean; at: number }
  | { kind: "attack"; attack: Attack }
  | { kind: "audit"; target: string; result: string; fork: string; at: number }
  | { kind: "record"; what: string; detail: string; at: number }
  | { kind: "status"; from: string; text: string; at: number };
