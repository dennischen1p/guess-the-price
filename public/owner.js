const KEY_STORAGE = "holiday-price-game-owner-key";
const $ = (id) => document.getElementById(id);
let ownerKey = sessionStorage.getItem(KEY_STORAGE);

function message(id, text, isError = false) {
  const el = $(id);
  el.textContent = text || "";
  el.hidden = !text;
  el.className = isError ? "error" : "success";
}

async function api(action, options = {}) {
  const res = await fetch(`/api/owner?action=${action}`, {
    ...options, headers: { "Content-Type": "application/json", "x-admin-key": ownerKey || "" },
  });
  const body = await res.json().catch(() => ({}));
  return { res, body };
}

function render(hosts) {
  $("hosts-empty").hidden = hosts.length > 0;
  $("hosts-body").replaceChildren(...hosts.map((h) => {
    const tr = document.createElement("tr");
    const cell = (content, cls) => {
      const td = document.createElement("td");
      if (content instanceof Node) td.append(content); else td.textContent = content;
      if (cls) td.className = cls;
      return td;
    };
    const actions = document.createElement("div");
    actions.className = "item-actions";
    const reset = document.createElement("button");
    reset.className = "btn btn-secondary btn-small";
    reset.textContent = "Reset password";
    reset.setAttribute("aria-label", `Reset password for ${h.name}`);
    reset.addEventListener("click", () => resetPassword(h));
    const del = document.createElement("button");
    del.className = "btn btn-danger btn-small";
    del.textContent = "Delete";
    del.setAttribute("aria-label", `Delete ${h.name}`);
    del.addEventListener("click", () => deleteHost(h));
    actions.append(reset, del);
    tr.append(cell(h.name), cell(h.email), cell(String(h.gameCount), "num"), cell(new Date(h.createdAt).toLocaleDateString()), cell(actions));
    return tr;
  }));
}

async function load() {
  const { res, body } = await api("hosts").catch(() => ({ res: { ok: false, status: 0 }, body: {} }));
  if (res.status === 401 || res.status === 503) return showLogin(body.error);
  if (!res.ok) return message("msg", body.error || "Could not load hosts.", true);
  $("login").hidden = true;
  $("dashboard").hidden = false;
  render(body.hosts);
  return true;
}

function showLogin(text = "") {
  ownerKey = null;
  sessionStorage.removeItem(KEY_STORAGE);
  $("dashboard").hidden = true;
  $("login").hidden = false;
  message("login-error", text, true);
  $("key-input").focus();
}

async function login() {
  ownerKey = $("key-input").value;
  if (!ownerKey) return message("login-error", "Enter the site owner key.", true);
  $("login-btn").disabled = true;
  if (await load()) {
    sessionStorage.setItem(KEY_STORAGE, ownerKey);
    $("key-input").value = "";
  }
  $("login-btn").disabled = false;
}

async function resetPassword(h) {
  if (!confirm(`Reset the password for ${h.name} (${h.email})? They will be signed out everywhere.`)) return;
  const { res, body } = await api(`reset-password&id=${h.id}`, { method: "POST" });
  if (!res.ok) return message("msg", body.error || "Could not reset the password.", true);
  message("msg", `Temporary password for ${h.email}: ${body.temporaryPassword}  (send it to them privately; it won't be shown again)`);
}

async function deleteHost(h) {
  if (!confirm(`Delete ${h.name} (${h.email}) and all ${h.gameCount} of their games? This can't be undone.`)) return;
  const { res, body } = await api(`host&id=${h.id}`, { method: "DELETE" });
  if (!res.ok) return message("msg", body.error || "Could not delete.", true);
  render(body.hosts);
  message("msg", `Deleted ${h.name}.`);
}

$("login-btn").addEventListener("click", login);
$("key-input").addEventListener("keydown", (e) => { if (e.key === "Enter") login(); });
$("logout-btn").addEventListener("click", () => showLogin());
$("refresh-btn").addEventListener("click", load);
if (ownerKey) load(); else showLogin();
