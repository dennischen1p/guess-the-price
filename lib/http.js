// Turns a table of routes like { "GET config": fn } into a Vercel function. The action comes from ?action=...
export function vercelHandler(routes) {
  return async function (req, res) {
    const query = req.query || {};
    const fn = routes[`${req.method} ${query.action || ""}`];
    if (!fn) {
      res.setHeader("Cache-Control", "no-store");
      return res.status(404).json({ error: "Not found." });
    }
    try {
      let body = req.body;
      if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = {}; } }
      const result = await fn({ query, body: body || {}, headers: req.headers || {} });
      return sendVercel(res, result);
    } catch (err) {
      console.error(err);
      res.setHeader("Cache-Control", "no-store");
      return res.status(500).json({ error: "Something went wrong. Please try again." });
    }
  };
}

function sendVercel(res, result) {
  if (result.raw) {
    res.setHeader("Content-Type", result.raw.contentType);
    res.setHeader("Cache-Control", result.raw.cacheControl || "no-store");
    if (result.raw.filename) res.setHeader("Content-Disposition", `attachment; filename="${result.raw.filename}"`);
    return res.status(result.status).send(result.raw.body);
  }
  res.setHeader("Cache-Control", "no-store");
  return res.status(result.status).json(result.body);
}
