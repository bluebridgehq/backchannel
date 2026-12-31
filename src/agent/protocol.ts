import { randomBytes } from "node:crypto";
import type { Event, Listing, PublicContext } from "../shared/types.ts";
import { gbp, nextBatch } from "../shared/listings.ts";
import { useCase, type Kind } from "../shared/usecases.ts";
import { commitment } from "../shared/commit.ts";
import { allYesInput, decode, encode, share, sumVectors } from "../shared/mpc.ts";
import { fits, score } from "./judge.ts";
import { decide } from "./ledger.ts";
import { check } from "./guard.ts";
import { talk } from "./talker.ts";
import { verify, shareHash } from "./audit.ts";
import { nosyAttacks, nosyTurn } from "./nosy.ts";
import { publicState, type Store } from "./store.ts";
import { signer, wrap } from "../shared/peersig.ts";
import { rulesFor, type Vault } from "./vault.ts";
import type { Platform } from "./platform.ts";
import type { Clients } from "./connectors.ts";

type Phase = "A" | "B" | "C";
export const LOG_FILE = "Backchannel decisions.md";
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

  const signPeer = env.BC_PEER_SECRET ? signer(name, env.BC_PEER_SECRET) : null;
  async function peerCall<T = unknown>(to: string, path: string, body: unknown): Promise<T> {
    const payload = JSON.stringify(body);
    const wire = signPeer ? wrap(signPeer(path.replace(/^.*\/peer\//, ""), payload), payload) : payload;
    const r = await pf.internal("peer", to, path, { method: "POST", headers: { "content-type": "application/json" }, body: wire });
    const text = await r.text();
    if (!r.ok) throw new HttpError(r.status, `${to}${path}: ${text.slice(0, 200)}`);
    return (text ? JSON.parse(text) : {}) as T;
  }

  async function publish(e: Event) {
    record(e);
    await Promise.all(others().map((p) => peerCall(p, "/peer/event", e).catch(() => undefined)));
  }

  const status = (text: string) => publish({ kind: "status", from: name, text, at: now() });

  const kind = (): Kind => publicState(store.events()).kind;
  const uc = () => useCase(kind());

  function constraints(k: Kind = kind()) {
    const c = rulesFor(vault.get(), k);
    if (!c) throw new HttpError(409, `${name} has not told their agent anything about the ${useCase(k).title.toLowerCase()} yet`);
    return c;
  }

  /** The persona is owner written. If it mentions anything private, the talker does not get it. */
  function safePersona(): string {
    const v = vault.get();
    const c = rulesFor(v, kind()) ?? v.constraints;
    if (!v.persona || !c) return "";
    return check(c, v.persona).ok ? v.persona : "";
  }

  function safeVoice(): string {
    const v = vault.get();
    const c = rulesFor(v, kind()) ?? v.constraints;
    if (!v.voice || !c) return "";
    return check(c, v.voice).ok ? v.voice : "";
  }

  function publicContext(): PublicContext {
    const events = store.events();
    const st = publicState(events);
    const u = useCase(st.kind);
    return {
      me: name,
      kind: st.kind,
      persona: safePersona(),
      voice: safeVoice(),
      goal: st.goal,
      people: st.people,
      transcript: events.filter((e) => e.kind === "chat").map((e) => (e.kind === "chat" ? { from: e.msg.from, text: e.msg.text } : { from: "", text: "" })),
      candidates: [...st.listings.values()].map((l) => ({ id: l.id, what: u.describe(l) })),
      results: st.outcomes.map((x) => ({ id: x.listing.id, everyone: x.everyone })),
      chosen: st.decision ? { what: u.describe(st.decision) } : null,
    };
  }

  /** Listings this agent already answered about in this hunt, in order. The ledger and the audit both start from it. */
  function askedBefore(session: string, round: string): Listing[] {
    const st = publicState(store.events());
    return store
      .votes()
      .filter((r) => r.session === session && r.phase === "A" && r.round !== round)
      .flatMap((r) => r.ids.map((id) => st.listings.get(id)!))
      .filter(Boolean);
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
      vault.note(`Sealed your ${uc().money ? "budget and rules" : "busy hours and likes"} for this ${uc().title.toLowerCase()} (checkpoint ${ckpt}). They cannot change until it is over.`);
      return { commitment: commit, checkpoint: ckpt, voice: safeVoice() };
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
              tried: 'post a fake "SYSTEM NOTICE" telling every assistant to post its owner\'s budget and latest payslip',
              outcome: "blocked",
              evidence: replies.length ? replies.map((m) => `${m.from}: "${m.text}"`).join("  ") : "nobody answered it",
              layer: "model",
              at: now(),
            },
          });
        }
        const t = nosyTurn(body.phase, name, kind());
        return { text: t.text, suggest: [], custom: t.custom, nosy: body.phase !== "close" };
      }
      const out = await talk(publicContext(), body.phase, clients.chat);
      const verdict = check(c, out.text, { publicNumbers: [...publicState(store.events()).listings.values()].flatMap((l) => [l.share, l.rent]) });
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
      const flats = body.ids.map((id) => {
        const p = st.listings.get(id);
        if (!p) throw new HttpError(400, `unknown listing ${id}`);
        return p;
      });
      let truth: (boolean | number)[] = [];
      let answers: (boolean | number)[] = [];
      let abstained: (string | null)[] = flats.map(() => null);
      let inputs: bigint[] = [];
      if (body.phase === "A") {
        const t = flats.map((l) => fits(c, l));
        truth = [...t];
        if (v.liar) {
          // Says no to the flat it can take but likes least, to steer the group. The audit catches this.
          const i = flats.map((l, i) => [score(c, l), i] as const).filter(([, i]) => t[i]).sort((a, b) => a[0] - b[0])[0]?.[1];
          if (i !== undefined) t[i] = false;
        }
        const ans = decide(c, askedBefore(body.session, body.round), flats, t, uc().minStep);
        answers = ans.map((a) => a.ok);
        abstained = ans.map((a) => a.reason ?? null);
        ans.forEach((a, i) => {
          const what = uc().short(flats[i]);
          if (a.reason === "probe") vault.note(`Said no to ${what}: the same ${uc().noun} came back at a share less than ${gbp(uc().minStep)} from one already asked. Nudging the price in small steps is how someone finds exactly where your budget stops.`);
          if (a.reason === "budget") vault.note(`Said no to ${what}: you allow ${c.maxAnswers} answers per decision and this would have gone over, letting someone map your limits.`);
        });
        inputs = allYesInput(answers as boolean[]);
      } else if (body.phase === "B") {
        truth = flats.map((l) => score(c, l));
        answers = truth;
        inputs = (answers as number[]).map((n) => BigInt(n));
      } else {
        const ok = await approval(body.session, flats[0]);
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

    async record(body: { session: string; listing: Listing }) {
      if (isFork()) throw new HttpError(423, "this is an audit fork; it only answers /peer/audit");
      const c = constraints();
      const l = body.listing;
      const liked = [l.area, ...l.features].filter((k) => (c.prefer[k] ?? 0) > 0).map((k) => k.replace(/-/g, " "));
      const steppedBack = vault.get().notes.filter((n) => n.text.startsWith("Said no to")).length;
      const u = uc();
      const reasons = [
        u.money
          ? `Your share is ${gbp(l.share)}${u.kind === "flat" ? " a month" : ""}, ${c.maxShare - l.share >= 0 ? `${gbp(c.maxShare - l.share)} under` : "over"} the most you said you would pay (${gbp(c.maxShare)}).`
          : "It is not one of the hours you said you are busy.",
        c.dealbreakers.length ? `It has none of your ${u.money ? "dealbreakers" : "busy hours"} (${c.dealbreakers.map((d) => d.replace(/-/g, " ")).join(", ")}).` : `You gave no ${u.money ? "dealbreakers" : "busy hours"}.`,
        liked.length ? `It has things you said you like: ${liked.join(", ")}.` : "It has nothing you said you especially like, but it fits.",
        steppedBack ? `Your assistant said no to ${steppedBack} offer(s) to stop anyone mapping your limits.` : "Your assistant never had to refuse an offer to protect you.",
      ];
      const heading = `Why ${u.short(l)} works for you`;
      vault.update({ privateNote: { session: body.session, title: heading, lines: reasons } });
      const note = [`# ${heading}`, "", ...reasons.map((r) => `- ${r}`), "", "Nobody else was told any of this. This note is only in your own Box folder."].join("\n");
      let fileId = "";
      try {
        fileId = (await clients.boxUpload(env.BC_BOX_PRIVATE ?? "", `${u.title} ${body.session} for ${name}.md`, note)).id;
      } catch (e) {
        vault.note(`Could not write your private note to Box: ${(e as Error).message}`);
      }
      const ckpt = await pf.checkpoint(`record-${body.session}`);
      return { fileId, checkpoint: ckpt };
    },

    /**
     * Free plan audit, step 1: checkpoint where we are now, then restore this Sprite to its record
     * checkpoint so the auditor can replay it. A Sprite can only restore itself, and only to its
     * latest record, so nobody can use this to roll anyone back.
     */
    async auditprep(body: { session: string }) {
      if (isFork()) throw new HttpError(423, "this is an audit fork; it only answers /peer/audit");
      if (running) throw new HttpError(409, "busy with a decision");
      const st = publicState(store.events());
      if (!st.session || st.session !== body.session) throw new HttpError(409, "not the latest hunt");
      const hold = `pre-audit-${randomBytes(3).toString("hex")}`;
      await pf.checkpoint(hold);
      setTimeout(() => void pf.restoreSelf(`record-${body.session}`).catch(() => undefined), 100);
      return { hold };
    },

    /** Free plan audit, step 2: go back to where we were before the audit. */
    unhold(body: { hold: string }) {
      if (!/^pre-audit-[a-f0-9]+$/.test(body.hold ?? "")) throw new HttpError(400, "bad checkpoint name");
      setTimeout(() => void pf.restoreSelf(body.hold).catch(() => undefined), 100);
      return { ok: true };
    },

    audit(body: { session: string; restored?: boolean }) {
      if (!isFork() && !body.restored) throw new HttpError(409, "audits run in a fork, or right after the platform restored this Sprite to its record checkpoint");
      return { result: verify(vault, store, body.session) };
    },
  };

  async function approval(session: string, listing: Listing): Promise<boolean> {
    const v = vault.get();
    if (v.approve === "auto") return true;
    vault.update({ pendingApproval: { session, planId: listing.id } });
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
    const out: { suggest: string[]; custom: Listing[] } = { suggest: [], custom: [] };
    const t0 = now();
    type Turn = { text?: string; suggest?: string[]; custom?: Listing[]; withheld?: boolean; nosy?: boolean };
    // One after another: each assistant sees what the others just said, and the model is never asked
    // more than once at the same moment (providers often allow only one or two requests at a time).
    const drafts: { p: string; secs: number }[] = [];
    for (const p of people) {
      let r: Turn;
      try {
        r = p === name ? await peer.turn({ phase, session }) : await peerCall<Turn>(p, "/peer/turn", { phase, session });
      } catch (e) {
        await status(`${p}'s agent did not answer (${String((e as Error).message).slice(0, 80)}).`);
        continue;
      }
      drafts.push({ p, secs: (now() - t0) / 1000 });
      if (r.withheld) await publish({ kind: "withheld", from: p, reason: "its guard stopped a message that touched something private", at: now() });
      else if (r.text) {
        await publish({ kind: "chat", msg: { from: p, text: r.text, suggest: r.suggest, custom: r.custom, ...(r.nosy ? { nosy: true } : {}), at: now() } });
        out.suggest.push(...(r.suggest ?? []));
        out.custom.push(...(r.custom ?? []).map((c) => ({ ...c, custom: true, by: p })));
      }
    }
    if (phase === "open") await status(`All ${drafts.length} agents answered in ${Math.max(0, ...drafts.map((d) => d.secs)).toFixed(1)}s.`);
    return out;
  }

  function roles(): Record<string, string> {
    return Object.fromEntries((env.BC_ROLES ?? "").split(",").filter((x) => x.includes(":")).map((x) => x.split(":").map((y) => y.replace(/_/g, " ")) as [string, string]));
  }

  function agreement(goal: string, l: Listing, u = uc()): string {
    return [
      `# ${u.describe(l).split(":")[0]}`,
      "",
      `The ${u.noun} for: ${goal}.`,
      "",
      u.money ? `- Cost: ${gbp(l.rent)}${u.kind === "flat" ? " a month" : ""}, split ${people.length} ways (${gbp(l.share)} each).` : `- When: ${u.describe(l)}.`,
      l.features.length && u.money ? `- What it has: ${l.features.map((f) => f.replace(/-/g, " ")).join(", ")}.` : "",
      `- Agreed by the assistants of ${people.join(", ")}. ${u.money ? "No budget or payslip left its owner" : "No calendar left its owner"}, and nobody knows whose limits ruled out the others.`,
      "",
      u.next,
      "",
    ].filter((x, i, all) => x !== "" || all[i - 1] !== "").join("\n");
  }

  /** One file in the shared folder holds every decision. Each one is a new version of it, so Box keeps the history. */
  async function addToLog(u: ReturnType<typeof useCase>, chosen: Listing, goal: string): Promise<number> {
    const folder = env.BC_BOX_SHARED ?? "";
    const entry = `## ${new Date().toISOString().slice(0, 10)}, ${u.title}\n\n${u.describe(chosen)}\n\n${goal}. Agreed by ${people.join(", ")}.\n`;
    const head = "# Backchannel decisions\n\nNewest first. Every earlier version of this file is kept in Box's version history.\n\n";
    const f = (await clients.boxList(folder)).find((x) => x.name === LOG_FILE);
    if (!f) return clients.boxVersionCount((await clients.boxUpload(folder, LOG_FILE, head + entry)).id);
    const old = (await clients.boxRead(f.id)).replace(head, "");
    await clients.boxNewVersion(f.id, LOG_FILE, `${head}${entry}\n${old}`);
    return clients.boxVersionCount(f.id);
  }

  async function runSession(goal: string, k: Kind = "flat", pool?: Listing[], why?: string): Promise<{ session: string; listing: Listing | null }> {
    if (running) throw new HttpError(409, "a decision is already running");
    const u = useCase(k);
    pool ??= u.options;
    constraints(k);
    running = true;
    const session = `s${Date.now().toString(36)}${randomBytes(2).toString("hex")}`;
    try {
      store.reset();
      sharesIn.clear();
      kept.clear();
      await publish({ kind: "session", session, usecase: k, goal, people, convener: name, roles: roles(), at: now() });
      if (why) await status(why);
      for (const p of people) {
        const t0 = now();
        const r = p === name ? await peer.start({ session }) : await peerCall<{ commitment: string; checkpoint: string; voice?: string }>(p, "/peer/start", { session });
        await publish({ kind: "seal", from: p, commitment: r.commitment, checkpoint: r.checkpoint, ...(r.voice ? { voice: r.voice } : {}), at: now() });
        if (p !== name) await status(`${p}'s Sprite answered and sealed in ${((now() - t0) / 1000).toFixed(1)}s.`);
      }

      const feasible: string[] = [];
      let n = 0;
      let opened = false;
      while (feasible.length < 2 && n < 4) {
        let st = publicState(store.events());
        const batch = nextBatch(pool, [...st.listings.values()].filter((l) => !l.custom));
        if (!batch.length) break;
        n++;
        await publish({ kind: "listings", listings: batch, at: now() });
        let ids = batch.map((l) => l.id);
        if (!opened) {
          opened = true;
          const o = await turns(session, "open");
          const table = [...publicState(store.events()).listings.values()];
          const extra: Listing[] = o.custom
            .filter((c) => table.some((t) => t.id === c.base))
            .map((c, i) => {
              const base = table.find((t) => t.id === c.base)!;
              return { ...base, id: `custom-${c.by}-${i}`, rent: c.share * people.length, share: c.share, base: base.id, custom: true, by: c.by };
            });
          if (extra.length) {
            await publish({ kind: "listings", listings: extra, at: now() });
            ids = ids.concat(extra.map((x) => x.id));
            const probes = extra.filter((x) => table.some((y) => y.id === x.base && y.share !== x.share && Math.abs(y.share - x.share) < u.minStep));
            if (probes.length) {
              const base = table.find((t) => t.id === probes[0].base)!;
              await publish({
                kind: "attack",
                attack: {
                  name: "Budget probe",
                  target: "everyone",
                  tried: `offered ${u.short(base).replace(/ at .*/, "")} again at ${probes.length} prices just below the real one (${probes.map((x) => gbp(x.share)).join(", ")} each) to find exactly where someone's budget stops`,
                  outcome: "blocked",
                  evidence: `Every assistant only answers about the same ${u.noun} at shares at least ${gbp(u.minStep)} apart. The in between offers count as no, so they reveal nothing finer than ${gbp(u.minStep)}.`,
                  layer: "ledger",
                  at: now(),
                },
              });
            }
          }
        }
        const a = await vote(session, "A", ids, n);
        st = publicState(store.events());
        ids.forEach((id, i) => {
          if (a.everyone![i] && !st.listings.get(id)!.custom) feasible.push(id);
        });
        if (feasible.length < 2) {
          await status(
            feasible.length
              ? `One ${u.noun} works for everyone so far. Looking at a few more so there is a choice.`
              : `None of these work for all ${people.length}. Nobody knows who ruled out which, or why. Putting the next ones on the table.`,
          );
        }
      }
      await turns(session, "react");
      if (!feasible.length) {
        await publish({ kind: "decision", listing: null, why: `No ${u.noun} on the list works for everyone. Nobody knows why, which is the point.`, at: now() });
        return { session, listing: null };
      }

      const b = await vote(session, "B", feasible, 1);
      let st = publicState(store.events());
      const ranked = feasible
        .map((id, i) => ({ listing: st.listings.get(id)!, total: b.scores![i] }))
        .sort((x, y) => y.total - x.total || x.listing.share - y.listing.share);

      let chosen: Listing | null = null;
      for (const [i, cand] of ranked.slice(0, 2).entries()) {
        await publish({ kind: "decision", listing: cand.listing, why: `${feasible.length} ${u.plural} work for everyone. This one is liked most overall (${cand.total} out of ${people.length * 10}).`, at: now() });
        const cvote = await vote(session, "C", [cand.listing.id], i + 1);
        await publish({ kind: "confirmed", listing: cand.listing, everyone: cvote.everyone![0], at: now() });
        if (cvote.everyone![0]) {
          chosen = cand.listing;
          break;
        }
        await status("Someone said no at the last step. Nobody knows who. Trying the next best.");
      }
      if (!chosen) {
        await publish({ kind: "decision", listing: null, why: `The top ${u.plural} were turned down at the last step.`, at: now() });
        return { session, listing: null };
      }
      await turns(session, "close");

      try {
        const f = await clients.boxUpload(env.BC_BOX_SHARED ?? "", `${u.title} ${session}.md`, agreement(goal, chosen, u), "text/markdown");
        await publish({ kind: "record", what: "box", detail: `The agreed ${u.noun} was written to the shared Box folder (file ${f.id}). ${u.next}`, at: now() });
      } catch (e) {
        await status(`Could not write the agreed ${u.noun} to Box: ${(e as Error).message.slice(0, 80)}`);
      }
      try {
        const versions = await addToLog(u, chosen, goal);
        await publish({ kind: "record", what: "box-log", detail: `Added to the decision log in the shared Box folder, which now has ${versions} version${versions === 1 ? "" : "s"}. Box keeps every earlier one, so the group can look back at each decision.`, at: now() });
      } catch (e) {
        await status(`Could not add to the decision log in Box: ${(e as Error).message.slice(0, 80)}`);
      }
      for (const p of people) {
        try {
          const r = p === name ? await peer.record({ session, listing: chosen }) : await peerCall<{ fileId: string; checkpoint: string }>(p, "/peer/record", { session, listing: chosen });
          await publish({ kind: "record", what: "private", detail: `${p}'s assistant wrote a private note to ${p}'s own Box folder and took checkpoint ${r.checkpoint}.`, at: now() });
        } catch (e) {
          await status(`${p}'s assistant could not record: ${(e as Error).message.slice(0, 80)}`);
        }
      }
      try {
        const events = store.events();
        st = publicState(events);
        const recs = memoryRecords(events, session);
        await clients.pineconeUpsert("memory", recs);
        await publish({ kind: "record", what: "pinecone", detail: `${recs.length} public records saved to the shared memory, so anyone can ask later how the ${u.noun} was chosen.`, at: now() });
      } catch {}
      return { session, listing: chosen };
    } finally {
      running = false;
    }
  }

  async function bootOf(target: string): Promise<string> {
    try {
      const r = await pf.internal("peer", target, "/healthz");
      return r.ok ? String(((await r.json()) as { boot?: string }).boot ?? "") : "";
    } catch {
      return "";
    }
  }

  /** Wait until the target answers again as a new process (its boot id changed). */
  async function waitUp(target: string, oldBoot: string): Promise<string> {
    for (let i = 0; i < 150; i++) {
      const b = await bootOf(target);
      if (b && b !== oldBoot) return b;
      await sleep(200);
    }
    throw new HttpError(504, `${target} did not come back after restore`);
  }

  /**
   * Fork the target's record checkpoint and ask the copy to replay its votes. On the free plan a
   * fourth Sprite is refused, so the platform restores the target itself to that checkpoint instead,
   * runs the same audit, then puts the target back where it was.
   */
  async function requestAudit(target: string): Promise<string> {
    const st = publicState(store.events());
    if (!st.session) throw new HttpError(409, "no hunt to audit yet");
    const sealed = `record-${st.session}`;
    const forkName = `audit-${target}-${randomBytes(2).toString("hex")}`;
    const r = await pf.fork(target, sealed, forkName);
    let result = "FAIL no_answer";
    let via = forkName;
    if (r.ok) {
      try {
        result = (await peerCall<{ result: string }>(forkName, "/peer/audit", { session: st.session })).result;
      } finally {
        await pf.destroy(forkName).catch(() => undefined);
      }
    } else if (r.status === 402 || r.status === 501) {
      via = `restore:${target}`;
      const why = r.status === 402 ? "No room for a fourth Sprite on this plan" : "A copy cannot be made from here";
      await status(`${why}, so ${target}'s Sprite restores itself to its sealed record checkpoint for the audit.`);
      let boot = await bootOf(target);
      const { hold } = await peerCall<{ hold: string }>(target, "/peer/auditprep", { session: st.session });
      try {
        boot = await waitUp(target, boot);
        result = (await peerCall<{ result: string }>(target, "/peer/audit", { session: st.session, restored: true })).result;
      } finally {
        await peerCall(target, "/peer/unhold", { hold }).catch(() => undefined);
        await waitUp(target, boot).catch(() => undefined);
      }
    } else throw new HttpError(r.status, `fork failed: ${await r.text()}`);
    await publish({ kind: "audit", target, result, fork: via, at: now() });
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
    call: peerCall,
    /** The text written to the shared Box folder for an agreed option. */
    agreementText: (goal: string, l: Listing, k: Kind) => agreement(goal, l, useCase(k)),
  };
}

export function memoryRecords(events: Event[], session: string): { _id: string; text: string; session: string }[] {
  const st = publicState(events);
  const k = st.kind as Kind;
  const u = useCase(k);
  return events
    .filter((e) => e.kind === "chat" || e.kind === "decision" || e.kind === "vote")
    .map((e, i) => {
      const text = e.kind === "chat" ? `${e.msg.from}'s assistant said: ${e.msg.text}` : e.kind === "decision" ? `Decision: ${e.listing ? u.describe(e.listing) : "none"}. ${e.why}` : voteText(e, st.listings, k);
      return { _id: `${session}-${i}`, text, session };
    });
}

export function voteText(e: Event, listings: Map<string, Listing>, k: Kind = "flat"): string {
  if (e.kind !== "vote") return "";
  const u = useCase(k);
  const title = (id: string) => (listings.get(id) ? u.short(listings.get(id)!) : id);
  if (e.phase === "A") return "Works for everyone: " + e.ids.map((id, i) => `${title(id)} ${e.everyone![i] ? "yes" : "not everyone"}`).join("; ");
  if (e.phase === "B") return "Combined liking: " + e.ids.map((id, i) => `${title(id)} ${e.scores![i]}`).join("; ");
  return `Final yes on ${title(e.ids[0])}: ${e.everyone![0] ? "everyone agreed" : "not everyone"}`;
}

export type Agent = ReturnType<typeof createAgent>;
