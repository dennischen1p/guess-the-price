// Data storage. Uses PostgreSQL when DATABASE_URL (or POSTGRES_URL) is set, otherwise memory (local testing only).
// All tables start with "hpg_" so this app can share a database with other apps without clashing.
import crypto from "node:crypto";

export class ConflictError extends Error {}
export class NotFoundError extends Error {}

const byPosition = (a, b) => a.position - b.position || a.id - b.id;

// ---------- In-memory store (local testing only, data is lost on restart) ----------
class MemoryStore {
  constructor() {
    this.hosts = []; this.sessions = new Map(); this.games = []; this.items = []; this.players = [];
    this.ids = { host: 1, game: 1, item: 1, player: 1 };
  }
  async init() {}

  // hosts
  async createHost({ email, name, passwordHash }) {
    if (this.hosts.some((h) => h.email === email)) throw new ConflictError("email taken");
    const host = { id: this.ids.host++, email, name, passwordHash, createdAt: new Date() };
    this.hosts.push(host);
    return { ...host };
  }
  async getHostByEmail(email) { const h = this.hosts.find((x) => x.email === email); return h ? { ...h } : null; }
  async setHostPassword(id, passwordHash) {
    const h = this.hosts.find((x) => x.id === id);
    if (!h) throw new NotFoundError("host not found");
    h.passwordHash = passwordHash;
    await this.deleteHostSessions(id);
  }
  async listHosts() {
    return this.hosts.map((h) => ({
      id: h.id, email: h.email, name: h.name, createdAt: h.createdAt,
      gameCount: this.games.filter((g) => g.hostId === h.id).length,
    }));
  }
  async deleteHost(id) {
    const gameIds = this.games.filter((g) => g.hostId === id).map((g) => g.id);
    for (const gid of gameIds) await this.deleteGame(gid);
    await this.deleteHostSessions(id);
    const before = this.hosts.length;
    this.hosts = this.hosts.filter((h) => h.id !== id);
    return before !== this.hosts.length;
  }

  // sessions
  async createSession(hostId, tokenHash, expiresAt) { this.sessions.set(tokenHash, { hostId, expiresAt }); }
  async getSessionHost(tokenHash) {
    const s = this.sessions.get(tokenHash);
    if (!s || s.expiresAt <= new Date()) return null;
    const h = this.hosts.find((x) => x.id === s.hostId);
    return h ? { id: h.id, email: h.email, name: h.name } : null;
  }
  async deleteSession(tokenHash) { this.sessions.delete(tokenHash); }
  async deleteHostSessions(hostId) {
    for (const [k, s] of this.sessions) if (s.hostId === hostId) this.sessions.delete(k);
  }

  // games
  async createGame(hostId, { code, title, intro, signIn, theme }) {
    if (this.games.some((g) => g.code === code)) throw new ConflictError("code taken");
    const game = { id: this.ids.game++, code, hostId, title, intro, signIn, theme, closesAt: null, createdAt: new Date() };
    this.games.push(game);
    return { ...game };
  }
  async countGames(hostId) { return this.games.filter((g) => g.hostId === hostId).length; }
  async listGames(hostId) {
    return this.games.filter((g) => g.hostId === hostId).sort((a, b) => b.createdAt - a.createdAt || b.id - a.id).map((g) => {
      const players = this.players.filter((p) => p.gameId === g.id);
      return {
        ...g, itemCount: this.items.filter((i) => i.gameId === g.id).length,
        playerCount: players.length, finishedCount: players.filter((p) => p.finishedAt).length,
      };
    });
  }
  async getGameByCode(code) { const g = this.games.find((x) => x.code === code); return g ? { ...g } : null; }
  async updateGame(id, { title, intro, signIn, theme }) {
    const g = this.games.find((x) => x.id === id);
    if (g) Object.assign(g, { title, intro, signIn, theme });
  }
  async setClosesAt(id, closesAt) { const g = this.games.find((x) => x.id === id); if (g) g.closesAt = closesAt; }
  async deleteGame(id) {
    this.items = this.items.filter((i) => i.gameId !== id);
    this.players = this.players.filter((p) => p.gameId !== id);
    this.games = this.games.filter((g) => g.id !== id);
  }

  // items
  async listItems(gameId) {
    return this.items.filter((i) => i.gameId === gameId).sort(byPosition)
      .map(({ id, position, name, subtitle, priceCents, image, version }) => ({
        id, position, name, subtitle, priceCents, hasImage: Boolean(image), version,
      }));
  }
  async getImage(id) { const i = this.items.find((x) => x.id === id); return i?.image ? { ...i.image } : null; }
  async createItem(gameId, { name, subtitle, priceCents, image }) {
    const position = this.items.filter((i) => i.gameId === gameId).reduce((m, i) => Math.max(m, i.position), 0) + 1;
    const item = { id: this.ids.item++, gameId, position, name, subtitle, priceCents, image: image || null, version: Date.now() };
    this.items.push(item);
    return item.id;
  }
  async updateItem(gameId, id, { name, subtitle, priceCents, image }) {
    const item = this.items.find((i) => i.id === id && i.gameId === gameId);
    if (!item) throw new NotFoundError("item not found");
    Object.assign(item, { name, subtitle, priceCents, version: Date.now() });
    if (image) item.image = image;
  }
  async deleteItem(gameId, id) { this.items = this.items.filter((i) => !(i.id === id && i.gameId === gameId)); }
  async reorderItems(gameId, ids) {
    ids.forEach((id, index) => {
      const item = this.items.find((i) => i.id === id && i.gameId === gameId);
      if (item) item.position = index + 1;
    });
  }

  // players
  async countPlayers(gameId) { return this.players.filter((p) => p.gameId === gameId).length; }
  async createPlayer(gameId, name, email, playerKey) {
    if (this.players.some((p) => p.gameId === gameId && p.playerKey === playerKey)) throw new ConflictError("already played");
    const player = {
      id: this.ids.player++, gameId, name, email, playerKey, token: crypto.randomUUID(),
      startedAt: new Date(), finishedAt: null, totalDiffCents: null, guesses: [],
    };
    this.players.push(player);
    return { token: player.token };
  }
  async getPlayer(gameId, token) {
    const p = this.players.find((x) => x.token === token && x.gameId === gameId);
    if (!p) return null;
    return { name: p.name, finished: p.finishedAt !== null, guesses: p.guesses.map((g) => ({ ...g })) };
  }
  async addGuess(gameId, token, round, guessCents, priceCents, totalRounds) {
    const p = this.players.find((x) => x.token === token && x.gameId === gameId);
    if (!p) throw new NotFoundError("player not found");
    if (p.finishedAt || round !== p.guesses.length) throw new ConflictError("round not available");
    const diffCents = Math.abs(guessCents - priceCents);
    p.guesses.push({ round, guessCents, diffCents });
    const total = p.guesses.reduce((s, g) => s + g.diffCents, 0);
    if (p.guesses.length >= totalRounds) { p.finishedAt = new Date(); p.totalDiffCents = total; }
    return { diffCents, totalDiffCents: total, finished: p.finishedAt !== null };
  }
  #finishedSorted(gameId) {
    return this.players.filter((p) => p.gameId === gameId && p.finishedAt)
      .sort((a, b) => a.totalDiffCents - b.totalDiffCents || a.finishedAt - b.finishedAt);
  }
  async leaderboard(gameId) {
    return this.#finishedSorted(gameId).map((p) => ({ name: p.name, token: p.token, totalDiffCents: p.totalDiffCents }));
  }
  async listPlayers(gameId) {
    const unfinished = this.players.filter((p) => p.gameId === gameId && !p.finishedAt).sort((a, b) => a.startedAt - b.startedAt);
    return [...this.#finishedSorted(gameId), ...unfinished].map((p) => ({
      id: p.id, name: p.name, email: p.email, startedAt: p.startedAt, finishedAt: p.finishedAt,
      totalDiffCents: p.totalDiffCents, answered: p.guesses.length,
    }));
  }
  async exportRows(gameId) {
    return this.#finishedSorted(gameId).map((p) => ({
      name: p.name, email: p.email, totalDiffCents: p.totalDiffCents, startedAt: p.startedAt, finishedAt: p.finishedAt,
      guesses: p.guesses.map((g) => ({ ...g })),
    }));
  }
  async deletePlayer(gameId, id) { this.players = this.players.filter((p) => !(p.id === id && p.gameId === gameId)); }
  async deleteAllPlayers(gameId) { this.players = this.players.filter((p) => p.gameId !== gameId); }
}

// ---------- PostgreSQL store ----------
const gameFromRow = (r) => ({
  id: r.id, code: r.code, hostId: r.host_id, title: r.title, intro: r.intro, signIn: r.sign_in,
  closesAt: r.closes_at, theme: r.theme || "classic", createdAt: r.created_at,
});

class PostgresStore {
  constructor(connectionString) { this.connectionString = connectionString; }

  async init() {
    const { default: pg } = await import("pg");
    const ssl = process.env.DB_SSL === "false" ? false : { rejectUnauthorized: false };
    const max = process.env.VERCEL ? 2 : 10; // serverless runs many small instances
    this.pool = new pg.Pool({ connectionString: this.connectionString, ssl, max });
    for (let attempt = 1; ; attempt++) {
      try { await this.pool.query("SELECT 1"); break; } catch (err) {
        if (attempt >= 10) throw err;
        console.log(`Database not ready (attempt ${attempt}): ${err.message}. Retrying in 3s...`);
        await new Promise((r) => setTimeout(r, 3000));
      }
    }
    try {
      await this.pool.query(`
        CREATE TABLE IF NOT EXISTS hpg_hosts (
          id SERIAL PRIMARY KEY,
          email TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL,
          password_hash TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE TABLE IF NOT EXISTS hpg_sessions (
          token_hash TEXT PRIMARY KEY,
          host_id INTEGER NOT NULL REFERENCES hpg_hosts(id) ON DELETE CASCADE,
          expires_at TIMESTAMPTZ NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE TABLE IF NOT EXISTS hpg_games (
          id SERIAL PRIMARY KEY,
          code TEXT NOT NULL UNIQUE,
          host_id INTEGER NOT NULL REFERENCES hpg_hosts(id) ON DELETE CASCADE,
          title TEXT NOT NULL,
          intro TEXT NOT NULL DEFAULT '',
          sign_in TEXT NOT NULL DEFAULT 'name',
          closes_at TIMESTAMPTZ,
          theme TEXT NOT NULL DEFAULT 'classic',
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        ALTER TABLE hpg_games ADD COLUMN IF NOT EXISTS theme TEXT NOT NULL DEFAULT 'classic';
        CREATE INDEX IF NOT EXISTS hpg_games_host_idx ON hpg_games(host_id);
        CREATE TABLE IF NOT EXISTS hpg_items (
          id SERIAL PRIMARY KEY,
          game_id INTEGER NOT NULL REFERENCES hpg_games(id) ON DELETE CASCADE,
          position INTEGER NOT NULL DEFAULT 0,
          name TEXT NOT NULL,
          subtitle TEXT NOT NULL DEFAULT '',
          price_cents INTEGER NOT NULL,
          image_mime TEXT,
          image_data BYTEA,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS hpg_items_game_idx ON hpg_items(game_id);
        CREATE TABLE IF NOT EXISTS hpg_players (
          id SERIAL PRIMARY KEY,
          game_id INTEGER NOT NULL REFERENCES hpg_games(id) ON DELETE CASCADE,
          name TEXT NOT NULL,
          email TEXT,
          player_key TEXT NOT NULL,
          token TEXT NOT NULL UNIQUE,
          started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          finished_at TIMESTAMPTZ,
          total_diff_cents INTEGER,
          UNIQUE (game_id, player_key)
        );
        CREATE TABLE IF NOT EXISTS hpg_guesses (
          player_id INTEGER NOT NULL REFERENCES hpg_players(id) ON DELETE CASCADE,
          round INTEGER NOT NULL,
          guess_cents INTEGER NOT NULL,
          diff_cents INTEGER NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          PRIMARY KEY (player_id, round)
        );
      `);
    } catch (err) {
      // Two instances creating tables at the same moment can race; the tables exist either way.
      if (err.code !== "23505" && err.code !== "42P07") throw err;
    }
  }

  async q(text, params) { return this.pool.query(text, params); }

  // hosts
  async createHost({ email, name, passwordHash }) {
    try {
      const { rows } = await this.q(
        "INSERT INTO hpg_hosts (email, name, password_hash) VALUES ($1, $2, $3) RETURNING id, email, name", [email, name, passwordHash]);
      return rows[0];
    } catch (err) {
      if (err.code === "23505") throw new ConflictError("email taken");
      throw err;
    }
  }
  async getHostByEmail(email) {
    const { rows } = await this.q("SELECT id, email, name, password_hash FROM hpg_hosts WHERE email = $1", [email]);
    return rows.length ? { id: rows[0].id, email: rows[0].email, name: rows[0].name, passwordHash: rows[0].password_hash } : null;
  }
  async setHostPassword(id, passwordHash) {
    const res = await this.q("UPDATE hpg_hosts SET password_hash = $2 WHERE id = $1", [id, passwordHash]);
    if (res.rowCount === 0) throw new NotFoundError("host not found");
    await this.deleteHostSessions(id);
  }
  async listHosts() {
    const { rows } = await this.q(`
      SELECT h.id, h.email, h.name, h.created_at, COUNT(g.id)::int AS game_count
      FROM hpg_hosts h LEFT JOIN hpg_games g ON g.host_id = h.id GROUP BY h.id ORDER BY h.created_at DESC`);
    return rows.map((r) => ({ id: r.id, email: r.email, name: r.name, createdAt: r.created_at, gameCount: r.game_count }));
  }
  async deleteHost(id) { return (await this.q("DELETE FROM hpg_hosts WHERE id = $1", [id])).rowCount > 0; }

  // sessions
  async createSession(hostId, tokenHash, expiresAt) {
    await this.q("DELETE FROM hpg_sessions WHERE expires_at < now()");
    await this.q("INSERT INTO hpg_sessions (token_hash, host_id, expires_at) VALUES ($1, $2, $3)", [tokenHash, hostId, expiresAt]);
  }
  async getSessionHost(tokenHash) {
    const { rows } = await this.q(`
      SELECT h.id, h.email, h.name FROM hpg_sessions s JOIN hpg_hosts h ON h.id = s.host_id
      WHERE s.token_hash = $1 AND s.expires_at > now()`, [tokenHash]);
    return rows[0] || null;
  }
  async deleteSession(tokenHash) { await this.q("DELETE FROM hpg_sessions WHERE token_hash = $1", [tokenHash]); }
  async deleteHostSessions(hostId) { await this.q("DELETE FROM hpg_sessions WHERE host_id = $1", [hostId]); }

  // games
  async createGame(hostId, { code, title, intro, signIn, theme }) {
    try {
      const { rows } = await this.q(
        "INSERT INTO hpg_games (code, host_id, title, intro, sign_in, theme) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *",
        [code, hostId, title, intro, signIn, theme]);
      return gameFromRow(rows[0]);
    } catch (err) {
      if (err.code === "23505") throw new ConflictError("code taken");
      throw err;
    }
  }
  async countGames(hostId) {
    return (await this.q("SELECT COUNT(*)::int AS n FROM hpg_games WHERE host_id = $1", [hostId])).rows[0].n;
  }
  async listGames(hostId) {
    const { rows } = await this.q(`
      SELECT g.*,
        (SELECT COUNT(*)::int FROM hpg_items i WHERE i.game_id = g.id) AS item_count,
        (SELECT COUNT(*)::int FROM hpg_players p WHERE p.game_id = g.id) AS player_count,
        (SELECT COUNT(*)::int FROM hpg_players p WHERE p.game_id = g.id AND p.finished_at IS NOT NULL) AS finished_count
      FROM hpg_games g WHERE g.host_id = $1 ORDER BY g.created_at DESC, g.id DESC`, [hostId]);
    return rows.map((r) => ({
      ...gameFromRow(r), itemCount: r.item_count, playerCount: r.player_count, finishedCount: r.finished_count,
    }));
  }
  async getGameByCode(code) {
    const { rows } = await this.q("SELECT * FROM hpg_games WHERE code = $1", [code]);
    return rows.length ? gameFromRow(rows[0]) : null;
  }
  async updateGame(id, { title, intro, signIn, theme }) {
    await this.q("UPDATE hpg_games SET title = $2, intro = $3, sign_in = $4, theme = $5 WHERE id = $1", [id, title, intro, signIn, theme]);
  }
  async setClosesAt(id, closesAt) { await this.q("UPDATE hpg_games SET closes_at = $2 WHERE id = $1", [id, closesAt]); }
  async deleteGame(id) { await this.q("DELETE FROM hpg_games WHERE id = $1", [id]); }

  // items
  async listItems(gameId) {
    const { rows } = await this.q(`
      SELECT id, position, name, subtitle, price_cents, image_mime IS NOT NULL AS has_image,
             (extract(epoch FROM updated_at) * 1000)::bigint AS version
      FROM hpg_items WHERE game_id = $1 ORDER BY position ASC, id ASC`, [gameId]);
    return rows.map((r) => ({
      id: r.id, position: r.position, name: r.name, subtitle: r.subtitle, priceCents: r.price_cents,
      hasImage: r.has_image, version: Number(r.version),
    }));
  }
  async getImage(id) {
    const { rows } = await this.q("SELECT image_mime, image_data FROM hpg_items WHERE id = $1", [id]);
    if (!rows.length || !rows[0].image_mime) return null;
    return { mime: rows[0].image_mime, data: rows[0].image_data };
  }
  async createItem(gameId, { name, subtitle, priceCents, image }) {
    const { rows } = await this.q(
      `INSERT INTO hpg_items (game_id, position, name, subtitle, price_cents, image_mime, image_data)
       VALUES ($1, (SELECT COALESCE(MAX(position), 0) + 1 FROM hpg_items WHERE game_id = $1), $2, $3, $4, $5, $6) RETURNING id`,
      [gameId, name, subtitle, priceCents, image?.mime || null, image?.data || null]);
    return rows[0].id;
  }
  async updateItem(gameId, id, { name, subtitle, priceCents, image }) {
    const res = image
      ? await this.q(
          `UPDATE hpg_items SET name = $3, subtitle = $4, price_cents = $5, image_mime = $6, image_data = $7, updated_at = now()
           WHERE id = $1 AND game_id = $2`, [id, gameId, name, subtitle, priceCents, image.mime, image.data])
      : await this.q(
          "UPDATE hpg_items SET name = $3, subtitle = $4, price_cents = $5, updated_at = now() WHERE id = $1 AND game_id = $2",
          [id, gameId, name, subtitle, priceCents]);
    if (res.rowCount === 0) throw new NotFoundError("item not found");
  }
  async deleteItem(gameId, id) { await this.q("DELETE FROM hpg_items WHERE id = $1 AND game_id = $2", [id, gameId]); }
  async reorderItems(gameId, ids) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      for (let i = 0; i < ids.length; i++) {
        await client.query("UPDATE hpg_items SET position = $3 WHERE id = $1 AND game_id = $2", [ids[i], gameId, i + 1]);
      }
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  // players
  async countPlayers(gameId) {
    return (await this.q("SELECT COUNT(*)::int AS n FROM hpg_players WHERE game_id = $1", [gameId])).rows[0].n;
  }
  async createPlayer(gameId, name, email, playerKey) {
    const token = crypto.randomUUID();
    try {
      await this.q("INSERT INTO hpg_players (game_id, name, email, player_key, token) VALUES ($1, $2, $3, $4, $5)",
        [gameId, name, email, playerKey, token]);
    } catch (err) {
      if (err.code === "23505") throw new ConflictError("already played");
      throw err;
    }
    return { token };
  }
  async getPlayer(gameId, token) {
    const { rows } = await this.q("SELECT id, name, finished_at FROM hpg_players WHERE token = $1 AND game_id = $2", [token, gameId]);
    if (!rows.length) return null;
    const g = await this.q("SELECT round, guess_cents, diff_cents FROM hpg_guesses WHERE player_id = $1 ORDER BY round", [rows[0].id]);
    return {
      name: rows[0].name, finished: rows[0].finished_at !== null,
      guesses: g.rows.map((r) => ({ round: r.round, guessCents: r.guess_cents, diffCents: r.diff_cents })),
    };
  }
  async addGuess(gameId, token, round, guessCents, priceCents, totalRounds) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const { rows } = await client.query(
        "SELECT id, finished_at FROM hpg_players WHERE token = $1 AND game_id = $2 FOR UPDATE", [token, gameId]);
      if (!rows.length) throw new NotFoundError("player not found");
      const player = rows[0];
      const c = await client.query(
        "SELECT COUNT(*)::int AS n, COALESCE(SUM(diff_cents), 0)::int AS total FROM hpg_guesses WHERE player_id = $1", [player.id]);
      const { n, total } = c.rows[0];
      if (player.finished_at || round !== n) throw new ConflictError("round not available");
      const diffCents = Math.abs(guessCents - priceCents);
      await client.query("INSERT INTO hpg_guesses (player_id, round, guess_cents, diff_cents) VALUES ($1, $2, $3, $4)",
        [player.id, round, guessCents, diffCents]);
      const newTotal = total + diffCents;
      const finished = n + 1 >= totalRounds;
      if (finished) {
        await client.query("UPDATE hpg_players SET finished_at = now(), total_diff_cents = $2 WHERE id = $1", [player.id, newTotal]);
      }
      await client.query("COMMIT");
      return { diffCents, totalDiffCents: newTotal, finished };
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }
  async leaderboard(gameId) {
    const { rows } = await this.q(`
      SELECT name, token, total_diff_cents FROM hpg_players WHERE game_id = $1 AND finished_at IS NOT NULL
      ORDER BY total_diff_cents ASC, finished_at ASC LIMIT 500`, [gameId]);
    return rows.map((r) => ({ name: r.name, token: r.token, totalDiffCents: r.total_diff_cents }));
  }
  async listPlayers(gameId) {
    const { rows } = await this.q(`
      SELECT p.id, p.name, p.email, p.started_at, p.finished_at, p.total_diff_cents, COUNT(g.round)::int AS answered
      FROM hpg_players p LEFT JOIN hpg_guesses g ON g.player_id = p.id
      WHERE p.game_id = $1 GROUP BY p.id
      ORDER BY (p.finished_at IS NULL), p.total_diff_cents ASC, p.finished_at ASC, p.started_at ASC`, [gameId]);
    return rows.map((r) => ({
      id: r.id, name: r.name, email: r.email, startedAt: r.started_at, finishedAt: r.finished_at,
      totalDiffCents: r.total_diff_cents, answered: r.answered,
    }));
  }
  async exportRows(gameId) {
    const players = await this.q(`
      SELECT id, name, email, total_diff_cents, started_at, finished_at FROM hpg_players
      WHERE game_id = $1 AND finished_at IS NOT NULL ORDER BY total_diff_cents ASC, finished_at ASC`, [gameId]);
    if (!players.rows.length) return [];
    const ids = players.rows.map((p) => p.id);
    const guesses = await this.q(
      "SELECT player_id, round, guess_cents, diff_cents FROM hpg_guesses WHERE player_id = ANY($1) ORDER BY round", [ids]);
    const byPlayer = new Map(ids.map((id) => [id, []]));
    for (const g of guesses.rows) byPlayer.get(g.player_id).push({ round: g.round, guessCents: g.guess_cents, diffCents: g.diff_cents });
    return players.rows.map((p) => ({
      name: p.name, email: p.email, totalDiffCents: p.total_diff_cents, startedAt: p.started_at, finishedAt: p.finished_at,
      guesses: byPlayer.get(p.id),
    }));
  }
  async deletePlayer(gameId, id) { await this.q("DELETE FROM hpg_players WHERE id = $1 AND game_id = $2", [id, gameId]); }
  async deleteAllPlayers(gameId) { await this.q("DELETE FROM hpg_players WHERE game_id = $1", [gameId]); }
}

function createStore() {
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL || process.env.POSTGRES_URI;
  if (url) { console.log("Using PostgreSQL storage."); return new PostgresStore(url); }
  if (process.env.VERCEL) {
    throw new Error("DATABASE_URL is not set. Connect a Neon (Postgres) database to this Vercel project, then redeploy.");
  }
  console.warn("DATABASE_URL is not set. Using in-memory storage (data is lost on restart).");
  return new MemoryStore();
}

let readyPromise = null;
export function getStore() {
  if (!readyPromise) {
    readyPromise = (async () => { const s = createStore(); await s.init(); return s; })()
      .catch((err) => { readyPromise = null; throw err; });
  }
  return readyPromise;
}
