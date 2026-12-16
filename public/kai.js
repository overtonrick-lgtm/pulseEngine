// Shared helpers for the KAI Pulse V1 pages (home, search, business).
(function () {
  const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

  const PULSE_SVG =
    '<svg viewBox="0 0 34 22" aria-hidden="true"><path d="M1 12h7l3-8 5 15 4-11 2 4h11" fill="none" stroke="#ef4444" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  const ICONS = {
    mic: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0M12 17v5M8 22h8"/></svg>',
    send: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
    clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
    search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
    pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s7-6.2 7-12a7 7 0 0 0-14 0c0 5.8 7 12 7 12z"/><circle cx="12" cy="10" r="2.5"/></svg>',
  };

  // Placeholder "photo" for each kind of business (no real photos in V1 demo).
  const TILES = [
    [/plumb/, "🔧", "#e0ecff"], [/roof/, "🏠", "#fde8e8"], [/electric/, "⚡", "#fff4d6"],
    [/heat|cool|hvac|air/, "❄️", "#e0f4ff"], [/landscap|lawn/, "🌿", "#e3f7e8"], [/pest/, "🐜", "#f3ece4"],
    [/clean/, "🧽", "#e8f9f6"], [/handy/, "🛠️", "#eeeef4"], [/paint/, "🎨", "#fbe9f5"],
    [/garage/, "🚪", "#efe9e1"], [/appliance/, "🧺", "#e9f0f7"], [/tree/, "🌳", "#e3f2e1"],
    [/gutter/, "🌧️", "#e6eef7"], [/floor/, "🪵", "#f4ebdf"], [/pressure|wash/, "💦", "#e2f3fd"],
    [/lock/, "🔑", "#fbf3d9"], [/water damage|restoration/, "💧", "#dff0fb"], [/window|door/, "🪟", "#e4eefc"],
    [/groom|pet|dog/, "🐕", "#fdeee2"],
  ];
  function tile(category) {
    const c = String(category || "").toLowerCase();
    const t = TILES.find(([re]) => re.test(c));
    return t ? { emoji: t[1], color: t[2] } : { emoji: "📍", color: "#e8efff" };
  }

  function stars(rating) {
    if (rating == null) return "";
    const full = Math.round(rating);
    return `<span class="stars" aria-hidden="true">${"★".repeat(full)}${"☆".repeat(5 - full)}</span>`;
  }

  function ratingLine(b) {
    if (b.rating == null) return "<span>No reviews yet</span>";
    return `${stars(b.rating)} <span class="rating-num">${b.rating.toFixed(1)}</span> <span>(${b.reviews} review${b.reviews === 1 ? "" : "s"})</span>`;
  }

  const telHref = (p) => "tel:" + String(p || "").replace(/[^\d+]/g, "");
  // 555-0100..0199 numbers are fictional (demo listings): never offer to call them.
  const isDemoPhone = (p) => /555\D*01\d\d\s*$/.test(String(p || ""));
  const callable = (b) => Boolean(b.phone) && !isDemoPhone(b.phone);
  const mapsHref = (b) => b.maps_url || "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(`${b.name} ${b.address || b.city || ""}`);

  function cardHTML(b, opts = {}) {
    const t = tile(b.category);
    const profile = `/business/${encodeURIComponent(b.id)}`;
    const badge = b.member
      ? `<span class="biz-badge">${PULSE_SVG} KAI Pulse Business</span>`
      : `<span class="biz-badge off">Not yet a KAI Pulse business</span>`;
    const meta = [
      `<span>${ratingLine(b)}</span>`,
      b.category ? `<span>${esc(b.category)}</span>` : "",
      b.city ? `<span>${esc(b.city)}</span>` : "",
      b.emergency ? '<span class="tag-mini">24/7</span>' : "",
      b.open_now === true && !b.emergency ? '<span class="tag-mini open">Open now</span>' : "",
      b.open_now === false ? '<span class="tag-mini closed">Closed now</span>' : "",
      b.price_level ? `<span>${esc(b.price_level)}</span>` : "",
    ].join("");
    const actions = b.member
      ? `<a class="btn btn-primary btn-sm" href="${profile}#chat">Talk to KAI</a>
         <a class="btn btn-outline btn-sm" href="${profile}?action=quote#chat">Request a Quote</a>
         ${callable(b) ? `<a class="btn btn-ghost btn-sm" href="${telHref(b.phone)}">Call ${esc(b.phone)}</a>` : ""}`
      : `${callable(b) ? `<a class="btn btn-outline btn-sm" href="${telHref(b.phone)}">Call ${esc(b.phone)}</a>` : ""}
         ${b.website ? `<a class="btn btn-outline btn-sm" href="${esc(b.website)}" target="_blank" rel="noopener">Visit Website</a>` : ""}
         <a class="btn btn-outline btn-sm" href="${esc(mapsHref(b))}" target="_blank" rel="noopener">Get Directions</a>
         <a class="btn btn-ghost btn-sm" href="${profile}#claim">Claim This Business</a>`;
    return `<article class="biz-card${b.member ? " member" : ""}">
      <a class="biz-img${b.photo ? " has-photo" : ""}" style="--tile:${t.color}" href="${profile}" aria-label="${esc(b.name)} profile">${
        b.photo
          ? `<img src="${esc(b.photo)}" alt="" loading="lazy" onerror="this.remove()">`
          : ""
      }<span aria-hidden="true">${t.emoji}</span></a>
      <div class="biz-body">
        ${badge}
        <h3 class="biz-name"><a href="${profile}">${esc(b.name)}</a></h3>
        <div class="biz-meta">${meta}</div>
        ${b.description || b.hours ? `<p class="biz-desc">${esc(b.description || "")}${b.description && b.hours ? " · " : ""}${esc(b.hours || "")}</p>` : ""}
        <div class="biz-actions">${actions}</div>
      </div>
    </article>`;
  }

  async function post(url, body) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  }

  // ---------- recent searches (per browser session) ----------
  const DEFAULTS = ["Find a plumber near me", "Find a roofer near me", "Get a quote for new windows", "Book a dog groomer"];
  const KEY = "kai_recent";
  const recent = {
    list() {
      let mine = [];
      try { mine = JSON.parse(sessionStorage.getItem(KEY) || "[]"); } catch { mine = []; }
      const out = [...mine];
      for (const d of DEFAULTS) if (out.length < 4 && !out.some((x) => x.toLowerCase() === d.toLowerCase())) out.push(d);
      return out.slice(0, 4);
    },
    add(q) {
      q = String(q || "").trim();
      if (q.length < 3) return;
      let mine = [];
      try { mine = JSON.parse(sessionStorage.getItem(KEY) || "[]"); } catch { mine = []; }
      mine = [q, ...mine.filter((x) => x.toLowerCase() !== q.toLowerCase())].slice(0, 4);
      try { sessionStorage.setItem(KEY, JSON.stringify(mine)); } catch { /* private mode */ }
    },
  };

  // ---------- voice in (speech recognition) and out (speech synthesis) ----------
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  function voiceInput({ button, input, hint, onFinal }) {
    if (!button) return;
    if (!Recognition) {
      button.addEventListener("click", () => {
        if (hint) hint.textContent = "Voice isn't supported in this browser. Try Chrome, Edge or Safari, or type instead.";
      });
      return;
    }
    let rec = null;
    let finalText = "";
    const stop = () => rec && rec.stop();
    button.addEventListener("click", () => {
      if (rec) return stop();
      window.speechSynthesis?.cancel();
      rec = new Recognition();
      rec.lang = "en-US";
      rec.interimResults = true;
      rec.maxAlternatives = 1;
      finalText = "";
      rec.onstart = () => {
        button.classList.add("listening");
        button.setAttribute("aria-pressed", "true");
        if (hint) hint.textContent = "Listening… tell KAI what you need.";
      };
      rec.onresult = (e) => {
        let interim = "";
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const r = e.results[i];
          if (r.isFinal) finalText += r[0].transcript;
          else interim += r[0].transcript;
        }
        input.value = (finalText + interim).trim();
      };
      rec.onerror = (e) => {
        if (hint) {
          hint.textContent =
            e.error === "not-allowed" || e.error === "service-not-allowed"
              ? "Microphone access is blocked. Allow it in the browser, or type instead."
              : e.error === "no-speech" ? "I didn't hear anything. Tap the mic and try again." : "Voice stopped. Tap the mic to try again.";
        }
      };
      rec.onend = () => {
        button.classList.remove("listening");
        button.setAttribute("aria-pressed", "false");
        rec = null;
        const text = finalText.trim();
        if (text) {
          if (hint) hint.textContent = "";
          onFinal(text);
        }
      };
      try { rec.start(); } catch { rec = null; }
    });
  }

  function speak(text) {
    if (!("speechSynthesis" in window) || !text) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "en-US";
    u.rate = 1.02;
    window.speechSynthesis.speak(u);
  }


  // ---------- GHL widgets (Voice AI and Conversation AI) ----------
  // Both are GHL <chat-widget> elements from the same loader, and only one
  // can be on the page at a time, so we swap them in place (no reload).
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const ghl = {
    current: null,
    loads: 0,
    load(widgetId) {
      if (!widgetId || ghl.current === widgetId) return;
      const cfg = window.KAI_CONFIG || {};
      document.querySelectorAll("chat-widget").forEach((w) => w.remove());
      document.querySelectorAll("script[data-widget-id]").forEach((x) => x.remove());
      const s = document.createElement("script");
      const url = cfg.loaderUrl || "https://widgets.leadconnectorhq.com/loader.js";
      s.src = ghl.loads++ ? `${url}?t=${Date.now()}` : url;
      s.async = true;
      s.dataset.resourcesUrl = cfg.resourcesUrl || "https://widgets.leadconnectorhq.com/chat-widget/loader.js";
      s.dataset.widgetId = widgetId;
      document.body.appendChild(s);
      ghl.current = widgetId;
    },
    open() {
      const api = window.leadConnector?.chatWidget;
      if (api?.openWidget && document.querySelector("chat-widget")) { api.openWidget(); return true; }
      return false;
    },
    button(re) {
      let hit = null;
      const walk = (root) => root.querySelectorAll("*").forEach((e) => {
        if (hit) return;
        if (e.shadowRoot) walk(e.shadowRoot);
        if (e.tagName === "BUTTON" || e.getAttribute("role") === "button") {
          const label = [e.getAttribute("aria-label"), e.innerText].filter(Boolean).join(" ").trim();
          if (re.test(label) && e.offsetParent !== null) hit = e;
        }
      });
      const w = document.querySelector("chat-widget");
      if (w?.shadowRoot) walk(w.shadowRoot);
      return hit;
    },
    inCall: () => Boolean(ghl.button(/end call/i)),
    endCall() { ghl.button(/end call/i)?.click(); },
    // Open the chat widget once it has loaded. Returns true when open.
    async openWhenReady(timeoutMs = 12000) {
      const until = Date.now() + timeoutMs;
      while (Date.now() < until) {
        if (ghl.open()) return true;
        await sleep(400);
      }
      return false;
    },
    // Open the voice widget and press its call button. Returns true once a call starts.
    // Stops early (false) if another widget is swapped in meanwhile.
    async startCall(timeoutMs = 15000) {
      const until = Date.now() + timeoutMs;
      const id = ghl.current;
      while (Date.now() < until && ghl.current === id) {
        if (ghl.inCall()) return true;
        if (ghl.open()) {
          await sleep(600);
          const btn = ghl.button(/call us here|start (a )?call|call now|talk/i);
          if (btn && !/end/i.test(btn.innerText || "")) {
            btn.click();
            await sleep(1500);
            if (ghl.inCall()) return true;
          }
        }
        await sleep(500);
      }
      return false;
    },
  };

  function demoBanner() {
    const cfg = window.KAI_CONFIG || {};
    if (cfg.searchSource !== "demo") return;
    const el = document.getElementById("demoNote");
    if (el) {
      el.hidden = false;
      el.textContent = `Test version: businesses shown are fictional sample listings for ${cfg.areaName || "Central Indiana"}.`;
    }
  }

  // The person's position for "near me" searches. Only asked for when they tap
  // "Use my location" (or already allowed it). Rounded: about 1 km.
  function locate({ ask = true } = {}) {
    return new Promise(async (resolve, reject) => {
      if (!navigator.geolocation) return reject(new Error("Your browser can't share a location. Type a city or ZIP instead."));
      if (!ask) {
        try {
          const p = await navigator.permissions?.query({ name: "geolocation" });
          if (p?.state !== "granted") return reject(new Error("not granted"));
        } catch { return reject(new Error("not granted")); }
      }
      navigator.geolocation.getCurrentPosition(
        (pos) => resolve({ lat: Math.round(pos.coords.latitude * 100) / 100, lng: Math.round(pos.coords.longitude * 100) / 100 }),
        () => reject(new Error("Location is blocked. Type a city or ZIP code instead.")),
        { enableHighAccuracy: false, timeout: 10000, maximumAge: 600000 },
      );
    });
  }

  window.KAI = { locate, esc, PULSE_SVG, ICONS, tile, stars, ratingLine, telHref, isDemoPhone, callable, ghl, mapsHref, cardHTML, post, recent, voiceInput, speak, demoBanner };
})();
