import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startFabric, type Fabric } from "../src/sim/fabric.ts";
import { demoOptions, seed, ownerKey, OTHER_RULES, scriptedChat, PEOPLE } from "../src/sim/demo.ts";
import { fits } from "../src/agent/judge.ts";
import { USE_CASES, type Kind } from "../src/shared/usecases.ts";
import type { Event } from "../src/shared/types.ts";

let fabric: Fabric;

before(async () => {
  fabric = await startFabric(demoOptions(mkdtempSync(join(tmpdir(), "bc-uc-")), { port: 7780, quiet: true, chat: scriptedChat }));
  await seed(fabric.agentUrl);
});

after(async () => fabric?.close());

const owner = (p: string, route: string, body?: unknown) =>
  fetch(`${fabric.agentUrl(p)}/owner/api/${route}?key=${ownerKey(p)}`, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.json() }));

async function run(kind: Kind, by = "ada"): Promise<Event[]> {
  const r = await owner(by, "start", { kind });
  assert.equal(r.status, 202, JSON.stringify(r.body));
  for (let i = 0; i < 300; i++) {
    await new Promise((r) => setTimeout(r, 100));
    const st = await (await fetch(`${fabric.agentUrl(by)}/window/state`)).json();
    const ev: Event[] = st.events;
    const done = ev.some((e) => e.kind === "record" && e.what === "pinecone") || ev.some((e) => e.kind === "decision" && e.listing === null);
    if (done && !st.running) return ev;
  }
  throw new Error(`${kind} did not finish`);
}

const chosen = (ev: Event[]) => {
  const d = ev.filter((e) => e.kind === "decision").at(-1);
  return d && d.kind === "decision" ? d.listing : null;
};

test("group gift: the present fits everyone's secret share, and nobody's budget is said", async () => {
  const ev = await run("gift", "bola");
  const session = ev.find((e) => e.kind === "session");
  assert.ok(session && session.kind === "session" && session.usecase === "gift");
  const g = chosen(ev);
  assert.ok(g, "a gift was chosen");
  for (const p of PEOPLE) assert.ok(fits(OTHER_RULES[p].gift!, g!), `${p} can chip in for ${g!.id}`);
  assert.equal(g!.id, "plant-club");
  const said = JSON.stringify(ev.filter((e) => e.kind === "chat" || e.kind === "decision" || e.kind === "record"));
  for (const secret of ["£60", "£50 a", "£90", "Ibadan", "Halo", "stipend"]) assert.ok(!said.includes(secret), `public log has ${secret}`);
  const box = ((await (await fetch(`${fabric.url}/fabric/box`)).json()) as { folder: string; name: string }[]).filter((f) => f.folder === "f_shared").map((f) => f.name);
  assert.ok(box.some((n) => n.startsWith("Group gift ")), "agreed gift saved to the shared Box folder");
});

test("meeting time: an hour nobody is busy, and no reason for a busy hour is ever said", async () => {
  const ev = await run("meeting", "chidi");
  const t = chosen(ev);
  assert.ok(t, "a time was chosen");
  for (const p of PEOPLE) assert.ok(!OTHER_RULES[p].meeting!.dealbreakers.includes(t!.area), `${p} is free at ${t!.id}`);
  assert.equal(t!.id, "thu-eve");
  const firstVote = ev.find((e) => e.kind === "vote" && e.phase === "A");
  assert.ok(firstVote && firstVote.kind === "vote" && firstVote.everyone!.every((x) => !x), "no time in the first batch works for all three");
  const said = JSON.stringify(ev).toLowerCase();
  for (const secret of ["hospital", "interview", "therapy", "counsellor", "scan"]) assert.ok(!said.includes(secret), `public log has ${secret}`);
});

test("each owner's rules for one use case do not touch the others", async () => {
  const s = await owner("ada", "state");
  assert.equal(s.status, 200);
  assert.equal(s.body.rules.flat.maxShare, 720);
  assert.equal(s.body.rules.gift.maxShare, 60);
  assert.deepEqual(s.body.rules.meeting.dealbreakers, OTHER_RULES.ada.meeting!.dealbreakers);
  assert.equal(s.body.kinds.length, Object.keys(USE_CASES).length);
});

test("the audit replays a gift decision from the sealed checkpoint", async () => {
  await run("gift");
  const r = await owner("ada", "audit", { target: "bola" });
  assert.equal(r.status, 200);
  assert.equal(r.body.result, "PASS");
});
