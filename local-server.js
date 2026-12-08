// Standalone server for local testing or Docker hosts only. Vercel ignores this file and uses the api/ folder.
import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getStore } from "./lib/store.js";
import { playRoutes, imageRoutes } from "./lib/play.js";
import { hostRoutes } from "./lib/host.js";
import { ownerRoutes } from "./lib/owner.js";

const PORT = Number(process.env.PORT || 8080);
const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "public");
const API = { "/api/play": playRoutes, "/api/image": imageRoutes, "/api/host": hostRoutes, "/api/owner": ownerRoutes };
const PAGES = { "/": "/index.html", "/play": "/play.html", "/host": "/host.html", "/owner": "/owner.html" };
const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".svg": "image/svg+xml", ".ico": "image/x-icon",
};

async function readJson(req, limit) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error("Body too large");
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return {}; }
}

async function serveStatic(res, url) {
  let rel = decodeURIComponent(url.pathname);
  rel = PAGES[rel] || rel;
  const filePath = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!filePath.startsWith(PUBLIC_DIR + path.sep)) { res.writeHead(403); return res.end("Forbidden"); }
  try {
    const data = await fs.readFile(filePath);
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream", "Cache-Control": ext === ".html" ? "no-cache" : "public, max-age=300" });
    res.end(data);
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("Not found");
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  try {
    if (url.pathname === "/healthz") { res.writeHead(200); return res.end("ok"); }
    const routes = API[url.pathname];
    if (routes) {
      const query = Object.fromEntries(url.searchParams);
      const fn = routes[`${req.method} ${query.action || ""}`];
      const body = req.method === "GET" || req.method === "HEAD" ? {} : await readJson(req, 6 * 1024 * 1024);
      const result = fn ? await fn({ query, body, headers: req.headers }) : { status: 404, body: { error: "Not found." } };
      if (result.raw) {
        const headers = { "Content-Type": result.raw.contentType, "Cache-Control": result.raw.cacheControl || "no-store" };
        if (result.raw.filename) headers["Content-Disposition"] = `attachment; filename="${result.raw.filename}"`;
        res.writeHead(result.status, headers);
        return res.end(result.raw.body);
      }
      res.writeHead(result.status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      return res.end(JSON.stringify(result.body));
    }
    if (req.method === "GET" || req.method === "HEAD") return serveStatic(res, url);
    res.writeHead(405);
    res.end();
  } catch (err) {
    console.error(err);
    if (!res.headersSent) {
      res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: "Something went wrong. Please try again." }));
    }
  }
});

await getStore(); // connect and create tables before accepting traffic
server.listen(PORT, () => console.log(`Holiday price game running on port ${PORT}`));
