// Customer chat page: sends questions to POST /ask and shows the answers as chat bubbles
const messages = document.getElementById("messages");
const form = document.getElementById("form");
const input = document.getElementById("input");
const send = document.getElementById("send");

// ---------- Status (API + database up?) ----------
fetch("/health")
  .then((r) => (r.ok ? r.json() : Promise.reject()))
  .then(() => setStatus("ok", "Online"))
  .catch(() => setStatus("down", "API or database offline"));

function setStatus(kind, text) {
  document.getElementById("dot").className = "dot " + kind;
  document.getElementById("status").textContent = text;
}

// ---------- Rendering ----------
function addMessage(role, text, extra = {}) {
  document.getElementById("empty")?.remove();
  const wrap = document.createElement("div");
  wrap.className = `msg ${role}` + (extra.error ? " error" : "");

  const bubble = document.createElement("div");
  bubble.className = "bubble";
  bubble.textContent = text; // textContent: never inject HTML from the model
  wrap.appendChild(bubble);

  if (extra.seconds) {
    const meta = document.createElement("div");
    meta.className = "meta";
    meta.textContent = `${extra.seconds.toFixed(1)}s`;
    wrap.appendChild(meta);
  }

  if (extra.sources?.length) {
    const details = document.createElement("details");
    details.className = "sources";
    const summary = document.createElement("summary");
    summary.textContent = `Sources (${extra.sources.length})`;
    const list = document.createElement("ul");
    for (const s of extra.sources) {
      const li = document.createElement("li");
      li.textContent = `${s.title || s.source} (chunk ${s.chunkIndex}, score ${s.score})`;
      list.appendChild(li);
    }
    details.append(summary, list);
    wrap.appendChild(details);
  }

  messages.appendChild(wrap);
  messages.scrollTop = messages.scrollHeight;
  return wrap;
}

function addTyping() {
  const wrap = document.createElement("div");
  wrap.className = "msg bot";
  wrap.innerHTML = '<div class="bubble typing"><span></span><span></span><span></span></div>';
  messages.appendChild(wrap);
  messages.scrollTop = messages.scrollHeight;
  return wrap;
}

// ---------- Talking to the API ----------
async function ask(question) {
  addMessage("user", question);
  const typing = addTyping();
  send.disabled = true;
  const started = performance.now();

  try {
    const res = await fetch("/ask", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question }),
    });
    const data = await res.json();
    typing.remove();
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    addMessage("bot", data.answer, {
      sources: data.sources,
      seconds: (performance.now() - started) / 1000,
    });
  } catch (err) {
    typing.remove();
    addMessage("bot", `Sorry, something went wrong: ${err.message}`, { error: true });
  } finally {
    send.disabled = false;
    input.focus();
  }
}

// ---------- Input handling ----------
form.addEventListener("submit", (e) => {
  e.preventDefault();
  const question = input.value.trim();
  if (!question || send.disabled) return;
  input.value = "";
  autoGrow();
  ask(question);
});

// Enter sends, Shift+Enter adds a new line
input.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    form.requestSubmit();
  }
});

function autoGrow() {
  input.style.height = "auto";
  input.style.height = input.scrollHeight + "px";
}
input.addEventListener("input", autoGrow);

// Suggestion chips
document.querySelectorAll(".suggestions button").forEach((b) =>
  b.addEventListener("click", () => ask(b.textContent)),
);
