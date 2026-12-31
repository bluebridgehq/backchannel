/**
 * The owner's secrets. Only judge, ledger, guard, protocol and audit may import this module.
 * talker.ts must never import it (a test checks).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import type { Constraints } from "../shared/types.ts";
import type { Kind } from "../shared/usecases.ts";

export type VaultData = {
  name: string;
  ownerKey: string;
  salt: string;
  /** The flat hunt rules. */
  constraints: Constraints | null;
  /** Rules for the other use cases (a gift budget, busy hours). */
  rules?: Partial<Record<Kind, Constraints>>;
  persona: string;
  voice?: string;
  approve: "auto" | "ask";
  pendingApproval?: { session: string; planId: string; answer?: boolean };
  schedule?: { goal: string; at: number; kind?: Kind };
  liar?: boolean;
  nosy?: boolean;
  /** Idea files in the shared Box folder already looked at, so each starts at most one decision. */
  seenIdeas?: string[];
  notes: { at: number; text: string }[];
  /** The latest "why this works for you" note, also saved to the owner's own Box folder. */
  privateNote?: { session: string; title: string; lines: string[] };
};

export function openVault(dir: string, name: string, ownerKey?: string) {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "vault.json");
  let data: VaultData;
  if (existsSync(file)) data = JSON.parse(readFileSync(file, "utf8"));
  else {
    data = { name, ownerKey: ownerKey ?? randomBytes(12).toString("hex"), salt: randomBytes(16).toString("hex"), constraints: null, persona: "", approve: "auto", notes: [] };
    writeFileSync(file, JSON.stringify(data, null, 1));
  }
  const save = () => writeFileSync(file, JSON.stringify(data, null, 1));
  return {
    get: () => data,
    update(patch: Partial<VaultData>) {
      data = { ...data, ...patch };
      save();
    },
    /** Private notes only the owner sees: why the agent abstained, what it gave up. */
    note(text: string) {
      data.notes.push({ at: Date.now(), text });
      if (data.notes.length > 200) data.notes.shift();
      save();
    },
  };
}

export type Vault = ReturnType<typeof openVault>;

/** The owner's rules for one use case, or null if they never set any. */
export const rulesFor = (v: VaultData, kind: Kind = "flat"): Constraints | null => (kind === "flat" ? v.constraints : (v.rules?.[kind] ?? null));
