/**
 * Same answers, same record. Two groups with different secrets (budgets, payslips, dealbreakers,
 * busy hours, secret words) but the same "works for everyone" answer for every option must leave
 * exactly the same public record: the same chats, votes, decision, shared Box file and the same
 * prompts sent to the model. If they do, the record says nothing about the secrets beyond those
 * answers. Only fresh random values differ (session ids, salted seals, random vote shares, times).
 */
import { mkdtempSync, rmSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startFabric, type Fabric } from "./fabric.ts";
import { demoOptions, seed, ownerKey, scriptedChat, PEOPLE, SEED, OTHER_RULES } from "./demo.ts";
import { fits } from "../agent/judge.ts";
import { useCase, type Kind } from "../shared/usecases.ts";
import type { Constraints, Event } from "../shared/types.ts";

export type PairResult = { kind: Kind; table: string; a: Record<string, string>; b: Record<string, string>; same: boolean; fa: string; fb: string; diff?: string };

const fp = (x: string) => createHash("sha256").update(x).digest("hex").slice(0, 12);

function rng(seedNo: number) {
  let s = seedNo >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const base = (p: string, k: Kind): Constraints => (k === "flat" ? SEED[p].constraints : OTHER_RULES[p][k]!);

const WORDS = ["Halo Credit", "Monzo", "my sister", "the overdraft", "Lagos", "the clinic", "my landlord", "court", "IVF", "the loan", "rehab"];

/**
 * Words in an owner's public description cannot be secret words: the private page refuses that.
 * A random set of secrets for one person. Likes stay as they were: the combined liking score is public on purpose. */
function randomSecrets(p: string, k: Kind, r: () => number): Constraints {
  const u = useCase(k);
  const b = base(p, k);
  const shares = u.options.map((l) => l.share);
  const vocab = k === "meeting" ? u.options.map((l) => l.area) : [...new Set(u.options.flatMap((l) => [l.area, ...l.features]))];
  const pick = <T>(xs: T[], n: number) => [...xs].sort(() => r() - 0.5).slice(0, n);
  const lo = Math.min(...shares) - 10;
  const hi = Math.max(...shares) + 20;
  return {
    ...b,
    maxShare: u.money ? Math.round(lo + r() * (hi - lo)) : 0,
    dealbreakers: pick(vocab, Math.floor(r() * (k === "meeting" ? 4 : 3))),
    money: u.money ? [{ what: "Net pay", amount: Math.round(1200 + r() * 3000) }, { what: pick(WORDS, 1)[0], amount: -Math.round(50 + r() * 600) }] : [],
    secretWords: pick(WORDS, 2),
  };
}

const tableOf = (k: Kind, group: Record<string, Constraints>) => useCase(k).options.map((l) => (PEOPLE.every((p) => fits(group[p], l)) ? "1" : "0")).join("");

const label = (k: Kind, c: Constraints) => (useCase(k).money ? `£${c.maxShare}` : "") + (c.dealbreakers.length ? ` no ${c.dealbreakers.join("/")}` : "") + ` [${c.secretWords.join(", ")}]`;

/** Pairs of different secrets with the same answers, spread over as many answer tables as possible. */
export function findPairs(k: Kind, count: number, seedNo = 1): [Record<string, Constraints>, Record<string, Constraints>][] {
  const r = rng(seedNo);
  const buckets = new Map<string, Record<string, Constraints>[]>();
  for (let i = 0; i < Math.max(4000, count * 40); i++) {
    const g = Object.fromEntries(PEOPLE.map((p) => [p, randomSecrets(p, k, r)]));
    const t = tableOf(k, g);
    if (!buckets.has(t)) buckets.set(t, []);
    buckets.get(t)!.push(g);
  }
  const usable = [...buckets.values()].filter((b) => b.length >= 2);
  const out: [Record<string, Constraints>, Record<string, Constraints>][] = [];
  for (let i = 0; out.length < count && i < count * 200; i++) {
    const b = usable[i % usable.length];
    const j = Math.floor(i / usable.length) * 2;
    if (j + 1 < b.length) out.push([b[j], b[j + 1]]);
  }
  return out;
}

function normalize(ev: Event[], prompts: string[], sharedBox: string[]): string {
  const session = ev.find((e) => e.kind === "session")?.session ?? "none";
  const clean = ev.map((e) => {
    const x = structuredClone(e) as Record<string, unknown> & { msg?: Record<string, unknown> };
    for (const f of ["at", "session", "commitment", "checkpoint", "partials", "hashes"]) delete x[f];
    if (x.msg) delete x.msg.at;
    return x;
  });
  return JSON.stringify({ events: clean, prompts, sharedBox })
    .replaceAll(session, "S")
    .replace(/\d+(\.\d+)?s\b/g, "Ns")
    .replace(/file [^)\s]+\)/g, "file F)")
    .replace(/checkpoint [\w-]+/g, "checkpoint C")
    .replace(/now has \d+ versions?/g, "now has N versions");
}

function firstDiff(a: string, b: string): string {
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return `at ${i}: "${a.slice(Math.max(0, i - 60), i + 60)}" vs "${b.slice(Math.max(0, i - 60), i + 60)}"`;
}

export async function sameRecord(o: { kinds: Kind[]; pairs: number; port: number; seedNo?: number; onPair?: (r: PairResult) => void }): Promise<PairResult[]> {
  const prompts: string[] = [];
  // A fresh stand in every few pairs, deleted after, so thousands of runs never pile up on disk.
  let dir = "";
  let fabric: Fabric | null = null;
  const fresh = async () => {
    if (fabric) await fabric.close();
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = mkdtempSync(join(tmpdir(), "bc-same-"));
    fabric = await startFabric(
      demoOptions(dir, {
        port: o.port,
        quiet: true,
        chat: async (req) => {
          prompts.push(req.messages.map((m) => `${m.role}: ${m.content}`).join("\n"));
          return scriptedChat(req);
        },
      }),
    );
    await seed(fabric.agentUrl);
    return fabric;
  };
  const post = (f: Fabric, p: string, route: string, body: unknown) =>
    fetch(`${f.agentUrl(p)}/owner/api/${route}?key=${ownerKey(p)}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const run = async (f: Fabric, k: Kind, group: Record<string, Constraints>) => {
    for (const p of PEOPLE) {
      const r = await post(f, p, "confirm", { kind: k, constraints: group[p] });
      if (!r.ok) throw new Error(`confirm ${p}: ${await r.text()}`);
    }
    prompts.length = 0;
    const s = await post(f, "ada", "start", { kind: k });
    if (s.status !== 202) throw new Error(`start: ${await s.text()}`);
    for (let i = 0; i < 400; i++) {
      await new Promise((r) => setTimeout(r, 50));
      const st = await (await fetch(`${f.agentUrl("ada")}/window/state`)).json();
      const ev: Event[] = st.events;
      const done = ev.some((e) => e.kind === "record" && e.what === "pinecone") || ev.some((e) => e.kind === "decision" && e.listing === null);
      if (done && !st.running) {
        const session = ev.find((e) => e.kind === "session")?.session ?? "";
        const box = ((await (await fetch(`${f.url}/fabric/box`)).json()) as { folder: string; name: string; content: string }[])
          .filter((x) => x.folder === "f_shared" && x.name.includes(session))
          .map((x) => `${x.name}\n${x.content}`);
        return normalize(ev, [...prompts].sort(), box);
      }
    }
    throw new Error(`${k} run did not finish`);
  };
  try {
    const results: PairResult[] = [];
    let n = 0;
    for (const k of o.kinds) {
      for (const [a, b] of findPairs(k, o.pairs, o.seedNo ?? 1)) {
        const f = n++ % 20 === 0 || !fabric ? await fresh() : fabric!;
        const ra = await run(f, k, a);
        const rb = await run(f, k, b);
        const res: PairResult = {
          kind: k,
          table: tableOf(k, a),
          a: Object.fromEntries(PEOPLE.map((p) => [p, label(k, a[p])])),
          b: Object.fromEntries(PEOPLE.map((p) => [p, label(k, b[p])])),
          same: ra === rb,
          fa: fp(ra),
          fb: fp(rb),
          ...(ra === rb ? {} : { diff: firstDiff(ra, rb) }),
        };
        results.push(res);
        o.onPair?.(res);
      }
    }
    return results;
  } finally {
    if (fabric) await (fabric as Fabric).close();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
}
