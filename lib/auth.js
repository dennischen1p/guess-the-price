// Password hashing and host sessions.
import crypto from "node:crypto";
import { promisify } from "node:util";
import { getStore } from "./store.js";

const scrypt = promisify(crypto.scrypt);
const SESSION_DAYS = 30;
export const MIN_PASSWORD = 8;

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password, salt, 64);
  return `scrypt$${salt.toString("base64")}$${hash.toString("base64")}`;
}

export async function verifyPassword(password, stored) {
  const [kind, saltB64, hashB64] = String(stored || "").split("$");
  if (kind !== "scrypt" || !saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, "base64");
  const actual = await scrypt(password, Buffer.from(saltB64, "base64"), expected.length);
  return crypto.timingSafeEqual(actual, expected);
}

const hashToken = (token) => crypto.createHash("sha256").update(token).digest("hex");

export async function createSession(hostId) {
  const token = crypto.randomBytes(32).toString("base64url");
  const store = await getStore();
  await store.createSession(hostId, hashToken(token), new Date(Date.now() + SESSION_DAYS * 86400000));
  return token;
}

function bearer(headers) {
  const value = headers?.authorization || headers?.Authorization || "";
  const m = /^Bearer\s+(\S+)$/i.exec(value);
  return m ? m[1] : null;
}

export async function sessionHost(headers) {
  const token = bearer(headers);
  if (!token) return null;
  const store = await getStore();
  return store.getSessionHost(hashToken(token));
}

export async function endSession(headers) {
  const token = bearer(headers);
  if (token) await (await getStore()).deleteSession(hashToken(token));
}

// Compares two secrets without leaking timing information.
export function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || !a || !b) return false;
  const x = crypto.createHash("sha256").update(a).digest();
  const y = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(x, y);
}

export const slowDown = () => new Promise((r) => setTimeout(r, 600));
