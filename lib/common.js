// Helpers shared by the player, host, and site-owner APIs.
export const DEFAULT_TITLE = "The Holiday Price Is Right";
export const DEFAULT_INTRO =
  "Guess the price of each item. Each round, we add up how far off you were, whether you guessed over or under. The lowest total difference tops the leaderboard. You only get one try!";
export const THEMES = ["classic", "winter", "cabin", "candy", "gingerbread", "lights", "midnight", "aurora"];
export const cleanTheme = (raw) => (THEMES.includes(raw) ? raw : "classic");
export const CLOSED_ERROR = { error: "Submissions are closed. Thanks for playing!", closed: true };
export const NOT_FOUND = { status: 404, body: { error: "We couldn't find that game. Check the link or code." } };

export const imageUrl = (item) => (item.hasImage ? `/api/image?id=${item.id}&v=${item.version}` : null);

// Game codes: 6 characters, no look-alikes (0/o, 1/l/i).
const CODE_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
export function newGameCode() {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join("");
}
export function cleanCode(raw) {
  const code = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  return /^[a-z0-9]{4,12}$/.test(code) ? code : null;
}

export function cleanEmail(raw) {
  if (typeof raw !== "string") return null;
  const email = raw.trim().toLowerCase();
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

export function cleanName(raw, max = 60) {
  if (typeof raw !== "string") return null;
  const name = raw.replace(/\s+/g, " ").trim();
  return name.length >= 1 && name.length <= max ? name : null;
}

// Accepts "12", "12.5", "12.50", "$1,234.99". Max 2 decimals. Returns cents or null.
export function parseMoneyToCents(raw) {
  const text = String(raw ?? "").replace(/[$,\s]/g, "");
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(text)) return null;
  const [whole, frac = ""] = text.split(".");
  return Number(whole) * 100 + Number(frac.padEnd(2, "0"));
}

export function gameSchedule(game) {
  const closesAt = game.closesAt ? new Date(game.closesAt) : null;
  const now = new Date();
  return {
    closesAt: closesAt ? closesAt.toISOString() : null,
    closed: closesAt ? now >= closesAt : false,
    serverTime: now.toISOString(),
  };
}

export const publicGameSettings = (game) => ({
  code: game.code, title: game.title, intro: game.intro, theme: cleanTheme(game.theme), signIn: game.signIn === "email" ? "email" : "name", ...gameSchedule(game),
});
