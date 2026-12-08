// Player-facing API: /api/play?action=...&g=CODE
import { getStore, ConflictError, NotFoundError } from "./store.js";
import { CLOSED_ERROR, NOT_FOUND, cleanCode, cleanEmail, cleanName, imageUrl, parseMoneyToCents, publicGameSettings, gameSchedule } from "./common.js";

async function loadGame(store, rawCode) {
  const code = cleanCode(rawCode);
  return code ? store.getGameByCode(code) : null;
}

async function playerState(store, game, token, items) {
  if (typeof token !== "string" || !token) return null;
  const p = await store.getPlayer(game.id, token);
  if (!p) return null;
  return {
    name: p.name,
    finished: p.finished,
    totalDiffCents: p.guesses.reduce((s, g) => s + g.diffCents, 0),
    // Prices are revealed only for rounds already answered
    answered: p.guesses.map((g) => ({ ...g, priceCents: items[g.round]?.priceCents ?? null })),
    nextRound: p.finished ? null : p.guesses.length,
  };
}

async function config({ query }) {
  const store = await getStore();
  const game = await loadGame(store, query.g);
  if (!game) return NOT_FOUND;
  const items = await store.listItems(game.id);
  return {
    status: 200,
    body: { ...publicGameSettings(game), items: items.map((i) => ({ id: i.id, name: i.name, subtitle: i.subtitle, image: imageUrl(i) })) },
  };
}

async function leaderboard({ query }) {
  const store = await getStore();
  const game = await loadGame(store, query.g);
  if (!game) return NOT_FOUND;
  const rows = await store.leaderboard(game.id);
  const token = typeof query.token === "string" && query.token ? query.token : null;
  return {
    status: 200,
    body: {
      // Tokens and emails never leave the server; "me" only marks the viewer's own row.
      leaderboard: rows.map((r, i) => ({ rank: i + 1, name: r.name, totalDiffCents: r.totalDiffCents, me: token !== null && r.token === token })),
      ...gameSchedule(game),
    },
  };
}

async function start({ query, body }) {
  const store = await getStore();
  const game = await loadGame(store, query.g);
  if (!game) return NOT_FOUND;
  if (gameSchedule(game).closed) return { status: 403, body: CLOSED_ERROR };
  const items = await store.listItems(game.id);
  if (items.length === 0) return { status: 409, body: { error: "The host hasn't added any items yet." } };

  const signIn = game.signIn === "email" ? "email" : "name";
  const name = cleanName(body?.name);
  if (!name) return { status: 400, body: { error: "Enter your name (up to 60 characters).", field: "name" } };
  let email = null;
  if (signIn === "email") {
    email = cleanEmail(body?.email);
    if (!email) return { status: 400, body: { error: "Enter a valid email, like jane@example.com.", field: "email" } };
  }
  const playerKey = signIn === "email" ? `email:${email}` : `name:${name.toLowerCase()}`;
  try {
    const { token } = await store.createPlayer(game.id, name, email, playerKey);
    return { status: 201, body: { token, game: await playerState(store, game, token, items) } };
  } catch (err) {
    if (!(err instanceof ConflictError)) throw err;
    const what = signIn === "email" ? "This email has" : "This name has";
    return { status: 409, body: { error: `${what} already been used to play. Each person gets one attempt.`, field: signIn } };
  }
}

async function getGame({ query }) {
  const store = await getStore();
  const game = await loadGame(store, query.g);
  if (!game) return NOT_FOUND;
  const items = await store.listItems(game.id);
  const state = await playerState(store, game, query.token, items);
  if (!state) return { status: 404, body: { error: "Game not found." } };
  return { status: 200, body: { game: state } };
}

async function guess({ query, body }) {
  const store = await getStore();
  const game = await loadGame(store, query.g);
  if (!game) return NOT_FOUND;
  if (gameSchedule(game).closed) return { status: 403, body: CLOSED_ERROR };
  const items = await store.listItems(game.id);
  const token = typeof body?.token === "string" ? body.token : "";
  const round = Number(body?.round);
  if (!Number.isInteger(round) || round < 0 || round >= items.length) return { status: 400, body: { error: "Invalid round." } };
  const guessCents = parseMoneyToCents(body?.guess);
  if (guessCents === null) return { status: 400, body: { error: "Enter a price like 12 or 12.50 (up to 2 decimal places)." } };
  try {
    const result = await store.addGuess(game.id, token, round, guessCents, items[round].priceCents, items.length);
    return { status: 200, body: { round, guessCents, priceCents: items[round].priceCents, ...result } };
  } catch (err) {
    if (err instanceof NotFoundError) return { status: 404, body: { error: "Game not found." } };
    if (err instanceof ConflictError) {
      return { status: 409, body: { error: "That round is not available. Resyncing your game.", game: await playerState(store, game, token, items) } };
    }
    throw err;
  }
}

export async function image({ query }) {
  const id = Number(query.id);
  if (!Number.isInteger(id) || id < 1) return { status: 404, body: { error: "Not found." } };
  const store = await getStore();
  const img = await store.getImage(id);
  if (!img) return { status: 404, body: { error: "Not found." } };
  return { status: 200, raw: { contentType: img.mime, body: img.data, cacheControl: "public, max-age=31536000, immutable" } };
}

export const playRoutes = {
  "GET config": config,
  "GET leaderboard": leaderboard,
  "POST start": start,
  "GET game": getGame,
  "POST guess": guess,
};
export const imageRoutes = { "GET ": image, "GET image": image };
