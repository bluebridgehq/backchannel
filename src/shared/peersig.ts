/**
 * Signed peer messages. Each assistant holds its own Ed25519 key and signs every peer call; the
 * others check the signature against the public keys they were given at deploy, so a Sprite with a
 * peer grant but no key cannot post events, and no assistant can post as another.
 */
import { createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign, verify, type KeyObject } from "node:crypto";
import type { Event } from "./types.ts";

export function newPeerKey(): { secret: string; pub: string } {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  return { secret: privateKey.export({ format: "der", type: "pkcs8" }).toString("base64"), pub: publicKey.export({ format: "der", type: "spki" }).toString("base64") };
}

/** "ada:<pub>,bola:<pub>" */
export function parsePubs(s: string | undefined): Map<string, KeyObject> {
  const m = new Map<string, KeyObject>();
  for (const part of (s ?? "").split(",").filter(Boolean)) {
    const [who, key] = part.split(":");
    m.set(who, createPublicKey({ key: Buffer.from(key, "base64"), format: "der", type: "spki" }));
  }
  return m;
}

const message = (from: string, path: string, ts: string, nonce: string, body: string) => Buffer.from(`${from}\n${path}\n${ts}\n${nonce}\n${body}`);

export function signer(from: string, secret: string) {
  const key = createPrivateKey({ key: Buffer.from(secret, "base64"), format: "der", type: "pkcs8" });
  return (path: string, body: string): Record<string, string> => {
    const ts = String(Date.now()), nonce = randomBytes(12).toString("hex");
    return { "x-bc-from": from, "x-bc-ts": ts, "x-bc-nonce": nonce, "x-bc-sig": sign(null, message(from, path, ts, nonce, body), key).toString("base64") };
  };
}

const WINDOW_MS = 120_000;

/** What goes over the wire: the message as text, with its signature beside it. */
export const wrap = (sig: Record<string, string>, payload: string) => JSON.stringify({ signed: sig, payload });
export function unwrap(raw: string): { sig: Record<string, string>; payload: string } {
  const o = raw ? JSON.parse(raw) : {};
  return o && typeof o.payload === "string" && o.signed ? { sig: o.signed, payload: o.payload } : { sig: {}, payload: raw };
}

/** Returns who signed, or throws a reason. Each nonce is accepted once. */
export function checker(pubs: Map<string, KeyObject>) {
  const seen = new Map<string, number>();
  return (headers: Record<string, string | string[] | undefined>, path: string, body: string): string => {
    const h = (k: string) => String(headers[k] ?? "");
    const from = h("x-bc-from"), ts = h("x-bc-ts"), nonce = h("x-bc-nonce"), sig = h("x-bc-sig");
    const key = pubs.get(from);
    if (!key) throw new Error(`unsigned or unknown sender "${from}"`);
    const age = Math.abs(Date.now() - Number(ts));
    if (!(age < WINDOW_MS)) throw new Error("signature too old");
    if (!/^[a-f0-9]{24}$/.test(nonce) || seen.has(nonce)) throw new Error("replayed message");
    if (!verify(null, message(from, path, ts, nonce, body), key, Buffer.from(sig, "base64"))) throw new Error("bad signature");
    const now = Date.now();
    for (const [n, t] of seen) if (now - t > WINDOW_MS) seen.delete(n);
    seen.set(nonce, now);
    return from;
  };
}

/** Who an event says it is from, if it says. Group results must come from the convener. */
export function author(e: Event, convener: string): string | null {
  switch (e.kind) {
    case "session": return e.convener;
    case "chat": return e.msg.from;
    case "withheld": case "seal": case "status": return e.from;
    case "listings": case "vote": case "decision": case "confirmed": case "record": return convener || null;
    default: return null;
  }
}
