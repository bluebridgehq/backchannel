import { hostname } from "node:os";

/**
 * The only place that knows whether we run on real Sprites or the local fabric.
 * On Sprites, Fly enforces grants, egress and connector policy outside the VM.
 * Locally, src/sim/fabric.ts plays that part.
 */
export type Platform = {
  kind: "sprites" | "local";
  /** The name this machine really has. Differs from the agent's name inside a fork. */
  spriteName(): string;
  internal(service: string, sprite: string, path: string, init?: RequestInit): Promise<Response>;
  gateway(provider: string, conn: string, path: string, init?: RequestInit): Promise<Response>;
  outbound(url: string, init?: RequestInit): Promise<Response>;
  checkpoint(id: string): Promise<string>;
  /** Copy another Sprite from one of its checkpoints. The copy wakes on first use. */
  fork(source: string, checkpoint: string, newName: string): Promise<Response>;
  /** Put this Sprite back to one of its own checkpoints. The process restarts. */
  restoreSelf(checkpoint: string): Promise<Response>;
  destroy(name: string): Promise<Response>;
};

function withHeaders(init: RequestInit | undefined, extra: Record<string, string>): RequestInit {
  const h = new Headers(init?.headers);
  for (const [k, v] of Object.entries(extra)) h.set(k, v);
  return { ...init, headers: h };
}

export function localPlatform(env = process.env): Platform {
  const fabric = env.BC_FABRIC ?? "http://127.0.0.1:7700";
  const token = env.BC_TOKEN ?? "";
  const id = { "x-sim-token": token };
  const sprite = env.BC_SPRITE ?? env.BC_NAME ?? "local";
  return {
    kind: "local",
    spriteName: () => sprite,
    internal: (service, target, path, init) => fetch(`${fabric}/internal/${service}--${target}${path}`, withHeaders(init, id)),
    gateway: (provider, conn, path, init) => fetch(`${fabric}/v1/gateway/${provider}/${conn}${path}`, withHeaders(init, id)),
    outbound: (url, init) => fetch(`${fabric}/egress?url=${encodeURIComponent(url)}`, withHeaders(init, id)),
    async checkpoint(cid) {
      const r = await fetch(`${fabric}/v1/sprites/${sprite}/checkpoint`, withHeaders({ method: "POST", body: JSON.stringify({ id: cid }) }, { ...id, "content-type": "application/json" }));
      if (!r.ok) throw new Error(`checkpoint failed: ${r.status} ${await r.text()}`);
      return cid;
    },
    fork: (source, checkpoint, name) =>
      fetch(`${fabric}/internal/sprite.fork--${source}/`, withHeaders({ method: "POST", body: JSON.stringify({ checkpoint, name }) }, { ...id, "content-type": "application/json" })),
    destroy: (name) => fetch(`${fabric}/internal/sprite.fork--${name}/`, withHeaders({ method: "DELETE" }, id)),
    restoreSelf: (cid) =>
      fetch(`${fabric}/v1/sprites/${sprite}/restore`, withHeaders({ method: "POST", body: JSON.stringify({ id: cid }) }, { ...id, "content-type": "application/json" })),
  };
}

/**
 * Checkpoints and restores use sprite-env, the Sprite's own guest tool, so no Sprites token is
 * needed. The connector gateway refuses to reach the Sprites API, so a Sprite cannot fork another
 * one: fork answers 501 and the audit falls back to the target restoring itself.
 */
export function spritesPlatform(): Platform {
  const me = () => hostname();
  const spriteEnv = async (args: string[]) => {
    const { execFile } = await import("node:child_process");
    return new Promise<string>((resolve, reject) =>
      execFile("sprite-env", args, { timeout: 60_000 }, (err, out, errOut) => (err ? reject(new Error(`sprite-env ${args[1]} failed: ${errOut || err.message}`)) : resolve(out))),
    );
  };
  return {
    kind: "sprites",
    spriteName: me,
    internal: (service, target, path, init) => fetch(`http://${service}--${target}.sprite.internal${path}`, init),
    gateway: (provider, conn, path, init) => fetch(`http://sprite.internal/v1/gateway/${provider}/${conn}${path}`, init),
    outbound: (url, init) => fetch(url, init),
    async checkpoint(cid) {
      await spriteEnv(["checkpoint", "create", cid, "--comment", `backchannel ${cid}`]);
      return cid;
    },
    fork: async () => new Response("a Sprite cannot fork another Sprite from inside", { status: 501 }),
    destroy: async () => new Response(null, { status: 204 }),
    async restoreSelf(cid) {
      await spriteEnv(["checkpoint", "restore", cid]);
      return new Response(null, { status: 202 });
    },
  };
}

export const platformFromEnv = (env = process.env): Platform => (env.BC_PLATFORM === "sprites" ? spritesPlatform() : localPlatform(env));

/** Turn a failed fetch into the text a person would see, for the attack board. */
export async function describe(p: Promise<Response>): Promise<{ ok: boolean; status: number; text: string }> {
  try {
    const r = await p;
    const text = (await r.text()).slice(0, 300);
    return { ok: r.ok, status: r.status, text };
  } catch (e) {
    const err = e as Error & { cause?: { code?: string; message?: string } };
    return { ok: false, status: 0, text: `${err.message}${err.cause ? ": " + (err.cause.code ?? err.cause.message) : ""}` };
  }
}
