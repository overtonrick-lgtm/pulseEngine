// Business profile + Business KAI (Request a Quote / Schedule an Appointment).
// When the business has GHL widgets set (see ghlWidgetsFor in src/config.js):
//  - Voice AI widget: "Talk to <agent>" starts a voice call with its agent.
//  - Conversation AI chat widget: the chat runs in GHL's chat window instead
//    of the built-in Business KAI.
// Non-members get Call, Directions and Claim. Fictional 555 numbers are never dialable.
(function () {
  const { ICONS, PULSE_SVG, esc, tile, ratingLine, telHref, isDemoPhone, callable, ghl, mapsHref, post, demoBanner } = window.KAI;
  const $ = (id) => document.getElementById(id);
  demoBanner();

  const id = decodeURIComponent(location.pathname.split("/").filter(Boolean)[1] || "");
  const params = new URLSearchParams(location.search);
  if (!sessionStorage.getItem("kai_conversation")) $("backResults").href = "/";
  else $("backResults").addEventListener("click", (e) => { if (history.length > 1 && document.referrer.includes("/search")) { e.preventDefault(); history.back(); } });

  let biz = null;
  let chat = { turns: [] };
  let busy = false;
  let openForm = null; // "quote" | "appointment" | null
  const chatKey = () => `kai_biz_${biz.id}`;
  const voiceId = () => biz?.ghl?.voice || "";
  const ghlChatId = () => biz?.ghl?.chat || "";
  const agentName = (b) => b.agent_name || `${b.name} KAI`;

  function contactMemory() {
    try { return JSON.parse(sessionStorage.getItem("kai_contact") || "{}"); } catch { return {}; }
  }

  // ---------- page ----------
  function heroHTML(b) {
    const t = tile(b.category);
    const badge = b.member
      ? `<span class="biz-badge">${PULSE_SVG} KAI Pulse Business</span>`
      : `<span class="biz-badge off">Not yet a KAI Pulse business</span>`;
    const actions = b.member
      ? `${b.ghl?.voice ? `<button class="btn btn-primary" type="button" data-voice>${ICONS.mic || ""} Talk to ${esc(agentName(b))}</button>` : ""}
         <a class="btn ${b.ghl?.voice ? "btn-outline" : "btn-primary"}" href="#chat" id="talkBtn">Chat with KAI</a>
         ${callable(b) ? `<a class="btn btn-outline" href="${telHref(b.phone)}">Call Business</a>` : ""}`
      : `${callable(b) ? `<a class="btn btn-primary" href="${telHref(b.phone)}">Call ${esc(b.phone)}</a>` : ""}
         <a class="btn btn-outline" href="${esc(mapsHref(b))}" target="_blank" rel="noopener">Get Directions</a>`;
    return `<section class="profile-hero"><div class="wrap">
      <div class="biz-img${b.photo ? " has-photo" : ""}" style="--tile:${t.color}" aria-hidden="true">${b.photo ? `<img src="${esc(b.photo)}" alt="" onerror="this.remove()">` : ""}<span>${t.emoji}</span></div>
      <div>
        ${badge}
        <h1>${esc(b.name)}</h1>
        <div class="biz-meta">${ratingLine(b)} <span>${esc(b.category || "")}</span> <span>${esc(b.city || "")}</span>${b.emergency ? '<span class="tag-mini">24/7</span>' : ""}${b.open_now === true && !b.emergency ? '<span class="tag-mini open">Open now</span>' : ""}${b.open_now === false ? '<span class="tag-mini closed">Closed now</span>' : ""}${b.price_level ? `<span>${esc(b.price_level)}</span>` : ""}</div>
        ${b.tagline ? `<p class="tagline">${esc(b.tagline)}</p>` : ""}
      </div>
      <div class="hero-actions" style="display:flex;gap:10px;flex-wrap:wrap">${actions}</div>
    </div></section>`;
  }

  function factsHTML(b) {
    const rows = [
      ["Hours", b.weekly_hours?.length ? null : b.hours],
      ["Phone", !b.phone ? null : isDemoPhone(b.phone) ? `${esc(b.phone)} <span class="fine">(demo number, not in service)</span>` : `<a href="${telHref(b.phone)}">${esc(b.phone)}</a>`],
      ["Location", esc(b.address || b.city)],
      ["Service area", b.service_area?.length ? esc(b.service_area.join(", ")) : null],
      ["In business", b.years_in_business ? `${b.years_in_business} years` : null],
      ["Emergency", b.emergency ? "24/7 emergency service" : null],
      ["Payments", b.payments?.length ? esc(b.payments.join(", ")) : null],
      ["Accessibility", b.accessibility?.length ? esc(b.accessibility.join(", ")) : null],
      ["Parking", b.parking?.length ? esc(b.parking.join(", ")) : null],
      ["Website", b.website ? `<a href="${esc(b.website)}" target="_blank" rel="noopener">${esc(b.website)}</a>` : null],
    ].filter(([, v]) => v);
    return `<dl class="facts">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${k === "Hours" ? esc(v) : v}</dd>`).join("")}</dl>`;
  }

  function leftHTML(b) {
    let html = `<div class="panel"><h2>About</h2>${b.about ? `<p style="margin:0 0 16px">${esc(b.about)}</p>` : ""}${factsHTML(b)}</div>`;
    if (b.photos?.length > 1) {
      html += `<div class="panel"><h2>Photos</h2><div class="gallery">${b.photos
        .map((p) => `<a href="${esc(p.url)}" target="_blank" rel="noopener"><img src="${esc(p.thumb)}" alt="Photo of ${esc(b.name)}" loading="lazy" onerror="this.parentNode.remove()"></a>`)
        .join("")}</div><p class="fine">Photos from Google${b.photos[0].credit ? `, by ${b.photos.map((p) => p.credit).filter(Boolean).slice(0, 3).map(esc).join(", ")}` : ""}.</p></div>`;
    }
    if (b.weekly_hours?.length) {
      const today = new Date().toLocaleDateString("en-US", { weekday: "long" });
      html += `<div class="panel"><h2>Hours</h2><table class="prices hours">${b.weekly_hours
        .map((line) => {
          const [day, ...rest] = line.split(": ");
          return `<tr${day === today ? ' class="today"' : ""}><td>${esc(day)}</td><td>${esc(rest.join(": "))}</td></tr>`;
        })
        .join("")}</table></div>`;
    }
    if (b.review_list?.length) {
      html += `<div class="panel"><h2>What customers say</h2>${b.review_list
        .map(
          (r) => `<blockquote class="review"><div class="review-head">${r.rating ? `<span class="stars">${"★".repeat(Math.round(r.rating))}${"☆".repeat(5 - Math.round(r.rating))}</span>` : ""}
            <strong>${r.author_url ? `<a href="${esc(r.author_url)}" target="_blank" rel="noopener">${esc(r.author)}</a>` : esc(r.author)}</strong>
            <span class="fine">${esc(r.when)}</span></div><p>${esc(r.text.length > 420 ? r.text.slice(0, 420) + "…" : r.text)}</p></blockquote>`,
        )
        .join("")}<p class="fine">Reviews from Google. <a href="${esc(mapsHref(b))}" target="_blank" rel="noopener">See all ${b.reviews} reviews</a></p></div>`;
    }
    if (b.services?.length) {
      html += `<div class="panel"><h2>Services</h2><ul class="svc-list">${b.services.map((s) => `<li>${esc(s)}</li>`).join("")}</ul></div>`;
    }
    if (b.prices?.length) {
      html += `<div class="panel"><h2>Typical prices</h2><table class="prices">${b.prices
        .map((p) => `<tr><td>${esc(p.item)}</td><td>${esc(p.range)}</td></tr>`)
        .join("")}</table><p class="fine">Typical ranges published by the business. Final price after an inspection or quote.</p></div>`;
    }
    if (b.faqs?.length) {
      html += `<div class="panel"><h2>Questions people ask</h2>${b.faqs
        .map((f) => `<details class="faq"><summary>${esc(f.q)}</summary><p>${esc(f.a)}</p></details>`)
        .join("")}</div>`;
    }
    if (!b.member) {
      html += `<div class="panel claim-box" id="claim">
        <h2>Is this your business?</h2>
        <p style="margin:0 0 14px;color:var(--muted)">Claim ${esc(b.name)} to manage this listing and get your own KAI that answers customers and takes quote and appointment requests.</p>
        <form class="stack" id="claimForm" novalidate>
          <div class="row">
            <label class="field">Your name<input name="owner_name" required maxlength="80" autocomplete="name"></label>
            <label class="field">Role<input name="role" maxlength="60" placeholder="Owner, manager…"></label>
          </div>
          <div class="row">
            <label class="field">Phone<input name="phone" type="tel" maxlength="30" autocomplete="tel"></label>
            <label class="field">Email<input name="email" type="email" maxlength="120" autocomplete="email"></label>
          </div>
          <input class="hp" name="website_hp" tabindex="-1" autocomplete="off" aria-hidden="true">
          <button class="btn btn-dark" type="submit">Claim This Business</button>
          <p class="form-msg" id="claimMsg" aria-live="polite"></p>
        </form>
      </div>`;
    }
    return html;
  }

  function rightHTML(b) {
    if (!b.member) {
      return `<div class="panel">
        <h2>Not yet a KAI Pulse business</h2>
        <p style="margin:0 0 16px;color:var(--muted)">${esc(b.name)} doesn't have a KAI yet, so you can't chat with them here. ${callable(b) ? "Call them directly or get directions." : "Get directions or visit them."}</p>
        <div style="display:grid;gap:10px">
          ${callable(b) ? `<a class="btn btn-primary" href="${telHref(b.phone)}">Call ${esc(b.phone)}</a>` : ""}
          ${b.website ? `<a class="btn btn-outline" href="${esc(b.website)}" target="_blank" rel="noopener">Visit Website</a>` : ""}
          <a class="btn btn-outline" href="${esc(mapsHref(b))}" target="_blank" rel="noopener">Get Directions</a>
          <a class="btn btn-ghost" href="#claim">Claim This Business</a>
        </div>
      </div>`;
    }
    const voice = b.ghl?.voice
      ? `<div class="kai-voice">
          <button class="btn btn-dark" type="button" data-voice>${ICONS.mic || ""} Talk to ${esc(agentName(b))}</button>
          <p class="fine" id="voiceHint" aria-live="polite">Voice call with the business's AI assistant. Allow the microphone when asked.</p>
        </div>`
      : "";
    const ghlChat = Boolean(b.ghl?.chat);
    return `<div class="panel kai-chat" id="chat">
      <div class="kai-chat-head"><div class="avatar" aria-hidden="true">${PULSE_SVG}</div>
        <div><strong>${esc(agentName(b))}</strong><span>${ghlChat ? "Chats in the chat window" : "Answers right away"} · requests go to the team</span></div></div>
      ${voice}
      <div class="kai-chat-log" id="chatLog" aria-live="polite"></div>
      <div class="kai-actions">
        ${ghlChat ? `<button class="btn btn-primary" type="button" data-ghl-chat>Open Chat</button>` : ""}
        <button class="btn ${ghlChat ? "btn-outline" : "btn-primary"}" type="button" data-action="quote">Request a Quote</button>
        <button class="btn btn-outline" type="button" data-action="appointment">Schedule an Appointment</button>
        ${callable(b) ? `<a class="btn btn-outline" href="${telHref(b.phone)}">Call Business · ${esc(b.phone)}</a>` : ""}
      </div>
      ${ghlChat ? "" : `<form class="kai-input" id="chatForm" autocomplete="off">
        <label class="sr-only" for="chatInput">Message ${esc(agentName(b))}</label>
        <input id="chatInput" maxlength="500" placeholder="Ask about services, prices, hours…">
        <button class="icon-btn send" type="submit" aria-label="Send">${ICONS.send}</button>
      </form>`}
    </div>`;
  }

  // ---------- chat ----------
  function msgHTML(t) {
    if (t.kind === "done") return `<div class="req-done"><strong>${esc(t.title)}</strong>${esc(t.text)}</div>`;
    if (t.role === "user") return `<div class="msg user"><div class="bubble">${esc(t.text)}</div></div>`;
    return `<div class="msg kai"><div class="avatar" aria-hidden="true">${PULSE_SVG}</div><div class="bubble">${esc(t.text)}</div></div>`;
  }

  function formHTML(type) {
    const c = contactMemory();
    const lastNeed = [...chat.turns].reverse().find((t) => t.role === "user" && t.text.length > 15)?.text || "";
    const appt = type === "appointment";
    return `<form class="req-form" id="reqForm" novalidate>
      <h3>${appt ? "Schedule an Appointment" : "Request a Quote"}</h3>
      <label class="field">Name<input name="name" required maxlength="80" autocomplete="name" value="${esc(c.name || "")}"></label>
      <div class="row">
        <label class="field">Phone<input name="phone" type="tel" maxlength="30" autocomplete="tel" value="${esc(c.phone || "")}"></label>
        <label class="field">Email<input name="email" type="email" maxlength="120" autocomplete="email" value="${esc(c.email || "")}"></label>
      </div>
      <label class="field">Address or city<input name="location" maxlength="80" autocomplete="address-level2" value="${esc(c.location || "")}"></label>
      <label class="field">${appt ? "What's the visit for?" : "What do you need a quote for?"}<textarea name="details" rows="3" maxlength="1000">${esc(lastNeed)}</textarea></label>
      ${appt ? '<label class="field">Preferred day and time<input name="preferred_time" required maxlength="120" placeholder="e.g. Tuesday morning"></label>' : ""}
      <label class="check"><input type="checkbox" name="consent" required> <span>I agree to share my name, contact details and this request with ${esc(biz.name)}.</span></label>
      <input class="hp" name="website_hp" tabindex="-1" autocomplete="off" aria-hidden="true">
      <div style="display:flex;gap:8px"><button class="btn btn-primary btn-sm" type="submit">Send request</button><button class="btn btn-ghost btn-sm" type="button" id="reqCancel">Cancel</button></div>
      <p class="form-msg" id="reqMsg" aria-live="polite"></p>
      ${appt ? '<p class="fine" style="margin:0">This is a request. The team will contact you to confirm a time.</p>' : ""}
    </form>`;
  }

  function renderChat() {
    const log = $("chatLog");
    if (!log) return;
    let html = chat.turns.map(msgHTML).join("");
    if (busy) html += `<div class="msg kai"><div class="avatar" aria-hidden="true">${PULSE_SVG}</div><div class="bubble"><span class="dots"><span></span><span></span><span></span></span></div></div>`;
    if (openForm) html += formHTML(openForm);
    else if (!busy && chat.quick?.length) {
      html += `<div class="quick"><div class="chips light">${chat.quick.map((q) => `<button type="button" class="chip" data-ask="${esc(q)}">${esc(q)}</button>`).join("")}</div></div>`;
    }
    log.innerHTML = html;
    log.scrollTop = log.scrollHeight;
    if (openForm) bindForm();
  }

  function saveChat() {
    try { sessionStorage.setItem(chatKey(), JSON.stringify(chat)); } catch { /* ignore */ }
  }

  async function ask(text) {
    text = String(text || "").trim();
    if (!text || busy) return;
    const history = chat.turns.filter((t) => !t.kind).map((t) => ({ role: t.role, text: t.text })).slice(-12);
    chat.turns.push({ role: "user", text });
    openForm = null;
    busy = true;
    renderChat();
    try {
      const out = await post(`/api/business/${encodeURIComponent(biz.id)}/chat`, { message: text, history });
      chat.turns.push({ role: "assistant", text: out.reply });
      const lead = out.action === "quote" ? ["Request a Quote"] : out.action === "appointment" ? ["Schedule an Appointment"] : [];
      chat.quick = [...lead, ...(out.quick_replies || []).filter((q) => q !== text)].slice(0, 4);
    } catch (err) {
      chat.turns.push({ role: "assistant", text: err.message });
    } finally {
      busy = false;
      saveChat();
      renderChat();
    }
  }

  function startForm(type) {
    openForm = type;
    renderChat();
    $("reqForm")?.querySelector("input[name=name]")?.focus({ preventScroll: true });
  }

  function bindForm() {
    const form = $("reqForm");
    $("reqCancel").addEventListener("click", () => { openForm = null; renderChat(); });
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const msg = $("reqMsg");
      const fd = new FormData(form);
      const data = Object.fromEntries(fd);
      data.consent = fd.get("consent") === "on";
      const fail = (t) => { msg.className = "form-msg err"; msg.textContent = t; };
      if (!data.name) return fail("Add your name.");
      if (!data.phone && !data.email) return fail("Add a phone number or email so the business can reach you.");
      if (openForm === "appointment" && !data.preferred_time) return fail("Add a preferred day or time.");
      if (!data.consent) return fail(`Please agree to share your details with ${biz.name}.`);
      const btn = form.querySelector("button[type=submit]");
      btn.disabled = true;
      msg.className = "form-msg";
      msg.textContent = "Sending…";
      try {
        const type = openForm;
        const out = await post(`/api/business/${encodeURIComponent(biz.id)}/request`, {
          ...data,
          type,
          transcript: chat.turns.filter((t) => !t.kind).map((t) => ({ role: t.role, text: t.text })).slice(-20),
        });
        try {
          sessionStorage.setItem("kai_contact", JSON.stringify({ name: data.name, phone: data.phone, email: data.email, location: data.location }));
        } catch { /* ignore */ }
        chat.turns.push({ kind: "done", title: `${type === "quote" ? "Quote" : "Appointment"} request sent · Ref ${out.reference}`, text: out.message });
        chat.quick = ["What happens next?", "What are your hours?"];
        openForm = null;
        saveChat();
        renderChat();
      } catch (err) {
        btn.disabled = false;
        fail(err.message);
      }
    });
  }

  // ---------- GHL voice + chat ----------
  const voiceHint = (text, warn) => {
    const el = $("voiceHint");
    if (!el) return;
    el.textContent = text;
    el.classList.toggle("err", Boolean(warn));
  };

  async function talk() {
    if (!voiceId()) return;
    $("chat").scrollIntoView({ block: "start", behavior: "smooth" });
    if (ghl.inCall()) return voiceHint(`You're talking to ${agentName(biz)}. Speak normally.`);
    voiceHint(`Connecting to ${agentName(biz)}…`);
    ghl.load(voiceId());
    const ok = await ghl.startCall(20000);
    if (ghl.current !== voiceId()) return; // switched to the chat meanwhile
    voiceHint(ok
      ? `You're talking to ${agentName(biz)}. Speak normally. End the call in the window at the bottom right.`
      : "If the call didn't start, press the call button in the window at the bottom right.", !ok);
  }

  async function openGhlChat() {
    if (!ghlChatId()) return;
    if (ghl.current !== ghlChatId()) {
      ghl.endCall();
      ghl.load(ghlChatId());
      voiceHint("Voice call with the business's AI assistant. Allow the microphone when asked.");
    }
    const ok = await ghl.openWhenReady();
    if (!ok) voiceHint("The chat is loading. Use the chat bubble at the bottom right if it doesn't open.", true);
  }

  function bindPage() {
    const b = biz;
    if (b.member) {
      document.querySelectorAll("[data-voice]").forEach((el) => el.addEventListener("click", talk));
      document.querySelectorAll("[data-ghl-chat]").forEach((el) => el.addEventListener("click", openGhlChat));
      if (ghlChatId()) $("talkBtn")?.addEventListener("click", openGhlChat);
    }
    if (b.member && !ghlChatId()) {
      $("chatForm").addEventListener("submit", (e) => {
        e.preventDefault();
        const v = $("chatInput").value;
        $("chatInput").value = "";
        ask(v);
      });
      $("chat").addEventListener("click", (e) => {
        const a = e.target.closest("[data-action]");
        if (a) return startForm(a.dataset.action);
        const q = e.target.closest("[data-ask]");
        if (q) {
          if (q.dataset.ask === "Request a Quote") return startForm("quote");
          if (q.dataset.ask === "Schedule an Appointment") return startForm("appointment");
          ask(q.dataset.ask);
        }
      });
      $("talkBtn")?.addEventListener("click", () => setTimeout(() => $("chatInput").focus({ preventScroll: true }), 300));
    }
    if (b.member && ghlChatId()) {
      $("chat").addEventListener("click", (e) => {
        const a = e.target.closest("[data-action]");
        if (a) startForm(a.dataset.action);
      });
    } else if (!b.member) {
      $("claimForm").addEventListener("submit", async (e) => {
        e.preventDefault();
        const msg = $("claimMsg");
        const data = Object.fromEntries(new FormData(e.target));
        if (!data.owner_name) { msg.className = "form-msg err"; msg.textContent = "Add your name."; return; }
        if (!data.phone && !data.email) { msg.className = "form-msg err"; msg.textContent = "Add a phone number or email."; return; }
        const btn = e.target.querySelector("button[type=submit]");
        btn.disabled = true;
        try {
          await post("/api/forms/business", {
            kind: "claim",
            business_name: b.name,
            owner_name: data.role ? `${data.owner_name} (${data.role})` : data.owner_name,
            category: b.category || "Local business",
            city: b.city || "",
            place_id: b.id,
            phone: data.phone,
            email: data.email,
            website_hp: data.website_hp,
          });
          msg.className = "form-msg ok";
          msg.textContent = "Thanks! The KAI Pulse team will verify your claim and contact you.";
          e.target.reset();
        } catch (err) {
          msg.className = "form-msg err";
          msg.textContent = err.message;
          btn.disabled = false;
        }
      });
    }
  }

  async function init() {
    try {
      const res = await fetch(`/api/business/${encodeURIComponent(id)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Business not found");
      biz = data.business;
      document.title = `${biz.name} · KAI Pulse`;
      $("page").innerHTML = `${heroHTML(biz)}<div class="wrap profile-grid"><div>${leftHTML(biz)}</div><div>${rightHTML(biz)}</div></div>`;
      if (biz.member) {
        try { chat = JSON.parse(sessionStorage.getItem(chatKey()) || "null") || null; } catch { chat = null; }
        if (!chat?.turns?.length) chat = { turns: [{ role: "assistant", text: data.kai.reply }], quick: data.kai.quick_replies };
        if (ghlChatId()) {
          // GHL Conversation AI answers questions; this panel only keeps the request forms.
          chat = { turns: [{ role: "assistant", text: `Hi! Press Open Chat to message ${agentName(biz)}, ${biz.name}'s assistant. You can also send a quote or appointment request right here.` }, ...chat.turns.filter((t) => t.kind === "done")], quick: [] };
        }
        bindPage();
        // Preload a GHL widget so it opens quickly: the chat if there is one, else the voice agent.
        if (ghlChatId()) ghl.load(ghlChatId());
        else if (voiceId()) ghl.load(voiceId());
        const action = params.get("action");
        if (action === "quote" || action === "appointment") openForm = action;
        renderChat();
        if (location.hash === "#chat") $("chat").scrollIntoView({ block: "start" });
      } else {
        bindPage();
        if (location.hash === "#claim") $("claim").scrollIntoView({ block: "start" });
      }
    } catch (err) {
      $("page").innerHTML = `<div class="empty"><p>${esc(err.message)}</p><p><a class="btn btn-primary" href="/">Search again</a></p></div>`;
    }
  }
  init();
})();
