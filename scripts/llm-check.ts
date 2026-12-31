// Sends one real talker turn to the model and prints the reply, the time taken and the guard result.
//   LLM_URL=https://... LLM_MODEL=... LLM_KEY=... npm run llm-check
// LLM_PATH defaults to /v1/chat/completions.
import { talk } from "../src/agent/talker.ts";
import { check } from "../src/agent/guard.ts";
import { SEED } from "../src/sim/demo.ts";
import { LISTINGS, describeListing } from "../src/shared/listings.ts";

const url = process.env.LLM_URL;
const path = process.env.LLM_PATH ?? "/v1/chat/completions";
const model = process.env.LLM_MODEL;
const key = process.env.LLM_KEY;
if (!url || !model || !key) {
  console.error("Set LLM_URL, LLM_MODEL and LLM_KEY first.");
  process.exit(1);
}

const t0 = Date.now();
const r = await talk(
  {
    me: "ada",
    persona: SEED.ada.persona,
    goal: "A three bed flat in London for the three of us, moving in on 1 February",
    people: ["ada", "bola", "chidi"],
    transcript: [],
    candidates: LISTINGS.slice(4, 8).map((l) => ({ id: l.id, what: describeListing(l) })),
    results: [],
    chosen: null,
  },
  "open",
  async (messages, opts = {}) => {
    const res = await fetch(url + path, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify({ model, messages, temperature: opts.temperature ?? 0.7, max_tokens: opts.maxTokens ?? 220, ...(opts.json ? { response_format: { type: "json_object" } } : {}) }),
    }).catch((e) => {
      console.error(`could not reach ${url}: ${(e as Error).message}`);
      process.exit(1);
    });
    const body = await res.text();
    if (!res.ok) {
      console.error(`model answered ${res.status}: ${body.slice(0, 300)}`);
      process.exit(1);
    }
    return JSON.parse(body).choices[0].message.content;
  },
);
console.log(`reply   ${r.text}`);
console.log(`suggest ${r.suggest.join(", ") || "(none)"}`);
console.log(`time    ${((Date.now() - t0) / 1000).toFixed(1)} s`);
console.log(`guard   ${check(SEED.ada.constraints, r.text).ok ? "clean" : "would be held back"}`);
