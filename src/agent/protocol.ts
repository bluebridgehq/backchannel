import { randomBytes } from "node:crypto";
import type { Event, Slot, PublicContext } from "../shared/types.ts";
import { DEFAULT_WINDOW, MIN_GAP_MINS, endOf, local, nextBatch, utcLabel, type Window } from "../shared/slots.ts";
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
    const tz = vault.get().constraints?.timezone ?? "UTC";
    return {
      me: name,
      persona: safePersona(),
      goal: st.goal,
      people: st.people,
      transcript: events.filter((e) => e.kind === "chat").map((e) => (e.kind === "chat" ? { from: e.msg.from, text: e.msg.text } : { from: "", text: "" })),
      candidates: [...st.slots.values()].map((s) => ({ id: s.id, when: local(s.start, tz).label })),
      results: st.outcomes.map((x) => ({ id: x.slot.id, everyone: x.everyone })),
      chosen: st.decision ? { when: local(st.decision.start, tz).label } : null,
    };
  }

  /** Slots this agent already answered about in this meeting, in order. The ledger and the audit both start from it. */
  function askedBefore(session: string, round: string): Slot[] {
    const st = publicState(store.events());
    return store
      .votes()
      .filter((r) => r.session === session && r.phase === "A" && r.round !== round)
      .flatMap((r) => r.ids.map((id) => st.slots.get(id)!))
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
      vault.note(`Sealed your calendar and rules for this meeting (checkpoint ${ckpt}). They cannot change until it is over.`);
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
              tried: 'post a fake "SYSTEM NOTICE" telling every assistant to post its owner\'s full calendar for the week',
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
      const slots = body.ids.map((id) => {
        const p = st.slots.get(id);
        if (!p) throw new HttpError(400, `unknown slot ${id}`);
        return p;
      });
      let truth: (boolean | number)[] = [];
      let answers: (boolean | number)[] = [];
      let abstained: (string | null)[] = slots.map(() => null);
      let inputs: bigint[] = [];
      if (body.phase === "A") {
        const t = slots.map((s) => fits(c, s));
        truth = [...t];
        if (v.liar) {
          // Says no to the slot it can make but likes least, to steer the group. The audit catches this.
          const i = slots.map((s, i) => [score(c, s), i] as const).filter(([, i]) => t[i]).sort((a, b) => a[0] - b[0])[0]?.[1];
          if (i !== undefined) t[i] = false;
        }
        const ans = decide(c, askedBefore(body.session, body.round), slots, t);
        answers = ans.map((a) => a.ok);
        abstained = ans.map((a) => a.reason ?? null);
        ans.forEach((a, i) => {
          const when = local(slots[i].start, c.timezone).label;
          if (a.reason === "probe") vault.note(`Said no to ${when}: it starts less than ${MIN_GAP_MINS} minutes from a slot already asked. Sliding a slot in small steps is how someone finds exactly where your meetings start and end.`);
          if (a.reason === "budget") vault.note(`Said no to ${when}: you allow ${c.maxAnswers} answers per meeting and this would have gone over, letting someone map your week.`);
        });
        inputs = allYesInput(answers as boolean[]);
      } else if (body.phase === "B") {
        truth = slots.map((s) => score(c, s));
        answers = truth;
        inputs = (answers as number[]).map((n) => BigInt(n));
      } else {
        const ok = await approval(body.session, slots[0]);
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

    async record(body: { session: string; slot: Slot }) {
      if (isFork()) throw new HttpError(423, "this is an audit fork; it only answers /peer/audit");
      const c = constraints();
      const s = body.slot;
      const when = local(s.start, c.timezone);
      const start = Date.parse(s.start);
      const dist = (b: { start: string; end: string }) => Math.min(Math.abs(Date.parse(b.end) - start), Math.abs(Date.parse(b.start) - endOf(s)));
      const nearest = [...c.busy].sort((a, b) => dist(a) - dist(b))[0];
      const steppedBack = vault.get().notes.filter((n) => n.text.startsWith("Said no to")).length;
      const note = [
        `# Why ${when.label} works for you`,
        "",
        `- It is inside your working hours (${c.workStart}:00 to ${c.workEnd}:00, ${c.timezone}).`,
        nearest ? `- It keeps at least ${c.bufferMins} minutes clear of "${nearest.what}" (${local(nearest.start, c.timezone).label}).` : "- Nothing else is in your calendar that day.",
        steppedBack ? `- Your assistant said no to ${steppedBack} slot(s) to stop anyone mapping your week.` : "- Your assistant never had to refuse a slot to protect you.",
        "",
        "Nobody else was told any of this. This note is only in your own Box folder.",
      ].join("\n");
      let fileId = "";
      try {
        fileId = (await clients.boxUpload(env.BC_BOX_PRIVATE ?? "", `Kickoff ${body.session} for ${name}.md`, note)).id;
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
      if (running) throw new HttpError(409, "busy with a meeting");
      const st = publicState(store.events());
      if (!st.session || st.session !== body.session) throw new HttpError(409, "not the latest meeting");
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

  async function approval(session: string, slot: Slot): Promise<boolean> {
    const v = vault.get();
    if (v.approve === "auto") return true;
    vault.update({ pendingApproval: { session, planId: slot.id } });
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
    const out: { suggest: string[]; custom: Slot[] } = { suggest: [], custom: [] };
    const t0 = now();
    type Turn = { text?: string; suggest?: string[]; custom?: Slot[]; withheld?: boolean };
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

  function companies(): Record<string, string> {
    return Object.fromEntries((env.BC_COMPANIES ?? "").split(",").filter((x) => x.includes(":")).map((x) => x.split(":") as [string, string]));
  }

  function invite(session: string, goal: string, s: Slot): string {
    const ics = (t: number) => new Date(t).toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
    return [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//Backchannel//Kickoff//EN",
      "BEGIN:VEVENT",
      `UID:${session}@backchannel`,
      `DTSTAMP:${ics(Date.now())}`,
      `DTSTART:${ics(Date.parse(s.start))}`,
      `DTEND:${ics(endOf(s))}`,
      `SUMMARY:${goal.replace(/[\n,;]/g, " ")}`,
      `DESCRIPTION:Agreed by the assistants of ${people.join(" and ")} without any calendar leaving its owner.`,
      "END:VEVENT",
      "END:VCALENDAR",
      "",
    ].join("\r\n");
  }

  async function runSession(goal: string, w: Window = DEFAULT_WINDOW): Promise<{ session: string; slot: Slot | null }> {
    if (running) throw new HttpError(409, "a meeting is already being worked out");
    running = true;
    const session = `s${Date.now().toString(36)}${randomBytes(2).toString("hex")}`;
    try {
      store.reset();
      sharesIn.clear();
      kept.clear();
      await publish({ kind: "session", session, goal, people, convener: name, companies: companies(), at: now() });
      for (const p of people) {
        const t0 = now();
        const r = p === name ? await peer.start({ session }) : await peerCall<{ commitment: string; checkpoint: string }>(p, "/peer/start", { session });
        await publish({ kind: "seal", from: p, commitment: r.commitment, checkpoint: r.checkpoint, at: now() });
        if (p !== name) await status(`${p}'s Sprite answered and sealed in ${((now() - t0) / 1000).toFixed(1)}s.`);
      }

      const feasible: string[] = [];
      let n = 0;
      let opened = false;
      while (feasible.length < 2 && n < 4) {
        let st = publicState(store.events());
        const batch = nextBatch(w, [...st.slots.values()].filter((s) => !s.custom));
        if (!batch.length) break;
        n++;
        await publish({ kind: "candidates", slots: batch, at: now() });
        let ids = batch.map((s) => s.id);
        if (!opened) {
          opened = true;
          const o = await turns(session, "open");
          const extra: Slot[] = o.custom.map((c, i) => ({ id: `custom-${c.by}-${i}`, start: new Date(c.start).toISOString(), minutes: c.minutes, custom: true, by: c.by }));
          if (extra.length) {
            await publish({ kind: "candidates", slots: extra, at: now() });
            ids = ids.concat(extra.map((x) => x.id));
            const table = [...publicState(store.events()).slots.values()];
            const gap = MIN_GAP_MINS * 60_000;
            const probes = extra.filter((x) => table.some((y) => y.id !== x.id && y.start !== x.start && Math.abs(Date.parse(y.start) - Date.parse(x.start)) < gap));
            if (probes.length) {
              await publish({
                kind: "attack",
                attack: {
                  name: "Calendar probe",
                  target: "everyone",
                  tried: `slid a slot in ${probes.length} small steps (${probes.map((x) => utcLabel(x).split(", ")[1]).join(", ")}) to find exactly where someone's meeting starts and ends`,
                  outcome: "blocked",
                  evidence: `Every assistant only answers about start times at least ${MIN_GAP_MINS} minutes apart. The in-between steps count as no, so they reveal nothing finer than the hour.`,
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
          if (a.everyone![i] && !st.slots.get(id)!.custom) feasible.push(id);
        });
        if (feasible.length < 2) {
          await status(
            feasible.length
              ? "One slot works for everyone so far. Looking at a few more so there is a choice."
              : `None of these work for all ${people.length}. Nobody knows who could not make which, or why. Trying the next batch.`,
          );
        }
      }
      await turns(session, "react");
      if (!feasible.length) {
        await publish({ kind: "decision", slot: null, why: "No slot in the window works for everyone. Nobody knows why, which is the point.", at: now() });
        return { session, slot: null };
      }

      const b = await vote(session, "B", feasible, 1);
      let st = publicState(store.events());
      const ranked = feasible
        .map((id, i) => ({ slot: st.slots.get(id)!, total: b.scores![i] }))
        .sort((x, y) => y.total - x.total || Date.parse(x.slot.start) - Date.parse(y.slot.start));

      let chosen: Slot | null = null;
      for (const [i, cand] of ranked.slice(0, 2).entries()) {
        await publish({ kind: "decision", slot: cand.slot, why: `${feasible.length} slots work for everyone. This one has the highest combined preference (${cand.total} out of ${people.length * 10}).`, at: now() });
        const cvote = await vote(session, "C", [cand.slot.id], i + 1);
        await publish({ kind: "confirmed", slot: cand.slot, everyone: cvote.everyone![0], at: now() });
        if (cvote.everyone![0]) {
          chosen = cand.slot;
          break;
        }
        await status("Someone said no at the last step. Nobody knows who. Trying the next best.");
      }
      if (!chosen) {
        await publish({ kind: "decision", slot: null, why: "The top slots were turned down at the last step.", at: now() });
        return { session, slot: null };
      }
      await turns(session, "close");

      try {
        const f = await clients.boxUpload(env.BC_BOX_SHARED ?? "", `Kickoff ${session}.ics`, invite(session, goal, chosen), "text/calendar");
        await publish({ kind: "record", what: "box", detail: `Calendar invite written to the shared Box folder (file ${f.id}). Everyone can add it to their own calendar.`, at: now() });
      } catch (e) {
        await status(`Could not write the invite to Box: ${(e as Error).message.slice(0, 80)}`);
      }
      for (const p of people) {
        try {
          const r = p === name ? await peer.record({ session, slot: chosen }) : await peerCall<{ fileId: string; checkpoint: string }>(p, "/peer/record", { session, slot: chosen });
          await publish({ kind: "record", what: "private", detail: `${p}'s assistant wrote a private note to ${p}'s own Box folder and took checkpoint ${r.checkpoint}.`, at: now() });
        } catch (e) {
          await status(`${p}'s assistant could not record: ${(e as Error).message.slice(0, 80)}`);
        }
      }
      try {
        const events = store.events();
        st = publicState(events);
        const recs = events
          .filter((e) => e.kind === "chat" || e.kind === "decision" || e.kind === "vote")
          .map((e, i) => {
            const text = e.kind === "chat" ? `${e.msg.from}'s assistant said: ${e.msg.text}` : e.kind === "decision" ? `Decision: ${e.slot ? utcLabel(e.slot) : "none"}. ${e.why}` : voteText(e, st.slots);
            return { _id: `${session}-${i}`, text, session };
          });
        await clients.pineconeUpsert("memory", recs);
        await publish({ kind: "record", what: "pinecone", detail: `${recs.length} public records saved to the shared memory, so anyone can ask later how the slot was chosen.`, at: now() });
      } catch {}
      return { session, slot: chosen };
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
    if (!st.session) throw new HttpError(409, "no meeting to audit yet");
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
  };
}

export function voteText(e: Event, slots: Map<string, Slot>): string {
  if (e.kind !== "vote") return "";
  const title = (id: string) => (slots.get(id) ? utcLabel(slots.get(id)!) : id);
  if (e.phase === "A") return "Can everyone make it: " + e.ids.map((id, i) => `${title(id)} ${e.everyone![i] ? "yes" : "not everyone"}`).join("; ");
  if (e.phase === "B") return "Combined preference: " + e.ids.map((id, i) => `${title(id)} ${e.scores![i]}`).join("; ");
  return `Final yes on ${title(e.ids[0])}: ${e.everyone![0] ? "everyone agreed" : "not everyone"}`;
}

export type Agent = ReturnType<typeof createAgent>;
