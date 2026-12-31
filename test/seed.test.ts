import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { startFabric, type Fabric } from "../src/sim/fabric.ts";
import { demoOptions, ownerKey, scriptedChat, PEOPLE } from "../src/sim/demo.ts";
import { KINDS } from "../src/shared/usecases.ts";

const run = promisify(execFile);
let fabric: Fabric;
const dir = mkdtempSync(join(tmpdir(), "bc-seed-"));

// Like a fresh deploy: the assistants start with empty vaults.
before(async () => {
  fabric = await startFabric(demoOptions(dir, { port: 7750, quiet: true, chat: scriptedChat }));
});

after(async () => {
  await fabric?.close();
  rmSync(dir, { recursive: true, force: true });
});

const owner = (p: string, route: string, body?: unknown) =>
  fetch(`${fabric.agentUrl(p)}/owner/api/${route}?key=${ownerKey(p)}`, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.json() }));
const seed = (p: string, ...extra: string[]) => run(process.execPath, ["scripts/seed-demo.ts", p, fabric.agentUrl(p), ownerKey(p), ...extra]);

test("the seed script fills an empty vault, keeps an owner's own rules, and a decision can start", async () => {
  assert.equal((await owner("ada", "start", { kind: "flat" })).status, 409, "an empty vault should refuse to start");

  for (const p of PEOPLE) {
    const { stdout } = await seed(p);
    assert.match(stdout, new RegExp(`${p}: demo rules set for flat, gift, meeting`));
    const st = (await owner(p, "state")).body;
    for (const k of KINDS) assert.ok(st.rules[k], `${p} has no ${k} rules`);
  }

  const changed = { ...(await owner("bola", "state")).body.rules.gift, maxShare: 35 };
  assert.equal((await owner("bola", "confirm", { kind: "gift", constraints: changed })).status, 200);
  assert.match((await seed("bola")).stdout, /already has rules for every decision/);
  assert.equal((await owner("bola", "state")).body.rules.gift.maxShare, 35, "a plain seed must keep the owner's change");
  await seed("bola", "--force");
  assert.equal((await owner("bola", "state")).body.rules.gift.maxShare, 50, "--force resets to the demo rules");

  await assert.rejects(run(process.execPath, ["scripts/seed-demo.ts", "ada", fabric.agentUrl("ada"), "wrong-key"]), /owner key was refused/);
  assert.equal((await owner("ada", "start", { kind: "meeting" })).status, 202);
});
