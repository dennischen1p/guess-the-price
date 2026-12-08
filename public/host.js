const TOKEN_STORAGE = "holiday-price-game-host-session";
const $ = (id) => document.getElementById(id);
let sessionToken = localStorage.getItem(TOKEN_STORAGE);
let currentCode = null;     // game being managed, or null on the games list
let overview = null;
let editingId = null;       // item being edited, or null when adding
let pendingImage = null;    // base64 JPEG of the chosen photo
let closesInputDirty = false;
let settingsDirty = false;  // unsaved edits in Game settings
let signupInfo = { signupRequiresCode: false, minPassword: 8 };

const money = (cents) => (cents === null || cents === undefined ? "-" : `$${(cents / 100).toFixed(2)}`);
const localWhen = (iso) => new Date(iso).toLocaleString(undefined, {
  weekday: "short", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short",
});
const gameLink = (code) => `${location.origin}/play?g=${code}`;

function message(id, text, isError = false) {
  const el = $(id);
  el.textContent = text || "";
  el.hidden = !text;
  el.className = isError ? "error" : "success";
}

// "settings" -> "settings&g=abc234" for the current game.
const gameAction = (action) => `${action}&g=${encodeURIComponent(currentCode)}`;

async function api(action, options = {}) {
  const res = await fetch(`/api/host?action=${action}`, {
    ...options,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${sessionToken || ""}`, ...(options.headers || {}) },
  });
  if (res.status === 401) {
    signOut("Your session ended. Please log in again.");
    throw new Error("unauthorized");
  }
  return res;
}

// Runs an action on the current game that returns a fresh overview.
async function action(path, options, msgId, successText) {
  try {
    const res = await api(gameAction(path), options);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      message(msgId, body.error || "Something went wrong.", true);
      if (body.locked) loadOverview();
      return false;
    }
    overview = body;
    render();
    message(msgId, successText);
    return true;
  } catch (err) {
    if (err.message !== "unauthorized") message(msgId, "Network error. Please try again.", true);
    return false;
  }
}

// ---------- Views ----------
const setTheme = (theme) => { document.body.dataset.theme = theme || "classic"; };

function showView(id) {
  if (id !== "dashboard") setTheme("classic");
  for (const v of ["auth", "games-view", "dashboard"]) $(v).hidden = v !== id;
}

function route() {
  if (!sessionToken) return showAuth();
  const code = new URLSearchParams(location.search).get("g");
  if (code) return openGame(code.toLowerCase());
  return showGames();
}

function navigate(url) {
  history.pushState(null, "", url);
  window.scrollTo(0, 0);
  route();
}

// ---------- Log in / sign up ----------
function selectTab(which) {
  const signup = which === "signup";
  $("tab-login").setAttribute("aria-selected", String(!signup));
  $("tab-signup").setAttribute("aria-selected", String(signup));
  $("login-form").hidden = signup;
  $("signup-form").hidden = !signup;
  (signup ? $("signup-name") : $("login-email")).focus();
}

async function showAuth(text = "") {
  showView("auth");
  $("page-heading").textContent = "Host your own game";
  document.title = "Host view | Holiday Price Game";
  message("login-error", text, true);
  $("login-email").focus();
  try {
    const res = await fetch("/api/host?action=info");
    if (res.ok) signupInfo = await res.json();
  } catch { /* keep defaults */ }
  $("signup-code-field").hidden = !signupInfo.signupRequiresCode;
  $("password-hint").textContent = `At least ${signupInfo.minPassword} characters.`;
}

function signedIn(token) {
  sessionToken = token;
  localStorage.setItem(TOKEN_STORAGE, token);
  for (const id of ["login-password", "signup-password", "signup-code"]) $(id).value = "";
  message("login-error", "");
  message("signup-error", "");
  route();
}

async function authRequest(action, payload, errorId, button) {
  button.disabled = true;
  try {
    const res = await fetch(`/api/host?action=${action}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return message(errorId, body.error || "Something went wrong.", true);
    signedIn(body.token);
  } catch {
    message(errorId, "Network error. Please try again.", true);
  } finally {
    button.disabled = false;
  }
}

function login() {
  const email = $("login-email").value.trim();
  const password = $("login-password").value;
  if (!email || !password) return message("login-error", "Enter your email and password.", true);
  authRequest("login", { email, password }, "login-error", $("login-btn"));
}

function signup() {
  const payload = {
    name: $("signup-name").value.trim(),
    email: $("signup-email").value.trim(),
    password: $("signup-password").value,
    signupCode: $("signup-code").value.trim(),
  };
  if (!payload.name) return message("signup-error", "Enter your name.", true);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payload.email)) return message("signup-error", "Enter a valid email.", true);
  if (payload.password.length < signupInfo.minPassword) {
    return message("signup-error", `Use a password with at least ${signupInfo.minPassword} characters.`, true);
  }
  if (signupInfo.signupRequiresCode && !payload.signupCode) return message("signup-error", "Enter the invite code.", true);
  authRequest("signup", payload, "signup-error", $("signup-btn"));
}

function signOut(text = "") {
  sessionToken = null;
  localStorage.removeItem(TOKEN_STORAGE);
  overview = null;
  currentCode = null;
  if (new URLSearchParams(location.search).has("g")) history.replaceState(null, "", "/host");
  showAuth(text);
}

async function logout() {
  try { await api("logout", { method: "POST" }); } catch { /* signing out anyway */ }
  signOut();
}

async function changePassword() {
  const currentPassword = $("current-password").value;
  const newPassword = $("new-password").value;
  if (newPassword.length < signupInfo.minPassword) {
    return message("password-msg", `Use at least ${signupInfo.minPassword} characters.`, true);
  }
  $("password-save-btn").disabled = true;
  try {
    const res = await api("password", { method: "POST", body: JSON.stringify({ currentPassword, newPassword }) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return message("password-msg", body.error || "Could not change password.", true);
    sessionToken = body.token;
    localStorage.setItem(TOKEN_STORAGE, body.token);
    $("current-password").value = "";
    $("new-password").value = "";
    message("password-msg", "Password changed. Other devices were signed out.");
  } catch (err) {
    if (err.message !== "unauthorized") message("password-msg", "Network error. Please try again.", true);
  } finally {
    $("password-save-btn").disabled = false;
  }
}

// ---------- My games ----------
function gameStatus(g) {
  if (g.closed) return "Closed";
  if (g.closesAt) return `Open until ${localWhen(g.closesAt)}`;
  return "Open, no deadline";
}

async function showGames() {
  currentCode = null;
  overview = null;
  showView("games-view");
  $("page-heading").textContent = "My games";
  document.title = "My games | Host view";
  try {
    const res = await api("me");
    const body = await res.json();
    if (!res.ok) return message("games-error", body.error || "Could not load your games.", true);
    message("games-error", "");
    $("hello").textContent = `Hi, ${body.host.name}`;
    $("game-count").textContent = body.games.length;
    $("game-max").textContent = body.maxGames;
    $("games-empty").hidden = body.games.length > 0;
    $("games-list").replaceChildren(...body.games.map((g) => {
      const li = document.createElement("li");
      li.className = "game-card";
      const text = document.createElement("div");
      const h3 = document.createElement("h3");
      h3.textContent = g.title;
      const meta = document.createElement("p");
      meta.className = "muted small";
      meta.textContent = `Code ${g.code} | ${g.itemCount} item${g.itemCount === 1 ? "" : "s"} | ${g.finishedCount} finished, ${g.playerCount - g.finishedCount} in progress | ${gameStatus(g)}`;
      text.append(h3, meta);
      const actions = document.createElement("div");
      actions.className = "toolbar-actions";
      const manage = document.createElement("a");
      manage.href = `/host?g=${g.code}`;
      manage.className = "btn btn-small";
      manage.textContent = "Manage";
      manage.setAttribute("aria-label", `Manage ${g.title}`);
      manage.addEventListener("click", (e) => { e.preventDefault(); navigate(manage.href); });
      const open = document.createElement("a");
      open.href = gameLink(g.code);
      open.target = "_blank";
      open.rel = "noopener";
      open.className = "btn btn-secondary btn-small";
      open.textContent = "Open game";
      open.setAttribute("aria-label", `Open ${g.title} in a new tab`);
      actions.append(manage, open);
      li.append(text, actions);
      return li;
    }));
  } catch (err) {
    if (err.message !== "unauthorized") message("games-error", "Network error. Please refresh.", true);
  }
}

async function createGame() {
  $("create-game-btn").disabled = true;
  try {
    const res = await api("create-game", { method: "POST", body: JSON.stringify({ title: $("new-game-title").value }) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return message("create-msg", body.error || "Could not create the game.", true);
    $("new-game-title").value = "";
    message("create-msg", "");
    navigate(`/host?g=${body.code}`);
  } catch (err) {
    if (err.message !== "unauthorized") message("create-msg", "Network error. Please try again.", true);
  } finally {
    $("create-game-btn").disabled = false;
  }
}

// ---------- One game ----------
async function openGame(code) {
  if (currentCode !== code) {
    currentCode = code;
    overview = null;
    settingsDirty = false;
    closesInputDirty = false;
    resetItemForm();
    for (const id of ["item-msg", "settings-msg", "close-msg", "export-msg", "reset-msg", "delete-game-msg", "copy-msg", "dash-error"]) message(id, "");
  }
  showView("dashboard");
  $("page-heading").textContent = "Set up your game";
  $("share-code").textContent = code;
  $("share-link").value = gameLink(code);
  $("open-game-link").href = gameLink(code);
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  $("tz-note").textContent = `Uses your computer's time zone (${tz}). Players see the deadline in their own time zone.`;
  await loadOverview();
}

async function loadOverview() {
  if (!currentCode) return;
  try {
    const res = await api(gameAction("overview"));
    const body = await res.json();
    if (!res.ok) {
      $("game-heading").textContent = "Game not found";
      return message("dash-error", body.error || "Could not load data.", true);
    }
    message("dash-error", "");
    overview = body;
    render();
  } catch (err) {
    if (err.message !== "unauthorized") message("dash-error", "Network error. Please refresh.", true);
  }
}

async function copyLink() {
  try {
    await navigator.clipboard.writeText($("share-link").value);
    message("copy-msg", "Link copied.");
  } catch {
    $("share-link").select();
    message("copy-msg", "Press Ctrl+C (or Cmd+C) to copy the selected link.");
  }
}

async function deleteGame() {
  if ($("delete-game-input").value.trim() !== "DELETE") return message("delete-game-msg", "Type DELETE to confirm.", true);
  $("delete-game-btn").disabled = true;
  try {
    const res = await api(gameAction("delete-game"), { method: "POST", body: JSON.stringify({ confirm: "DELETE" }) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return message("delete-game-msg", body.error || "Could not delete the game.", true);
    $("delete-game-input").value = "";
    navigate("/host");
  } catch (err) {
    if (err.message !== "unauthorized") message("delete-game-msg", "Network error. Please try again.", true);
  } finally {
    $("delete-game-btn").disabled = false;
  }
}

// ---------- Rendering ----------
function cell(content, cls) {
  const td = document.createElement("td");
  if (content instanceof Node) td.append(content);
  else td.textContent = content;
  if (cls) td.className = cls;
  return td;
}

function smallButton(label, ariaLabel, onClick, variant = "btn-secondary", disabled = false) {
  const b = document.createElement("button");
  b.className = `btn ${variant} btn-small`;
  b.textContent = label;
  b.setAttribute("aria-label", ariaLabel);
  b.disabled = disabled;
  b.addEventListener("click", onClick);
  return b;
}

function renderItems() {
  const { items, locked, maxItems } = overview;
  $("item-count").textContent = items.length;
  $("item-max").textContent = maxItems;
  $("locked-notice").hidden = !locked;
  $("item-form").hidden = locked;
  $("items-empty").hidden = items.length > 0;
  $("items-body").replaceChildren(
    ...items.map((item, index) => {
      const tr = document.createElement("tr");
      const img = document.createElement("img");
      img.className = "thumb";
      img.alt = item.name;
      if (item.image) img.src = item.image;
      const nameWrap = document.createElement("div");
      const strong = document.createElement("strong");
      strong.textContent = item.name;
      nameWrap.append(strong);
      if (item.subtitle) {
        const sub = document.createElement("div");
        sub.className = "muted small";
        sub.textContent = item.subtitle;
        nameWrap.append(sub);
      }
      const actions = document.createElement("div");
      actions.className = "item-actions";
      actions.append(
        smallButton("Up", `Move ${item.name} up`, () => moveItem(index, -1), "btn-secondary", locked || index === 0),
        smallButton("Down", `Move ${item.name} down`, () => moveItem(index, 1), "btn-secondary", locked || index === items.length - 1),
        smallButton("Edit", `Edit ${item.name}`, () => startEdit(item), "btn-secondary", locked),
        smallButton("Delete", `Delete ${item.name}`, () => deleteItem(item), "btn-danger", locked),
      );
      tr.append(cell(String(index + 1)), cell(img), cell(nameWrap), cell(money(item.priceCents), "num"), cell(actions));
      return tr;
    }),
  );
}

function renderSettings() {
  const s = overview.settings;
  if (!settingsDirty) {
    $("title-input").value = s.title;
    $("intro-input").value = s.intro;
    for (const r of document.querySelectorAll('input[name="signin"]')) r.checked = r.value === s.signIn;
    for (const r of document.querySelectorAll('input[name="theme"]')) r.checked = r.value === s.theme;
    setTheme(s.theme);
  }

  $("status-line").textContent = !s.closesAt ? "Open, no deadline" : s.closed ? "Closed" : "Open";
  $("status-detail").textContent = s.closesAt
    ? `${s.closed ? "Closed" : "Closes"} ${localWhen(s.closesAt)}.`
    : "Players can submit until you set a closing time.";
  if (!closesInputDirty) {
    const d = s.closesAt ? new Date(s.closesAt) : null;
    const pad = (n) => String(n).padStart(2, "0");
    $("closes-input").value = d
      ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
      : "";
  }
}

function renderPlayers() {
  const { players, items } = overview;
  $("finished-count").textContent = players.filter((p) => p.finished).length;
  $("progress-count").textContent = players.filter((p) => !p.finished).length;
  $("players-empty").hidden = players.length > 0;
  $("players-body").replaceChildren(
    ...players.map((p) => {
      const tr = document.createElement("tr");
      tr.append(
        cell(p.rank ? `#${p.rank}` : "-"),
        cell(p.name),
        cell(p.email || "-"),
        cell(p.finished ? "Finished" : `In progress (${p.answered} of ${items.length})`),
        cell(p.finished ? money(p.totalDiffCents) : "-", "num"),
        cell(smallButton("Remove", `Remove ${p.name}`, () => removePlayer(p), "btn-danger")),
      );
      return tr;
    }),
  );
}

function render() {
  $("game-heading").textContent = overview.settings.title;
  document.title = `${overview.settings.title} | Host view`;
  renderItems();
  renderSettings();
  renderPlayers();
}

// ---------- Items ----------
async function resizeImage(file) {
  const MAX = 1000;
  let source;
  try {
    source = await createImageBitmap(file);
  } catch {
    source = await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("decode"));
      img.src = URL.createObjectURL(file);
    });
  }
  const scale = Math.min(1, MAX / Math.max(source.width, source.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(source.width * scale);
  canvas.height = Math.round(source.height * scale);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#FFFFFF"; // transparent PNGs get a white background
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
  return { dataUrl, base64: dataUrl.split(",")[1] };
}

async function onPhotoChosen() {
  const file = $("item-photo").files[0];
  pendingImage = null;
  $("item-preview").hidden = true;
  if (!file) return;
  try {
    const { dataUrl, base64 } = await resizeImage(file);
    pendingImage = base64;
    $("item-preview").src = dataUrl;
    $("item-preview").hidden = false;
    message("item-msg", "");
  } catch {
    message("item-msg", "That photo couldn't be read. Try a JPG or PNG.", true);
    $("item-photo").value = "";
  }
}

function resetItemForm() {
  editingId = null;
  pendingImage = null;
  $("item-form-title").textContent = "Add an item";
  $("item-save-btn").textContent = "Add item";
  $("item-cancel-btn").hidden = true;
  for (const id of ["item-name", "item-subtitle", "item-price", "item-photo"]) $(id).value = "";
  $("item-preview").hidden = true;
}

function startEdit(item) {
  editingId = item.id;
  pendingImage = null;
  $("item-form-title").textContent = `Edit "${item.name}"`;
  $("item-save-btn").textContent = "Save changes";
  $("item-cancel-btn").hidden = false;
  $("item-name").value = item.name;
  $("item-subtitle").value = item.subtitle || "";
  $("item-price").value = (item.priceCents / 100).toFixed(2);
  $("item-photo").value = "";
  if (item.image) { $("item-preview").src = item.image; $("item-preview").hidden = false; }
  message("item-msg", "");
  $("item-form").scrollIntoView({ behavior: "smooth", block: "start" });
  $("item-name").focus();
}

async function saveItem() {
  const name = $("item-name").value.trim();
  const price = $("item-price").value.trim();
  if (!name) return message("item-msg", "Enter an item name.", true);
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(price.replace(/[$,\s]/g, ""))) return message("item-msg", "Enter a price like 12 or 12.99.", true);
  if (!editingId && !pendingImage) return message("item-msg", "Add a photo for this item.", true);
  const payload = { name, subtitle: $("item-subtitle").value.trim(), price, imageBase64: pendingImage || undefined };
  $("item-save-btn").disabled = true;
  const wasEditing = editingId !== null;
  const ok = await action(
    wasEditing ? `item&id=${editingId}` : "item",
    { method: wasEditing ? "PUT" : "POST", body: JSON.stringify(payload) },
    "item-msg",
    wasEditing ? "Changes saved." : `Added "${name}".`,
  );
  $("item-save-btn").disabled = false;
  if (ok) {
    const keep = $("item-msg").textContent;
    resetItemForm();
    message("item-msg", keep);
  }
}

async function deleteItem(item) {
  if (!confirm(`Delete "${item.name}"?`)) return;
  if (editingId === item.id) resetItemForm();
  await action(`item&id=${item.id}`, { method: "DELETE" }, "item-msg", `Deleted "${item.name}".`);
}

async function moveItem(index, delta) {
  const ids = overview.items.map((i) => i.id);
  const target = index + delta;
  if (target < 0 || target >= ids.length) return;
  [ids[index], ids[target]] = [ids[target], ids[index]];
  await action("items-order", { method: "POST", body: JSON.stringify({ ids }) }, "item-msg", "Order updated.");
}

// ---------- Settings and closing time ----------
async function saveSettings() {
  const signIn = document.querySelector('input[name="signin"]:checked')?.value || "email";
  const theme = document.querySelector('input[name="theme"]:checked')?.value || "classic";
  settingsDirty = false;
  await action(
    "settings",
    { method: "POST", body: JSON.stringify({ title: $("title-input").value, intro: $("intro-input").value, signIn, theme }) },
    "settings-msg",
    "Settings saved.",
  );
}

async function setClosesAt(closesAt, successText) {
  const ok = await action("closes-at", { method: "POST", body: JSON.stringify({ closesAt }) }, "close-msg", successText);
  if (ok) closesInputDirty = false;
}

function saveClosingTime() {
  const value = $("closes-input").value;
  if (!value) return message("close-msg", "Pick a date and time first.", true);
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return message("close-msg", "Enter a valid date and time.", true);
  const past = date <= new Date();
  if (past && !confirm("That time is in the past, so submissions will close immediately. Continue?")) return;
  setClosesAt(date.toISOString(), past ? "Submissions are now closed." : `Saved. Submissions close ${localWhen(date.toISOString())}.`);
}

// ---------- Players ----------
async function removePlayer(p) {
  const who = p.email ? `${p.name} (${p.email})` : p.name;
  if (!confirm(`Remove ${who}? Their game is deleted and they can play again.`)) return;
  await action(`player&id=${p.id}`, { method: "DELETE" }, "export-msg", `Removed ${p.name}.`);
}

async function resetResults() {
  if ($("reset-input").value.trim() !== "RESET") return message("reset-msg", "Type RESET to confirm.", true);
  const ok = await action("reset", { method: "POST", body: JSON.stringify({ confirm: "RESET" }) }, "reset-msg", "All results were deleted.");
  if (ok) $("reset-input").value = "";
}

async function exportCsv() {
  $("export-btn").disabled = true;
  message("export-msg", "");
  try {
    const res = await api(gameAction("export"));
    if (!res.ok) return message("export-msg", "Could not export. Please try again.", true);
    const blob = await res.blob();
    const match = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") || "");
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = match ? match[1] : "leaderboard.csv";
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    message("export-msg", "Download started.");
  } catch (err) {
    if (err.message !== "unauthorized") message("export-msg", "Network error. Please try again.", true);
  } finally {
    $("export-btn").disabled = false;
  }
}

// ---------- Init ----------
$("tab-login").addEventListener("click", () => selectTab("login"));
$("tab-signup").addEventListener("click", () => selectTab("signup"));
$("login-btn").addEventListener("click", login);
for (const id of ["login-email", "login-password"]) $(id).addEventListener("keydown", (e) => { if (e.key === "Enter") login(); });
$("signup-btn").addEventListener("click", signup);
for (const id of ["signup-name", "signup-email", "signup-password", "signup-code"]) {
  $(id).addEventListener("keydown", (e) => { if (e.key === "Enter") signup(); });
}
$("logout-btn").addEventListener("click", logout);
$("password-toggle-btn").addEventListener("click", () => {
  const open = $("password-panel").hidden;
  $("password-panel").hidden = !open;
  $("password-toggle-btn").setAttribute("aria-expanded", String(open));
  if (open) $("current-password").focus();
});
$("password-save-btn").addEventListener("click", changePassword);
$("create-game-btn").addEventListener("click", createGame);
$("new-game-title").addEventListener("keydown", (e) => { if (e.key === "Enter") createGame(); });
$("back-link").addEventListener("click", (e) => { e.preventDefault(); navigate("/host"); });
$("copy-link-btn").addEventListener("click", copyLink);
$("delete-game-btn").addEventListener("click", deleteGame);
$("item-photo").addEventListener("change", onPhotoChosen);
$("item-save-btn").addEventListener("click", saveItem);
$("item-cancel-btn").addEventListener("click", () => { resetItemForm(); message("item-msg", ""); });
$("settings-save-btn").addEventListener("click", saveSettings);
for (const r of document.querySelectorAll('input[name="theme"]')) r.addEventListener("change", () => setTheme(r.value));
for (const el of [$("title-input"), $("intro-input"), ...document.querySelectorAll('input[name="signin"], input[name="theme"]')]) {
  el.addEventListener("input", () => { settingsDirty = true; });
  el.addEventListener("change", () => { settingsDirty = true; });
}
$("closes-input").addEventListener("input", () => { closesInputDirty = true; });
$("save-close-btn").addEventListener("click", saveClosingTime);
$("close-now-btn").addEventListener("click", () => {
  if (confirm("Close submissions now? Players still mid-game won't be able to finish.")) {
    setClosesAt(new Date().toISOString(), "Submissions are now closed.");
  }
});
$("no-deadline-btn").addEventListener("click", () => {
  if (confirm("Remove the deadline? Submissions will reopen.")) setClosesAt(null, "Deadline removed. Submissions are open.");
});
$("refresh-btn").addEventListener("click", loadOverview);
$("export-btn").addEventListener("click", exportCsv);
$("reset-btn").addEventListener("click", resetResults);
window.addEventListener("popstate", route);
setInterval(() => { if (sessionToken && currentCode && !$("dashboard").hidden) loadOverview(); }, 20000);

route();
