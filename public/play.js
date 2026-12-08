const GAME_CODE = (new URLSearchParams(location.search).get("g") || "").trim().toLowerCase();
const TOKEN_KEY = `holiday-price-game-token-${GAME_CODE}`;
const THEME_KEY = `holiday-price-game-theme-${GAME_CODE}`;
// Show the last-seen theme right away so the page doesn't flash a different one while loading.
if (localStorage.getItem(THEME_KEY)) document.body.dataset.theme = localStorage.getItem(THEME_KEY);
const SCREENS = ["screen-loading", "screen-notfound", "screen-empty", "screen-closed", "screen-name", "screen-round", "screen-done"];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const $ = (id) => document.getElementById(id);

const state = {
  config: null,
  items: [],
  token: localStorage.getItem(TOKEN_KEY),
  game: null,
  round: 0,
  lastResult: null,
  closesAt: null,
  closed: false,
  clockOffsetMs: 0,
};

const money = (cents) => `$${(cents / 100).toFixed(2)}`;

async function api(action, params = "", options = {}) {
  const path = `/api/play?action=${action}&g=${encodeURIComponent(GAME_CODE)}${params}`;
  const res = await fetch(path, { ...options, headers: { "Content-Type": "application/json", ...(options.headers || {}) } });
  let body = {};
  try { body = await res.json(); } catch { /* ignore */ }
  return { ok: res.ok, status: res.status, body };
}

function show(screen) {
  for (const id of SCREENS) $(id).hidden = id !== screen;
}

// ---------- Closing time ----------
function applySchedule(info) {
  if (!info || !("closed" in info)) return;
  state.closesAt = info.closesAt ? new Date(info.closesAt) : null;
  if (info.serverTime) state.clockOffsetMs = new Date(info.serverTime).getTime() - Date.now();
  const wasClosed = state.closed;
  state.closed = Boolean(info.closed);
  renderDeadline();
  if (state.closed && !wasClosed) onClosed();
  if (!state.closed && wasClosed) location.reload(); // reopened by the organizer
}

function formatCountdown(ms) {
  const totalMinutes = Math.max(0, Math.ceil(ms / 60000));
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes} min`;
}

function renderDeadline() {
  const banner = $("deadline-banner");
  if (!state.closesAt) { banner.hidden = true; return; }
  const when = state.closesAt.toLocaleString(undefined, {
    weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short",
  });
  const remaining = state.closesAt.getTime() - (Date.now() + state.clockOffsetMs);
  if (state.closed || remaining <= 0) {
    banner.textContent = `Submissions closed on ${when}.`;
    banner.classList.add("closed");
  } else {
    banner.textContent = `Submissions close ${when} (${formatCountdown(remaining)} left).`;
    banner.classList.remove("closed");
  }
  banner.hidden = false;
}

function tickDeadline() {
  if (!state.closesAt || state.closed) return;
  if (state.closesAt.getTime() - (Date.now() + state.clockOffsetMs) <= 0) {
    state.closed = true;
    onClosed();
  }
  renderDeadline();
}

function onClosed() {
  $("lb-title").textContent = "Final leaderboard";
  if (state.game?.finished) return;
  if (state.game && state.game.answered.length > 0) {
    $("closed-copy").textContent =
      "Submissions closed before you finished every item, so this game won't appear on the leaderboard. Thanks for playing!";
  }
  show("screen-closed");
}

// ---------- Leaderboard ----------
async function loadLeaderboard() {
  const query = state.token ? `&token=${encodeURIComponent(state.token)}` : "";
  const { ok, body } = await api("leaderboard", query).catch(() => ({ ok: false }));
  const status = $("lb-status");
  if (!ok) {
    status.textContent = "Could not load the leaderboard. Retrying...";
    status.hidden = false;
    return null;
  }
  if (state.config) applySchedule(body);
  $("lb-list").replaceChildren(
    ...body.leaderboard.map((row) => {
      const li = document.createElement("li");
      if (row.me) li.classList.add("me");
      const rank = document.createElement("span");
      rank.className = "lb-rank";
      rank.textContent = `#${row.rank}`;
      const name = document.createElement("span");
      name.className = "lb-name";
      name.textContent = row.name;
      name.title = row.name;
      const total = document.createElement("span");
      total.className = "lb-total";
      total.textContent = money(row.totalDiffCents);
      li.append(rank, name, total);
      return li;
    }),
  );
  status.textContent = "No one has finished yet. Be the first!";
  status.hidden = body.leaderboard.length > 0;
  return body.leaderboard;
}

// ---------- Rendering ----------
function renderProgress() {
  $("progress").replaceChildren(
    ...state.items.map((_, i) => {
      const s = document.createElement("span");
      if (i < state.game.answered.length) s.className = "done";
      else if (i === state.round) s.className = "current";
      return s;
    }),
  );
}

function renderRound() {
  const item = state.items[state.round];
  show("screen-round");
  $("round-label").textContent = `${state.game.name} | Item ${state.round + 1} of ${state.items.length}`;
  $("running-total").textContent = `Total difference so far: ${money(state.game.totalDiffCents)}`;
  const img = $("item-image");
  img.hidden = !item.image;
  if (item.image) { img.src = item.image; img.alt = item.name; }
  $("item-eyebrow").textContent = `Item ${state.round + 1}`;
  $("item-name").textContent = item.name;
  $("item-subtitle").textContent = item.subtitle || "";
  $("item-subtitle").hidden = !item.subtitle;
  renderProgress();

  if (state.lastResult && state.lastResult.round === state.round) {
    const r = state.lastResult;
    $("guess-form").hidden = true;
    $("reveal").hidden = false;
    $("reveal-price").textContent = money(r.priceCents);
    $("reveal-guess").textContent = money(r.guessCents);
    $("reveal-diff").textContent = money(r.diffCents);
    $("reveal-total").textContent = money(r.totalDiffCents);
    $("next-btn").textContent = r.finished ? "See my results" : "Next item";
    $("next-btn").focus();
  } else {
    $("guess-form").hidden = false;
    $("reveal").hidden = true;
    $("guess-input").value = "";
    $("guess-error").hidden = true;
    $("guess-input").focus();
  }
}

async function renderDone() {
  show("screen-done");
  $("done-name").textContent = state.game.name;
  $("done-total").textContent = money(state.game.totalDiffCents);
  $("breakdown-body").replaceChildren(
    ...state.game.answered.map((g) => {
      const tr = document.createElement("tr");
      const cells = [
        [state.items[g.round]?.name ?? `Item ${g.round + 1}`, ""],
        [money(g.guessCents), "num"],
        [g.priceCents === null ? "-" : money(g.priceCents), "num"],
        [money(g.diffCents), "num"],
      ];
      for (const [text, cls] of cells) {
        const td = document.createElement("td");
        td.textContent = text;
        if (cls) td.className = cls;
        tr.append(td);
      }
      return tr;
    }),
  );
  const board = await loadLeaderboard();
  const mine = board?.find((row) => row.me);
  $("done-rank").textContent = mine ? `You are #${mine.rank} of ${board.length} on the leaderboard.` : "";
}

function renderFromGame() {
  if (state.game.finished) return renderDone();
  state.round = state.game.nextRound;
  renderRound();
}

// ---------- Actions ----------
function setFieldError(field, message) {
  const input = $(`${field}-input`);
  const err = $(`${field}-error`);
  err.textContent = message || "";
  err.hidden = !message;
  input.classList.toggle("invalid", Boolean(message));
  if (message) input.setAttribute("aria-describedby", `${field}-error`);
  else input.removeAttribute("aria-describedby");
}

async function startGame() {
  const askEmail = state.config.signIn === "email";
  const name = $("name-input").value.trim();
  const email = $("email-input").value.trim();
  setFieldError("name", name ? "" : "Enter your name.");
  if (askEmail) setFieldError("email", EMAIL_RE.test(email) ? "" : "Enter a valid email.");
  if (!name) return $("name-input").focus();
  if (askEmail && !EMAIL_RE.test(email)) return $("email-input").focus();

  $("start-btn").disabled = true;
  const { ok, body } = await api("start", "", { method: "POST", body: JSON.stringify({ name, email }) })
    .catch(() => ({ ok: false, body: { error: "Network error. Please try again." } }));
  $("start-btn").disabled = false;
  if (!ok && body.closed) return applySchedule({ closesAt: state.closesAt?.toISOString() ?? null, closed: true });
  if (!ok) {
    const field = body.field === "email" && askEmail ? "email" : "name";
    setFieldError(field, body.error || "Could not start the game.");
    return $(`${field}-input`).focus();
  }
  state.token = body.token;
  localStorage.setItem(TOKEN_KEY, body.token);
  state.game = body.game;
  renderFromGame();
  loadLeaderboard();
}

async function submitGuess() {
  const text = $("guess-input").value;
  const err = $("guess-error");
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(text.replace(/[$,\s]/g, ""))) {
    err.textContent = "Enter a price like 12 or 12.50 (up to 2 decimal places).";
    err.hidden = false;
    return;
  }
  $("guess-btn").disabled = true;
  const { ok, status, body } = await api("guess", "", {
    method: "POST",
    body: JSON.stringify({ token: state.token, round: state.round, guess: text }),
  }).catch(() => ({ ok: false, body: { error: "Network error. Please try again." } }));
  $("guess-btn").disabled = false;
  if (!ok && body.closed) return applySchedule({ closesAt: state.closesAt?.toISOString() ?? null, closed: true });
  if (!ok) {
    if (status === 409 && body.game) {
      state.game = body.game;
      state.lastResult = null;
      return renderFromGame();
    }
    err.textContent = body.error || "Could not save your guess.";
    err.hidden = false;
    return;
  }
  state.lastResult = body;
  state.game.answered.push({ round: body.round, guessCents: body.guessCents, diffCents: body.diffCents, priceCents: body.priceCents });
  state.game.totalDiffCents = body.totalDiffCents;
  state.game.finished = body.finished;
  state.game.nextRound = body.finished ? null : body.round + 1;
  renderRound();
  if (body.finished) loadLeaderboard();
}

function nextItem() {
  state.lastResult = null;
  renderFromGame();
}

// ---------- Init ----------
function goToCode() {
  const code = $("code-input").value.trim().toLowerCase();
  if (code) location.href = `/play?g=${encodeURIComponent(code)}`;
}

function showNotFound() {
  show("screen-notfound");
  $("lb-status").textContent = "";
  document.querySelector(".leaderboard").hidden = true;
  $("code-input").focus();
}

async function init() {
  $("code-btn").addEventListener("click", goToCode);
  $("code-input").addEventListener("keydown", (e) => { if (e.key === "Enter") goToCode(); });
  $("start-btn").addEventListener("click", startGame);
  $("name-input").addEventListener("keydown", (e) => {
    if (e.key === "Enter") (state.config?.signIn === "email" ? $("email-input").focus() : startGame());
  });
  $("email-input").addEventListener("keydown", (e) => { if (e.key === "Enter") startGame(); });
  $("guess-btn").addEventListener("click", submitGuess);
  $("guess-input").addEventListener("keydown", (e) => { if (e.key === "Enter") submitGuess(); });
  $("next-btn").addEventListener("click", nextItem);

  if (!/^[a-z0-9]{4,12}$/.test(GAME_CODE)) return showNotFound();
  const res = await api("config").catch(() => ({ ok: false, body: {} }));
  if (res.status === 404) return showNotFound();
  if (!res.ok) {
    show("screen-loading");
    $("global-error").textContent = res.body?.error || "Could not load the game. Please refresh the page.";
    $("global-error").hidden = false;
    return;
  }
  const config = res.body;
  state.config = config;
  document.body.dataset.theme = config.theme || "classic";
  localStorage.setItem(THEME_KEY, document.body.dataset.theme);
  state.items = config.items;
  document.title = config.title;
  $("game-title").textContent = config.title;
  $("game-intro").textContent = config.intro;
  $("game-intro").hidden = !config.intro;
  const askEmail = config.signIn === "email";
  $("email-field").hidden = !askEmail;
  $("signin-copy").textContent = askEmail
    ? "Each person gets one try. Your name appears on the leaderboard. Your email is only used to make sure everyone plays once and is never shown."
    : "Each person gets one try. Your name appears on the leaderboard, so use one your family and friends will recognize.";

  loadLeaderboard();
  setInterval(loadLeaderboard, 10000);
  setInterval(tickDeadline, 30000);

  if (state.token) {
    const { ok, body } = await api("game", `&token=${encodeURIComponent(state.token)}`).catch(() => ({ ok: false }));
    if (ok) {
      state.game = body.game;
      applySchedule(config);
      if (state.closed && !state.game.finished) return onClosed();
      return renderFromGame();
    }
    localStorage.removeItem(TOKEN_KEY);
    state.token = null;
  }
  applySchedule(config);
  if (state.closed) return;
  if (state.items.length === 0) return show("screen-empty");
  show("screen-name");
  $("name-input").focus();
}

init();
