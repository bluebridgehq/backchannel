import type { Platform } from "./platform.ts";

export type ConnIds = { llm: string; box: string; pinecone: string; deepgram: string };
export type Providers = { llm: string; box: string; pinecone: string; deepgram: string };

export type Backup = { id: string; provider: string; path: string; model: string; fallback?: string; reasoning?: string };

export function connFromEnv(env = process.env): { ids: ConnIds; providers: Providers; llmPath: string; model: string; fallback?: string; reasoning?: string; backup?: Backup } {
  return {
    ids: {
      llm: env.BC_CONN_LLM ?? "conn_llm",
      box: env.BC_CONN_BOX ?? "conn_box",
      pinecone: env.BC_CONN_PINECONE ?? "conn_pinecone",
      deepgram: env.BC_CONN_DEEPGRAM ?? "conn_deepgram",
    },
    providers: {
      llm: env.BC_LLM_PROVIDER ?? "openrouter",
      box: "box",
      pinecone: "pinecone",
      deepgram: "deepgram",
    },
    llmPath: env.BC_LLM_PATH ?? "/v1/chat/completions",
    model: env.BC_LLM_MODEL ?? "llama3.2:3b",
    fallback: env.BC_LLM_FALLBACK || undefined,
    reasoning: env.BC_LLM_REASONING || undefined,
    backup:
      env.BC_CONN_LLM_BACKUP && env.BC_LLM_BACKUP_MODEL
        ? {
            id: env.BC_CONN_LLM_BACKUP,
            provider: env.BC_LLM_BACKUP_PROVIDER || "custom_api",
            path: env.BC_LLM_BACKUP_PATH || "/v1/chat/completions",
            model: env.BC_LLM_BACKUP_MODEL,
            fallback: env.BC_LLM_BACKUP_FALLBACK || undefined,
            reasoning: env.BC_LLM_BACKUP_REASONING || undefined,
          }
        : undefined,
  };
}

export type Msg = { role: "system" | "user" | "assistant"; content: string };

const MODEL_TIMEOUT_MS = 30_000;
const RETRY_SCALE = Number(process.env.BC_RETRY_SCALE ?? 1);

export function makeClients(pf: Platform, env = process.env) {
  const c = connFromEnv(env);
  const json = (body: unknown): RequestInit => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  async function ask(provider: string, conn: string, path: string, body: Record<string, unknown>, retries = 0): Promise<string> {
    let r = await pf.gateway(provider, conn, path, { ...json(body), signal: AbortSignal.timeout(MODEL_TIMEOUT_MS) });
    // Too many requests: wait as long as asked (a few seconds at most) and try again.
    for (let i = 0; r.status === 429 && i < retries; i++) {
      const wait = Math.min(10, Number(r.headers.get("retry-after")) || 3 * (i + 1));
      console.warn(`[model] ${r.status}, waiting ${wait}s and asking again`);
      await r.body?.cancel();
      await new Promise((ok) => setTimeout(ok, wait * 1000 * RETRY_SCALE));
      r = await pf.gateway(provider, conn, path, { ...json(body), signal: AbortSignal.timeout(MODEL_TIMEOUT_MS) });
    }
    if (!r.ok) throw new Error(`model ${r.status}: ${(await r.text()).slice(0, 200)}`);
    const data = (await r.json()) as { choices: { message: { content: string } }[] };
    return data.choices[0]?.message?.content ?? "";
  }

  // usable: a reply that fails it counts as empty, so the backup gets a turn.
  async function chat(messages: Msg[], opts: { json?: boolean; temperature?: number; maxTokens?: number; usable?: (text: string) => boolean } = {}): Promise<string> {
    const maxTokens = opts.maxTokens ?? 220;
    const body = (m: { model: string; fallback?: string; reasoning?: string }) => {
      const b: Record<string, unknown> = { model: m.model, messages, temperature: opts.temperature ?? 0.7, max_tokens: maxTokens };
      // OpenRouter tries the next model when the first is busy or rate limited.
      if (m.fallback) b.models = [m.model, m.fallback];
      if (opts.json) b.response_format = { type: "json_object" };
      // A thinking model gets its thinking turned down and extra room, so the reply is not cut off.
      if (m.reasoning) Object.assign(b, { reasoning: { effort: m.reasoning, exclude: true }, max_tokens: maxTokens + 600 });
      return b;
    };
    try {
      const text = await ask(c.providers.llm, c.ids.llm, c.llmPath, body(c), 2);
      if ((!text.trim() || (opts.usable && !opts.usable(text))) && c.backup) throw new Error(`model gave no usable reply (${text.length} characters)`);
      return text;
    } catch (e) {
      console.warn(`[model] first model: ${String((e as Error).message ?? e).slice(0, 160)}`);
      if (!c.backup) throw e;
      try {
        const text = await ask(c.backup.provider, c.backup.id, c.backup.path, body(c.backup));
        if (!text.trim() || (opts.usable && !opts.usable(text))) console.warn(`[model] backup: no usable reply (${text.length} characters)`);
        return text;
      } catch (e2) {
        console.warn(`[model] backup: ${String((e2 as Error).message ?? e2).slice(0, 160)}`);
        throw e2;
      }
    }
  }

  async function boxUpload(folderId: string, name: string, content: string, mime = "text/markdown"): Promise<{ id: string }> {
    const fd = new FormData();
    fd.set("attributes", JSON.stringify({ name, parent: { id: folderId } }));
    fd.set("file", new Blob([content], { type: mime }), name);
    // The Box connector takes uploads here, not at Box's own /2.0/files/content.
    const r = await pf.gateway(c.providers.box, c.ids.box, "/upload/files/content", { method: "POST", body: fd });
    if (!r.ok) throw new Error(`box ${r.status}: ${(await r.text()).slice(0, 200)}`);
    const data = (await r.json()) as { entries: { id: string }[] };
    return { id: data.entries[0].id };
  }

  /** Replace a file's content. Box keeps the old content as an earlier version. */
  async function boxNewVersion(fileId: string, name: string, content: string, mime = "text/markdown"): Promise<{ id: string }> {
    const fd = new FormData();
    fd.set("attributes", JSON.stringify({ name }));
    fd.set("file", new Blob([content], { type: mime }), name);
    const r = await pf.gateway(c.providers.box, c.ids.box, `/upload/files/${fileId}/content`, { method: "POST", body: fd });
    if (!r.ok) throw new Error(`box ${r.status}: ${(await r.text()).slice(0, 200)}`);
    return { id: ((await r.json()) as { entries: { id: string }[] }).entries[0].id };
  }

  /** How many versions Box holds for a file, the current one included. */
  async function boxVersionCount(fileId: string): Promise<number> {
    const r = await pf.gateway(c.providers.box, c.ids.box, `/2.0/files/${fileId}/versions`);
    if (!r.ok) throw new Error(`box ${r.status}: ${(await r.text()).slice(0, 200)}`);
    return ((await r.json()) as { total_count: number }).total_count + 1;
  }

  async function boxList(folderId: string): Promise<{ id: string; name: string }[]> {
    const r = await pf.gateway(c.providers.box, c.ids.box, `/2.0/folders/${folderId}/items`);
    if (!r.ok) throw new Error(`box ${r.status}: ${(await r.text()).slice(0, 200)}`);
    return ((await r.json()) as { entries: { id: string; name: string }[] }).entries;
  }

  async function boxRead(fileId: string): Promise<string> {
    const r = await pf.gateway(c.providers.box, c.ids.box, `/2.0/files/${fileId}/content`);
    if (!r.ok) throw new Error(`box ${r.status}: ${(await r.text()).slice(0, 200)}`);
    return r.text();
  }

  const pineIndex = process.env.BC_PINECONE_INDEX || "backchannel";

  const pineDocs = (ns: string) => `/indexes/${pineIndex}/namespaces/${ns}/documents`;
  const pineHeaders = { "content-type": "application/json", "x-pinecone-api-version": "2026-10" };
  // The gateway looks up the index host on first use and can answer 502 while it does.
  async function pinePost(path: string, body: unknown): Promise<Response> {
    for (let i = 0; ; i++) {
      const r = await pf.gateway(c.providers.pinecone, c.ids.pinecone, path, { method: "POST", headers: pineHeaders, body: JSON.stringify(body) });
      if (r.status !== 502 || i === 2) return r;
      await new Promise((ok) => setTimeout(ok, 1500 * (i + 1)));
    }
  }

  // The index embeds chunk_text itself; the session id rides along as the title.
  async function pineconeUpsert(ns: string, records: { _id: string; text: string; session?: string }[]): Promise<void> {
    for (let i = 0; i < records.length; i += 90) {
      const documents = records.slice(i, i + 90).map((x) => ({ _id: x._id, chunk_text: x.text, title: x.session ?? "" }));
      const r = await pinePost(`${pineDocs(ns)}/upsert`, { documents });
      if (!r.ok) throw new Error(`pinecone ${r.status}: ${(await r.text()).slice(0, 200)}`);
    }
  }

  async function pineconeSearch(ns: string, text: string, topK = 8): Promise<{ id: string; score: number; fields: Record<string, unknown> }[]> {
    const body = { score_by: [{ fields: ["chunk_text"], query: text, type: "embed" }], top_k: topK, include_fields: ["chunk_text", "title"] };
    const r = await pinePost(`${pineDocs(ns)}/search`, body);
    if (!r.ok) throw new Error(`pinecone ${r.status}: ${(await r.text()).slice(0, 200)}`);
    const data = (await r.json()) as { matches: { _id: string; _score: number; chunk_text?: string; title?: string }[] };
    return data.matches.map((m) => ({ id: m._id, score: m._score, fields: { text: m.chunk_text ?? "", session: m.title ?? "" } }));
  }

  async function listen(audio: Uint8Array, mime: string, hint?: string): Promise<string> {
    const headers: Record<string, string> = { "content-type": mime };
    if (hint) headers["x-sim-transcript"] = hint;
    const r = await pf.gateway(c.providers.deepgram, c.ids.deepgram, "/v1/listen?smart_format=true&model=nova-3", { method: "POST", headers, body: audio });
    if (!r.ok) throw new Error(`deepgram ${r.status}: ${(await r.text()).slice(0, 200)}`);
    const data = (await r.json()) as { results: { channels: { alternatives: { transcript: string }[] }[] } };
    return data.results.channels[0]?.alternatives[0]?.transcript ?? "";
  }

  async function speak(text: string): Promise<{ bytes: Uint8Array; mime: string }> {
    const r = await pf.gateway(c.providers.deepgram, c.ids.deepgram, "/v1/speak?model=aura-2-thalia-en", json({ text }));
    if (!r.ok) throw new Error(`deepgram ${r.status}: ${(await r.text()).slice(0, 200)}`);
    return { bytes: new Uint8Array(await r.arrayBuffer()), mime: r.headers.get("content-type") ?? "audio/mpeg" };
  }

  return { chat, boxUpload, boxNewVersion, boxVersionCount, boxList, boxRead, pineconeUpsert, pineconeSearch, listen, speak, conn: c };
}

export type Clients = ReturnType<typeof makeClients>;
