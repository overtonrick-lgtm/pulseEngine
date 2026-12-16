// Conversational search: KAI messages, visual result cards and follow-ups.
// The conversation lives in sessionStorage so Back from a profile restores it.
(function () {
  const { ICONS, PULSE_SVG, esc, cardHTML, post, recent, voiceInput, speak, demoBanner, locate } = window.KAI;
  const $ = (id) => document.getElementById(id);
  const KEY = "kai_conversation";
  demoBanner();
  $("micBtn").innerHTML = ICONS.mic;
  $("sendBtn").innerHTML = ICONS.send;

  let conv = load() || fresh("");
  let busy = false;
  let editing = false;

  function fresh(query) {
    return { query, state: {}, turns: [] };
  }
  function load() {
    try { return JSON.parse(sessionStorage.getItem(KEY) || "null"); } catch { return null; }
  }
  function save() {
    try { sessionStorage.setItem(KEY, JSON.stringify(conv)); } catch { /* full or private mode */ }
  }

  function kaiMsg(text, extra = "") {
    return `<div class="msg kai"><div class="avatar" aria-hidden="true">${PULSE_SVG}</div>
      <div class="bubble"><div class="who">KAI</div>${esc(text)}</div></div>${extra}`;
  }
  function userMsg(text) {
    return `<div class="msg user"><div class="bubble">${esc(text)}</div></div>`;
  }
  function chips(list, cls = "suggest") {
    if (!list?.length) return "";
    return `<div class="${cls}"><div class="chips light">${list
      .map((s) => `<button type="button" class="chip" data-say="${esc(s)}">${esc(s)}</button>`)
      .join("")}</div></div>`;
  }

  function render() {
    $("yourSearch").textContent = conv.query || "Ask KAI anything";
    document.title = conv.query ? `KAI Pulse · ${conv.query}` : "KAI Pulse · Your search";
    const last = conv.turns.length - 1;
    $("thread").innerHTML = conv.turns
      .map((t, i) => {
        if (t.role === "user") return userMsg(t.text);
        let extra = "";
        if (t.search?.cards?.length) {
          extra += `<div class="results">${t.search.cards.map((c) => cardHTML(c)).join("")}</div>`;
          if (i === last && t.search.has_more) {
            extra += `<div class="see-more"><button class="btn btn-outline btn-sm" type="button" data-say="Show me more">See More</button></div>`;
          }
        }
        if (i === last && t.need_location) {
          extra += `<div class="suggest"><div class="chips light"><button type="button" class="chip geo" data-geo="1">${ICONS.pin}Use my location</button></div></div>`;
        }
        if (i === last) extra += chips(t.suggestions);
        return kaiMsg(t.text, extra);
      })
      .join("");
    if (busy) {
      $("thread").insertAdjacentHTML(
        "beforeend",
        `<div class="msg kai typing"><div class="avatar" aria-hidden="true">${PULSE_SVG}</div><div class="bubble"><span class="dots" aria-label="KAI is thinking"><span></span><span></span><span></span></span></div></div>`,
      );
    }
  }

  function scrollToLatest() {
    const msgs = $("thread").querySelectorAll(".msg");
    const target = msgs[msgs.length - 1];
    if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  async function send(text, { voice = false } = {}) {
    text = String(text || "").trim();
    if (!text || busy) return;
    if (!conv.query) conv.query = text;
    const history = conv.turns.map((t) => ({ role: t.role, text: t.text })).slice(-12);
    conv.turns.push({ role: "user", text });
    busy = true;
    render();
    scrollToLatest();
    try {
      const out = await post("/api/kai/chat", { message: text, state: conv.state, history });
      conv.state = out.state || conv.state;
      conv.turns.push({ role: "assistant", text: out.reply, search: out.search, suggestions: out.suggestions, need_location: out.need_location });
      if (voice) speak(out.reply);
      // Already allowed location before? Use it straight away.
      if (out.need_location) {
        locate({ ask: false }).then((pos) => useLocation(pos, text)).catch(() => {});
      }
    } catch (err) {
      conv.turns.push({ role: "assistant", text: err.message || "Something went wrong. Please try again." });
    } finally {
      busy = false;
      save();
      render();
      scrollToLatest();
    }
  }

  function lastAsk() {
    for (let i = conv.turns.length - 1; i >= 0; i--) if (conv.turns[i].role === "user") return conv.turns[i].text;
    return "near me";
  }
  function useLocation(pos, text) {
    if (busy) return;
    conv.state = { ...conv.state, lat: pos.lat, lng: pos.lng };
    const last = conv.turns.at(-1);
    if (last) last.need_location = false;
    const ask = text || lastAsk();
    send(/near me|nearby|around me|close to me/i.test(ask) ? ask : `${ask} near me`);
  }

  // ---------- events ----------
  $("thread").addEventListener("click", async (e) => {
    const g = e.target.closest("[data-geo]");
    if (g) {
      g.disabled = true;
      g.lastChild.textContent = "Finding you…";
      try {
        useLocation(await locate());
      } catch (err) {
        g.disabled = false;
        g.lastChild.textContent = "Use my location";
        conv.turns.push({ role: "assistant", text: err.message });
        render();
      }
      return;
    }
    const b = e.target.closest("[data-say]");
    if (b) send(b.dataset.say);
  });

  $("askForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const text = $("askInput").value;
    $("askInput").value = "";
    if (editing) {
      editing = false;
      $("askInput").placeholder = "Ask a follow-up… “who's open now?”, “what about a different city?”";
      return startNew(text);
    }
    send(text);
  });

  voiceInput({
    button: $("micBtn"),
    input: $("askInput"),
    hint: $("voiceHint"),
    onFinal: (t) => {
      $("askInput").value = "";
      if (editing) {
        editing = false;
        return startNew(t, true);
      }
      send(t, { voice: true });
    },
  });

  $("editBtn").addEventListener("click", () => {
    editing = true;
    const input = $("askInput");
    input.value = conv.query || "";
    input.placeholder = "Change your search and press Enter";
    input.focus();
    input.select();
  });

  function startNew(q, voice = false) {
    q = String(q || "").trim();
    if (!q) return;
    recent.add(q);
    conv = fresh(q);
    history.replaceState(null, "", `/search?q=${encodeURIComponent(q)}`);
    send(q, { voice });
  }

  // ---------- start ----------
  const params = new URLSearchParams(location.search);
  const q = (params.get("q") || "").trim();
  if (q && q !== conv.query) {
    conv = fresh(q);
    send(q, { voice: params.get("voice") === "1" });
  } else if (conv.turns.length) {
    render();
  } else if (q) {
    conv = fresh(q);
    send(q);
  } else {
    conv.turns.push({
      role: "assistant",
      text: "Hi, I'm KAI. Tell me what you need and where, and I'll find local businesses for you.",
      suggestions: recent.list(),
    });
    render();
  }
})();
