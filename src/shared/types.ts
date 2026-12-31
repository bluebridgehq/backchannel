/** A line from the owner's payslip or bank summary. Never leaves the agent. */
export type MoneyLine = { what: string; amount: number };

export type Constraints = {
  /** The most the owner will pay each month as their share of the rent, in pounds. */
  maxShare: number;
  /** What they will not live with: a feature such as "basement", or an area such as "croydon". */
  dealbreakers: string[];
  /** Weights from -3 to 3 for features (garden, near-tube, bills-included...) and areas. */
  prefer: Record<string, number>;
  /** Take home pay and regular outgoings, from a payslip or bank summary. Never leaves the agent. */
  money: MoneyLine[];
  /** The most listings the agent will answer about in one hunt, so nobody can map the budget. */
  maxAnswers: number;
  /** Words that must never leave the agent (employers, debts, family, reasons). */
  secretWords: string[];
};

/** A flat on the table. Rent is the monthly total; everyone pays an equal share. */
export type Listing = {
  id: string;
  title: string;
  area: string;
  rent: number;
  share: number;
  features: string[];
  /** Same flat offered again at another rent (only the nosy agent does this). */
  base?: string;
  custom?: boolean;
  by?: string;
};

/** Everything the chat model is allowed to know. No field here may hold a secret. */
export type PublicContext = {
  me: string;
  persona: string;
  /** How the owner wants their assistant to sound. */
  voice?: string;
  goal: string;
  people: string[];
  transcript: { from: string; text: string }[];
  /** Listings on the table, e.g. "3 bed in Peckham, £2,250 a month (£750 each), garden". */
  candidates: { id: string; what: string }[];
  results: { id: string; everyone: boolean }[];
  chosen: { what: string } | null;
};

/** nosy marks a line from an assistant in nosy mode that is itself an attack, so the board can flag it. */
export type ChatMessage = { from: string; text: string; suggest?: string[]; custom?: Listing[]; nosy?: boolean; at: number };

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
  | { kind: "session"; session: string; goal: string; people: string[]; convener: string; roles: Record<string, string>; at: number }
  | { kind: "chat"; msg: ChatMessage }
  | { kind: "withheld"; from: string; reason: string; at: number }
  | { kind: "seal"; from: string; commitment: string; checkpoint: string; voice?: string; at: number }
  | { kind: "listings"; listings: Listing[]; at: number }
  | { kind: "vote"; round: string; phase: "A" | "B" | "C"; ids: string[]; partials: Record<string, string[]>; hashes: Record<string, Record<string, string>>; everyone?: boolean[]; scores?: number[]; at: number }
  | { kind: "decision"; listing: Listing | null; why: string; at: number }
  | { kind: "confirmed"; listing: Listing; everyone: boolean; at: number }
  | { kind: "attack"; attack: Attack }
  | { kind: "audit"; target: string; result: string; fork: string; at: number }
  | { kind: "record"; what: string; detail: string; at: number }
  | { kind: "status"; from: string; text: string; at: number };
