import { createHash, randomBytes } from "node:crypto";

export function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  const keys = Object.keys(value as Record<string, unknown>).sort();
  return "{" + keys.map((k) => JSON.stringify(k) + ":" + canonical((value as Record<string, unknown>)[k])).join(",") + "}";
}

export const sha256 = (s: string): string => createHash("sha256").update(s).digest("hex");

export const newSalt = (): string => randomBytes(16).toString("hex");

export function commitment(salt: string, value: unknown): string {
  return sha256(salt + canonical(value));
}
