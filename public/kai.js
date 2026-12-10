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
    ].join("");
    const actions = b.member
      ? `<a class="btn btn-primary btn-sm" href="${profile}#chat">Talk to KAI</a>
         <a class="btn btn-outline btn-sm" href="${profile}?action=quote#chat">Request a Quote</a>
         ${b.phone ? `<a class="btn btn-ghost btn-sm" href="${telHref(b.phone)}">Call ${esc(b.phone)}</a>` : ""}`
      : `${b.phone ? `<a class="btn btn-outline btn-sm" href="${telHref(b.phone)}">Call ${esc(b.phone)}</a>` : ""}
         ${b.website ? `<a class="btn btn-outline btn-sm" href="${esc(b.website)}" target="_blank" rel="noopener">Visit Website</a>` : ""}
         <a class="btn btn-outline btn-sm" href="${esc(mapsHref(b))}" target="_blank" rel="noopener">Get Directions</a>
         <a class="btn btn-ghost btn-sm" href="${profile}#claim">Claim This Business</a>`;
    return `<article class="biz-card${b.member ? " member" : ""}">
      <a class="biz-img" style="--tile:${t.color}" href="${profile}" aria-label="${esc(b.name)} profile"><span aria-hidden="true">${t.emoji}</span></a>
      <div class="biz-body">
        ${badge}
        <h3 class="biz-name"><a href="${profile}">${esc(b.name)}</a></h3>
        <div class="biz-meta">${meta}</div>
        ${b.description ? `<p class="biz-desc">${esc(b.description)}${b.hours ? ` · ${esc(b.hours)}` : ""}</p>` : ""}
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

  function demoBanner() {
    const cfg = window.KAI_CONFIG || {};
    if (cfg.searchSource !== "demo") return;
    const el = document.getElementById("demoNote");
    if (el) {
      el.hidden = false;
      el.textContent = "Test version: businesses shown are fictional sample listings for Central Indiana.";
    }
  }

  window.KAI = { esc, PULSE_SVG, ICONS, tile, stars, ratingLine, telHref, mapsHref, cardHTML, post, recent, voiceInput, speak, demoBanner };
})();
