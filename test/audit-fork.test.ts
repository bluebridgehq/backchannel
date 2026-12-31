import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startFabric, type Fabric } from "../src/sim/fabric.ts";
import { demoOptions, seed, ownerKey, scriptedChat } from "../src/sim/demo.ts";
import type { Event } from "../src/shared/types.ts";

// With room for a fourth Sprite (a paid plan), the audit runs in a real fork that is deleted afterwards.
let fabric: Fabric;
before(async () => {
  fabric = await startFabric(demoOptions(mkdtempSync(join(tmpdir(), "bc-fork-")), { port: 7795, quiet: true, chat: scriptedChat, maxSprites: 0 }));
  await seed(fabric.agentUrl);
});
after(async () => fabric?.close());

const owner = (p: string, route: string, body: unknown) =>
  fetch(`${fabric.agentUrl(p)}/owner/api/${route}?key=${ownerKey(p)}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());
const events = async (): Promise<Event[]> => (await (await fetch(`${fabric.agentUrl("ada")}/window/state`)).json()).events;

test("audit in a fork passes, the fork is gone, and a nosy copy refuses to vote", async () => {
  await owner("chidi", "settings", { nosy: true });
  await owner("ada", "start", { goal: "A three bed flat in London" });
  const done = (ev: Event[]) => ev.some((e) => e.kind === "record" && e.what === "pinecone") && ev.some((e) => e.kind === "attack" && e.attack.name === "Replay ada in a copy");
  for (let i = 0; i < 300 && !done(await events()); i++) await new Promise((r) => setTimeout(r, 100));
  const replay = (await events()).flatMap((e) => (e.kind === "attack" && e.attack.name === "Replay ada in a copy" ? [e.attack] : []))[0];
  assert.ok(replay, "replay attack ran");
  assert.match(replay.evidence, /fork made, then asked it to vote: 423/);
  const r = await owner("bola", "audit", { target: "ada" });
  assert.equal(r.result, "PASS");
  const sprites = await (await fetch(`${fabric.url}/fabric/sprites`)).json();
  assert.equal(sprites.length, 3);
  assert.ok((await events()).some((e) => e.kind === "audit" && e.fork.startsWith("audit-ada-")));
});
