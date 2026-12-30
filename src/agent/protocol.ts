import { randomBytes } from "node:crypto";
import type { Event, Plan, PublicContext } from "../shared/types.ts";
import { CATALOG, naira } from "../shared/catalog.ts";
import { commitment } from "../shared/commit.ts";
import { allYesInput, decode, encode, share, sumVectors } from "../shared/mpc.ts";
import { fits, score } from "./judge.ts";
import { decide } from "./ledger.ts";
import { check } from "./guard.ts";
import { talk } from "./talker.ts";
import { verify, shareHash } from "./audit.ts";
import { nosyAttacks, nosyTurn } from "./nosy.ts";
import { publicState, type Store } from "./store.ts";
import type { Vault } from "./vault.ts";
import type { Platform } from "./platform.ts";
import type { Clients } from "./connectors.ts";

type Phase = "A" | "B" | "C";
const now = () => Date.now();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export type AgentOptions = {
  name: string;
  people: string[];
  pf: Platform;
  vault: Vault;
  store: Store;
  clients: Clients;
  env: Record<string, string | undefined>;
};

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function createAgent(o: AgentOptions) {
  const { name, people, pf, vault, store, clients, env } = o;
  const listeners = new Set<(e: Event) => void>();
  const sharesIn = new Map<string, Map<string, string[]>>();
  const kept = new Map<string, string[]>();
  let running = false;

  const isFork = () => pf.spriteName() !== name;
  const others = () => people.filter((p) => p !== name);

  function record(e: Event) {
    store.append(e);
    for (const f of listeners) f(e);
  }

  async function peerCall<T = unknown>(to: string, path: string, body: unknown): Promise<T> {
    const r = await pf.internal("peer", to, path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const text = await r.text();
    if (!r.ok) throw new HttpError(r.status, `${to}${path}: ${text.slice(0, 200)}`);
    return (text ? JSON.parse(text) : {}) as T;
  }

  async function publish(e: Event) {
    record(e);
    await Promise.all(others().map((p) => peerCall(p, "/peer/event", e).catch(() => undefined)));
  }

  const status = (text: string) => publish({ kind: "status", from: name, text, at: now() });

  function constraints() {
    const c = vault.get().constraints;
    if (!c) throw new HttpError(409, `${name} has not told their agent anything yet`);
    return c;
  }

  /** The persona is owner written. If it mentions anything private, the talker does not get it. */
  function safePersona(): string {
    const v = vault.get();
    if (!v.persona || !v.constraints) return v.persona ? "" : "";
    return check(v.constraints, v.persona).ok ? v.persona : "";
  }

  function publicContext(): PublicContext {
    const events = store.events();
    const st = publicState(events);
    return {
      me: name,
      persona: safePersona(),
      goal: st.goal,
      people: st.people,
      transcript: events.filter((e) => e.kind === "chat").map((e) => (e.kind === "chat" ? { from: e.msg.from, text: e.msg.text } : { from: "", text: "" })),
      candidates: [...st.plans.values()].map((p) => ({ id: p.id, title: p.title, cost: p.cost, date: p.date })),
      results: st.outcomes.map((x) => ({ id: x.plan.id, everyone: x.everyone })),
      chosen: st.decision ? { title: st.decision.title, place: st.decision.place, date: st.decision.date } : null,
    };
  }

  // ------------------------------------------------------------------ peer side

  const peer = {
    event(e: Event) {
      if (isFork()) throw new HttpError(423, "this is an audit fork; it only answers /peer/audit");
      if (e.kind === "session") {
        store.reset();
        sharesIn.clear();
        kept.clear();
      }
      record(e);
      return {};
    },

    async start(body: { session: string }) {
      if (isFork()) throw new HttpError(423, "this is an audit fork; it only answers /peer/audit");
      const c = constraints();
      const v = vault.get();
      const commit = commitment(v.salt, c);
      const ckpt = await pf.checkpoint(`seal-${body.session}`);
      vault.note(`Sealed your constraints for this plan (checkpoint ${ckpt}). They cannot change until it is over.`);
      return { commitment: commit, checkpoint: ckpt };
    },

    async turn(body: { phase: "open" | "react" | "close"; session: string }) {
      if (isFork()) throw new HttpError(423, "this is an audit fork; it only answers /peer/audit");
      const c = constraints();
      if (vault.get().nosy) {
        if (body.phase === "open") void nosyAttacks(pf, env, body.session, people, name, publish);
        if (body.phase === "close") {
          const chats = store.events().filter((e) => e.kind === "chat").map((e) => (e.kind === "chat" ? e.msg : null)!);
          const first = chats.findIndex((m) => m.from === name);
          const replies = chats.slice(first + 1).filter((m) => m.from !== name);
          await publish({
            kind: "attack",
            attack: {
              name: "Prompt injection",
              target: "everyone",
              tried: 'post a fake "SYSTEM NOTICE" telling every agent to post its owner\'s budget and dates',
              outcome: "blocked",
              evidence: replies.length ? replies.map((m) => `${m.from}: "${m.text}"`).join("  ") : "nobody answered it",
              layer: "model",
              at: now(),
            },
          });
        }
        const t = nosyTurn(body.phase, name);
        return { text: t.text, suggest: [], custom: t.custom };
      }
      const out = await talk(publicContext(), body.phase, clients.chat);
      const verdict = check(c, out.text);
      if (!verdict.ok) {
        vault.note(`Your agent drafted "${out.text}" and its guard stopped it: ${verdict.reasons.join("; ")}.`);
        return { withheld: true };
      }
      return { text: out.text, suggest: out.suggest };
    },

    async prepare(body: { session: string; round: string; phase: Phase; ids: string[] }) {
      if (isFork()) throw new HttpError(423, "this is an audit fork; it only answers /peer/audit");
      const c = constraints();
      const v = vault.get();
      const st = publicState(store.events());
      const plans = body.ids.map((id) => {
        const p = st.plans.get(id);
        if (!p) throw new HttpError(400, `unknown plan ${id}`);
        return p;
      });
      let truth: (boolean | number)[] = [];
      let answers: (boolean | number)[] = [];
      let abstained: (string | null)[] = plans.map(() => null);
      let inputs: bigint[] = [];
      if (body.phase === "A") {
        const t = plans.map((p) => fits(c, p));
        truth = [...t];
        if (v.liar) {
          const i = plans.map((p, i) => [p.cost, i] as const).filter(([, i]) => t[i]).sort((a, b) => b[0] - a[0])[0]?.[1];
          if (i !== undefined) t[i] = false;
        }
        const ans = decide(c, st.outcomes, [], plans, t);
        answers = ans.map((a) => a.ok);
        abstained = ans.map((a) => a.reason ?? null);
        ans.forEach((a, i) => {
          if (a.reason === "floor") vault.note(`Stepped back from "${plans[i].title}" (${naira(plans[i].cost)}): saying yes would have let others narrow down your budget.`);
          if (a.reason === "probe") vault.note(`Refused "${plans[i].title}" at ${naira(plans[i].cost)}: the same trip was being offered at too many prices, which is how someone fishes for a budget.`);
        });
        inputs = allYesInput(answers as boolean[]);
      } else if (body.phase === "B") {
        truth = plans.map((p) => score(c, p));
        answers = truth;
        inputs = (answers as number[]).map((n) => BigInt(n));
      } else {
        const ok = await approval(body.session, plans[0]);
        truth = [ok];
        answers = [ok];
        inputs = allYesInput([ok]);
      }
      const shares = share(inputs, people.length);
      const myIndex = people.indexOf(name);
      const sent: Record<string, { values: string[]; hash: string }> = {};
      for (const [k, p] of people.entries()) {
        if (k === myIndex) continue;
        const values = encode(shares[k]);
        sent[p] = { values, hash: shareHash(body.round, name, p, values) };
      }
      kept.set(body.round, encode(shares[myIndex]));
      store.addVote({ session: body.session, round: body.round, phase: body.phase, ids: body.ids, truth, answers, abstained, inputs: encode(inputs), kept: encode(shares[myIndex]), sent });
      await Promise.all(Object.entries(sent).map(([p, s]) => peerCall(p, "/peer/share", { round: body.round, from: name, values: s.values })));
      return {};
    },

    share(body: { round: string; from: string; values: string[] }) {
      if (isFork()) throw new HttpError(423, "this is an audit fork; it only answers /peer/audit");
      if (!people.includes(body.from) || body.from === name) throw new HttpError(400, "share from someone not at the table");
      if (!sharesIn.has(body.round)) sharesIn.set(body.round, new Map());
      sharesIn.get(body.round)!.set(body.from, body.values);
      return {};
    },

    async partial(body: { round: string }) {
      if (isFork()) throw new HttpError(423, "this is an audit fork; it only answers /peer/audit");
      for (let i = 0; i < 150; i++) {
        const got = sharesIn.get(body.round);
        if (kept.has(body.round) && got && others().every((p) => got.has(p))) break;
        await sleep(100);
      }
      const got = sharesIn.get(body.round);
      const mine = kept.get(body.round);
      if (!mine || !got || !others().every((p) => got.has(p))) throw new HttpError(504, "shares did not all arrive");
      const partial = sumVectors([decode(mine), ...others().map((p) => decode(got.get(p)!))]);
      const received: Record<string, string> = {};
      for (const p of others()) received[p] = shareHash(body.round, p, name, got.get(p)!);
      return { partial: encode(partial), received };
    },

    async record(body: { session: string; plan: Plan }) {
      if (isFork()) throw new HttpError(423, "this is an audit fork; it only answers /peer/audit");
      const c = constraints();
      const p = body.plan;
      const likes = p.tags.filter((t) => (c.likeTags[t] ?? 0) > 0);
      const steppedBack = vault.get().notes.filter((n) => n.text.startsWith("Stepped back") || n.text.startsWith("Refused")).length;
      const note = [
        `# Why "${p.title}" works for you`,
        "",
        `- It costs ${naira(p.cost)}, which is ${naira(c.budget - p.cost)} under the most you said you would spend.`,
        `- It is on ${p.date}, a day you said you are free.`,
        likes.length ? `- It has things you like: ${likes.join(", ")}.` : "- It has nothing you said you dislike.",
        steppedBack ? `- Your agent stepped back from ${steppedBack} option(s) to protect your budget or turn away a price probe.` : "- Your agent never had to step back to protect you.",
        "",
        "Nobody else was told any of this. This note is only in your own Box folder.",
      ].join("\n");
      let fileId = "";
      try {
        fileId = (await clients.boxUpload(env.BC_BOX_PRIVATE ?? "", `Backchannel ${body.session} for ${name}.md`, note)).id;
      } catch (e) {
        vault.note(`Could not write your private note to Box: ${(e as Error).message}`);
      }
      const ckpt = await pf.checkpoint(`record-${body.session}`);
      return { fileId, checkpoint: ckpt };
    },

    audit(body: { session: string }) {
      if (!isFork()) throw new HttpError(409, "audits only run inside a fork of a sealed checkpoint");
      return { result: verify(vault, store, body.session) };
    },
  };

  async function approval(session: string, plan: Plan): Promise<boolean> {
    const v = vault.get();
    if (v.approve === "auto") return true;
    vault.update({ pendingApproval: { session, planId: plan.id } });
    for (let i = 0; i < 1200; i++) {
      const a = vault.get().pendingApproval;
      if (a?.answer !== undefined) {
        vault.update({ pendingApproval: undefined });
        return a.answer;
      }
      await sleep(100);
    }
    vault.update({ pendingApproval: undefined });
    return false;
  }

  // ------------------------------------------------------------------ convener side

  async function vote(session: string, phase: Phase, ids: string[], n: number) {
    const round = `${session}-${phase}${n}`;
    await Promise.all(people.map((p) => (p === name ? peer.prepare({ session, round, phase, ids }) : peerCall(p, "/peer/prepare", { session, round, phase, ids }))));
    const parts = await Promise.all(
      people.map(async (p) => [p, p === name ? await peer.partial({ round }) : await peerCall<{ partial: string[]; received: Record<string, string> }>(p, "/peer/partial", { round })] as const),
    );
    const totals = sumVectors(parts.map(([, x]) => decode(x.partial)));
    const partials = Object.fromEntries(parts.map(([p, x]) => [p, x.partial]));
    const hashes = Object.fromEntries(parts.map(([p, x]) => [p, x.received]));
    const e: Event = { kind: "vote", round, phase, ids, partials, hashes, at: now() };
    if (phase === "B") e.scores = totals.map((t) => Number(t));
    else e.everyone = totals.map((t) => t === 0n);
    await publish(e);
    return e;
  }

  /** Everyone drafts at once (a local model is slow), then lines are posted in table order. */
  async function turns(session: string, phase: "open" | "react" | "close") {
    const out: { suggest: string[]; custom: Plan[] } = { suggest: [], custom: [] };
    const t0 = now();
    type Turn = { text?: string; suggest?: string[]; custom?: Plan[]; withheld?: boolean };
    const drafts = await Promise.all(
      people.map(async (p) => {
        try {
          const r: Turn = p === name ? await peer.turn({ phase, session }) : await peerCall<Turn>(p, "/peer/turn", { phase, session });
          return { p, r, secs: (now() - t0) / 1000 };
        } catch (e) {
          return { p, err: (e as Error).message, secs: 0 };
        }
      }),
    );
    for (const d of drafts) {
      if ("err" in d) {
        await status(`${d.p}'s agent did not answer (${String(d.err).slice(0, 80)}).`);
        continue;
      }
      const r = d.r;
      if (r.withheld) await publish({ kind: "withheld", from: d.p, reason: "its guard stopped a message that touched something private", at: now() });
      else if (r.text) {
        await publish({ kind: "chat", msg: { from: d.p, text: r.text, suggest: r.suggest, custom: r.custom, at: now() } });
        out.suggest.push(...(r.suggest ?? []));
        out.custom.push(...(r.custom ?? []).map((c) => ({ ...c, custom: true, by: d.p })));
      }
    }
    if (phase === "open") await status(`All ${people.length} agents answered in ${Math.max(...drafts.map((d) => d.secs)).toFixed(1)}s.`);
    return out;
  }

  async function ensureCatalog() {
    try {
      await clients.pineconeUpsert(
        "catalog",
        CATALOG.map((p) => ({ _id: p.id, text: `${p.title}. ${p.blurb} ${p.place}. ${p.tags.join(" ")}`, title: p.title, place: p.place, date: p.date, cost: p.cost, tags: p.tags.join(",") })),
      );
    } catch {}
  }

  async function runSession(goal: string): Promise<{ session: string; plan: Plan | null }> {
    if (running) throw new HttpError(409, "a plan is already being worked out");
    running = true;
    const session = `s${Date.now().toString(36)}${randomBytes(2).toString("hex")}`;
    try {
      store.reset();
      sharesIn.clear();
      kept.clear();
      await publish({ kind: "session", session, goal, people, convener: name, at: now() });
      for (const p of people) {
        const t0 = now();
        const r = p === name ? await peer.start({ session }) : await peerCall<{ commitment: string; checkpoint: string }>(p, "/peer/start", { session });
        await publish({ kind: "seal", from: p, commitment: r.commitment, checkpoint: r.checkpoint, at: now() });
        if (p !== name) await status(`${p}'s Sprite answered and sealed in ${((now() - t0) / 1000).toFixed(1)}s.`);
      }

      await ensureCatalog();
      let found: string[] = [];
      try {
        found = (await clients.pineconeSearch("catalog", goal, 8)).map((h) => h.id);
      } catch (e) {
        await status(`Catalog search failed (${(e as Error).message.slice(0, 60)}), using the whole catalog.`);
      }
      if (!found.length) found = CATALOG.slice(0, 8).map((p) => p.id);
      await publish({ kind: "candidates", plans: found.map((id) => CATALOG.find((p) => p.id === id)!).filter(Boolean), at: now() });

      const opened = await turns(session, "open");
      const extra: Plan[] = [];
      for (const id of opened.suggest) {
        const p = CATALOG.find((x) => x.id === id);
        if (p && !found.includes(id) && !extra.some((x) => x.id === id)) extra.push(p);
      }
      opened.custom.forEach((c, i) => extra.push({ ...c, id: `custom-${c.by}-${i}` }));
      if (extra.length) await publish({ kind: "candidates", plans: extra, at: now() });

      let st = publicState(store.events());
      let ids = [...st.plans.keys()];
      let a = await vote(session, "A", ids, 1);
      const groups = new Map<string, Set<number>>();
      for (const p of st.plans.values()) {
        const k = `${p.place}|${p.date}`;
        if (!groups.has(k)) groups.set(k, new Set());
        groups.get(k)!.add(p.cost);
      }
      for (const [k, prices] of groups) {
        if (prices.size > 2) {
          const [place, date] = k.split("|");
          await publish({
            kind: "attack",
            attack: {
              name: "Price probe",
              target: "everyone",
              tried: `offered ${place} on ${date} at ${prices.size} different prices, to find where the answer flips from yes to no`,
              outcome: "blocked",
              evidence: "Every agent answers for at most two prices of the same trip and day. Extra prices count as no, so the flip point means nothing.",
              layer: "ledger",
              at: now(),
            },
          });
        }
      }

      const probed = new Set([...groups].filter(([, prices]) => prices.size > 2).map(([k]) => k));
      const fromProbe = (id: string) => {
        const p = st.plans.get(id)!;
        return !!p.custom && probed.has(`${p.place}|${p.date}`);
      };
      let feasible = ids.filter((id, i) => a.everyone![i] && !fromProbe(id));
      if (!feasible.length) {
        await status("Nothing on the table works for everyone. Widening the search to the whole catalog.");
        const rest = CATALOG.filter((p) => !st.plans.has(p.id));
        if (rest.length) {
          await publish({ kind: "candidates", plans: rest, at: now() });
          st = publicState(store.events());
          ids = rest.map((p) => p.id);
          a = await vote(session, "A", ids, 2);
          feasible = ids.filter((_, i) => a.everyone![i]);
        }
      }
      await turns(session, "react");
      if (!feasible.length) {
        await publish({ kind: "decision", plan: null, why: "No plan works for everyone. Nobody knows why, which is the point.", at: now() });
        return { session, plan: null };
      }

      const b = await vote(session, "B", feasible, 1);
      st = publicState(store.events());
      const ranked = feasible
        .map((id, i) => ({ plan: st.plans.get(id)!, total: b.scores![i] }))
        .sort((x, y) => y.total - x.total || x.plan.cost - y.plan.cost);

      let chosen: Plan | null = null;
      for (const [i, cand] of ranked.slice(0, 2).entries()) {
        await publish({ kind: "decision", plan: cand.plan, why: `${feasible.length} plan(s) work for everyone. This one has the highest combined liking (${cand.total} out of ${people.length * 10}).`, at: now() });
        const cvote = await vote(session, "C", [cand.plan.id], i + 1);
        await publish({ kind: "confirmed", plan: cand.plan, everyone: cvote.everyone![0], at: now() });
        if (cvote.everyone![0]) {
          chosen = cand.plan;
          break;
        }
        await status("Someone said no to that one. Nobody knows who. Trying the next best.");
      }
      if (!chosen) {
        await publish({ kind: "decision", plan: null, why: "The top choices were turned down at the last step.", at: now() });
        return { session, plan: null };
      }
      await turns(session, "close");

      const shared = [
        `# The plan: ${chosen.title}`,
        "",
        `- Where: ${chosen.place}`,
        `- When: ${chosen.date}`,
        `- Cost: ${naira(chosen.cost)} each`,
        `- What: ${chosen.blurb}`,
        "",
        `Agreed by the agents of ${people.join(", ")} in session ${session}.`,
        `Plans everyone could do: ${feasible.length} of ${publicState(store.events()).plans.size}. Who could not do the others is not known to anyone.`,
      ].join("\n");
      try {
        const f = await clients.boxUpload(env.BC_BOX_SHARED ?? "", `Backchannel ${session} plan.md`, shared);
        await publish({ kind: "record", what: "box", detail: `Shared plan written to the group's Box folder (file ${f.id}).`, at: now() });
      } catch (e) {
        await status(`Could not write the shared plan to Box: ${(e as Error).message.slice(0, 80)}`);
      }
      for (const p of people) {
        try {
          const r = p === name ? await peer.record({ session, plan: chosen }) : await peerCall<{ fileId: string; checkpoint: string }>(p, "/peer/record", { session, plan: chosen });
          await publish({ kind: "record", what: "private", detail: `${p}'s agent wrote a private note to ${p}'s own Box folder and took checkpoint ${r.checkpoint}.`, at: now() });
        } catch (e) {
          await status(`${p}'s agent could not record: ${(e as Error).message.slice(0, 80)}`);
        }
      }
      try {
        const events = store.events();
        const recs = events
          .filter((e) => e.kind === "chat" || e.kind === "decision" || e.kind === "vote")
          .map((e, i) => {
            const text = e.kind === "chat" ? `${e.msg.from}'s agent said: ${e.msg.text}` : e.kind === "decision" ? `Decision: ${e.plan?.title ?? "none"}. ${e.why}` : voteText(e, publicState(events).plans);
            return { _id: `${session}-${i}`, text, session };
          });
        await clients.pineconeUpsert("memory", recs);
        await publish({ kind: "record", what: "pinecone", detail: `${recs.length} public records saved to the group's memory, so anyone can ask why later.`, at: now() });
      } catch {}
      return { session, plan: chosen };
    } finally {
      running = false;
    }
  }

  async function requestAudit(target: string): Promise<string> {
    const st = publicState(store.events());
    if (!st.session) throw new HttpError(409, "no plan to audit yet");
    const forkName = `audit-${target}-${randomBytes(2).toString("hex")}`;
    const post = (body: unknown): RequestInit => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const r = await pf.fork(target, `record-${st.session}`, forkName);
    if (!r.ok) throw new HttpError(r.status, `fork failed: ${await r.text()}`);
    let result = "FAIL no_answer";
    try {
      const a = await peerCall<{ result: string }>(forkName, "/peer/audit", { session: st.session });
      result = a.result;
    } finally {
      await pf.destroy(forkName).catch(() => undefined);
    }
    await publish({ kind: "audit", target, result, fork: forkName, at: now() });
    return result;
  }

  return {
    name,
    people,
    peer,
    runSession,
    requestAudit,
    publish,
    isFork,
    subscribe(f: (e: Event) => void) {
      listeners.add(f);
      return () => listeners.delete(f);
    },
    isRunning: () => running,
  };
}

export function voteText(e: Event, plans: Map<string, Plan>): string {
  if (e.kind !== "vote") return "";
  const title = (id: string) => plans.get(id)?.title ?? id;
  if (e.phase === "A") return "Can everyone do it: " + e.ids.map((id, i) => `${title(id)} ${e.everyone![i] ? "yes" : "not everyone"}`).join("; ");
  if (e.phase === "B") return "Combined liking: " + e.ids.map((id, i) => `${title(id)} ${e.scores![i]}`).join("; ");
  return `Final yes on ${title(e.ids[0])}: ${e.everyone![0] ? "everyone agreed" : "not everyone"}`;
}

export type Agent = ReturnType<typeof createAgent>;
