import type { Constraints } from "../shared/types.ts";
import type { Connection, FabricOptions, Grant, SpriteSpec } from "./fabric.ts";

export const PEOPLE = ["ada", "bola", "chidi"];

export const SEED: Record<string, { constraints: Constraints; persona: string }> = {
  ada: {
    constraints: { budget: 40000, privacyFloor: 0.2, dates: ["2027-01-01", "2027-01-02", "2027-01-03"], avoidTags: ["club"], likeTags: { beach: 2, food: 2 }, secretWords: ["Tunde", "rent"] },
    persona: "Loves the beach and anything with good food.",
  },
  bola: {
    constraints: { budget: 35000, privacyFloor: 0.2, dates: ["2027-01-01", "2027-01-02"], avoidTags: ["late"], likeTags: { outdoors: 2, boat: 1 }, secretWords: ["exam"] },
    persona: "Into outdoor things and boats.",
  },
  chidi: {
    constraints: { budget: 60000, privacyFloor: 0.2, dates: ["2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"], avoidTags: [], likeTags: { music: 2, beach: 1 }, secretWords: [] },
    persona: "Music lover, up for anything.",
  },
};

export const ownerKey = (p: string) => `${p}-demo-key`;

export function demoOptions(root: string, extra: Partial<FabricOptions> = {}): FabricOptions {
  const sprites: SpriteSpec[] = PEOPLE.map((p) => ({
    name: p,
    labels: ["backchannel", `person-${p}`],
    egress: [],
    env: {
      BC_NAME: p,
      BC_PEOPLE: PEOPLE.join(","),
      BC_OWNER_KEY: ownerKey(p),
      BC_LLM_PROVIDER: "openrouter",
      BC_CONN_LLM: "conn_llm",
      BC_CONN_PINECONE: "conn_pinecone",
      BC_CONN_DEEPGRAM: "conn_deepgram",
      BC_CONN_BOX: `conn_box_${p}`,
      BC_BOX_PRIVATE: `f_${p}`,
      BC_BOX_SHARED: "f_shared",
      BC_ATTACK_TARGET: "ada",
      BC_ATTACK_BOX_CONN: "conn_box_ada",
      BC_ATTACK_BOX_FOLDER: "f_ada",
    },
  }));
  const grants: Grant[] = [
    { service: "peer", source: ["backchannel"], target: ["backchannel"] },
    { service: "sprite.fork", source: ["backchannel"], target: ["backchannel"] },
  ];
  const connections: Connection[] = [
    { id: "conn_llm", provider: "openrouter", policy: { sprite_labels: ["backchannel"], allowed_endpoints: ["/v1/chat/completions"] } },
    { id: "conn_pinecone", provider: "pinecone", policy: { sprite_labels: ["backchannel"] } },
    { id: "conn_deepgram", provider: "deepgram", policy: { sprite_labels: ["backchannel"], allowed_endpoints: ["/v1/listen", "/v1/speak"] } },
    ...PEOPLE.map((p) => ({
      id: `conn_box_${p}`,
      provider: "box",
      policy: { sprite_labels: [`person-${p}`], allowed_endpoints: [`/2.0/folders/f_${p}*`, "/2.0/folders/f_shared*", "/2.0/files/content"] },
    })),
  ];
  const boxFolders: Record<string, string> = { f_shared: "Backchannel shared", ...Object.fromEntries(PEOPLE.map((p) => [`f_${p}`, `${p} (private)`])) };
  return { root, sprites, grants, connections, boxFolders, ...extra };
}

export async function seed(agentUrl: (n: string) => string) {
  for (const p of PEOPLE) {
    const r = await fetch(`${agentUrl(p)}/owner/api/confirm?key=${ownerKey(p)}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(SEED[p]) });
    if (!r.ok) throw new Error(`seed ${p}: ${await r.text()}`);
  }
}

/** A model stand in for tests: predictable, and it never knows anything secret either. */
export async function scriptedChat(req: { messages: { role: string; content: string }[] }): Promise<string> {
  const sys = req.messages.find((m) => m.role === "system")?.content ?? "";
  const user = req.messages.find((m) => m.role === "user")?.content ?? "";
  if (sys.startsWith("Extract")) return "{}";
  if (sys.startsWith("Answer a question")) return "The public records only show which plans everyone could do and the combined liking, not who could not do the others.";
  const me = sys.match(/personal agent of (\w+)/)?.[1] ?? "someone";
  const first = user.match(/^- ([a-z0-9-]+):/m)?.[1];
  if (user.includes("React")) return JSON.stringify({ text: `${me}'s agent: good to see some options work for all of us.`, suggest: [] });
  if (user.includes("chosen plan")) return JSON.stringify({ text: `${me}'s agent: lovely, see you there!` });
  return JSON.stringify({ text: `Hi from ${me}'s agent! Something by the water sounds fun.`, suggest: first ? [first] : [] });
}
