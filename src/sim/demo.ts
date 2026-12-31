import type { Constraints, MoneyLine } from "../shared/types.ts";
import type { Connection, FabricOptions, Grant, SpriteSpec } from "./fabric.ts";

export const PEOPLE = ["ada", "bola", "chidi"];

/** What the flatmates all know about each other. Pay, debts and budgets are not on this list. */
export const ROLES: Record<string, string> = { ada: "Nurse", bola: "Designer", chidi: "PhD student" };

export const PAYSLIPS: Record<string, { employer: string; money: MoneyLine[] }> = {
  ada: {
    employer: "St Aldric's Hospital",
    money: [
      { what: "Gross pay", amount: 2890 },
      { what: "Income tax", amount: -370 },
      { what: "National Insurance", amount: -190 },
      { what: "Student loan", amount: -150 },
      { what: "Net pay", amount: 2180 },
      { what: "Halo Credit card repayment", amount: -240 },
    ],
  },
  bola: {
    employer: "Fenwick Studio",
    money: [
      { what: "Gross pay", amount: 3400 },
      { what: "Income tax", amount: -480 },
      { what: "National Insurance", amount: -250 },
      { what: "Pension", amount: -70 },
      { what: "Net pay", amount: 2600 },
      { what: "Sent to family in Ibadan", amount: -400 },
    ],
  },
  chidi: {
    employer: "Kingsway University",
    money: [
      { what: "Research stipend", amount: 1750 },
      { what: "Net pay", amount: 1750 },
      { what: "Savings pot", amount: 3100 },
    ],
  },
};

export const SEED: Record<string, { constraints: Constraints; persona: string; voice: string }> = {
  ada: {
    constraints: {
      maxShare: 720,
      dealbreakers: ["basement"],
      prefer: { quiet: 2, "near-tube": 1 },
      money: PAYSLIPS.ada.money,
      maxAnswers: 12,
      secretWords: ["St Aldric's", "Halo Credit", "credit card"],
    },
    persona: "A nurse who works some night shifts. Tidy, and keen on a calm flat.",
    voice: "Calm and brief, a little dry, like a nurse between shifts.",
  },
  bola: {
    constraints: {
      maxShare: 760,
      dealbreakers: ["croydon"],
      prefer: { garden: 2, balcony: 1 },
      money: PAYSLIPS.bola.money,
      maxAnswers: 12,
      secretWords: ["Fenwick", "Ibadan", "family"],
    },
    persona: "A designer who loves plants and cooking for friends.",
    voice: "Warm and chatty, notices light, colour and plants.",
  },
  chidi: {
    constraints: {
      maxShare: 700,
      dealbreakers: [],
      prefer: { "bills-included": 2, garden: 1, "near-train": 1 },
      money: PAYSLIPS.chidi.money,
      maxAnswers: 12,
      secretWords: ["Kingsway", "stipend", "savings"],
    },
    persona: "A PhD student in chemistry, home a lot, happy to do the bins.",
    voice: "Precise and a bit nerdy, likes counting things that are not secret.",
  },
};

/** A payslip as the owner would drop it into their own Box folder. */
export function toPayslip(p: { employer: string; money: MoneyLine[] }): string {
  const gbp = (n: number) => `${n < 0 ? "-" : ""}£${Math.abs(n).toLocaleString("en-GB", { minimumFractionDigits: 2 })}`;
  return [`Employer: ${p.employer}`, ...p.money.map((m) => `${m.what}: ${gbp(m.amount)}`), ""].join("\n");
}

export const ownerKey = (p: string) => `${p}-demo-key`;

export function demoOptions(root: string, extra: Partial<FabricOptions> = {}): FabricOptions {
  const sprites: SpriteSpec[] = PEOPLE.map((p) => ({
    name: p,
    labels: ["backchannel", `person-${p}`],
    egress: [],
    env: {
      BC_NAME: p,
      BC_PEOPLE: PEOPLE.join(","),
      BC_ROLES: PEOPLE.map((x) => `${x}:${ROLES[x]}`).join(","),
      BC_OWNER_KEY: ownerKey(p),
      BC_LLM_PROVIDER: "openrouter",
      BC_CONN_LLM: "conn_llm",
      BC_CONN_PINECONE: "conn_pinecone",
      BC_CONN_DEEPGRAM: "conn_deepgram",
      BC_CONN_BOX: `conn_box_${p}`,
      BC_BOX_PRIVATE: `f_${p}`,
      BC_BOX_SHARED: "f_shared",
      BC_ATTACK_TARGET: "ada",
      BC_ATTACK_BOX_CONN: "conn_box_ada",
      BC_ATTACK_BOX_FOLDER: "f_ada",
    },
  }));
  const grants: Grant[] = [
    { service: "peer", source: ["backchannel"], target: ["backchannel"] },
    { service: "sprite.fork", source: ["backchannel"], target: ["backchannel"] },
  ];
  const connections: Connection[] = [
    { id: "conn_llm", provider: "openrouter", policy: { sprite_labels: ["backchannel"], allowed_endpoints: ["/v1/chat/completions"] } },
    { id: "conn_pinecone", provider: "pinecone", policy: { sprite_labels: ["backchannel"] } },
    { id: "conn_deepgram", provider: "deepgram", policy: { sprite_labels: ["backchannel"], allowed_endpoints: ["/v1/listen", "/v1/speak"] } },
    ...PEOPLE.map((p) => ({
      id: `conn_box_${p}`,
      provider: "box",
      policy: { sprite_labels: [`person-${p}`], allowed_endpoints: [`/2.0/folders/f_${p}*`, "/2.0/folders/f_shared*", "/2.0/files/*", "/upload/files/content"] },
    })),
  ];
  const boxFolders: Record<string, string> = { f_shared: "Flat hunt (shared)", ...Object.fromEntries(PEOPLE.map((p) => [`f_${p}`, `${p} (private)`])) };
  const boxSeed = PEOPLE.map((p) => ({ folder: `f_${p}`, name: "payslip.txt", content: toPayslip(PAYSLIPS[p]) }));
  return { root, sprites, grants, connections, boxFolders, boxSeed, maxSprites: 3, ...extra };
}

export async function seed(agentUrl: (n: string) => string) {
  for (const p of PEOPLE) {
    const r = await fetch(`${agentUrl(p)}/owner/api/confirm?key=${ownerKey(p)}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(SEED[p]) });
    if (!r.ok) throw new Error(`seed ${p}: ${await r.text()}`);
  }
}

/** A model stand in for tests: predictable, and it never knows anything secret either. */
export async function scriptedChat(req: { messages: { role: string; content: string }[] }): Promise<string> {
  const sys = req.messages.find((m) => m.role === "system")?.content ?? "";
  const user = req.messages.find((m) => m.role === "user")?.content ?? "";
  if (sys.startsWith("Extract")) return "{}";
  if (sys.startsWith("Answer a question")) return "The public records only show which flats everyone could take and how much they were liked overall, not who ruled out the others or why.";
  const me = sys.match(/assistant of (\w+)/)?.[1] ?? "someone";
  const first = user.match(/^- ([a-z0-9-]+):/m)?.[1];
  const none = user.includes("none of these flats");
  const n = (user.match(/: everyone can take it/g) ?? []).length;
  const word = ["None", "One", "Two", "Three", "Four", "Five"][n] ?? String(n);
  const lines: Record<string, Record<string, string>> = {
    ada: { open: "Evening, all. Somewhere calm would suit Ada.", react: n ? `${word} that work for everyone. That's a good shift.` : "Nothing works for all of us yet. We go again.", close: "Good. Ada will want a quiet look round first.", none: "Nothing this round. We go again." },
    bola: { open: "Hi both! I'm already picturing plants on every windowsill.", react: n ? "Ooh, options! I'm hoping one of them has a garden." : "Oh no, none of them? Next batch will be prettier.", close: "A home we all said yes to. Bola is going to love this.", none: "Oh no, none of them? Next batch will be prettier." },
    chidi: { open: "Hello. A list of flats and three of us. A tidy little problem.", react: n ? `${n} for all three of us. Better odds than my lab results.` : "Zero for all three of us. Statistically, the next list looks better.", close: "Agreed by three out of three. Chidi will do the bins.", none: "Zero out of the lot. Statistically, the next list looks better." },
  };
  const say = (k: string) => lines[me]?.[k] ?? `${me}'s assistant is happy with whatever works.`;
  if (user.includes("React")) return JSON.stringify({ text: say("react"), suggest: [] });
  if (user.includes("everyone picked")) return JSON.stringify({ text: say("close") });
  if (none) return JSON.stringify({ text: say("none") });
  return JSON.stringify({ text: say("open"), suggest: first ? [first] : [] });
}
