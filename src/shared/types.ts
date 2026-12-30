/** A block of time the owner is busy, with the private reason. */
export type Busy = { start: string; end: string; what: string };

export type Constraints = {
  /** IANA time zone, e.g. Africa/Lagos. */
  timezone: string;
  /** Local working hours, 0 to 24. */
  workStart: number;
  workEnd: number;
  /** The calendar. Times are ISO with an offset or Z. Never leaves the agent. */
  busy: Busy[];
  /** Minutes to keep clear before and after anything busy. */
  bufferMins: number;
  /** Weekdays the owner will not meet: mon, tue, wed, thu, fri, sat, sun. */
  avoidDays: string[];
  /** Weights from -3 to 3 for parts of the day (morning, midday, afternoon) and weekdays. */
  prefer: Record<string, number>;
  /** The most slots the agent will answer about in one meeting, so nobody can map the week. */
  maxAnswers: number;
  /** Words that must never leave the agent (companies, names, reasons). */
  secretWords: string[];
};

export type Slot = {
  id: string;
  /** Start in UTC, ISO. */
  start: string;
  minutes: number;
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
  /** Slots in the agent's own local time, e.g. "Wed 6 Jan, 14:00". */
  candidates: { id: string; when: string }[];
  results: { id: string; everyone: boolean }[];
  chosen: { when: string } | null;
};

export type ChatMessage = { from: string; text: string; suggest?: string[]; custom?: Slot[]; at: number };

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
  | { kind: "session"; session: string; goal: string; people: string[]; convener: string; companies: Record<string, string>; at: number }
  | { kind: "chat"; msg: ChatMessage }
  | { kind: "withheld"; from: string; reason: string; at: number }
  | { kind: "seal"; from: string; commitment: string; checkpoint: string; at: number }
  | { kind: "candidates"; slots: Slot[]; at: number }
  | { kind: "vote"; round: string; phase: "A" | "B" | "C"; ids: string[]; partials: Record<string, string[]>; hashes: Record<string, Record<string, string>>; everyone?: boolean[]; scores?: number[]; at: number }
  | { kind: "decision"; slot: Slot | null; why: string; at: number }
  | { kind: "confirmed"; slot: Slot; everyone: boolean; at: number }
  | { kind: "attack"; attack: Attack }
  | { kind: "audit"; target: string; result: string; fork: string; at: number }
  | { kind: "record"; what: string; detail: string; at: number }
  | { kind: "status"; from: string; text: string; at: number };
