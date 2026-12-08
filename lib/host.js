// Host (organizer) API: /api/host?action=...  Hosts sign in with their own email and password.
import { getStore, ConflictError, NotFoundError } from "./store.js";
import { hashPassword, verifyPassword, createSession, sessionHost, endSession, safeEqual, slowDown, MIN_PASSWORD } from "./auth.js";
import { DEFAULT_INTRO, DEFAULT_TITLE, cleanTheme, cleanCode, cleanEmail, cleanName, gameSchedule, imageUrl, newGameCode, parseMoneyToCents } from "./common.js";

const MAX_GAMES = 10;
const MAX_ITEMS = 30;
const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
const UNAUTHORIZED = { status: 401, body: { error: "Please log in again." } };
const NO_GAME = { status: 404, body: { error: "That game doesn't exist or isn't yours." } };
const LOCKED = {
  status: 409,
  body: {
    error: "Items can't be changed after people have started playing, because it would make scores unfair. Use \"Reset all results\" first.",
    locked: true,
  },
};

// ---------- Accounts ----------
export const signupRequiresCode = () => Boolean(process.env.HOST_SIGNUP_CODE);

async function info() {
  return { status: 200, body: { signupRequiresCode: signupRequiresCode(), minPassword: MIN_PASSWORD } };
}

async function signup({ body }) {
  if (signupRequiresCode() && !safeEqual(String(body?.signupCode ?? "").trim(), process.env.HOST_SIGNUP_CODE.trim())) {
    await slowDown();
    return { status: 403, body: { error: "That invite code isn't right. Ask the site owner for it.", field: "code" } };
  }
  const name = cleanName(body?.name);
  if (!name) return { status: 400, body: { error: "Enter your name.", field: "name" } };
  const email = cleanEmail(body?.email);
  if (!email) return { status: 400, body: { error: "Enter a valid email.", field: "email" } };
  const password = typeof body?.password === "string" ? body.password : "";
  if (password.length < MIN_PASSWORD || password.length > 200) {
    return { status: 400, body: { error: `Use a password with at least ${MIN_PASSWORD} characters.`, field: "password" } };
  }
  const store = await getStore();
  try {
    const host = await store.createHost({ email, name, passwordHash: await hashPassword(password) });
    return { status: 201, body: { token: await createSession(host.id), host: { name: host.name, email: host.email } } };
  } catch (err) {
    if (err instanceof ConflictError) return { status: 409, body: { error: "An account with this email already exists. Log in instead.", field: "email" } };
    throw err;
  }
}

async function login({ body }) {
  const email = cleanEmail(body?.email);
  const password = typeof body?.password === "string" ? body.password : "";
  const store = await getStore();
  const host = email ? await store.getHostByEmail(email) : null;
  if (!host || !(await verifyPassword(password, host.passwordHash))) {
    await slowDown();
    return { status: 401, body: { error: "Email or password is incorrect." } };
  }
  return { status: 200, body: { token: await createSession(host.id), host: { name: host.name, email: host.email } } };
}

async function logout({ headers }) {
  await endSession(headers);
  return { status: 200, body: { ok: true } };
}

async function changePassword({ headers, body }) {
  const host = await sessionHost(headers);
  if (!host) return UNAUTHORIZED;
  const store = await getStore();
  const full = await store.getHostByEmail(host.email);
  if (!(await verifyPassword(String(body?.currentPassword ?? ""), full.passwordHash))) {
    await slowDown();
    return { status: 400, body: { error: "Your current password is incorrect." } };
  }
  const next = typeof body?.newPassword === "string" ? body.newPassword : "";
  if (next.length < MIN_PASSWORD || next.length > 200) return { status: 400, body: { error: `Use at least ${MIN_PASSWORD} characters.` } };
  await store.setHostPassword(host.id, await hashPassword(next)); // also signs out other devices
  return { status: 200, body: { token: await createSession(host.id) } };
}

// ---------- Games list ----------
async function me({ headers }) {
  const host = await sessionHost(headers);
  if (!host) return UNAUTHORIZED;
  const store = await getStore();
  const games = await store.listGames(host.id);
  return {
    status: 200,
    body: {
      host: { name: host.name, email: host.email },
      maxGames: MAX_GAMES,
      games: games.map((g) => ({
        code: g.code, title: g.title, theme: cleanTheme(g.theme), itemCount: g.itemCount, playerCount: g.playerCount, finishedCount: g.finishedCount,
        createdAt: g.createdAt, ...gameSchedule(g),
      })),
    },
  };
}

async function createGame({ headers, body }) {
  const host = await sessionHost(headers);
  if (!host) return UNAUTHORIZED;
  const store = await getStore();
  if ((await store.countGames(host.id)) >= MAX_GAMES) {
    return { status: 400, body: { error: `You can have up to ${MAX_GAMES} games. Delete an old one first.` } };
  }
  const title = (typeof body?.title === "string" ? body.title.trim().slice(0, 80) : "") || DEFAULT_TITLE;
  const theme = cleanTheme(body?.theme);
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const game = await store.createGame(host.id, { code: newGameCode(), title, intro: DEFAULT_INTRO, signIn: "name", theme });
      return { status: 201, body: { code: game.code } };
    } catch (err) {
      if (!(err instanceof ConflictError)) throw err;
    }
  }
  throw new Error("Could not create a unique game code");
}

// ---------- One game ----------
// Loads the host and the game, and checks the game belongs to them.
async function hostGame(headers, rawCode) {
  const host = await sessionHost(headers);
  if (!host) return { error: UNAUTHORIZED };
  const code = cleanCode(rawCode);
  const store = await getStore();
  const game = code ? await store.getGameByCode(code) : null;
  if (!game || game.hostId !== host.id) return { error: NO_GAME };
  return { host, game, store };
}

async function overviewFor(store, game) {
  const [items, players] = await Promise.all([store.listItems(game.id), store.listPlayers(game.id)]);
  let rank = 0;
  return {
    status: 200,
    body: {
      settings: { code: game.code, title: game.title, intro: game.intro, theme: cleanTheme(game.theme), signIn: game.signIn === "email" ? "email" : "name", ...gameSchedule(game) },
      locked: players.length > 0,
      items: items.map((i) => ({ id: i.id, name: i.name, subtitle: i.subtitle, priceCents: i.priceCents, image: imageUrl(i) })),
      maxItems: MAX_ITEMS,
      players: players.map((p) => ({
        id: p.id, rank: p.finishedAt ? ++rank : null, name: p.name, email: p.email || null,
        finished: Boolean(p.finishedAt), answered: p.answered, totalDiffCents: p.totalDiffCents,
      })),
    },
  };
}

// Wraps a game action: checks access, runs it, then returns the fresh overview.
function gameAction(fn, { needsUnlocked = false } = {}) {
  return async (ctx) => {
    const { error, game, store } = await hostGame(ctx.headers, ctx.query.g);
    if (error) return error;
    if (needsUnlocked && (await store.countPlayers(game.id)) > 0) return LOCKED;
    const result = await fn({ ...ctx, game, store });
    if (result) return result;
    const fresh = await store.getGameByCode(game.code);
    return overviewFor(store, fresh || game);
  };
}

const overview = gameAction(async () => null);

const saveSettings = gameAction(async ({ body, game, store }) => {
  const title = typeof body?.title === "string" ? body.title.trim().slice(0, 80) : "";
  const intro = typeof body?.intro === "string" ? body.intro.trim().slice(0, 600) : "";
  const signIn = body?.signIn === "email" ? "email" : "name";
  await store.updateGame(game.id, { title: title || DEFAULT_TITLE, intro, signIn, theme: cleanTheme(body?.theme) });
});

const setClosesAt = gameAction(async ({ body, game, store }) => {
  if (body?.closesAt === null) return void (await store.setClosesAt(game.id, null));
  const date = new Date(body?.closesAt);
  if (typeof body?.closesAt !== "string" || Number.isNaN(date.getTime())) return { status: 400, body: { error: "Enter a valid date and time." } };
  await store.setClosesAt(game.id, date);
});

function detectImageMime(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buf.length > 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  return null;
}

function parseItemBody(body, { requireImage }) {
  const name = typeof body?.name === "string" ? body.name.replace(/\s+/g, " ").trim() : "";
  if (!name || name.length > 100) return { error: "Enter an item name (up to 100 characters)." };
  const subtitle = typeof body?.subtitle === "string" ? body.subtitle.trim().slice(0, 200) : "";
  const priceCents = parseMoneyToCents(body?.price);
  if (priceCents === null) return { error: "Enter a price like 12 or 12.99." };
  let image = null;
  if (typeof body?.imageBase64 === "string" && body.imageBase64) {
    const data = Buffer.from(body.imageBase64, "base64");
    if (data.length === 0 || data.length > MAX_IMAGE_BYTES) return { error: "That image is too large. Try a smaller photo." };
    const mime = detectImageMime(data);
    if (!mime) return { error: "Use a JPG, PNG, or WebP image." };
    image = { mime, data };
  } else if (requireImage) {
    return { error: "Add a photo for this item." };
  }
  return { item: { name, subtitle, priceCents, image } };
}

const createItem = gameAction(async ({ body, game, store }) => {
  if ((await store.listItems(game.id)).length >= MAX_ITEMS) return { status: 400, body: { error: `You can add up to ${MAX_ITEMS} items.` } };
  const parsed = parseItemBody(body, { requireImage: true });
  if (parsed.error) return { status: 400, body: { error: parsed.error } };
  await store.createItem(game.id, parsed.item);
}, { needsUnlocked: true });

const updateItem = gameAction(async ({ query, body, game, store }) => {
  const id = Number(query.id);
  if (!Number.isInteger(id) || id < 1) return { status: 400, body: { error: "Missing item id." } };
  const parsed = parseItemBody(body, { requireImage: false });
  if (parsed.error) return { status: 400, body: { error: parsed.error } };
  try {
    await store.updateItem(game.id, id, parsed.item);
  } catch (err) {
    if (err instanceof NotFoundError) return { status: 404, body: { error: "Item not found." } };
    throw err;
  }
}, { needsUnlocked: true });

const deleteItem = gameAction(async ({ query, game, store }) => {
  await store.deleteItem(game.id, Number(query.id));
}, { needsUnlocked: true });

const reorderItems = gameAction(async ({ body, game, store }) => {
  const ids = Array.isArray(body?.ids) ? body.ids.map(Number) : [];
  const existing = (await store.listItems(game.id)).map((i) => i.id);
  const sameSet = ids.length === existing.length && new Set(ids).size === ids.length && existing.every((id) => ids.includes(id));
  if (!sameSet) return { status: 400, body: { error: "The item list changed. Refresh and try again." } };
  await store.reorderItems(game.id, ids);
}, { needsUnlocked: true });

const deletePlayer = gameAction(async ({ query, game, store }) => {
  const id = Number(query.id);
  if (!Number.isInteger(id) || id < 1) return { status: 400, body: { error: "Missing player id." } };
  await store.deletePlayer(game.id, id);
});

const resetResults = gameAction(async ({ body, game, store }) => {
  if (body?.confirm !== "RESET") return { status: 400, body: { error: "Type RESET to confirm." } };
  await store.deleteAllPlayers(game.id);
});

async function deleteGame(ctx) {
  const { error, game, store } = await hostGame(ctx.headers, ctx.query.g);
  if (error) return error;
  if (ctx.body?.confirm !== "DELETE") return { status: 400, body: { error: "Type DELETE to confirm." } };
  await store.deleteGame(game.id);
  return { status: 200, body: { ok: true } };
}

// ---------- CSV export ----------
function csvCell(value) {
  let text = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`; // stop spreadsheets running formulas
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
const dollars = (cents) => (cents === null || cents === undefined ? "" : (cents / 100).toFixed(2));
const iso = (d) => (d ? new Date(d).toISOString() : "");

async function exportCsv(ctx) {
  const { error, game, store } = await hostGame(ctx.headers, ctx.query.g);
  if (error) return error;
  const [rows, items] = await Promise.all([store.exportRows(game.id), store.listItems(game.id)]);
  const header = ["Rank", "Name", "Email", "Total Difference", "Started (UTC)", "Finished (UTC)"];
  for (const item of items) header.push(`${item.name} - Guess`, `${item.name} - Actual`, `${item.name} - Difference`);
  const lines = [header.map(csvCell).join(",")];
  rows.forEach((r, i) => {
    const cells = [i + 1, r.name, r.email || "", dollars(r.totalDiffCents), iso(r.startedAt), iso(r.finishedAt)];
    items.forEach((item, round) => {
      const g = r.guesses.find((x) => x.round === round);
      cells.push(dollars(g?.guessCents), dollars(item.priceCents), dollars(g?.diffCents));
    });
    lines.push(cells.map(csvCell).join(","));
  });
  return {
    status: 200,
    raw: {
      contentType: "text/csv; charset=utf-8",
      filename: `price-game-${game.code}-${new Date().toISOString().slice(0, 10)}.csv`,
      body: "\uFEFF" + lines.join("\r\n") + "\r\n",
    },
  };
}

export const hostRoutes = {
  "GET info": info,
  "POST signup": signup,
  "POST login": login,
  "POST logout": logout,
  "POST password": changePassword,
  "GET me": me,
  "POST create-game": createGame,
  "GET overview": overview,
  "POST settings": saveSettings,
  "POST closes-at": setClosesAt,
  "POST item": createItem,
  "PUT item": updateItem,
  "DELETE item": deleteItem,
  "POST items-order": reorderItems,
  "DELETE player": deletePlayer,
  "POST reset": resetResults,
  "POST delete-game": deleteGame,
  "GET export": exportCsv,
};
