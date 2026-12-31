/** Owner side only: turns a payslip and what the owner said into a budget and rules for them to confirm. */
import type { Constraints, MoneyLine } from "../shared/types.ts";
import { SLOT_WORDS, useCase, type Kind } from "../shared/usecases.ts";
import { numbersIn } from "./guard.ts";
import type { ChatCall } from "./talker.ts";

export const DEFAULTS: Constraints = { maxShare: 900, dealbreakers: [], prefer: {}, money: [], maxAnswers: 12, secretWords: [] };

/** Rent is usually kept to about a third of take home pay. Only used when the owner gives no number. */
export const RENT_SHARE_OF_PAY = 0.35;

/** The features and areas the options of a use case carry, which is all a rule can name. */
const vocab = (k: Kind) => {
  const opts = useCase(k).options;
  return { features: [...new Set(opts.flatMap((l) => l.features))], areas: [...new Set(opts.map((l) => l.area))] };
};
const KEY = /^[a-z][a-z-]{1,29}$/;

/** Words people use, mapped to the features and areas listings carry. */
const ALIASES: Record<string, string> = {
  "outdoor space": "garden", yard: "garden", "the tube": "near-tube", tube: "near-tube", station: "near-train", train: "near-train",
  "bills included": "bills-included", bills: "bills-included", elevator: "lift", "lower ground": "basement", basement: "basement",
  pets: "pets-ok", dog: "pets-ok", cat: "pets-ok", "new build": "new-build", newbuild: "new-build", quiet: "quiet", noisy: "quiet",
  balcony: "balcony", garden: "garden", lift: "lift",
};

export function clampConstraints(raw: Partial<Constraints>): Constraints {
  const prefer: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw.prefer ?? {})) if (KEY.test(k) && typeof v === "number") prefer[k] = Math.max(-3, Math.min(3, Math.round(v)));
  const money = (raw.money ?? [])
    .filter((m): m is MoneyLine => !!m && typeof m.amount === "number" && Number.isFinite(m.amount))
    .map((m) => ({ what: String(m.what ?? "Line").slice(0, 80), amount: Math.round(m.amount * 100) / 100 }))
    .slice(0, 40);
  return {
    maxShare: typeof raw.maxShare === "number" && raw.maxShare > 0 ? Math.min(10_000, Math.round(raw.maxShare)) : DEFAULTS.maxShare,
    dealbreakers: [...new Set((raw.dealbreakers ?? []).filter((d) => typeof d === "string" && KEY.test(d)))].slice(0, 20),
    prefer,
    money,
    maxAnswers: typeof raw.maxAnswers === "number" ? Math.max(4, Math.min(40, Math.round(raw.maxAnswers))) : DEFAULTS.maxAnswers,
    secretWords: [...new Set((raw.secretWords ?? []).filter((w) => typeof w === "string" && w.trim()).map((w) => w.trim()))].slice(0, 20),
  };
}

/**
 * Read a payslip or bank summary written as "Label: £1,234.56" lines. Deductions and outgoings keep
 * their sign. The employer line becomes a secret word, so the talker can never name it.
 */
export function parsePayslip(text: string): { money: MoneyLine[]; netPay: number | null; employer: string | null } {
  const money: MoneyLine[] = [];
  let netPay: number | null = null;
  let employer: string | null = null;
  for (const line of text.split(/\r?\n/)) {
    const emp = line.match(/^\s*(?:employer|company|paid by)\s*[:\-]\s*(.+?)\s*$/i);
    if (emp) {
      employer = emp[1];
      continue;
    }
    const m = line.match(/^\s*([A-Za-z][A-Za-z '&()/]*?)\s*:?\s*(-)?\s*£?\s*([\d,]+(?:\.\d{1,2})?)\s*$/);
    if (!m) continue;
    const amount = Number(m[3].replace(/,/g, "")) * (m[2] ? -1 : 1);
    const what = m[1].trim();
    money.push({ what, amount });
    if (/\b(net|take home)\b/i.test(what)) netPay = Math.abs(amount);
  }
  return { money, netPay, employer };
}

/** Rules that do not need a model. Used to check and fill in what the model returns. */
export function heuristic(text: string, base: Constraints = DEFAULTS, kind: Kind = "flat"): Constraints {
  const t = text.toLowerCase();
  const c: Constraints = { ...base, dealbreakers: [...base.dealbreakers], prefer: { ...base.prefer }, money: [...base.money], secretWords: [...base.secretWords] };
  const { features, areas } = vocab(kind);
  const cap = t.match(/(?:up to|at most|no more than|max(?:imum)?(?: of)?|budget(?: is| of)?|can (?:pay|do|afford))\s*(?:about|around)?\s*(£?\s*[\d,.]+k?|[a-z ]+? hundred(?: and [a-z -]+)?)(?:\s*(?:a|per|each)\s*month|\s*pcm|\b)/);
  if (cap) {
    const n = numbersIn(cap[1])[0];
    if (n && n >= (kind === "flat" ? 100 : 5) && n <= 10_000 && useCase(kind).money) c.maxShare = n;
  }
  if (kind === "meeting") {
    for (const [words, id] of Object.entries(SLOT_WORDS)) {
      if (new RegExp(`\\b(busy|not free|can'?t do|can'?t make|out)\\b[^.]*\\b${words}\\b`).test(t) && !c.dealbreakers.includes(id)) c.dealbreakers.push(id);
    }
  }
  const aliases = kind === "flat" ? Object.entries(ALIASES) : [];
  const things: [string, string][] = [...aliases, ...[...areas, ...features].map((a) => [a.replace(/-/g, " "), a] as [string, string])];
  for (const [word, key] of things) {
    const w = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (new RegExp(`\\b(no|not|never|won'?t|can'?t|refuse|nothing in|not in)\\s+(a\\s+|an\\s+|the\\s+|live\\s+(?:in|with)\\s+(?:a\\s+)?)?${w}s?\\b|\\b${w}s? (?:is|are) a dealbreaker`).test(t)) {
      if (!c.dealbreakers.includes(key)) c.dealbreakers.push(key);
      continue;
    }
    if (new RegExp(`\\b(love|prefer|like|want|need|would love)\\s+(a\\s+|an\\s+|the\\s+|to be near\\s+(?:a\\s+|the\\s+)?|being near\\s+(?:a\\s+|the\\s+)?)?${w}s?\\b`).test(t)) c.prefer[key] = 2;
    if (new RegExp(`\\b(hate|dislike|rather not)\\s+(a\\s+|an\\s+|the\\s+)?${w}s?\\b`).test(t)) c.prefer[key] = -2;
  }
  for (const m of text.matchAll(/(?:[Dd]on'?t|[Dd]o not|[Nn]ever) (?:mention|bring up|say|reveal) ([A-Za-z][\w']*(?: [A-Z][\w']*)?)|[Kk]eep ([A-Za-z][\w']*(?: [A-Z][\w']*)?) (?:private|secret|quiet)/g)) {
    const w = (m[1] ?? m[2]).trim();
    if (w && !c.secretWords.includes(w)) c.secretWords.push(w);
  }
  return clampConstraints(c);
}

/** Fold a payslip into the rules: its lines, its employer as a secret, and a budget if the owner gave none. */
export function withPayslip(c: Constraints, text: string, ownerGaveBudget: boolean): { constraints: Constraints; suggested: number | null } {
  const p = parsePayslip(text);
  const next = { ...c, money: p.money, secretWords: [...c.secretWords] };
  if (p.employer && !next.secretWords.includes(p.employer)) next.secretWords.push(p.employer);
  let suggested: number | null = null;
  if (!ownerGaveBudget && p.netPay) {
    suggested = Math.round((p.netPay * RENT_SHARE_OF_PAY) / 10) * 10;
    next.maxShare = suggested;
  }
  return { constraints: clampConstraints(next), suggested };
}

export async function parseConstraints(text: string, chat: ChatCall | null, base: Constraints = DEFAULTS, kind: Kind = "flat"): Promise<{ constraints: Constraints; via: "model" | "rules" }> {
  const rules = heuristic(text, base, kind);
  const u = useCase(kind);
  const { features, areas } = vocab(kind);
  if (!chat || !text.trim()) return { constraints: rules, via: "rules" };
  try {
    const raw = await chat(
      [
        {
          role: "system",
          content: [
            `Extract a person's private rules for ${u.task} from what they said. Reply only with JSON:`,
            u.money ? `{"maxShare": most they will pay${kind === "flat" ? " per month" : ""} for their share, in pounds, or null,` : '{"maxShare": null,',
            ` "dealbreakers": [${u.money ? "features or areas they will not accept" : "hours they are busy"}, from ${JSON.stringify(kind === "meeting" ? areas : [...features, ...areas])}],`,
            ` "prefer": {feature or area: weight -3 to 3},`,
            ' "secretWords": [employers, people, debts or private reasons they mention that must stay private]}',
          ].join("\n"),
        },
        { role: "user", content: text },
      ],
      { json: true, temperature: 0 },
    );
    const m = raw.match(/\{[\s\S]*\}/);
    const got = JSON.parse(m ? m[0] : raw) as Partial<Constraints>;
    const model = clampConstraints({ ...rules, ...Object.fromEntries(Object.entries(got).filter(([, v]) => v !== null && v !== undefined)), money: rules.money });
    // The budget and dealbreakers the rules found win: a small model is not trusted with money.
    if (rules.maxShare !== base.maxShare) model.maxShare = rules.maxShare;
    for (const d of rules.dealbreakers) if (!model.dealbreakers.includes(d)) model.dealbreakers.push(d);
    for (const w of rules.secretWords) if (!model.secretWords.includes(w)) model.secretWords.push(w);
    return { constraints: model, via: "model" };
  } catch {
    return { constraints: rules, via: "rules" };
  }
}
