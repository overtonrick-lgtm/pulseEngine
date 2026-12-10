// Home page (01B): one "Ask KAI Anything" bar, voice or typed, and four
// recent-search shortcuts for this browser session.
(function () {
  const { ICONS, recent, voiceInput, post, esc, demoBanner } = window.KAI;
  const $ = (id) => document.getElementById(id);
  demoBanner();

  $("micBtn").innerHTML = ICONS.mic;
  $("sendBtn").innerHTML = ICONS.send;

  function go(q, voice = false) {
    q = String(q || "").trim();
    if (!q) {
      $("askInput").focus();
      return;
    }
    recent.add(q);
    try { sessionStorage.removeItem("kai_conversation"); } catch { /* ignore */ }
    location.href = `/search?q=${encodeURIComponent(q)}${voice ? "&voice=1" : ""}`;
  }

  // Shortcuts: the person's own searches this session first, then the defaults.
  let mine = [];
  try { mine = JSON.parse(sessionStorage.getItem("kai_recent") || "[]"); } catch { mine = []; }
  $("recentLabel").textContent = mine.length ? "Your recent searches" : "Popular searches";
  $("recentChips").innerHTML = recent
    .list()
    .map((q) => `<button type="button" class="chip" data-q="${esc(q)}">${mine.includes(q) ? ICONS.clock : ICONS.search}${esc(q)}</button>`)
    .join("");
  $("recentChips").addEventListener("click", (e) => {
    const b = e.target.closest("[data-q]");
    if (b) go(b.dataset.q);
  });

  $("askForm").addEventListener("submit", (e) => {
    e.preventDefault();
    go($("askInput").value);
  });
  voiceInput({ button: $("micBtn"), input: $("askInput"), hint: $("voiceHint"), onFinal: (t) => go(t, true) });

  // Business sign-up ("Get Started Free")
  $("bizForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const msg = $("bizMsg");
    const data = Object.fromEntries(new FormData(e.target));
    if (!data.business_name || !data.owner_name || !data.category || !data.city) {
      msg.className = "form-msg err";
      msg.textContent = "Fill in the business name, your name, category and city.";
      return;
    }
    if (!data.phone && !data.email) {
      msg.className = "form-msg err";
      msg.textContent = "Add a phone number or email so we can reach you.";
      return;
    }
    const btn = e.target.querySelector("button[type=submit]");
    btn.disabled = true;
    msg.className = "form-msg";
    msg.textContent = "Sending…";
    try {
      await post("/api/forms/business", data);
      msg.className = "form-msg ok";
      msg.textContent = "Thanks! The KAI Pulse team will contact you to set up your KAI.";
      e.target.reset();
    } catch (err) {
      msg.className = "form-msg err";
      msg.textContent = err.message;
    } finally {
      btn.disabled = false;
    }
  });
})();
