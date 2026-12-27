// Encryption and hashing for agent credentials. WebCrypto only; auto-generates a local key in local mode.
import fs from "node:fs";
import path from "node:path";
import { isLocalModeServer } from "./local-db/constants";
import { getDataRoot } from "./local-db/pglite.server";

function toB64(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}
function fromB64(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function toB64Url(bytes: Uint8Array): string {
  return toB64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

let cachedLocalKey: string | undefined;

function getOrCreateLocalEncryptionKey(): string {
  if (cachedLocalKey) return cachedLocalKey;
  const keyFile = path.join(getDataRoot(), ".local-encryption-key");
  try {
    if (fs.existsSync(keyFile)) {
      const existing = fs.readFileSync(keyFile, "utf8").trim();
      if (existing) {
        cachedLocalKey = existing;
        return existing;
      }
    }
  } catch {
    // fall through to generate
  }
  const generated = randomToken(32);
  try {
    fs.mkdirSync(path.dirname(keyFile), { recursive: true });
    fs.writeFileSync(keyFile, generated + "\n", { mode: 0o600 });
  } catch {
    // in-memory fallback for read-only / test environments
  }
  cachedLocalKey = generated;
  return generated;
}

async function encryptionKey(): Promise<CryptoKey> {
  const raw = process.env["TOKEN_ENCRYPTION_KEY"] || (isLocalModeServer() ? getOrCreateLocalEncryptionKey() : "");
  if (!raw) throw new Error("Server is missing its encryption key.");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw));
  return crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function encryptJson(value: unknown): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(12)));
  const data = new TextEncoder().encode(JSON.stringify(value));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await encryptionKey(), data);
  return `v1.${toB64(iv)}.${toB64(new Uint8Array(ct))}`;
}

export async function decryptJson<T>(payload: string): Promise<T> {
  const [version, iv, ct] = payload.split(".");
  if (version !== "v1" || !iv || !ct) throw new Error("Stored credentials are unreadable.");
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromB64(iv) }, await encryptionKey(), fromB64(ct));
  return JSON.parse(new TextDecoder().decode(plain)) as T;
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function randomToken(bytes = 32): string {
  return toB64Url(crypto.getRandomValues(new Uint8Array(new ArrayBuffer(bytes))));
}

export async function pkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return toB64Url(new Uint8Array(digest));
}
