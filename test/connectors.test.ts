import { test } from "node:test";
import assert from "node:assert/strict";
import { makeClients } from "../src/agent/connectors.ts";
import type { Platform } from "../src/agent/platform.ts";

function fakePlatform(answers: Record<string, () => Response>) {
  const calls: { conn: string; body: Record<string, unknown> }[] = [];
  const pf = {
    gateway: async (_provider: string, conn: string, _path: string, init?: RequestInit) => {
      calls.push({ conn, body: JSON.parse(String(init?.body)) });
      return answers[conn]();
    },
  } as unknown as Platform;
  return { pf, calls };
}

const reply = (text: string) => () => Response.json({ choices: [{ message: { content: text } }] });
const env = { BC_CONN_LLM: "main", BC_LLM_MODEL: "main-model", BC_CONN_LLM_BACKUP: "spare", BC_LLM_BACKUP_MODEL: "spare-model" };

test("the backup model answers when the main one refuses", async () => {
  const { pf, calls } = fakePlatform({ main: () => new Response("insufficient balance", { status: 400 }), spare: reply("From the spare.") });
  const text = await makeClients(pf, env).chat([{ role: "user", content: "hi" }]);
  assert.equal(text, "From the spare.");
  assert.deepEqual(calls.map((c) => c.conn), ["main", "spare"]);
  assert.equal(calls[1].body.model, "spare-model");
});

test("the backup is not called when the main model works", async () => {
  const { pf, calls } = fakePlatform({ main: reply("From the main."), spare: reply("unused") });
  assert.equal(await makeClients(pf, env).chat([{ role: "user", content: "hi" }]), "From the main.");
  assert.equal(calls.length, 1);
});

test("without a backup the main error comes through", async () => {
  const { pf } = fakePlatform({ main: () => new Response("busy", { status: 429 }) });
  await assert.rejects(makeClients(pf, { BC_CONN_LLM: "main", BC_LLM_MODEL: "m" }).chat([{ role: "user", content: "hi" }]), /model 429/);
});

test("a thinking model gets its thinking turned down, and the backup gets the plain request", async () => {
  const { pf, calls } = fakePlatform({ main: reply(""), spare: reply("From the spare.") });
  const text = await makeClients(pf, { ...env, BC_LLM_REASONING: "low", BC_LLM_FALLBACK: "other-free" }).chat([{ role: "user", content: "hi" }], { maxTokens: 140 });
  assert.equal(text, "From the spare.");
  assert.deepEqual(calls[0].body.reasoning, { effort: "low", exclude: true });
  assert.equal(calls[0].body.max_tokens, 740);
  assert.equal(calls[1].body.reasoning, undefined);
  assert.equal(calls[1].body.models, undefined);
  assert.equal(calls[1].body.max_tokens, 140);
});

test("a free thinking model can be the backup with its own settings", async () => {
  const { pf, calls } = fakePlatform({ main: () => new Response("busy", { status: 503 }), spare: reply("From the free one.") });
  const text = await makeClients(pf, { ...env, BC_LLM_BACKUP_REASONING: "low", BC_LLM_BACKUP_FALLBACK: "other-free" }).chat([{ role: "user", content: "hi" }], { maxTokens: 140 });
  assert.equal(text, "From the free one.");
  assert.equal(calls[0].body.reasoning, undefined);
  assert.equal(calls[0].body.max_tokens, 140);
  assert.deepEqual(calls[1].body.models, ["spare-model", "other-free"]);
  assert.deepEqual(calls[1].body.reasoning, { effort: "low", exclude: true });
  assert.equal(calls[1].body.max_tokens, 740);
});
