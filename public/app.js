(() => {
  const cfg = window.KAI_CONFIG || { widgets: {}, producers: [] };
  const $ = (sel, el = document) => el.querySelector(sel);

  document.querySelectorAll("[data-area]").forEach((el) => (el.textContent = cfg.areaName || "the United States"));
  const DEMO = cfg.searchSource === "demo";
  if (DEMO) $("#demoStrip").hidden = false;

  // ---------------- Voice agent widget ----------------
  // The GHL voice widget is a <chat-widget> element in this page (no iframe).
  // To switch agents we end the current call, swap the widget in place and
  // start the partner's call ourselves. The page never reloads, so the
  // visitor's first tap still counts and the browser lets audio start.
  const AGENT_LABELS = { consumer: "KAI Pulse" };
  for (const p of cfg.producers) AGENT_LABELS[p.widget] = p.agent_name;

  const params = new URLSearchParams(location.search);
  let agent = params.get("agent") || "consumer";
  if (!(agent in AGENT_LABELS)) agent = "consumer";
  const widgetId = cfg.widgets?.[agent];

  function showAgent(key) {
    $("#agentName").textContent = AGENT_LABELS[key];
    document.querySelectorAll(".pill").forEach((pill) => pill.classList.toggle("active", pill.dataset.agent === key));
  }
  showAgent(agent);
  // Manual agent buttons are for testing only: add ?debug=1 to the URL.
  if (params.get("debug") === "1") $("#agentSwitch").hidden = false;
  document.querySelectorAll(".pill").forEach((pill) => {
    if (!cfg.widgets?.[pill.dataset.agent]) pill.classList.add("disabled");
  });

  const hint = $("#talkHint");
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let loads = 0;

  function loadWidget(id) {
    document.querySelectorAll("chat-widget").forEach((w) => w.remove());
    document.querySelectorAll("script[data-widget-id]").forEach((x) => x.remove());
    const s = document.createElement("script");
    s.src = loads++ ? `${cfg.loaderUrl}?t=${Date.now()}` : cfg.loaderUrl; // fresh run of the loader for a swap
    s.async = true;
    s.dataset.resourcesUrl = cfg.resourcesUrl;
    s.dataset.widgetId = id;
    document.body.appendChild(s);
  }

  if (widgetId) loadWidget(widgetId);
  else {
    hint.textContent = "Voice widget not connected yet. Add the widget ID in the server settings.";
    hint.classList.add("warn");
  }

  function openWidget() {
    const api = window.leadConnector?.chatWidget;
    if (api?.openWidget) {
      api.openWidget();
      return true;
    }
    return false;
  }

  // Buttons inside the widget's shadow DOM, matched by their label.
  function widgetButton(re) {
    const found = [];
    const walk = (root) =>
      root.querySelectorAll("*").forEach((e) => {
        if (e.shadowRoot) walk(e.shadowRoot);
        if (e.tagName === "BUTTON" || e.getAttribute("role") === "button") {
          const host = e.getRootNode()?.host;
          const label = [e.getAttribute("aria-label"), e.innerText, host?.getAttribute?.("aria-label")].filter(Boolean).join(" ").trim();
          if (re.test(label) && e.offsetParent !== null) found.push(e);
        }
      });
    const w = document.querySelector("chat-widget");
    if (w?.shadowRoot) walk(w.shadowRoot);
    return found[0] || null;
  }

  // Open the widget and press its call button. Returns true once a call starts.
  async function startCall(timeoutMs = 15000) {
    const until = Date.now() + timeoutMs;
    while (Date.now() < until) {
      if (widgetButton(/end call/i)) return true; // already in a call
      if (openWidget()) {
        await sleep(600);
        const btn = widgetButton(/call us here|start (a )?call|call now|talk/i);
        if (btn && !/end/i.test(btn.innerText || "")) {
          btn.click();
          await sleep(1500);
          if (widgetButton(/end call/i)) return true;
        }
      }
      await sleep(500);
    }
    return false;
  }

  function endCall() {
    const btn = widgetButton(/end call/i);
    if (btn) btn.click();
  }

  $("#talkBtn").addEventListener("click", async () => {
    if (!cfg.widgets?.[agent]) return;
    if (agent === "consumer") startSwitchSession(); // the newest talker gets the next handoff
    hint.classList.remove("warn");
    hint.textContent = `Connecting to ${AGENT_LABELS[agent]}...`;
    const ok = await startCall();
    hint.textContent = ok
      ? `You're talking to ${AGENT_LABELS[agent]}. Speak normally.`
      : "If the call didn't start, press the call button in the chat window at the bottom right.";
  });

  // ---------------- Automatic switch to the partner agent ----------------
  // SWITCH_MODE=website: after KAI Pulse hands off, this page ends that call
  // and starts the partner agent's call by itself. SWITCH_MODE=transfer: GHL moves the call.
  let sessionId = null;
  let pollTimer = null;

  async function startSwitchSession() {
    if (cfg.switchMode !== "website") return;
    try {
      const res = await fetch("/api/session", { method: "POST" });
      if (!res.ok) return;
      sessionId = (await res.json()).session_id;
      if (!pollTimer) pollTimer = setInterval(pollSwitch, 2000);
    } catch {}
  }

  async function pollSwitch() {
    if (!sessionId || document.hidden) return;
    try {
      const res = await fetch(`/api/session/${sessionId}`);
      if (res.status === 404) return startSwitchSession();
      const data = await res.json();
      if (data.switch) runSwitch(data.switch);
    } catch {}
  }

  function showRef(ref) {
    $("#refCode").textContent = ref;
    $("#refBanner").hidden = false;
  }

  function runSwitch(sw) {
    clearInterval(pollTimer);
    pollTimer = null;
    if (!cfg.widgets?.[sw.widget]) {
      hint.textContent = `${sw.agent_name} isn't connected yet. Your reference is ${sw.inquiry_id}.`;
      hint.classList.add("warn");
      return;
    }
    $("#switchAgent").textContent = sw.agent_name;
    $("#switchBiz").textContent = sw.producer_name;
    $("#switchRef").textContent = sw.inquiry_id;
    showRef(sw.inquiry_id);
    const overlay = $("#switchOverlay");
    overlay.hidden = false;
    // Wait while KAI Pulse reads the reference and says goodbye.
    let left = Number(cfg.switchDelaySeconds) || 12;
    $("#switchCount").textContent = left;
    let done = false;
    const go = async () => {
      if (done) return;
      done = true;
      clearInterval(t);
      $("#switchCount").parentElement.textContent = `Starting ${sw.agent_name}...`;
      endCall();
      await sleep(800);
      agent = sw.widget;
      showAgent(agent);
      history.replaceState(null, "", `?agent=${encodeURIComponent(agent)}&ref=${encodeURIComponent(sw.inquiry_id)}#ask`);
      loadWidget(cfg.widgets[agent]);
      const ok = await startCall(20000);
      overlay.hidden = true;
      hint.textContent = ok
        ? `You're talking to ${sw.agent_name}. Your reference is ${sw.inquiry_id}.`
        : `Tap the microphone to talk to ${sw.agent_name}. Your reference is ${sw.inquiry_id}.`;
      if (!ok) hint.classList.add("warn");
    };
    $("#switchNow").onclick = go;
    const t = setInterval(() => {
      left -= 1;
      $("#switchCount").textContent = Math.max(left, 0);
      if (left <= 0) go();
    }, 1000);
  }

  if (agent === "consumer" && widgetId) startSwitchSession();

  // Opened directly on a partner agent (link from the test lab or an old switch).
  const ref = params.get("ref");
  if (ref && agent !== "consumer") {
    showRef(ref);
    hint.textContent = `Tap the microphone to talk to ${AGENT_LABELS[agent]}. It will ask for this reference.`;
  }

  // ---------------- Search ----------------
  const results = $("#results");
  const partners = $("#partners");
  const status = $("#searchStatus");

  function el(tag, attrs = {}, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === "class") node.className = v;
      else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v === true ? "" : v);
    }
    for (const c of children.flat()) {
      if (c == null || c === false) continue;
      node.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return node;
  }

  function stars(r) {
    const full = Math.round(r);
    return "★".repeat(full) + "☆".repeat(5 - full);
  }

  const ICONS = {
    plumber: "🚰", roofing: "🏠", electrician: "💡", hvac: "❄️", landscaping: "🌿", pest_control: "🐜",
    cleaning: "🧽", handyman: "🔧", painting: "🎨", garage_door: "🚪", appliance_repair: "🧺", tree_service: "🌳",
    gutters: "🌧️", flooring: "🪵", pressure_washing: "💦", locksmith: "🔑", water_damage: "💧",
  };
  const partnerServices = new Set(cfg.producers.map((p) => p.service));

  // Service select and grid from the server's service list.
  const services = cfg.services?.length ? cfg.services : null;
  if (services) {
    const sel = $("#serviceSelect");
    sel.replaceChildren(...services.map((sv) => el("option", { value: sv.key }, sv.label)));
    $("#serviceGrid").replaceChildren(
      ...services.map((sv) =>
        el(
          "button",
          { class: "svc", type: "button", onclick: () => pickService(sv.key) },
          el("span", { class: "svc-ico", "aria-hidden": "true" }, ICONS[sv.key] || "🛠️"),
          el("span", { class: "svc-name" }, sv.label),
          partnerServices.has(sv.key) ? el("span", { class: "svc-kai" }, "KAI partner") : null,
        ),
      ),
    );
  } else {
    $("#services").hidden = true;
  }

  function pickService(key) {
    const form = $("#searchForm");
    form.service.value = key;
    $("#find").scrollIntoView({ behavior: "smooth" });
    if (form.location.value.trim()) form.requestSubmit();
    else form.location.focus({ preventScroll: true });
  }

  // Partner spotlight
  $("#partnerList").replaceChildren(
    ...cfg.producers.map((p) => {
      const live = cfg.widgets?.[p.widget];
      return el(
        "div",
        { class: "p-card" },
        el("span", { class: "p-ico", "aria-hidden": "true" }, ICONS[p.service] || "🛠️"),
        el("div", {}, el("h3", {}, p.name), el("p", {}, `${p.agent_name} · ${(p.service_area || []).slice(0, 3).join(", ")} and nearby`)),
        live ? el("a", { class: "btn small", href: `?agent=${encodeURIComponent(p.widget)}#ask` }, `Talk to ${p.agent_name}`) : null,
      );
    }),
  );

  function partnerCard(p) {
    const widget = cfg.producers.find((x) => x.id === p.producer_id)?.widget;
    const href = widget && cfg.widgets?.[widget] ? `?agent=${encodeURIComponent(widget)}#ask` : "#ask";
    return el(
      "div",
      { class: "partner" },
      el(
        "div",
        {},
        el("span", { class: "badge" }, "Business KAI Available"),
        el("h3", {}, p.name),
        el("p", {}, p.description),
      ),
      el("a", { class: "btn primary", href }, `Talk to ${p.agent_name}`),
    );
  }

  function claim(r) {
    const form = $("#businessForm");
    form.kind.value = "claim";
    form.business_name.value = r.name;
    form.place_id.value = r.demo ? "" : r.place_id || "";
    form.website.value = r.website || "";
    form.city.value = (r.address || "").split(",").slice(-2, -1)[0]?.trim() || "";
    form.category.value = $("#serviceSelect").selectedOptions[0]?.textContent || "";
    $("#business").scrollIntoView({ behavior: "smooth" });
    form.owner_name.focus({ preventScroll: true });
  }

  function resultCard(r, i, recommended) {
    const tags = [
      r.kai_available ? el("span", { class: "tag kai" }, "Business KAI") : null,
      recommended.includes(r.name) && i < 3 ? el("span", { class: "tag" }, "Highly rated") : null,
      r.emergency ? el("span", { class: "tag emergency" }, "24/7 emergency") : null,
      r.demo ? el("span", { class: "tag demo" }, "Demo listing") : null,
    ].filter(Boolean);
    return el(
      "li",
      { class: `result${r.kai_available ? " kai" : ""}` },
      el("span", { class: "rank" }, `#${i + 1}`),
      tags.length ? el("div", { class: "tags" }, tags) : null,
      el("h3", {}, r.name),
      r.rating
        ? el("div", { class: "rating" }, el("span", { class: "stars", "aria-hidden": "true" }, stars(r.rating)), ` ${r.rating.toFixed(1)} `, el("span", { class: "meta" }, `(${r.reviews} reviews)`))
        : el("div", { class: "meta" }, "No ratings yet"),
      r.description ? el("p", { class: "desc" }, r.description) : null,
      el("div", { class: "meta" }, [r.category, r.address, r.years_in_business ? `${r.years_in_business} yrs in business` : null].filter(Boolean).join(" · ")),
      r.hours ? el("div", { class: "meta" }, `Hours: ${r.hours}`) : null,
      r.open_now == null ? null : el("div", { class: `meta ${r.open_now ? "open" : "closed"}` }, r.open_now ? "Open now" : "Closed now"),
      el(
        "div",
        { class: "actions" },
        r.phone ? el("a", { class: "btn small primary", href: `tel:${r.phone.replace(/[^\d+]/g, "")}` }, `Call ${r.phone}`) : null,
        r.website ? el("a", { class: "btn small ghost", href: r.website, target: "_blank", rel: "noopener" }, "Website") : null,
        r.kai_available ? null : el("button", { class: "btn small ghost", type: "button", onclick: () => claim(r) }, "Claim this business"),
      ),
    );
  }

  $("#searchForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const btn = form.querySelector("button");
    const qs = new URLSearchParams({ service: form.service.value, location: form.location.value.trim() });
    btn.disabled = true;
    status.className = "status";
    status.textContent = "Searching...";
    results.replaceChildren();
    partners.replaceChildren();
    $("#attribution").hidden = true;
    try {
      const res = await fetch(`/api/search?${qs}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Search failed");
      partners.append(...data.kai_partners_available.map(partnerCard));
      results.append(...data.options.map((r, i) => resultCard(r, i, data.recommended)));
      const n = data.options.length;
      if (data.search_error) {
        status.textContent = `Live search is unavailable: ${data.search_error}`;
        status.classList.add("error");
      } else if (n === 0) {
        status.textContent = data.guidance || `No businesses found near ${data.location}.`;
        status.classList.add("warn");
      } else {
        status.textContent =
          `${n} ${n === 1 ? "business" : "businesses"} near ${data.location}` +
          (data.kai_partners_available.length ? " · a KAI partner can help right now" : "");
      }
      const attr = $("#attribution");
      attr.textContent = data.demo
        ? "Demo listings: fictional businesses for testing. Live Google results replace them once the Places key is set."
        : "Business information from Google. Ratings and hours are published data and may not be current.";
      attr.hidden = n === 0;
    } catch (err) {
      status.textContent = err.message;
      status.classList.add("error");
    } finally {
      btn.disabled = false;
    }
  });

  // ---------------- Forms ----------------
  function wireForm(id, url, okText) {
    const form = $(id);
    const msg = form.querySelector(".form-msg");
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const data = Object.fromEntries(new FormData(form).entries());
      if (!data.phone && !data.email) {
        msg.className = "form-msg err";
        msg.textContent = "Add a phone number or email.";
        return;
      }
      const btn = form.querySelector("button[type=submit]");
      btn.disabled = true;
      msg.className = "form-msg";
      msg.textContent = "Sending...";
      try {
        const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
        const out = await res.json();
        if (!res.ok) throw new Error(out.error || "Something went wrong");
        msg.className = "form-msg ok";
        msg.textContent = okText;
        form.reset();
      } catch (err) {
        msg.className = "form-msg err";
        msg.textContent = err.message;
      } finally {
        btn.disabled = false;
      }
    });
  }

  wireForm("#requestForm", "/api/forms/request", "Thanks. Your request was submitted. A pro will contact you; nothing is booked until they confirm.");
  wireForm("#businessForm", "/api/forms/business", "Thanks. Our team will review your request and get in touch.");
})();
