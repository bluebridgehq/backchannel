/**
 * A local stand in for the parts of Fly.io that Backchannel leans on, so the whole thing can be
 * run and tested on one laptop. On real Sprites none of this exists: Fly enforces it.
 *
 *  - connector gateway with access policies (labels, allowed and blocked endpoints)
 *  - service grants between Sprites, including the sprite.fork and sprite.exec capabilities
 *  - egress policy
 *  - checkpoints, restore and forks of an agent's data folder
 *  - mock Box, Pinecone and Deepgram; the model goes to Ollama or a scripted function
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { spawn, type ChildProcess } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { randomBytes } from "node:crypto";

export type SpriteSpec = { name: string; labels: string[]; egress: string[]; env?: Record<string, string> };
export type Grant = { service: string; source: string[]; target: string[] };
export type Policy = { sprite_labels?: string[]; allow_all?: boolean; allowed_endpoints?: string[]; blocked_endpoints?: string[] };
export type Connection = { id: string; provider: string; policy?: Policy };
export type ChatFn = (body: { messages: { role: string; content: string }[]; response_format?: unknown }) => Promise<string>;

export type FabricOptions = {
  root: string;
  port?: number;
  sprites: SpriteSpec[];
  grants: Grant[];
  connections: Connection[];
  boxFolders: Record<string, string>;
  chat?: ChatFn;
  ollama?: { url: string; model: string };
  agentEntry?: string;
  quiet?: boolean;
  /** Files already in Box when the fabric starts, e.g. each person's payslip. */
  boxSeed?: { folder: string; name: string; content: string }[];
  /** Refuse forks past this many Sprites, like the free plan does (3). */
  maxSprites?: number;
};

type Live = {
  spec: SpriteSpec;
  token: string;
  port: number;
  peerPort: number;
  data: string;
  proc?: ChildProcess;
  forkOf?: string;
  createdBy?: string;
};

const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return Buffer.concat(chunks);
}

const matches = (pattern: string, path: string, ci = false) => {
  const p = ci ? pattern.toLowerCase() : pattern;
  const s = ci ? path.toLowerCase() : path;
  return p.endsWith("*") ? s.startsWith(p.slice(0, -1)) : s === p;
};

/** A short sine beep as a WAV, standing in for Deepgram's spoken result. */
function beepWav(seconds = 0.4, freq = 660): Buffer {
  const rate = 16000;
  const n = Math.floor(rate * seconds);
  const buf = Buffer.alloc(44 + n * 2);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write("WAVE", 8); buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write("data", 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.sin((2 * Math.PI * freq * i) / rate) * 8000 * Math.min(1, (n - i) / 800)), 44 + i * 2);
  return buf;
}

export async function startFabric(opts: FabricOptions) {
  const root = resolve(opts.root);
  mkdirSync(root, { recursive: true });
  const port = opts.port ?? 7700;
  const base = `http://127.0.0.1:${port}`;
  const live = new Map<string, Live>();
  const byToken = new Map<string, string>();
  const log: { at: number; kind: string; detail: string }[] = [];
  const note = (kind: string, detail: string) => {
    log.push({ at: Date.now(), kind, detail });
    if (!opts.quiet) console.log(`[fly] ${kind}: ${detail}`);
  };
  let nextPort = port + 100;
  const agentEntry = opts.agentEntry ?? resolve(import.meta.dirname, "../agent/server.ts");

  // ----- mock Box -----
  const boxFile = join(root, "box.json");
  type BoxFile = { id: string; name: string; content: string; folder: string; at: number; versions?: { content: string; at: number }[] };
  const box: { files: BoxFile[] } = existsSync(boxFile) ? JSON.parse(readFileSync(boxFile, "utf8")) : { files: [] };
  const saveBox = () => writeFileSync(boxFile, JSON.stringify(box, null, 1));
  for (const f of opts.boxSeed ?? []) {
    if (!box.files.some((x) => x.folder === f.folder && x.name === f.name)) box.files.push({ id: "file_" + randomBytes(5).toString("hex"), ...f, at: Date.now() });
  }

  // ----- mock Pinecone -----
  const pine = new Map<string, Map<string, Record<string, unknown>>>();
  const words = (s: string) => s.toLowerCase().split(/[^a-z0-9₦]+/).filter((w) => w.length > 2);

  async function startAgent(l: Live) {
    const env: Record<string, string> = {
      ...process.env as Record<string, string>,
      ...l.spec.env,
      BC_PLATFORM: "local",
      BC_FABRIC: base,
      BC_TOKEN: l.token,
      BC_SPRITE: l.spec.name,
      BC_PORT: String(l.port),
      BC_PEER_PORT: String(l.peerPort),
      BC_DATA: l.data,
    };
    l.proc = spawn(process.execPath, [agentEntry], { env, stdio: ["pipe", opts.quiet ? "ignore" : "inherit", opts.quiet ? "ignore" : "inherit"] });
    for (let i = 0; i < 100; i++) {
      if (l.proc.exitCode !== null) throw new Error(`agent ${l.spec.name} exited (is port ${l.port} already in use?)`);
      try {
        const r = await fetch(`http://127.0.0.1:${l.port}/healthz`);
        if (r.ok) return;
      } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`agent ${l.spec.name} did not start`);
  }

  async function stopAgent(l: Live) {
    if (!l.proc || l.proc.exitCode !== null) return;
    const done = new Promise((r) => l.proc!.once("exit", r));
    l.proc.kill("SIGTERM");
    await done;
  }

  function addSprite(spec: SpriteSpec, data?: string): Live {
    const l: Live = { spec, token: randomBytes(12).toString("hex"), port: nextPort++, peerPort: nextPort++, data: data ?? join(root, "sprites", spec.name) };
    mkdirSync(l.data, { recursive: true });
    live.set(spec.name, l);
    byToken.set(l.token, spec.name);
    return l;
  }

  const ckptDir = (name: string, id: string) => join(root, "checkpoints", name, id);

  function checkpoint(name: string, id: string) {
    const l = live.get(name)!;
    const dir = ckptDir(name, id);
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    cpSync(l.data, dir, { recursive: true });
    note("checkpoint", `${name} → ${id}`);
  }

  async function fork(source: string, id: string, newName: string, by: string): Promise<Live> {
    const src = live.get(source)!;
    const dir = ckptDir(source, id);
    if (!existsSync(dir)) throw Object.assign(new Error(`checkpoint ${id} not found on ${source}`), { status: 404 });
    if (live.has(newName)) throw Object.assign(new Error(`sprite ${newName} exists`), { status: 409 });
    if (opts.maxSprites && live.size >= opts.maxSprites) throw Object.assign(new Error(`sprite limit reached: this plan allows ${opts.maxSprites} sprites`), { status: 402 });
    const data = join(root, "sprites", newName);
    rmSync(data, { recursive: true, force: true });
    cpSync(dir, data, { recursive: true });
    const l = addSprite({ ...src.spec, name: newName, env: { ...src.spec.env } }, data);
    l.forkOf = source;
    l.createdBy = by;
    await startAgent(l);
    note("fork", `${source}@${id} → ${newName} (by ${by})`);
    return l;
  }

  async function destroy(name: string) {
    const l = live.get(name);
    if (!l) return;
    await stopAgent(l);
    live.delete(name);
    byToken.delete(l.token);
    rmSync(l.data, { recursive: true, force: true });
    note("delete", name);
  }

  async function restore(name: string, id: string) {
    const l = live.get(name)!;
    const dir = ckptDir(name, id);
    if (!existsSync(dir)) throw Object.assign(new Error(`checkpoint ${id} not found`), { status: 404 });
    await stopAgent(l);
    rmSync(l.data, { recursive: true, force: true });
    cpSync(dir, l.data, { recursive: true });
    await startAgent(l);
    note("restore", `${name} ← ${id}`);
  }

  async function llm(body: Buffer): Promise<{ status: number; body: string }> {
    const req = JSON.parse(body.toString());
    if (opts.chat) {
      const content = await opts.chat(req);
      return { status: 200, body: JSON.stringify({ choices: [{ message: { role: "assistant", content } }] }) };
    }
    const o = opts.ollama ?? { url: "http://127.0.0.1:11434", model: "llama3.2:3b" };
    const r = await fetch(`${o.url}/v1/chat/completions`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...req, model: o.model }) });
    return { status: r.status, body: await r.text() };
  }

  async function provider(conn: Connection, path: string, req: IncomingMessage, body: Buffer, res: ServerResponse) {
    const url = new URL(path, "http://x");
    const p = url.pathname;
    if (p.endsWith("/chat/completions")) {
      const r = await llm(body);
      res.writeHead(r.status, { "content-type": "application/json" });
      return res.end(r.body);
    }
    if (conn.provider === "box") {
      let m;
      if ((m = p.match(/^\/2\.0\/folders\/([^/]+)\/items$/))) {
        const id = m[1];
        if (!(id in opts.boxFolders)) return json(res, 404, { type: "error", code: "not_found" });
        return json(res, 200, { entries: box.files.filter((f) => f.folder === id).map((f) => ({ type: "file", id: f.id, name: f.name })) });
      }
      if ((m = p.match(/^\/2\.0\/files\/([^/]+)\/content$/))) {
        const f = box.files.find((x) => x.id === m![1]);
        if (!f) return json(res, 404, { type: "error", code: "not_found" });
        res.writeHead(200, { "content-type": "text/plain" });
        return res.end(f.content);
      }
      if ((m = p.match(/^\/2\.0\/files\/([^/]+)\/versions$/))) {
        const f = box.files.find((x) => x.id === m![1]);
        if (!f) return json(res, 404, { type: "error", code: "not_found" });
        const old = f.versions ?? [];
        return json(res, 200, { total_count: old.length, entries: old.map((v, i) => ({ type: "file_version", id: `${f.id}-v${i + 1}`, modified_at: new Date(v.at).toISOString() })) });
      }
      if ((m = p.match(/^\/upload\/files\/([^/]+)\/content$/)) && req.method === "POST" && m[1] !== "content") {
        const f = box.files.find((x) => x.id === m![1]);
        if (!f) return json(res, 404, { type: "error", code: "not_found" });
        const form = await new Request("http://x", { method: "POST", headers: { "content-type": req.headers["content-type"] ?? "" }, body }).formData();
        f.versions = [...(f.versions ?? []), { content: f.content, at: f.at }];
        f.content = await (form.get("file") as File).text();
        f.at = Date.now();
        saveBox();
        note("box", `new version ${opts.boxFolders[f.folder]}/${f.name} (${f.versions.length + 1} versions)`);
        return json(res, 201, { total_count: 1, entries: [{ type: "file", id: f.id, name: f.name }] });
      }
      if (p === "/upload/files/content" && req.method === "POST") {
        const form = await new Request("http://x", { method: "POST", headers: { "content-type": req.headers["content-type"] ?? "" }, body }).formData();
        const attrs = JSON.parse(String(form.get("attributes")));
        const file = form.get("file") as File;
        const folder = attrs.parent?.id;
        if (!(folder in opts.boxFolders)) return json(res, 404, { type: "error", code: "not_found" });
        const existing = box.files.find((f) => f.folder === folder && f.name === attrs.name);
        if (existing) return json(res, 409, { type: "error", code: "item_name_in_use" });
        const f: BoxFile = { id: "file_" + randomBytes(5).toString("hex"), name: attrs.name, content: await file.text(), folder, at: Date.now() };
        box.files.push(f);
        saveBox();
        note("box", `upload ${opts.boxFolders[folder]}/${f.name}`);
        return json(res, 201, { total_count: 1, entries: [{ type: "file", id: f.id, name: f.name }] });
      }
      return json(res, 404, { type: "error", code: "not_found", message: `mock box has no ${p}` });
    }
    if (conn.provider === "pinecone") {
      let m;
      if ((m = p.match(/^\/indexes\/[^/]+\/records\/namespaces\/([^/]+)\/upsert$/))) {
        const ns = m[1];
        if (!pine.has(ns)) pine.set(ns, new Map());
        const lines = body.toString().split("\n").filter(Boolean);
        for (const l of lines) {
          const rec = JSON.parse(l);
          pine.get(ns)!.set(rec._id ?? rec.id, rec);
        }
        return json(res, 201, {});
      }
      if ((m = p.match(/^\/indexes\/[^/]+\/records\/namespaces\/([^/]+)\/search$/))) {
        const ns = pine.get(m[1]) ?? new Map();
        const q = JSON.parse(body.toString());
        const qw = new Set(words(q.query?.inputs?.text ?? ""));
        const hits = [...ns.values()].map((rec) => {
          const text = Object.values(rec).filter((v) => typeof v === "string").join(" ");
          const ws = words(text);
          const s = ws.filter((w) => qw.has(w)).length / Math.sqrt(ws.length + 1);
          const { _id, id, ...fields } = rec as Record<string, unknown>;
          return { _id: (_id ?? id) as string, _score: s, fields };
        });
        hits.sort((a, b) => b._score - a._score);
        return json(res, 200, { result: { hits: hits.slice(0, q.query?.top_k ?? 8) }, usage: { read_units: 1 } });
      }
      return json(res, 404, { error: `mock pinecone has no ${p}` });
    }
    if (conn.provider === "deepgram") {
      if (p === "/v1/listen") {
        const transcript = String(req.headers["x-sim-transcript"] ?? "") || "Forty thousand naira at the very most, I'm broke after Christmas. I can't do anything before the first. No clubs please, I love the beach and good food.";
        return json(res, 200, { results: { channels: [{ alternatives: [{ transcript, confidence: 0.99 }] }] }, metadata: { simulated: true, bytes: body.length } });
      }
      if (p === "/v1/speak") {
        res.writeHead(200, { "content-type": "audio/wav" });
        return res.end(beepWav());
      }
    }
    return json(res, 404, { error: `no mock for ${conn.provider}${p}` });
  }

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", base);
      const caller = byToken.get(String(req.headers["x-sim-token"] ?? ""));
      const body = await readBody(req);

      if (url.pathname === "/fabric/log") return json(res, 200, log);
      if (url.pathname === "/fabric/box" && req.method === "POST") {
        // A person saving a file through Box's own app, not through an assistant.
        const f = JSON.parse(body.toString() || "{}") as { folder: string; name: string; content: string };
        if (!(f.folder in opts.boxFolders)) return json(res, 404, { error: "no such folder" });
        const file: BoxFile = { id: "file_" + randomBytes(5).toString("hex"), name: f.name, content: f.content, folder: f.folder, at: Date.now() };
        box.files.push(file);
        saveBox();
        return json(res, 201, file);
      }
      if (url.pathname === "/fabric/box") return json(res, 200, box.files.map((f) => ({ ...f, folderName: opts.boxFolders[f.folder] })));
      if (url.pathname === "/fabric/pinecone") return json(res, 200, Object.fromEntries([...pine].map(([k, v]) => [k, [...v.values()]])));
      if (url.pathname === "/fabric/sprites") return json(res, 200, [...live.values()].map((l) => ({ name: l.spec.name, port: l.port, forkOf: l.forkOf, labels: l.spec.labels })));

      if (!caller) return json(res, 401, { error: "unauthorized", message: "request did not come from a running sprite" });
      const me = live.get(caller)!;

      // Connector gateway
      let m = url.pathname.match(/^\/v1\/gateway\/([^/]+)\/([^/]+)(\/.*)?$/);
      if (m) {
        const [, prov, connId, rest = "/"] = m;
        const conn = opts.connections.find((c) => c.id === connId);
        if (!conn || conn.provider !== prov) return json(res, 404, { error: "not_found", message: `no connection ${connId} for ${prov}` });
        const pol = conn.policy;
        const labelsOk = pol && (pol.allow_all || (pol.sprite_labels ?? []).every((l) => me.spec.labels.includes(l)));
        if (!pol || !labelsOk) {
          note("gateway denied", `${caller} → ${prov}/${connId}${rest}`);
          return json(res, 403, { error: "forbidden", message: "forbidden — connection denies all sprites by default" });
        }
        const pathOnly = rest.split("?")[0];
        if ((pol.blocked_endpoints ?? []).some((b) => matches(b, pathOnly, true)) || (pol.allowed_endpoints?.length && !pol.allowed_endpoints.some((a) => matches(a, pathOnly)))) {
          note("gateway denied", `${caller} → ${prov}/${connId}${pathOnly} (endpoint)`);
          return json(res, 403, { error: "forbidden", message: "forbidden — endpoint not allowed" });
        }
        return await provider(conn, rest + url.search, req, body, res);
      }

      // Egress
      if (url.pathname === "/egress") {
        const target = new URL(url.searchParams.get("url") ?? "");
        const allowed = me.spec.egress.some((d) => (d.startsWith("*.") ? target.hostname.endsWith(d.slice(1)) || target.hostname === d.slice(2) : target.hostname === d));
        if (!allowed) {
          note("egress denied", `${caller} → ${target.hostname}`);
          return json(res, 502, { error: "egress_denied", message: `Could not resolve host: ${target.hostname}` });
        }
        const r = await fetch(target, { method: req.method, body: req.method === "GET" ? undefined : body });
        res.writeHead(r.status);
        return res.end(Buffer.from(await r.arrayBuffer()));
      }

      // Checkpoint and restore of the caller's own Sprite (sprite-env and the scoped Sprites API connector)
      m = url.pathname.match(/^\/v1\/sprites\/([^/]+)\/(checkpoint|restore|checkpoints)$/);
      if (m) {
        const [, name, op] = m;
        if (name !== caller) return json(res, 403, { error: "forbidden", message: "a sprite may only checkpoint or restore itself" });
        if (op === "checkpoints") return json(res, 200, existsSync(join(root, "checkpoints", name)) ? (await import("node:fs")).readdirSync(join(root, "checkpoints", name)) : []);
        const { id } = JSON.parse(body.toString() || "{}");
        if (op === "checkpoint") {
          checkpoint(name, id);
          return json(res, 201, { id });
        }
        json(res, 202, { id, restoring: true });
        setTimeout(() => restore(name, id).catch((e) => note("restore failed", String(e))), 50);
        return;
      }

      // Service grants on the internal network
      m = url.pathname.match(/^\/internal\/([a-z0-9.\-]+?)--([a-z0-9\-]+)(\/.*)?$/);
      if (m) {
        const [, service, targetName, rest = "/"] = m;
        const target = live.get(targetName);
        if (!target) return json(res, 502, { error: "unreachable", message: `Could not resolve host: ${service}--${targetName}.sprite.internal` });
        const granted = opts.grants.some((g) => g.service === service && g.source.every((l) => me.spec.labels.includes(l)) && g.target.every((l) => target.spec.labels.includes(l)));
        if (!granted) {
          note("grant denied", `${caller} → ${service}--${targetName}`);
          return json(res, 403, { error: "forbidden", message: `no service grant lets ${caller} call ${service} on ${targetName}` });
        }
        if (service === "sprite.fork") {
          if (req.method === "DELETE") {
            if (target.createdBy !== caller) return json(res, 403, { error: "forbidden", message: "only the sprite that made a fork may delete it" });
            await destroy(targetName);
            return json(res, 204, {});
          }
          const { checkpoint: id, name } = JSON.parse(body.toString() || "{}");
          const f = await fork(targetName, id, name, caller);
          return json(res, 201, { name: f.spec.name });
        }
        if (service === "sprite.exec") return json(res, 200, { note: "exec is never granted in this demo" });
        const port = service === "peer" ? target.peerPort : service === "http" ? target.port : 0;
        if (!port) return json(res, 404, { error: "service_not_found" });
        const r = await fetch(`http://127.0.0.1:${port}${rest}${url.search}`, {
          method: req.method,
          headers: { "content-type": String(req.headers["content-type"] ?? "application/json") },
          body: req.method === "GET" || req.method === "HEAD" ? undefined : body,
        });
        res.writeHead(r.status, { "content-type": r.headers.get("content-type") ?? "application/json" });
        return res.end(Buffer.from(await r.arrayBuffer()));
      }

      json(res, 404, { error: "not_found" });
    } catch (e) {
      const err = e as Error & { status?: number };
      json(res, err.status ?? 500, { error: "fabric_error", message: err.message });
    }
  });

  await new Promise<void>((r) => server.listen(port, "127.0.0.1", r));
  for (const s of opts.sprites) addSprite(s);
  for (const l of live.values()) await startAgent(l);

  return {
    url: base,
    log,
    agentUrl: (name: string) => `http://127.0.0.1:${live.get(name)!.port}`,
    sprites: () => [...live.keys()],
    async close() {
      for (const l of live.values()) await stopAgent(l);
      await new Promise((r) => server.close(r));
    },
  };
}

export type Fabric = Awaited<ReturnType<typeof startFabric>>;
