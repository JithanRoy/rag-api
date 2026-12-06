// Customer chat page: sends questions to POST /ask/stream and shows the answers as chat bubbles, word by word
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

  addDetails(wrap, extra);
  messages.appendChild(wrap);
  messages.scrollTop = messages.scrollHeight;
  return wrap;
}

// Add the "1.8s" line and the collapsible "Sources" list under a message
function addDetails(wrap, { seconds, sources } = {}) {
  if (seconds) {
    const meta = document.createElement("div");
    meta.className = "meta";
    meta.textContent = `${seconds.toFixed(1)}s`;
    wrap.appendChild(meta);
  }

  if (sources?.length) {
    const details = document.createElement("details");
    details.className = "sources";
    const summary = document.createElement("summary");
    summary.textContent = `Sources (${sources.length})`;
    const list = document.createElement("ul");
    for (const s of sources) {
      const li = document.createElement("li");
      li.textContent = `${s.title || s.source} (chunk ${s.chunkIndex}, score ${s.score})`;
      list.appendChild(li);
    }
    details.append(summary, list);
    wrap.appendChild(details);
  }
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
// Calls POST /ask/stream and shows the answer word by word as the model writes it.
// The response is NDJSON: one JSON event per line (sources, token..., done | error).
async function ask(question) {
  addMessage("user", question);
  const typing = addTyping();
  send.disabled = true;
  const started = performance.now();
  let wrap = null; // the bot message, created when the first word arrives
  let bubble = null;
  let text = "";
  let sources = [];

  try {
    const res = await fetch("/ask/stream", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || `Request failed (${res.status})`);
    }

    for await (const event of readEvents(res)) {
      if (event.type === "sources") sources = event.sources;
      if (event.type === "error") throw new Error(event.error);
      if (event.type === "token" || event.type === "done") {
        if (!wrap) {
          typing.remove();
          wrap = addMessage("bot", "");
          bubble = wrap.querySelector(".bubble");
          bubble.classList.add("streaming");
        }
        // While streaming, hide citation markers like [1]; "done" brings the server-cleaned answer
        text = event.type === "done" ? event.answer : text + event.text;
        bubble.textContent = event.type === "done" ? text : hideCitations(text);
        messages.scrollTop = messages.scrollHeight;
      }
    }
    if (!wrap) throw new Error("The answer ended unexpectedly");
    bubble.classList.remove("streaming");
    addDetails(wrap, { sources, seconds: (performance.now() - started) / 1000 });
  } catch (err) {
    typing.remove();
    bubble?.classList.remove("streaming");
    addMessage("bot", `Sorry, something went wrong: ${err.message}`, { error: true });
  } finally {
    send.disabled = false;
    input.focus();
  }
}

// Turn the response body into a stream of parsed JSON events, one per line.
// Network chunks don't line up with lines, so keep the unfinished part for the next chunk.
async function* readEvents(res) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop();
    for (const line of lines) if (line.trim()) yield JSON.parse(line);
  }
  if (buffer.trim()) yield JSON.parse(buffer);
}

// Remove "[1]" style markers, including a half-written one at the very end ("[", "[1")
function hideCitations(t) {
  return t.replace(/\s*\[\d+(,\s*\d+)*\]/g, "").replace(/\s*\[[\d,\s]*$/, "");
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
