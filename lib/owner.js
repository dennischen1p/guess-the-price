// Site owner API: /api/owner?action=...  Uses the ADMIN_KEY environment variable.
// Lets the person who deployed the site see hosts, reset a forgotten password, or remove an account.
import crypto from "node:crypto";
import { getStore } from "./store.js";
import { hashPassword, safeEqual, slowDown } from "./auth.js";

async function check(headers) {
  if (!process.env.ADMIN_KEY) return { status: 503, body: { error: "ADMIN_KEY is not set on the server. Add it in Vercel, then redeploy." } };
  if (!safeEqual(headers?.["x-admin-key"], process.env.ADMIN_KEY)) {
    await slowDown();
    return { status: 401, body: { error: "Incorrect site owner key." } };
  }
  return null;
}

async function hosts({ headers }) {
  const denied = await check(headers);
  if (denied) return denied;
  const store = await getStore();
  return { status: 200, body: { hosts: await store.listHosts() } };
}

async function resetPassword({ headers, query }) {
  const denied = await check(headers);
  if (denied) return denied;
  const id = Number(query.id);
  if (!Number.isInteger(id) || id < 1) return { status: 400, body: { error: "Missing host id." } };
  const temp = crypto.randomBytes(9).toString("base64url"); // 12 characters
  const store = await getStore();
  await store.setHostPassword(id, await hashPassword(temp));
  return { status: 200, body: { temporaryPassword: temp } };
}

async function deleteHost({ headers, query }) {
  const denied = await check(headers);
  if (denied) return denied;
  const store = await getStore();
  await store.deleteHost(Number(query.id));
  return hosts({ headers });
}

export const ownerRoutes = {
  "GET hosts": hosts,
  "POST reset-password": resetPassword,
  "DELETE host": deleteHost,
};
