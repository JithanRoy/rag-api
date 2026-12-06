// Owner admin page: AI-assisted updates (propose → review → apply) and a document editor.
// Every request sends the admin key in the x-admin-key header.
const $ = (id) => document.getElementById(id);
const STORAGE_KEY = "rag-admin-key";

let adminKey = "";
try { adminKey = sessionStorage.getItem(STORAGE_KEY) || ""; } catch {}

// ---------- Helpers ----------
async function api(path, { method = "GET", body } = {}) {
  const res = await fetch(path, {
    method,
    headers: { "Content-Type": "application/json", "x-admin-key": adminKey },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401) {
    logout();
    throw new Error("Session expired: log in again");
  }
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

// Create an element; text is set with textContent so it's never treated as HTML
function el(tag, className, text) {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text !== undefined) n.textContent = text;
  return n;
}

// ---------- Login / logout ----------
$("loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  adminKey = $("keyInput").value.trim();
  $("loginError").textContent = "";
  try {
    await api("/api/admin/check");
    try { sessionStorage.setItem(STORAGE_KEY, adminKey); } catch {}
    showApp();
  } catch (err) {
    $("loginError").textContent = err.message.includes("expired") ? "Wrong admin key" : err.message;
  }
});

function logout() {
  adminKey = "";
  try { sessionStorage.removeItem(STORAGE_KEY); } catch {}
  $("tabs").classList.add("hidden");
  $("logout").classList.add("hidden");
  $("aiView").classList.add("hidden");
  $("questionsView").classList.add("hidden");
  $("docsView").classList.add("hidden");
  $("loginView").classList.remove("hidden");
}
$("logout").addEventListener("click", logout);

function showApp() {
  $("loginView").classList.add("hidden");
  $("tabs").classList.remove("hidden");
  $("logout").classList.remove("hidden");
  showTab("ai");
  refreshBadge();
}

// ---------- Tabs ----------
function showTab(name) {
  document.querySelectorAll(".tabs button").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
  $("aiView").classList.toggle("hidden", name !== "ai");
  $("questionsView").classList.toggle("hidden", name !== "questions");
  $("docsView").classList.toggle("hidden", name !== "docs");
  if (name === "docs") loadDocs();
  if (name === "questions") loadQuestions();
  if (name === "ai") $("aiInput").focus();
}
document.querySelectorAll(".tabs button").forEach((b) => b.addEventListener("click", () => showTab(b.dataset.tab)));

// ---------- Update with AI ----------
const log = $("log");

async function propose(instruction) {
  log.appendChild(el("div", "you", instruction));
  const card = el("div", "ai");
  card.innerHTML = '<div class="typing"><span></span><span></span><span></span></div>';
  log.appendChild(card);
  card.scrollIntoView({ behavior: "smooth", block: "end" });
  $("aiSend").disabled = true;

  try {
    const p = await api("/api/admin/propose", { method: "POST", body: { instruction } });
    renderProposal(card, p);
  } catch (err) {
    card.replaceChildren(el("div", "error", err.message));
  } finally {
    $("aiSend").disabled = false;
  }
}

function renderProposal(card, p) {
  card.replaceChildren(el("div", "summary", p.summary));

  if (p.problems?.length) card.appendChild(el("div", "problems", "⚠ " + p.problems.join(" · ")));
  if (!p.edits?.length) {
    if (p.documentId === null) card.appendChild(el("div", "muted", "No changes suggested."));
    return;
  }

  // Show each edit as a red (old) / green (new) diff
  card.appendChild(el("div", "where", `In: ${p.title || p.source}`));
  for (const e of p.edits) {
    const diff = el("div", "diff");
    if (!e.find) diff.appendChild(el("div", "muted", "  (added at the end of the document)"));
    if (e.find) for (const line of e.find.split("\n")) diff.appendChild(el("div", "del", "− " + line));
    if (e.replace) for (const line of e.replace.split("\n")) diff.appendChild(el("div", "add", "+ " + line));
    card.appendChild(diff);
  }

  const actions = el("div", "row end");
  const discard = el("button", "btn", "Discard");
  const apply = el("button", "btn primary", "Apply");
  actions.append(discard, apply);
  card.appendChild(actions);

  discard.addEventListener("click", () =>
    actions.replaceWith(el("div", "status-discarded", "Discarded: nothing was changed.")),
  );

  apply.addEventListener("click", async () => {
    apply.disabled = discard.disabled = true;
    apply.textContent = "Applying…";
    try {
      const r = await api("/api/admin/apply", { method: "POST", body: { documentId: p.documentId, edits: p.edits } });
      actions.replaceWith(
        el("div", "status-applied", `✓ Applied: saved and re-indexed (${r.chunkCount} chunks). The chat assistant now uses it.`),
      );
    } catch (err) {
      apply.disabled = discard.disabled = false;
      apply.textContent = "Apply";
      card.appendChild(el("div", "error", err.message));
    }
  });
}

$("aiForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const text = $("aiInput").value.trim();
  if (!text || $("aiSend").disabled) return;
  $("aiInput").value = "";
  propose(text);
});
$("aiInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    $("aiForm").requestSubmit();
  }
});
document.querySelectorAll(".examples button").forEach((b) =>
  b.addEventListener("click", () => {
    if (!$("aiSend").disabled) propose(b.textContent);
  }),
);

// ---------- Customer questions ----------
let qStatus = "open";

// Number of waiting questions, shown on the tab
function setBadge(n) {
  $("qBadge").textContent = n;
  $("qBadge").classList.toggle("hidden", !n);
}
async function refreshBadge() {
  if (!adminKey) return;
  try {
    setBadge((await api("/api/admin/questions")).openCount);
  } catch {}
}
setInterval(refreshBadge, 60_000); // new questions show up without reloading

document.querySelectorAll("#qFilter button").forEach((b) =>
  b.addEventListener("click", () => {
    qStatus = b.dataset.status;
    document.querySelectorAll("#qFilter button").forEach((x) => x.classList.toggle("active", x === b));
    loadQuestions();
  }),
);

async function loadQuestions() {
  const list = $("qList");
  list.replaceChildren(el("div", "muted", "Loading…"));
  try {
    const { openCount, questions } = await api(`/api/admin/questions?status=${qStatus}`);
    setBadge(openCount);
    list.replaceChildren();
    if (!questions.length) {
      const empty = { open: "No questions waiting. 🎉", answered: "Nothing answered yet.", dismissed: "Nothing dismissed." };
      list.appendChild(el("div", "muted", empty[qStatus]));
    }
    for (const q of questions) list.appendChild(renderQuestion(q));
  } catch (err) {
    list.replaceChildren(el("div", "error", err.message));
  }
}

function renderQuestion(q) {
  const item = el("div", "question");
  item.appendChild(el("div", "q", q.question));

  const meta = [`Asked ${q.askCount}×`, `last ${new Date(q.lastAskedAt).toLocaleString()}`];
  if (q.originalQuestion.toLowerCase() !== q.question.toLowerCase()) meta.push(`customer typed: "${q.originalQuestion}"`);
  if (q.answeredAt) meta.push(`answered ${new Date(q.answeredAt).toLocaleString()}`);
  item.appendChild(el("div", "muted", meta.join(" · ")));

  if (q.status === "answered") {
    item.appendChild(el("div", "a", q.answer));
    if (!q.documentId) item.appendChild(el("div", "muted", "(Its document was deleted, so the assistant no longer uses this answer.)"));
    return item;
  }
  if (q.status !== "open") return item;

  const box = el("textarea");
  box.rows = 3;
  box.placeholder = "Write the answer the way you'd tell a customer…";
  const dismiss = el("button", "btn", "Dismiss");
  const save = el("button", "btn primary", "Save answer");
  const actions = el("div", "row end");
  actions.style.marginTop = "8px";
  actions.append(dismiss, save);
  const msg = el("div");
  item.append(box, actions, msg);

  save.addEventListener("click", async () => {
    if (!box.value.trim()) return box.focus();
    save.disabled = dismiss.disabled = true;
    save.textContent = "Saving…";
    try {
      await api(`/api/admin/questions/${q.id}/answer`, { method: "POST", body: { answer: box.value } });
      box.remove();
      item.appendChild(el("div", "a", box.value.trim()));
      actions.replaceWith(el("div", "status-applied", "✓ Saved. The assistant now knows this, and the customer will see it in their chat."));
      refreshBadge();
    } catch (err) {
      save.disabled = dismiss.disabled = false;
      save.textContent = "Save answer";
      msg.replaceChildren(el("div", "error", err.message));
    }
  });

  dismiss.addEventListener("click", async () => {
    if (!confirm("Dismiss this question? The customer won't get an answer.")) return;
    try {
      await api(`/api/admin/questions/${q.id}/dismiss`, { method: "POST" });
      item.remove();
      refreshBadge();
    } catch (err) {
      msg.replaceChildren(el("div", "error", err.message));
    }
  });
  return item;
}

// ---------- Documents ----------
let editingId = null; // null = creating a new document

async function loadDocs() {
  $("editCard").classList.add("hidden");
  $("listCard").classList.remove("hidden");
  const list = $("docList");
  list.replaceChildren(el("li", "muted", "Loading…"));
  try {
    const docs = await api("/api/admin/documents");
    list.replaceChildren();
    if (!docs.length) list.appendChild(el("li", "muted", "No documents yet."));
    for (const d of docs) {
      const li = el("li");
      const info = el("div", "info");
      info.appendChild(el("div", "title", d.title || d.source));
      info.appendChild(
        el("div", "muted", `${d.source} · ${d.chunkCount} chunks · updated ${new Date(d.updatedAt).toLocaleString()}`),
      );
      const open = el("button", "btn", d.editable ? "Edit" : "View");
      open.addEventListener("click", () => openDoc(d.id));
      li.append(info, open);
      list.appendChild(li);
    }
  } catch (err) {
    list.replaceChildren(el("li", "error", err.message));
  }
}

async function openDoc(id) {
  $("editMsg").replaceChildren();
  try {
    const d = await api(`/api/admin/documents/${id}`);
    editingId = d.id;
    $("editHeading").textContent = "Edit document";
    $("editMeta").textContent = `Last updated ${new Date(d.updatedAt).toLocaleString()}`;
    $("docSource").value = d.source;
    $("docSource").disabled = true;
    $("docTitle").value = d.title || "";
    $("docText").value = d.content ?? "";
    $("deleteBtn").classList.remove("hidden");
    showEditor();
  } catch (err) {
    alert(err.message);
  }
}

$("newDocBtn").addEventListener("click", () => {
  editingId = null;
  $("editHeading").textContent = "New document";
  $("editMeta").textContent = "";
  $("docSource").value = "";
  $("docSource").disabled = false;
  $("docTitle").value = "";
  $("docText").value = "";
  $("deleteBtn").classList.add("hidden");
  $("editMsg").replaceChildren();
  showEditor();
  $("docSource").focus();
});

function showEditor() {
  $("listCard").classList.add("hidden");
  $("editCard").classList.remove("hidden");
}
$("backBtn").addEventListener("click", loadDocs);

$("saveBtn").addEventListener("click", async () => {
  const title = $("docTitle").value.trim() || null;
  const text = $("docText").value;
  const source = $("docSource").value.trim();
  const msg = $("editMsg");
  msg.replaceChildren(el("div", "muted", "Saving and re-indexing…"));
  $("saveBtn").disabled = true;
  try {
    const r = editingId
      ? await api(`/api/admin/documents/${editingId}`, { method: "PUT", body: { title, text } })
      : await api("/ingest", { method: "POST", body: { source, title, text } });
    editingId = r.documentId;
    $("docSource").disabled = true;
    $("deleteBtn").classList.remove("hidden");
    msg.replaceChildren(el("div", "success", `✓ Saved (${r.chunkCount} chunks). The chat assistant now uses it.`));
  } catch (err) {
    msg.replaceChildren(el("div", "error", err.message));
  } finally {
    $("saveBtn").disabled = false;
  }
});

$("deleteBtn").addEventListener("click", async () => {
  if (!editingId || !confirm("Delete this document? The assistant will no longer know this information.")) return;
  try {
    await api(`/api/admin/documents/${editingId}`, { method: "DELETE" });
    loadDocs();
  } catch (err) {
    $("editMsg").replaceChildren(el("div", "error", err.message));
  }
});

// ---------- Start: reuse a key saved earlier in this browser tab ----------
if (adminKey) {
  api("/api/admin/check").then(showApp).catch(() => logout());
}
