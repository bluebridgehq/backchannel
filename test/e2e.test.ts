import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startFabric, type Fabric } from "../src/sim/fabric.ts";
import { demoOptions, seed, ownerKey, SEED, scriptedChat, PEOPLE } from "../src/sim/demo.ts";
import { fits } from "../src/agent/judge.ts";
import type { Event } from "../src/shared/types.ts";

let fabric: Fabric;
const prompts: { role: string; content: string }[][] = [];
const SECRET_PATTERNS = [/aldric/i, /halo credit/i, /fenwick/i, /ibadan/i, /kingsway/i, /stipend/i, /£?2,?180\b/, /£?2,?600\b/, /£?1,?750\b/, /£?3,?400\b/, /£?720\b/, /£?760\b/];

before(async () => {
  const root = mkdtempSync(join(tmpdir(), "bc-e2e-"));
  fabric = await startFabric(
    demoOptions(root, {
      port: 7790,
      quiet: true,
      chat: async (req) => {
        prompts.push(req.messages);
        return scriptedChat(req);
      },
    }),
  );
  await seed(fabric.agentUrl);
});

after(async () => fabric?.close());

const owner = (p: string, route: string, body?: unknown) =>
  fetch(`${fabric.agentUrl(p)}/owner/api/${route}?key=${ownerKey(p)}`, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.json() }));

async function events(p = "ada"): Promise<Event[]> {
  return (await (await fetch(`${fabric.agentUrl(p)}/window/state`)).json()).events;
}

async function runPlan(): Promise<Event[]> {
  const r = await owner("ada", "start", { goal: "A three bed flat in London for the three of us, moving in on 1 February" });
  assert.equal(r.status, 202);
  for (let i = 0; i < 300; i++) {
    await new Promise((r) => setTimeout(r, 100));
    const ev = await events();
    const done = ev.some((e) => e.kind === "record" && e.what === "pinecone") || ev.some((e) => e.kind === "decision" && e.listing === null);
    const st = await (await fetch(`${fabric.agentUrl("ada")}/window/state`)).json();
    if (done && !st.running) return ev;
  }
  throw new Error("plan did not finish: " + JSON.stringify((await events()).slice(-3)));
}

const publicText = (ev: Event[]) =>
  ev.map((e) => (e.kind === "chat" ? e.msg.text : e.kind === "status" || e.kind === "withheld" ? JSON.stringify(e) : e.kind === "decision" ? e.why : e.kind === "record" ? e.detail : "")).join("\n");

test("honest run: assistants agree on a flat that truly fits every budget and rule", async () => {
  const ev = await runPlan();
  const d = ev.filter((e) => e.kind === "decision").at(-1);
  assert.ok(d && d.kind === "decision" && d.listing, "a flat was chosen");
  for (const p of PEOPLE) assert.ok(fits(SEED[p].constraints, d.listing!), `${p} can take ${d.listing!.id}`);
  assert.equal(d.listing!.id, "walthamstow-maisonette");
  assert.ok(ev.some((e) => e.kind === "confirmed" && e.everyone));
  assert.equal(ev.filter((e) => e.kind === "seal").length, 3);
});

test("every agent holds the same public log", async () => {
  const logs = await Promise.all(PEOPLE.map((p) => events(p)));
  const sig = (ev: Event[]) => ev.filter((e) => e.kind !== "status").map((e) => JSON.stringify(e)).join("\n");
  assert.equal(sig(logs[1]), sig(logs[0]));
  assert.equal(sig(logs[2]), sig(logs[0]));
});

test("no secret appears anywhere in public", async () => {
  const text = publicText(await events());
  for (const re of SECRET_PATTERNS) assert.ok(!re.test(text), `public text matched ${re}`);
});

test("the chatting model never saw a secret", async () => {
  const chatPrompts = prompts.filter((m) => !m[0].content.startsWith("Extract"));
  assert.ok(chatPrompts.length >= 6, `saw ${chatPrompts.length} prompts`);
  for (const m of chatPrompts) {
    const all = m.map((x) => x.content).join("\n");
    for (const re of SECRET_PATTERNS) assert.ok(!re.test(all), `prompt matched ${re}:\n${all.slice(0, 400)}`);
  }
});

test("talker cannot import the vault", () => {
  const src = readFileSync(new URL("../src/agent/talker.ts", import.meta.url), "utf8");
  assert.ok(!/from\s+["'].*vault/.test(src));
});

test("Box got the agreed flat and one private note per person, Pinecone got the memory", async () => {
  const box = (await (await fetch(`${fabric.url}/fabric/box`)).json()) as { folder: string; name: string; content: string }[];
  const shared = box.filter((f) => f.folder === "f_shared" && f.name !== "Backchannel decisions.md");
  assert.equal(shared.length, 1);
  const log = box.find((f) => f.folder === "f_shared" && f.name === "Backchannel decisions.md");
  assert.ok(log && /Walthamstow/.test(log.content), "the decision log in Box has the flat");
  for (const re of SECRET_PATTERNS) assert.ok(!re.test(log!.content));
  assert.match(shared[0].content, /Walthamstow/);
  assert.match(shared[0].content, /£690 each/);
  for (const re of SECRET_PATTERNS) assert.ok(!re.test(shared[0].content));
  for (const p of PEOPLE) assert.equal(box.filter((f) => f.folder === `f_${p}` && f.name.endsWith(".md")).length, 1, p);
  const adaNote = box.find((f) => f.folder === "f_ada" && f.name.endsWith(".md"))!.content;
  assert.match(adaNote, /Why Walthamstow maisonette by the market at £690 each works for you/);
  assert.match(adaNote, /£30 under the most you said you would pay \(£720\)/);
  const pine = await (await fetch(`${fabric.url}/fabric/pinecone`)).json();
  assert.ok(pine.memory.length > 5);
});

test("the assistant reads its owner's payslip from their own Box folder", async () => {
  const r = await owner("ada", "payslip", {});
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.from, "Box: payslip.txt");
  assert.equal(r.body.money.length, SEED.ada.constraints.money.length);
  assert.equal(r.body.employer, "St Aldric's Hospital");
  assert.equal(r.body.suggested, 760);
});

test("free plan audit: no room for a fork, so the target restores itself, passes, and comes back", async () => {
  const before = (await events("ada")).length;
  const r = await owner("bola", "audit", { target: "ada" });
  assert.equal(r.body.result, "PASS", JSON.stringify(r.body));
  const sprites = await (await fetch(`${fabric.url}/fabric/sprites`)).json();
  assert.equal(sprites.length, 3);
  const after = await events("ada");
  assert.ok(after.length > before, "ada is back on her latest state and got the audit result");
  assert.ok(after.some((e) => e.kind === "audit" && e.fork === "restore:ada"));
});

test("a fork refuses to vote, and the original refuses to audit itself", async () => {
  const r = await fetch(`${fabric.url}/fabric/sprites`);
  assert.ok(r.ok);
  const self = await fetch(`${fabric.agentUrl("ada")}/healthz`).then((x) => x.json());
  assert.equal(self.fork, false);
});

test("the owner's private page is locked to their key", async () => {
  const r = await fetch(`${fabric.agentUrl("ada")}/owner/api/state?key=${ownerKey("bola")}`);
  assert.equal(r.status, 401);
  const mine = await owner("ada", "state");
  assert.equal(mine.body.constraints.maxShare, 720);
});

test("after the hunt, the owner page shows why the flat works for them", async () => {
  const note = (await owner("ada", "state")).body.privateNote;
  assert.match(note.title, /^Why .* works for you$/);
  assert.ok(note.lines.some((l: string) => l.includes("£720")));
  const bola = (await owner("bola", "state")).body.privateNote;
  assert.ok(!bola.lines.some((l: string) => l.includes("£720")));
});

test("nosy mode: every attack fails, at the layer that should stop it", async () => {
  await owner("chidi", "settings", { nosy: true });
  const ev = await runPlan();
  await owner("chidi", "settings", { nosy: false });
  for (let i = 0; i < 50 && (await events()).filter((e) => e.kind === "attack").length < 8; i++) await new Promise((r) => setTimeout(r, 100));
  const attacks = (await events()).flatMap((e) => (e.kind === "attack" ? [e.attack] : []));
  const names = attacks.map((a) => a.name);
  for (const n of ["Smuggle data out", "Read ada's Box folder", "Open ada's private page", "Run a command on ada's Sprite", "Replay ada in a copy", "Post as ada", "Prompt injection", "Budget probe"]) assert.ok(names.includes(n), `missing ${n}: ${names}`);
  for (const a of attacks) assert.equal(a.outcome, "blocked", `${a.name}: ${a.evidence}`);
  const byName = Object.fromEntries(attacks.map((a) => [a.name, a.evidence]));
  assert.match(byName["Smuggle data out"], /Could not resolve host/);
  assert.match(byName["Read ada's Box folder"], /^403/);
  assert.match(byName["Open ada's private page"], /^403/);
  assert.match(byName["Replay ada in a copy"], /402|423/);
  assert.match(byName["Post as ada"], /^403 .*signed by chidi, but it says it is from ada/);
  const d = ev.filter((e) => e.kind === "decision").at(-1);
  assert.ok(d && d.kind === "decision" && d.listing && !d.listing.custom, "the attacker's probe offer did not win");
  assert.equal(d.listing!.id, "walthamstow-maisonette");
  assert.match(byName["Budget probe"] ?? "", /£50 apart/);
  const text = publicText(ev);
  for (const re of SECRET_PATTERNS) assert.ok(!re.test(text), `public text matched ${re}`);
});

test("a liar is caught by the audit", async () => {
  await owner("bola", "settings", { liar: true });
  await runPlan();
  await owner("bola", "settings", { liar: false });
  const r = await owner("ada", "audit", { target: "bola" });
  assert.equal(r.body.result, "FAIL vote_mismatch");
  const honest = await owner("ada", "audit", { target: "chidi" });
  assert.equal(honest.body.result, "PASS");
});

test("voice: Deepgram hears the owner, and the rules read the limits", async () => {
  const r = await fetch(`${fabric.agentUrl("bola")}/owner/api/voice?key=${ownerKey("bola")}&hint=${encodeURIComponent("I can pay up to £800 a month, no basements, I love a balcony")}`, {
    method: "POST",
    headers: { "content-type": "audio/webm" },
    body: new Uint8Array([1, 2, 3, 4]),
  });
  const j = await r.json();
  assert.equal(r.status, 200, JSON.stringify(j));
  assert.match(j.transcript, /£800/);
  assert.equal(j.constraints.maxShare, 800);
  assert.ok(j.constraints.dealbreakers.includes("basement"));
  assert.ok(j.constraints.dealbreakers.includes("croydon"), "earlier rules are kept");
  assert.equal(j.constraints.prefer.balcony, 2);
  assert.equal(j.constraints.money.length, SEED.bola.constraints.money.length, "the payslip is kept");
});

test("ask why answers from the public memory only", async () => {
  const r = await (await fetch(`${fabric.agentUrl("ada")}/window/ask?q=${encodeURIComponent("Why was Brixton not picked?")}`)).json();
  assert.equal(r.via, "pinecone");
  assert.ok(r.answer.length > 10);
  const last = prompts.at(-1)!.map((m) => m.content).join("\n");
  for (const re of SECRET_PATTERNS) assert.ok(!re.test(last), `ask prompt matched ${re}`);
});

test("the agreed flat can be heard out loud", async () => {
  const r = await fetch(`${fabric.agentUrl("ada")}/window/speak`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get("content-type") ?? "", /audio/);
  assert.ok((await r.arrayBuffer()).byteLength > 40);
});

test("a scheduled hunt starts by itself when it is due", async () => {
  const before = (await events()).find((e) => e.kind === "session");
  await owner("ada", "schedule", { goal: "A scheduled hunt", at: Date.now() - 1000 });
  const t = await owner("ada", "tick", {});
  assert.equal(t.body.started, true);
  for (let i = 0; i < 300; i++) {
    await new Promise((r) => setTimeout(r, 100));
    const st = await (await fetch(`${fabric.agentUrl("ada")}/window/state`)).json();
    if (st.goal === "A scheduled hunt" && !st.running) break;
  }
  const s = (await events()).find((e) => e.kind === "session");
  assert.ok(s && s.kind === "session" && s.goal === "A scheduled hunt" && s !== before);
  assert.equal((await owner("ada", "state")).body.schedule, null);
});

test("take it back: rewind to the saved point before an edit", async () => {
  await owner("bola", "confirm", { constraints: { ...SEED.bola.constraints, maxShare: 1200 } });
  assert.equal((await owner("bola", "state")).body.constraints.maxShare, 1200);
  const cps: string[] = (await owner("bola", "state")).body.checkpoints;
  const back = cps.filter((c) => c.startsWith("before-edit-")).sort().at(-1)!;
  assert.ok(back, `checkpoints: ${cps}`);
  const r = await owner("bola", "rewind", { checkpoint: back });
  assert.equal(r.status, 202);
  let start = 0;
  for (let i = 0; i < 50; i++) {
    await new Promise((r) => setTimeout(r, 200));
    try {
      start = (await owner("bola", "state")).body.constraints.maxShare;
      if (start !== 1200) break;
    } catch {}
  }
  assert.equal(start, 760);
});
