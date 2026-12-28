/* ============================================================
   Gather – Interactive Event Booking SPA
   app.js  |  pure vanilla ES2022, no build step
   ============================================================ */

"use strict";

const API_BASE_URL = "http://127.0.0.1:8000";
const TOKEN_KEY    = "gather_access_token";
const THEME_KEY    = "gather_theme";

/* ─── App State ─────────────────────────────────────────── */
const state = {
  token: sessionStorage.getItem(TOKEN_KEY),
  user: null,
  registerMode: false,
  /* event / schedule selection */
  selectedEvent: null,
  selectedSchedule: null,
  selectedVenue: null,
  /* seat map */
  seats: [],
  seatById: new Map(),
  selectedSeatIds: new Set(),
  /* tickets */
  tickets: [],
  selectedTicketQty: new Map(),
  /* seat map zoom */
  seatZoom: 1,
  /* polling */
  pollTimer: null,
  /* search */
  searchDebounce: null,
  selectedCategory: "",
};

/* ─── DOM references ─────────────────────────────────────── */
const $ = id => document.getElementById(id);
const q = sel => document.querySelector(sel);

/* ─── API helper ─────────────────────────────────────────── */
async function api(path, opts = {}) {
  const headers = new Headers(opts.headers || {});
  headers.set("Accept", "application/json");
  if (opts.body && !headers.has("Content-Type"))
    headers.set("Content-Type", "application/json");
  if (state.token && opts.auth !== false)
    headers.set("Authorization", `Bearer ${state.token}`);

  const res = await fetch(`${API_BASE_URL}${path}`, { ...opts, headers });
  const payload = res.status === 204 ? null : await res.json();
  if (!res.ok) {
    const msg = payload?.detail;
    throw new Error(typeof msg === "string" ? msg : JSON.stringify(msg || res.statusText));
  }
  return payload;
}

/* ─── Utility ────────────────────────────────────────────── */
function esc(v) {
  return String(v ?? "").replace(/[&<>"']/g, c =>
    ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" })[c]);
}

function fmt(n) { return `₹${Number(n).toFixed(2)}`; }

/* ─── Toast notifications ────────────────────────────────── */
function toast(msg, kind = "info") {
  const container = $("toastContainer");
  if (!container) return;
  const el = document.createElement("div");
  el.className = `toast toast-${kind}`;
  el.setAttribute("role", "alert");
  el.innerHTML = `<span>${esc(msg)}</span><button class="toast-close" aria-label="Dismiss">✕</button>`;
  el.querySelector(".toast-close").onclick = () => dismissToast(el);
  container.appendChild(el);

  // Animate in
  requestAnimationFrame(() => {
    requestAnimationFrame(() => el.classList.add("toast-visible"));
  });

  // Automatically dismiss after exactly 5 seconds
  const timer = setTimeout(() => dismissToast(el), 5000);
  el._dismissTimer = timer;
}

function dismissToast(el) {
  if (!el || el.dataset.dismissing) return;
  el.dataset.dismissing = "true";
  if (el._dismissTimer) clearTimeout(el._dismissTimer);

  el.classList.remove("toast-visible");
  el.classList.add("toast-hiding", "hiding");

  const removeEl = () => {
    if (el.parentNode) el.remove();
  };

  el.addEventListener("transitionend", removeEl, { once: true });
  el.addEventListener("animationend", removeEl, { once: true });
  // Guaranteed removal fallback so notifications NEVER stay stuck on screen
  setTimeout(removeEl, 320);
}

/* ─── Theme ──────────────────────────────────────────────── */
(function initTheme() {
  const saved = localStorage.getItem(THEME_KEY) || "light";
  document.documentElement.dataset.theme = saved;
})();

$("themeToggle").addEventListener("click", () => {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  localStorage.setItem(THEME_KEY, next);
});

/* ─── API health ─────────────────────────────────────────── */
async function checkApi() {
  try {
    await api("/health", { auth: false });
    $("apiDot").className = "api-dot api-ok";
    $("apiLabel").textContent = "API connected";
  } catch {
    $("apiDot").className = "api-dot api-error";
    $("apiLabel").textContent = "API unavailable";
  }
}

/* ─── Skeleton helpers ───────────────────────────────────── */
function skeletonCards(n = 6) {
  return Array.from({ length: n }, () =>
    `<div class="event-card skeleton"><div class="skeleton-art"></div>
     <div class="event-card-body"><div class="skeleton-line" style="width:60%"></div>
     <div class="skeleton-line" style="width:85%"></div>
     <div class="skeleton-line" style="width:40%"></div></div></div>`
  ).join("");
}

/* ─── Auth UI ────────────────────────────────────────────── */
function updateAuthUi() {
  const in_ = Boolean(state.token && state.user);
  $("authGate").hidden   = in_;
  $("appMain").hidden    = !in_;
  if (in_) window.scrollTo({ top: 0, behavior: "instant" });
  $("appFooter").hidden  = !in_;
  if ($("aiChatWidget")) $("aiChatWidget").hidden = false;
  if ($("navAiBtn")) $("navAiBtn").hidden = false;
  $("userChip").hidden   = !in_;
  $("navBookings").hidden = !in_;

  if (!in_) return;

  const isOwner = ["venue_owner","organizer","admin"].includes(state.user?.role);
  $("userName").textContent   = state.user?.name || "";
  $("userAvatar").textContent = (state.user?.name || "U")[0].toUpperCase();
  $("navDashboard").hidden = !isOwner;

  $("customerView").hidden  = isOwner;
  $("organizerView").hidden = !isOwner;
}

/* ─── Hamburger mobile nav ───────────────────────────────── */
$("hamburger").addEventListener("click", () => {
  const nav = $("navLinks");
  const expanded = $("hamburger").getAttribute("aria-expanded") === "true";
  $("hamburger").setAttribute("aria-expanded", String(!expanded));
  nav.classList.toggle("nav-open");
});

/* ─── Category pills ─────────────────────────────────────── */
async function loadCategories() {
  try {
    const cats = await api("/api/categories");
    const pills = $("categoryPills");
    // Clear existing dynamic pills to avoid duplicates on re-call
    pills.querySelectorAll(".pill[data-category]").forEach(el => el.remove());
    cats.forEach(c => {
      const btn = document.createElement("button");
      btn.className = "pill";
      btn.dataset.category = String(c.id);
      btn.textContent = c.name;
      pills.appendChild(btn);
    });
    // Populate organizer selects
    const optHtml = cats.map(c =>
      `<option value="${c.id}">${esc(c.name)}</option>`).join("");
    $("eventCategory").innerHTML = optHtml;
  } catch (e) { console.warn("categories:", e.message); }
}

$("categoryPills").addEventListener("click", e => {
  const btn = e.target.closest(".pill");
  if (!btn) return;
  document.querySelectorAll(".pill").forEach(p => p.classList.remove("pill-active"));
  btn.classList.add("pill-active");
  state.selectedCategory = btn.dataset.category;
  loadEvents();
});

/* ─── Events grid ────────────────────────────────────────── */
const EVENT_GRADIENTS = [
  ["#7c3aed","#4f46e5"],["#db2777","#9333ea"],
  ["#0891b2","#2563eb"],["#059669","#0d9488"],
  ["#d97706","#dc2626"],["#7c3aed","#ec4899"],
];

function eventGradient(id) {
  const [a,b] = EVENT_GRADIENTS[id % EVENT_GRADIENTS.length];
  return `linear-gradient(135deg,${a},${b})`;
}

function isEventClosedRealtime(ev) {
  if (ev.next_start_time) {
    return new Date(ev.next_start_time).getTime() <= Date.now();
  }
  return Boolean(ev.is_closed);
}

function formatEventDateTime(iso) {
  if (!iso) return "Schedule TBA";
  const d = new Date(iso);
  return `${d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })} · ${d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}`;
}

let activeQuickFilter = "all";

function getSavedEventIds() {
  try {
    return new Set(JSON.parse(localStorage.getItem("gather_saved_events") || "[]"));
  } catch {
    return new Set();
  }
}

function toggleSavedEvent(eventId) {
  const saved = getSavedEventIds();
  if (saved.has(eventId)) {
    saved.delete(eventId);
    toast("Removed from Saved Events.", "info");
  } else {
    saved.add(eventId);
    toast("Saved to Wishlist ❤️", "success");
  }
  try { localStorage.setItem("gather_saved_events", JSON.stringify([...saved])); } catch {}
  renderEventsList();
}

function buildEventCard(ev, closed) {
  const badgeClass = closed ? "event-art-badge-closed" : "event-art-badge-open";
  const badgeLabel = closed ? "Event Closed" : "Available";
  const demandHtml = !closed && ev.demand_badge ? `<span class="event-art-demand">${esc(ev.demand_badge)}</span>` : "";
  const saved = getSavedEventIds().has(ev.id);
  const dateLine = formatEventDateTime(ev.next_start_time);
  return `
      <article class="event-card ${closed ? "event-card-closed" : ""}" data-event-id="${ev.id}">
        <div class="event-art" style="background:${eventGradient(ev.id)}">
          <span class="event-art-badge ${badgeClass}">${badgeLabel}</span>
          ${demandHtml}
          <button type="button" class="event-fav-btn ${saved ? "is-saved" : ""}" data-fav-id="${ev.id}" aria-label="Save event">${saved ? "♥" : "♡"}</button>
          <span class="event-art-letter">${esc(ev.title[0].toUpperCase())}</span>
        </div>
        <div class="event-card-body">
          <p class="event-meta-line">${esc(dateLine)}</p>
          <h3>${esc(ev.title)}</h3>
          <p class="event-desc">${esc(ev.description || "A new experience is waiting for you.")}</p>
          <div class="event-card-footer">
            <button class="btn btn-outline btn-sm view-event-btn"
              data-event-id="${ev.id}" type="button">
              <span>${closed ? "View details" : "View sessions"}</span>
              <span>→</span>
            </button>
          </div>
        </div>
      </article>
    `;
}

function renderEventsList() {
  const grid = $("eventsGrid");
  const closedGrid = $("closedEventsGrid");
  const closedWrapper = $("closedEventsWrapper");
  const availBadge = $("availableCountBadge");
  const closedBadge = $("closedCountBadge");
  const events = state.events || [];

  const available = [];
  const closed = [];
  const savedIds = getSavedEventIds();
  const weekCutoff = Date.now() + 7 * 24 * 3600 * 1000;

  for (const ev of events) {
    if (activeQuickFilter === "saved" && !savedIds.has(ev.id)) continue;
    if (activeQuickFilter === "week") {
      if (!ev.next_start_time || new Date(ev.next_start_time).getTime() > weekCutoff) continue;
    }
    if (isEventClosedRealtime(ev)) {
      closed.push(ev);
    } else {
      available.push(ev);
    }
  }

  if (availBadge) availBadge.textContent = String(available.length);
  if (closedBadge) closedBadge.textContent = String(closed.length);

  if (!events.length) {
    grid.innerHTML = `<p class="text-muted">No events found. Try a different search.</p>`;
    if (closedWrapper) closedWrapper.hidden = true;
    return;
  }

  grid.innerHTML = available.length
    ? available.map(ev => buildEventCard(ev, false)).join("")
    : `<p class="text-muted">No upcoming available events right now.</p>`;

  if (closedWrapper && closedGrid) {
    closedWrapper.hidden = closed.length === 0;
    closedGrid.innerHTML = closed.map(ev => buildEventCard(ev, true)).join("");
  }
}

function updateLiveClock() {
  const el = $("liveClockText");
  if (!el) return;
  const now = new Date();
  el.textContent = now.toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

async function loadRecommendations() {
  const sec = $("recommendedSection");
  const grid = $("recommendedGrid");
  if (!sec || !grid || !state.token) return;
  try {
    const q = $("searchInput") ? $("searchInput").value.trim() : "";
    const params = new URLSearchParams({ limit: "4" });
    if (q) params.set("query", q);
    const recs = await api(`/api/events/recommend?${params}`);
    if (!recs.length) {
      sec.hidden = true;
      return;
    }
    sec.hidden = false;
    grid.innerHTML = recs.map(ev => `
      <article class="rec-card" data-event-id="${ev.id}">
        <div class="rec-card-top">
          <span class="rec-score">${ev.match_score}% match</span>
          <span class="text-xs text-muted">${esc(formatEventDateTime(ev.next_start_time))}</span>
        </div>
        <strong style="font-size:15px;color:var(--ink)">${esc(ev.title)}</strong>
        <p class="rec-reason">${esc(ev.reason)}</p>
      </article>
    `).join("");
  } catch {
    sec.hidden = true;
  }
}

if ($("recommendedGrid")) {
  $("recommendedGrid").addEventListener("click", e => {
    const card = e.target.closest("[data-event-id]");
    if (card) openEventSheet(Number(card.dataset.eventId));
  });
}

async function loadEvents() {
  const grid = $("eventsGrid");
  grid.innerHTML = skeletonCards();
  updateLiveClock();
  loadRecommendations();

  const params = new URLSearchParams({ limit: "50" });
  const q_search = $("searchInput").value.trim();
  const q_city   = $("cityInput").value.trim();
  if (q_search) params.set("search", q_search);
  if (q_city)   params.set("city", q_city);
  if (state.selectedCategory) params.set("category_id", state.selectedCategory);

  try {
    state.events = await api(`/api/events?${params}`);
    renderEventsList();
  } catch (e) {
    grid.innerHTML = `<p class="text-muted">Could not load events. Check that the API is running.</p>`;
    toast(e.message, "error");
  }
}

/* click on event card or fav button */
$("eventsGrid").addEventListener("click", e => {
  const fav = e.target.closest("[data-fav-id]");
  if (fav) {
    e.stopPropagation();
    toggleSavedEvent(Number(fav.dataset.favId));
    return;
  }
  const btn = e.target.closest("[data-event-id]");
  if (btn) openEventSheet(Number(btn.dataset.eventId));
});
if ($("closedEventsGrid")) {
  $("closedEventsGrid").addEventListener("click", e => {
    const fav = e.target.closest("[data-fav-id]");
    if (fav) {
      e.stopPropagation();
      toggleSavedEvent(Number(fav.dataset.favId));
      return;
    }
    const btn = e.target.closest("[data-event-id]");
    if (btn) openEventSheet(Number(btn.dataset.eventId));
  });
}
if ($("quickFilterPills")) {
  $("quickFilterPills").addEventListener("click", e => {
    const pill = e.target.closest("[data-qfilter]");
    if (!pill) return;
    activeQuickFilter = pill.dataset.qfilter;
    $("quickFilterPills").querySelectorAll(".pill").forEach(p => p.classList.remove("pill-active"));
    pill.classList.add("pill-active");
    renderEventsList();
  });
}
$("refreshEvents").addEventListener("click", loadEvents);

setInterval(() => {
  updateLiveClock();
  if (state.events && state.events.length) {
    renderEventsList();
  }
}, 30000);

/* ─── Search (debounced) ─────────────────────────────────── */
function debounceSearch() {
  clearTimeout(state.searchDebounce);
  state.searchDebounce = setTimeout(loadEvents, 350);
}
$("searchInput").addEventListener("input", debounceSearch);
$("cityInput").addEventListener("input", debounceSearch);
$("searchBtn").addEventListener("click", loadEvents);

/* ─── Event Detail Sheet ─────────────────────────────────── */
async function openEventSheet(eventId) {
  const sheet = $("eventSheet");
  sheet.hidden = false;
  requestAnimationFrame(() => sheet.classList.add("sheet-open"));

  // Reset
  $("sheetSchedules").innerHTML = `<p class="text-muted text-sm">Loading sessions…</p>`;
  $("sheetSectionPrices").hidden = true;
  $("sheetBookNow").disabled = true;
  $("sheetSeatCount").hidden = true;

  try {
    const [event, schedules] = await Promise.all([
      api(`/api/events/${eventId}`),
      api(`/api/events/${eventId}/schedules`),
    ]);

    // fetch venue by venue_id from the event
    const venueData = await api(`/api/venues/${event.venue_id}`).catch(() => null);
    state.selectedEvent = event;
    state.selectedVenue = venueData;

    // Art
    const art = $("sheetEventArt");
    art.style.background = eventGradient(event.id);
    $("sheetEventLetter").textContent = event.title[0].toUpperCase();
    $("sheetEventTitle").textContent  = event.title;
    $("sheetEventVenue").textContent  =
      venueData ? `${venueData.name} · ${venueData.city}` : "";

    // Description + category (fully isolated — must never throw to outer catch)
    const descEl = $("sheetEventDesc");
    if (descEl) descEl.textContent = event.description || "";
    const catEl = $("sheetEventCategory");
    if (catEl) {
      api("/api/categories").then(cats => {
        const cat = cats.find(c => c.id === event.category_id);
        catEl.textContent = cat ? cat.name : "";
      }).catch(() => {});
    }

    // Metadata (fully isolated — must never throw to outer catch)
    api(`/api/events/${eventId}/metadata`).then(r => {
      const meta = r.metadata || {};
      $("sheetEventMeta").innerHTML = Object.entries(meta).map(([k,v]) =>
        `<span class="meta-chip"><strong>${esc(k.replace(/_/g," "))}:</strong> ${esc(String(v))}</span>`
      ).join("");
    }).catch(() => { $("sheetEventMeta").innerHTML = ""; });

    // Reviews & NLP Sentiment (isolated)
    loadEventReviews(eventId);

    // Schedules
    if (!schedules.length) {
      $("sheetSchedules").innerHTML = `<p class="text-muted text-sm">No sessions available yet.</p>`;
    } else {
      const nowMs = Date.now();
      $("sheetSchedules").innerHTML = schedules.map(s => {
        const closed = Boolean(s.is_closed) || new Date(s.start_time).getTime() <= nowMs;
        return `
        <button class="schedule-btn ${closed ? "schedule-btn-closed" : ""}" data-schedule-id="${s.id}" data-start-time="${s.start_time}" ${closed ? "disabled" : ""} type="button">
          <span class="schedule-date">${new Date(s.start_time).toLocaleDateString("en-IN",{weekday:"short",day:"numeric",month:"short"})}</span>
          <span class="schedule-time">${new Date(s.start_time).toLocaleTimeString("en-IN",{hour:"2-digit",minute:"2-digit"})}</span>
          <span class="schedule-price">${fmt(s.base_price)}</span>
          ${s.end_time ? `<span class="schedule-end">Ends ${new Date(s.end_time).toLocaleTimeString("en-IN",{hour:"2-digit",minute:"2-digit"})}</span>` : ""}
          <span class="schedule-status-tag ${closed ? "schedule-status-closed" : "schedule-status-open"}">${closed ? "Event Closed" : "Available"}</span>
        </button>
      `;
      }).join("");
    }

  } catch (e) { toast(e.message, "error"); }
}

/* pick a schedule from the sheet */
$("sheetSchedules").addEventListener("click", async e => {
  const btn = e.target.closest("[data-schedule-id]");
  if (!btn) return;
  document.querySelectorAll(".schedule-btn").forEach(b => b.classList.remove("schedule-btn-active"));
  btn.classList.add("schedule-btn-active");
  const scheduleId = Number(btn.dataset.scheduleId);
  const sched = { id: scheduleId, start_time: btn.dataset.startTime };
  state.selectedSchedule = sched;
  $("sheetBookNow").disabled = false;
  $("sheetSeatCount").hidden = false;
  // Show seat count for selected schedule
  api(`/api/schedules/${scheduleId}/seats/count`).then(cnt => {
    if ($("sheetSeatCountNum")) $("sheetSeatCountNum").textContent = cnt.available ?? 0;
  }).catch(() => {});
  // Show section prices
  const pricePanel = $("sheetSectionPrices");
  const priceList  = $("sheetPriceList");
  api(`/api/schedules/${scheduleId}/seats`).then(seats => {
    if (!seats.length || !pricePanel || !priceList) return;
    const sections = {};
    for (const s of seats) {
      if (!sections[s.section_name]) sections[s.section_name] = s.price;
    }
    priceList.innerHTML = Object.entries(sections).map(([sec, pr]) =>
      `<span class="price-chip"><strong>${esc(sec)}</strong> ${fmt(pr)}</span>`
    ).join("");
    pricePanel.hidden = Object.keys(sections).length === 0;
  }).catch(() => {});
});

$("sheetBookNow").addEventListener("click", () => {
  if (!state.selectedSchedule) return;
  closeSheet();
  openBookingModal(state.selectedSchedule.id);
});

$("sheetClose").addEventListener("click", closeSheet);
$("eventSheet").addEventListener("click", e => {
  if (e.target === $("eventSheet")) closeSheet();
});

function closeSheet() {
  const sheet = $("eventSheet");
  sheet.classList.remove("sheet-open");
  sheet.addEventListener("transitionend", () => { sheet.hidden = true; }, { once: true });
}

/* ─── Booking Modal ──────────────────────────────────────── */
let holdTimerInterval = null;
let holdDeadlineMs = 0;
let seatSyncInterval = null;

function stopSeatSync() {
  if (seatSyncInterval) {
    clearInterval(seatSyncInterval);
    seatSyncInterval = null;
  }
}

function startSeatSync(scheduleId) {
  stopSeatSync();
  seatSyncInterval = setInterval(async () => {
    const modal = $("bookingModal");
    const step1 = $("stepSeats");
    if (!modal || modal.hidden || !step1 || step1.classList.contains("hidden")) return;
    try {
      const freshSeats = await api(`/api/schedules/${scheduleId}/seats`);
      state.seats = freshSeats;
      state.seatById = new Map(freshSeats.map(s => [s.id, s]));
      let dropped = [];
      for (const id of [...state.selectedSeatIds]) {
        const s = state.seatById.get(id);
        if (!s || s.status !== "AVAILABLE") {
          state.selectedSeatIds.delete(id);
          if (s) dropped.push(s.seat_number);
        }
      }
      renderSeatMap();
      if (dropped.length) {
        updateOrderSummary();
        toast(`Seat(s) ${dropped.join(", ")} were just taken by another user.`, "warning");
      }
    } catch {
      // ignore transient poll errors
    }
  }, 10000);
}

function stopHoldTimer() {
  if (holdTimerInterval) {
    clearInterval(holdTimerInterval);
    holdTimerInterval = null;
  }
}

function startHoldTimer(minutes = 15) {
  stopHoldTimer();
  holdDeadlineMs = Date.now() + minutes * 60 * 1000;
  const tick = () => {
    const el = $("holdTimerText");
    const badge = $("holdTimerBadge");
    if (!el || !badge) return;
    const remSec = Math.max(0, Math.floor((holdDeadlineMs - Date.now()) / 1000));
    const mm = String(Math.floor(remSec / 60)).padStart(2, "0");
    const ss = String(remSec % 60).padStart(2, "0");
    el.textContent = `${mm}:${ss}`;
    badge.classList.toggle("hold-timer-urgent", remSec <= 120);
    if (remSec === 0) {
      stopHoldTimer();
      toast("Session hold window elapsed. Refreshing seat availability…", "warning");
      if (state.selectedSchedule) openBookingModal(state.selectedSchedule.id);
    }
  };
  tick();
  holdTimerInterval = setInterval(tick, 1000);
}

async function openBookingModal(scheduleId) {
  startHoldTimer(15);
  startSeatSync(scheduleId);
  const modal = $("bookingModal");
  state.selectedSeatIds.clear();
  state.selectedTicketQty.clear();
  state.seatZoom = 1;
  stopPolling();

  modal.hidden = false;
  requestAnimationFrame(() => modal.classList.add("modal-open"));
  goToStep(1);
  updateOrderSummary();

  $("seatMapContainer").innerHTML =
    `<p class="text-muted text-sm" style="padding:2rem">Loading seat map…</p>`;
  const sub = $("seatMapSubtitle");
  if (sub && state.selectedEvent) sub.textContent = state.selectedEvent.title;
  $("ticketTiersPanel").hidden = true;

  try {
    const [seats, tickets] = await Promise.all([
      api(`/api/schedules/${scheduleId}/seats`),
      api(`/api/schedules/${scheduleId}/tickets`),
    ]);
    state.seats   = seats;
    state.tickets = tickets;
    state.seatById.clear();
    seats.forEach(s => state.seatById.set(s.id, s));

    renderSeatMap();
    renderTicketTiers();
    updateOrderSummary();
    startPolling(scheduleId);
  } catch (e) {
    toast(e.message, "error");
  }
}

$("modalClose").addEventListener("click", closeModal);
$("bookingModal").addEventListener("click", e => {
  if (e.target === $("bookingModal")) closeModal();
});

function closeModal() {
  stopHoldTimer();
  stopSeatSync();
  stopPolling();
  const modal = $("bookingModal");
  modal.classList.remove("modal-open");
  modal.addEventListener("transitionend", () => { modal.hidden = true; }, { once: true });
}

/* ─── Step navigation ────────────────────────────────────── */
function goToStep(n) {
  document.querySelectorAll(".booking-step").forEach((el, i) => {
    el.classList.toggle("hidden", i + 1 !== n);
  });
  document.querySelectorAll(".step").forEach((el, i) => {
    el.classList.toggle("step-active", i + 1 === n);
    el.classList.toggle("step-done",   i + 1 < n);
  });
}

$("toConfirmBtn").addEventListener("click", () => {
  buildConfirmSummary();
  goToStep(2);
});
$("backToSeatsBtn").addEventListener("click", () => goToStep(1));
$("confirmBookBtn").addEventListener("click", submitBooking);
$("doneBtn").addEventListener("click", () => {
  closeModal();
  loadBookings();
  if (state.selectedSchedule) {
    // refresh seat map if re-opened
  }
});

/* ─── Theatre Seat Map ───────────────────────────────────── */
function parseSeatNumber(seatNum) {
  // e.g. "AA1" → section prefix "A", row "A", num 1
  // e.g. "AB3" → prefix "A", row "B", num 3
  // General format: [row_prefix][row_label][seat_num]
  const m = seatNum.match(/^([A-Z]{1,2})([A-Z]*)(\d+)$/);
  if (!m) return { row: seatNum, num: 0 };
  // m[1] = row_prefix (from VenueSection), m[2] = row letter, m[3] = number
  const row = m[1] + m[2];
  return { row, num: parseInt(m[3], 10) };
}

function groupSeatsBySection(seats) {
  // Group by section_name, then by row
  const sections = new Map();
  for (const seat of seats) {
    const sName = seat.section_name || "Main";
    if (!sections.has(sName)) sections.set(sName, new Map());
    const { row } = parseSeatNumber(seat.seat_number);
    const sec = sections.get(sName);
    if (!sec.has(row)) sec.set(row, []);
    sec.get(row).push(seat);
  }
  // Sort seats within each row
  for (const [, rows] of sections) {
    for (const [, rowSeats] of rows) {
      rowSeats.sort((a, b) => {
        const { num: na } = parseSeatNumber(a.seat_number);
        const { num: nb } = parseSeatNumber(b.seat_number);
        return na - nb;
      });
    }
  }
  return sections;
}

function seatColorClass(seat) {
  if (state.selectedSeatIds.has(seat.id)) return "seat-selected";
  switch (seat.status) {
    case "AVAILABLE": return "seat-available";
    case "HELD":      return "seat-held";
    case "BOOKED":    return "seat-booked";
    default:          return "seat-unavailable";
  }
}

function resolveLayoutMode() {
  const sel = $("seatLayoutMode");
  const chosen = sel ? sel.value : "auto";
  if (chosen && chosen !== "auto") return chosen;
  return (state.selectedVenue && state.selectedVenue.venue_type) || "theater";
}

function getStadiumStandNames(venueId) {
  const key = `gather_stand_names_${venueId || "default"}`;
  try {
    const saved = JSON.parse(localStorage.getItem(key) || "null");
    if (saved && saved.top && saved.right && saved.bottom && saved.left) return saved;
  } catch {}
  return { top: "North Pavilion", right: "East Stand", bottom: "South Stand", left: "West Stand" };
}

function saveStadiumStandNames(venueId, names) {
  const key = `gather_stand_names_${venueId || "default"}`;
  try { localStorage.setItem(key, JSON.stringify(names)); } catch {}
}

let activeSeatPriceFilter = null;

function getSeatTierClass(seat) {
  if (!seat || seat.status !== "AVAILABLE") return "";
  const prices = [...new Set(state.seats.map(s => Number(s.price)))].sort((a, b) => a - b);
  if (prices.length <= 1) return "";
  const p = Number(seat.price);
  if (p === prices[prices.length - 1]) return "seat-tier-vip";
  if (prices.length >= 3 && p > prices[0]) return "seat-tier-mid";
  return "";
}

function renderSeatPriceFilterBar() {
  const bar = $("seatPriceFilterBar");
  if (!bar) return;
  const prices = [...new Set(state.seats.filter(s => s.status === "AVAILABLE").map(s => Number(s.price)))].sort((a, b) => a - b);
  if (prices.length <= 1) {
    bar.hidden = true;
    bar.innerHTML = "";
    activeSeatPriceFilter = null;
    return;
  }
  bar.hidden = false;
  const maxP = prices[prices.length - 1];
  bar.innerHTML = `<span class="text-xs text-muted fw-bold">Price Tiers:</span>
    <button type="button" class="pill ${activeSeatPriceFilter === null ? "pill-active" : ""}" data-seat-price-filter="all" style="padding:4px 10px;font-size:11px">All</button>` +
    prices.map(p => {
      const tag = p === maxP ? "★ VIP" : "Standard";
      const active = activeSeatPriceFilter === p ? "pill-active" : "";
      return `<button type="button" class="pill ${active}" data-seat-price-filter="${p}" style="padding:4px 10px;font-size:11px">${tag} · ${fmt(p)}</button>`;
    }).join("");
}

function renderSeatButton(seat, extraClass = "", extraStyle = "") {
  const cls   = seatColorClass(seat);
  const tierCls = getSeatTierClass(seat);
  const dimCls = activeSeatPriceFilter !== null && Number(seat.price) !== activeSeatPriceFilter && !state.selectedSeatIds.has(seat.id) ? "seat-dimmed" : "";
  const avail = seat.status === "AVAILABLE";
  const sel   = state.selectedSeatIds.has(seat.id);
  return `<button
    class="seat ${cls} ${tierCls} ${dimCls} ${extraClass}"
    ${extraStyle ? `style="${extraStyle}"` : ""}
    type="button"
    data-seat-id="${seat.id}"
    data-seat-num="${esc(seat.seat_number)}"
    data-seat-price="${Number(seat.price).toFixed(0)}"
    ${avail || sel ? "" : "disabled"}
    aria-pressed="${sel}"
    aria-label="Seat ${esc(seat.seat_number)}, ${avail ? fmt(seat.price) : seat.status.toLowerCase()}"
  ><span class="seat-num">${esc(seat.seat_number)}</span></button>`;
}

function renderSeatMap() {
  renderSeatPriceFilterBar();
  const container = $("seatMapContainer");
  const sections  = groupSeatsBySection(state.seats);
  const layoutMode = resolveLayoutMode();
  const screenEl = $("theatreScreen");
  const screenLabel = $("theatreScreenLabel");

  // Remove any previous concert runway
  const oldRunway = document.querySelector(".concert-runway");
  if (oldRunway) oldRunway.remove();

  if (screenEl && screenLabel) {
    screenEl.className = `theatre-screen layout-${layoutMode}`;
    if (layoutMode === "stadium") {
      screenEl.hidden = true;
    } else {
      screenEl.hidden = false;
      const labels = {
        concert_hall: "LIVE CONCERT STAGE",
        outdoor: "FESTIVAL MAIN STAGE",
        conference: "KEYNOTE PODIUM",
        theater: "IMAX / CINEMA SCREEN",
        other: "MAIN STAGE",
      };
      screenLabel.textContent = labels[layoutMode] || "SCREEN";
      if (layoutMode === "concert_hall" || layoutMode === "outdoor") {
        const runway = document.createElement("div");
        runway.className = "concert-runway";
        runway.textContent = "RAMP";
        screenEl.insertAdjacentElement("afterend", runway);
      }
    }
  }

  if (sections.size === 0 && state.tickets.length > 0) {
    container.innerHTML = `<p class="text-muted text-sm" style="padding:1rem">
      This event uses general admission only. Select tickets below.</p>`;
    return;
  }

  if (layoutMode === "stadium") {
    const venueId = state.selectedVenue ? state.selectedVenue.id : "default";
    const names = getStadiumStandNames(venueId);

    // Arrange all seats in concentric 360-degree oval rings around the central pitch
    const allSeats = [...state.seats].sort((a, b) => a.id - b.id);
    const ringCapacities = [18, 26, 34, 42];
    const rings = [];
    let cursor = 0;
    let ringIdx = 0;
    while (cursor < allSeats.length) {
      const cap = ringCapacities[ringIdx] || 48;
      rings.push(allSeats.slice(cursor, cursor + cap));
      cursor += cap;
      ringIdx++;
    }

    const cx = 330;
    const cy = 260;
    let ringsHtml = "";
    let seatsHtml = "";

    rings.forEach((ringSeats, rIdx) => {
      const rx = 152 + rIdx * 48;
      const ry = 108 + rIdx * 36;
      ringsHtml += `<div class="stadium-oval-ring" style="width:${rx * 2}px;height:${ry * 2}px;"></div>`;
      const n = ringSeats.length;
      ringSeats.forEach((seat, idx) => {
        const theta = (2 * Math.PI * idx) / n - Math.PI / 2;
        const x = cx + rx * Math.cos(theta);
        const y = cy + ry * Math.sin(theta);
        const angleDeg = (theta * 180) / Math.PI + 90;
        const style = `left:${x.toFixed(1)}px;top:${y.toFixed(1)}px;transform:translate(-50%,-50%) rotate(${angleDeg.toFixed(1)}deg);`;
        seatsHtml += renderSeatButton(seat, "stadium-oval-seat", style);
      });
    });

    const renameBar = `
      <div class="stadium-rename-bar" id="stadiumRenameBar">
        <span class="text-xs fw-bold text-muted">Stand Names:</span>
        <input class="stadium-rename-input" data-stand-pos="top" value="${esc(names.top)}" placeholder="North Stand">
        <input class="stadium-rename-input" data-stand-pos="right" value="${esc(names.right)}" placeholder="East Stand">
        <input class="stadium-rename-input" data-stand-pos="bottom" value="${esc(names.bottom)}" placeholder="South Stand">
        <input class="stadium-rename-input" data-stand-pos="left" value="${esc(names.left)}" placeholder="West Stand">
      </div>
    `;

    container.innerHTML = `
      ${renameBar}
      <div class="stadium-oval-canvas">
        ${ringsHtml}
        <span class="stadium-oval-stand-tag stadium-stand-tag-top" id="standTagTop">${esc(names.top)}</span>
        <span class="stadium-oval-stand-tag stadium-stand-tag-right" id="standTagRight">${esc(names.right)}</span>
        <span class="stadium-oval-stand-tag stadium-stand-tag-bottom" id="standTagBottom">${esc(names.bottom)}</span>
        <span class="stadium-oval-stand-tag stadium-stand-tag-left" id="standTagLeft">${esc(names.left)}</span>
        ${seatsHtml}
        <div class="stadium-pitch" title="Center Pitch">
          <div class="stadium-pitch-strip">
            <div class="stadium-pitch-crease"></div>
            <div class="stadium-pitch-crease"></div>
          </div>
          <span class="stadium-pitch-label">CENTER PITCH</span>
        </div>
      </div>
    `;

    const bar = $("stadiumRenameBar");
    if (bar) {
      bar.addEventListener("input", e => {
        const inp = e.target.closest("[data-stand-pos]");
        if (!inp) return;
        const pos = inp.dataset.standPos;
        const updated = getStadiumStandNames(venueId);
        updated[pos] = inp.value.trim() || pos.toUpperCase();
        saveStadiumStandNames(venueId, updated);
        const tagId = { top: "standTagTop", right: "standTagRight", bottom: "standTagBottom", left: "standTagLeft" }[pos];
        if ($(tagId)) $(tagId).textContent = updated[pos];
      });
    }

    applyZoom();
    return;
  }

  let html = "";
  let jumpPills = [];
  let rowIdx = 0;
  let secIdx = 0;
  for (const [secName, rows] of sections) {
    let secAvail = 0;
    for (const [, rowSeats] of rows) {
      secAvail += rowSeats.filter(s => s.status === "AVAILABLE").length;
    }
    const secDomId = `seatSec_${secIdx}`;
    jumpPills.push(`<button type="button" class="pill" data-jump-sec="${secDomId}" style="padding:3px 9px;font-size:11px">${esc(secName)} (${secAvail} left)</button>`);
    html += `<div class="seat-section" id="${secDomId}">
      <div class="seat-section-label">${esc(secName)} · <span style="color:var(--green);font-weight:700">${secAvail} left</span></div>`;
    for (const [rowLabel, rowSeats] of rows) {
      html += `<div class="seat-row" style="animation-delay:${Math.min(rowIdx * 35, 350)}ms">
        <span class="row-label">${esc(rowLabel)}</span>`;
      const mid = (rowSeats.length - 1) / 2;
      html += rowSeats.map((seat, colIdx) => {
        if (layoutMode === "theater" && rowSeats.length >= 4) {
          const offset = Math.round(Math.pow((colIdx - mid) / Math.max(mid, 1), 2) * -8);
          return renderSeatButton(seat, "", `transform:translateY(${offset}px);`);
        }
        return renderSeatButton(seat);
      }).join("");
      html += `</div>`;
      rowIdx++;
    }
    html += `</div>`;
    secIdx++;
  }

  const jumpHtml = jumpPills.length > 1
    ? `<div class="seat-filter-bar" id="seatJumpBar" style="margin-bottom:12px"><span class="text-xs text-muted fw-bold">Jump to:</span>${jumpPills.join("")}</div>`
    : "";

  container.innerHTML = jumpHtml + html;
  const jumpBar = $("seatJumpBar");
  if (jumpBar) {
    jumpBar.addEventListener("click", e => {
      const btn = e.target.closest("[data-jump-sec]");
      if (!btn) return;
      const target = $(btn.dataset.jumpSec);
      if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }
  applyZoom();
}

if ($("seatLayoutMode")) {
  $("seatLayoutMode").addEventListener("change", () => {
    renderSeatMap();
  });
}
if ($("seatPriceFilterBar")) {
  $("seatPriceFilterBar").addEventListener("click", e => {
    const btn = e.target.closest("[data-seat-price-filter]");
    if (!btn) return;
    const val = btn.dataset.seatPriceFilter;
    activeSeatPriceFilter = val === "all" ? null : Number(val);
    renderSeatMap();
  });
}

function applyZoom() {
  const inner = $("theatreInner");
  if (inner) {
    inner.style.transform = `scale(${state.seatZoom})`;
    inner.style.transformOrigin = "top center";
  }
}

/* seat click */
$("seatMapContainer").addEventListener("click", e => {
  const btn = e.target.closest("[data-seat-id]");
  if (!btn || btn.disabled) return;
  const id   = Number(btn.dataset.seatId);
  const seat = state.seatById.get(id);
  if (!seat) return;
  if (seat.status !== "AVAILABLE" && !state.selectedSeatIds.has(id)) return;

  if (state.selectedSeatIds.has(id)) {
    state.selectedSeatIds.delete(id);
  } else {
    const totalSelected = state.selectedSeatIds.size +
      [...state.selectedTicketQty.values()].reduce((s,v) => s+v, 0);
    if (totalSelected >= 10) {
      toast("Max 10 tickets per booking.", "error");
      return;
    }
    state.selectedSeatIds.add(id);
  }
  renderSeatMap();
  updateOrderSummary();
});

function describeSeatSightline(seat, layoutMode) {
  if (!seat) return "";
  const sec = (seat.section_name || "").toLowerCase();
  const { row } = parseSeatNumber(seat.seat_number || "");
  const isFront = sec.includes("front") || sec.includes("vip") || sec.includes("pit") || row.endsWith("A") || row.endsWith("B");
  const isUpper = sec.includes("balcony") || sec.includes("upper") || sec.includes("dress");
  if (layoutMode === "stadium") {
    if (isFront) return "Inner Bowl · Direct Pitch View";
    if (isUpper) return "Upper Tier · Panoramic Ground View";
    return "Mid Bowl · Full 360° Oval Sightline";
  }
  if (layoutMode === "concert_hall" || layoutMode === "outdoor") {
    if (isFront) return "Front Pit · Close to Stage & Ramp";
    if (isUpper) return "Elevated Tier · Full Lightshow View";
    return "Main Floor · Balanced Acoustics";
  }
  if (layoutMode === "conference") {
    return isFront ? "Front Row · Close to Speaker Podium" : "Main Hall · Clear Presentation View";
  }
  if (isFront) return "Front Row · Immersive Screen";
  if (isUpper) return "Balcony · Elevated Wide View";
  return "Center Sweet Spot · Optimal Audio & View";
}

/* seat tooltip + sightline preview */
$("seatMapContainer").addEventListener("mouseover", e => {
  const btn = e.target.closest("[data-seat-id]");
  const tip = $("seatTooltip");
  if (!btn) { tip.hidden = true; return; }
  const seat = state.seatById.get(Number(btn.dataset.seatId));
  const sightline = describeSeatSightline(seat, resolveLayoutMode());
  tip.hidden = false;
  tip.textContent = `${btn.dataset.seatNum} · ₹${btn.dataset.seatPrice} · ${sightline}`;
  if ($("seatMapSubtitle")) {
    $("seatMapSubtitle").textContent = `View from ${btn.dataset.seatNum} (${seat?.section_name || "Main"}): ${sightline}`;
  }
  const rect = btn.getBoundingClientRect();
  const mRect = $("bookingModal").getBoundingClientRect();
  tip.style.left = `${rect.left - mRect.left + rect.width/2}px`;
  tip.style.top  = `${rect.top  - mRect.top  - 36}px`;
});
$("seatMapContainer").addEventListener("mouseleave", () => {
  $("seatTooltip").hidden = true;
});

/* keyboard navigation */
$("seatMapContainer").addEventListener("keydown", e => {
  const focused = document.activeElement;
  if (!focused || !focused.dataset.seatId) return;
  const allBtns = [...$("seatMapContainer").querySelectorAll(".seat:not([disabled])")];
  const idx = allBtns.indexOf(focused);
  const cols = 10; // approx
  if (e.key === "ArrowRight" && idx < allBtns.length - 1) allBtns[idx+1].focus();
  if (e.key === "ArrowLeft"  && idx > 0)                   allBtns[idx-1].focus();
  if (e.key === "ArrowDown"  && idx + cols < allBtns.length) allBtns[idx+cols].focus();
  if (e.key === "ArrowUp"    && idx - cols >= 0)             allBtns[idx-cols].focus();
  if (e.key === " " || e.key === "Enter") { e.preventDefault(); focused.click(); }
});

/* zoom controls */
$("zoomInBtn").addEventListener("click", () => {
  state.seatZoom = Math.min(2.5, state.seatZoom + 0.2);
  applyZoom();
});
$("zoomOutBtn").addEventListener("click", () => {
  state.seatZoom = Math.max(0.4, state.seatZoom - 0.2);
  applyZoom();
});
$("resetViewBtn").addEventListener("click", () => {
  state.seatZoom = 1;
  applyZoom();
  $("theatreViewport").scrollTop = 0;
  $("theatreViewport").scrollLeft = 0;
});

if ($("autoPickSeatsBtn")) {
  $("autoPickSeatsBtn").addEventListener("click", async () => {
    if (!state.selectedSchedule) return;
    const count = Number($("autoPickCount")?.value || 2);
    try {
      const data = await api(`/api/schedules/${state.selectedSchedule.id}/best-seats?count=${count}`);
      state.selectedSeatIds.clear();
      document.querySelectorAll(".seat.seat-selected").forEach(el => {
        el.classList.remove("seat-selected");
        el.classList.add("seat-available");
      });
      for (const s of data.seats) {
        const btn = document.querySelector(`.seat[data-seat-id="${s.id}"]`);
        if (btn && !btn.disabled) {
          btn.classList.remove("seat-available");
          btn.classList.add("seat-selected");
          state.selectedSeatIds.add(s.id);
        }
      }
      updateOrderSummary();
      toast(
        data.contiguous
          ? `Auto-picked adjacent seats: ${data.seats.map(s => s.seat_number).join(", ")}`
          : `Auto-picked best available seats: ${data.seats.map(s => s.seat_number).join(", ")}`,
        "success"
      );
    } catch (err) {
      toast(err.message, "error");
    }
  });
}

/* ─── Real-time seat polling ─────────────────────────────── */
function startPolling(scheduleId) {
  state.pollTimer = setInterval(async () => {
    try {
      const statusMap = await api(`/api/schedules/${scheduleId}/seats/status`);
      let changed = false;
      for (const seat of state.seats) {
        const newStatus = statusMap[String(seat.id)];
        if (newStatus && newStatus !== seat.status) {
          // Don't override user-selected available seat appearance
          if (!state.selectedSeatIds.has(seat.id)) {
            seat.status = newStatus;
            changed = true;
          }
        }
      }
      if (changed) renderSeatMap();
    } catch {}
  }, 8000);
}

function stopPolling() {
  clearInterval(state.pollTimer);
  state.pollTimer = null;
}

/* ─── Ticket tiers (GA) ──────────────────────────────────── */
function renderTicketTiers() {
  if (!state.tickets.length) {
    $("ticketTiersPanel").hidden = true;
    return;
  }
  $("ticketTiersPanel").hidden = false;
  $("ticketTiers").innerHTML = state.tickets.map(t => `
    <div class="ticket-tier">
      <div class="ticket-tier-info">
        <strong>${esc(t.name)}</strong>
        <span class="text-muted">${fmt(t.price)} · ${t.available_count} available</span>
      </div>
      <div class="ticket-qty">
        <button class="qty-btn" data-ticket-id="${t.id}" data-delta="-1" type="button">−</button>
        <span class="qty-val" id="qtyVal_${t.id}">0</span>
        <button class="qty-btn" data-ticket-id="${t.id}" data-delta="1" type="button">+</button>
      </div>
    </div>
  `).join("");
}

$("ticketTiers").addEventListener("click", e => {
  const btn = e.target.closest("[data-ticket-id]");
  if (!btn) return;
  const id    = Number(btn.dataset.ticketId);
  const delta = Number(btn.dataset.delta);
  const ticket = state.tickets.find(t => t.id === id);
  if (!ticket) return;

  const cur  = state.selectedTicketQty.get(id) || 0;
  const totalOther = [...state.selectedTicketQty.entries()]
    .filter(([k]) => k !== id).reduce((s,[,v]) => s+v, 0);
  const seatCount = state.selectedSeatIds.size;

  let next = cur + delta;
  next = Math.max(0, Math.min(next, ticket.available_count, 10));
  if (delta > 0 && seatCount + totalOther + next > 10) {
    toast("Max 10 tickets per booking.", "error"); return;
  }

  if (next === 0) state.selectedTicketQty.delete(id);
  else            state.selectedTicketQty.set(id, next);
  const valEl = $(`qtyVal_${id}`);
  if (valEl) valEl.textContent = String(next);
  updateOrderSummary();
});

/* ─── Order Summary ──────────────────────────────────────── */
function updateOrderSummary() {
  let items = [];
  let total = 0;

  for (const id of state.selectedSeatIds) {
    const seat = state.seatById.get(id);
    if (!seat) continue;
    items.push({ seatId: seat.id, label: `Seat ${seat.seat_number} (${seat.section_name || ""})`, price: Number(seat.price) });
    total += Number(seat.price);
  }
  for (const [tid, qty] of state.selectedTicketQty) {
    const t = state.tickets.find(x => x.id === tid);
    if (!t || qty === 0) continue;
    items.push({ seatId: null, label: `${t.name} × ${qty}`, price: Number(t.price) * qty });
    total += Number(t.price) * qty;
  }

  const listEl = $("orderSummaryList");
  if (items.length) {
    listEl.innerHTML = items.map(it => `
        <div class="order-item">
          <span>${esc(it.label)}</span>
          <span style="display:inline-flex;align-items:center;gap:6px">
            <strong>${fmt(it.price)}</strong>
            ${it.seatId ? `<button type="button" class="remove-box-btn" data-remove-seat-id="${it.seatId}" title="Remove seat" style="padding:1px 5px !important">×</button>` : ""}
          </span>
        </div>`).join("") +
      `<div style="margin-top:8px;text-align:right">
        <button type="button" class="btn btn-ghost btn-sm" id="clearAllSeatsBtn" style="font-size:11px;padding:4px 10px">Clear all</button>
      </div>`;
  } else {
    listEl.innerHTML = `<p class="text-muted text-sm">No seats selected yet.</p>`;
  }

  $("orderTotalAmount").textContent = fmt(total);
  $("toConfirmBtn").disabled = items.length === 0;
  $("sheetBookNow").disabled = !state.selectedSchedule;
}

$("orderSummaryList").addEventListener("click", e => {
  const rem = e.target.closest("[data-remove-seat-id]");
  if (rem) {
    const id = Number(rem.dataset.removeSeatId);
    state.selectedSeatIds.delete(id);
    renderSeatMap();
    updateOrderSummary();
    return;
  }
  if (e.target.closest("#clearAllSeatsBtn")) {
    state.selectedSeatIds.clear();
    state.selectedTicketQty.clear();
    document.querySelectorAll("[id^='qtyVal_']").forEach(el => { el.textContent = "0"; });
    renderSeatMap();
    updateOrderSummary();
  }
});

/* ─── Confirm summary ────────────────────────────────────── */
function buildConfirmSummary() {
  const ev    = state.selectedEvent;
  const venue = state.selectedVenue;
  let rows = "";
  let total = 0;

  for (const id of state.selectedSeatIds) {
    const s = state.seatById.get(id);
    if (!s) continue;
    rows  += `<tr><td>Seat ${esc(s.seat_number)}</td><td>${esc(s.section_name||"")}</td><td>${fmt(s.price)}</td></tr>`;
    total += Number(s.price);
  }
  for (const [tid, qty] of state.selectedTicketQty) {
    const t = state.tickets.find(x => x.id === tid);
    if (!t || qty === 0) continue;
    rows  += `<tr><td>${esc(t.name)}</td><td>× ${qty}</td><td>${fmt(Number(t.price)*qty)}</td></tr>`;
    total += Number(t.price) * qty;
  }

  $("confirmSummary").innerHTML = `
    <div class="confirm-event">
      <strong>${esc(ev?.title || "")}</strong>
      <span class="text-muted">${esc(venue?.name || "")} · ${esc(venue?.city || "")}</span>
    </div>
    <table class="confirm-table">
      <thead><tr><th>Item</th><th>Detail</th><th>Price</th></tr></thead>
      <tbody>${rows}</tbody>
      <tfoot><tr><td colspan="2"><strong>Total</strong></td><td><strong>${fmt(total)}</strong></td></tr></tfoot>
    </table>`;
}

/* ─── Submit booking ─────────────────────────────────────── */
async function submitBooking() {
  const btn = $("confirmBookBtn");
  btn.disabled = true;
  $("confirmBtnText").textContent = "Booking…";

  try {
    const booking = await api("/api/bookings", {
      method: "POST",
      body: JSON.stringify({
        event_seat_ids: [...state.selectedSeatIds],
        ticket_type_quantities: [...state.selectedTicketQty.entries()].map(
          ([ticket_type_id, quantity]) => ({ ticket_type_id, quantity })
        ),
        bypass_payment: true,
      }),
    });

    // Show success step
    goToStep(3);
    launchConfetti();

    // Fill ticket stub
    $("ticketEventName").textContent = state.selectedEvent?.title || "";
    $("ticketDate").textContent = state.selectedSchedule
      ? new Date(state.selectedSchedule.start_time).toLocaleString("en-IN")
      : "";
    $("ticketVenue").textContent = state.selectedVenue?.name || "";
    $("ticketRef").textContent   = booking.booking_ref;
    if ($("ticketQrWrap")) $("ticketQrWrap").innerHTML = renderTicketQrSvg(booking.booking_ref, 76);
    $("ticketAmount").textContent = fmt(booking.total_amount);
    const art = $("ticketArt");
    art.style.background = eventGradient(state.selectedEvent?.id || 0);
    art.textContent = (state.selectedEvent?.title || "E")[0].toUpperCase();

    state.selectedSeatIds.clear();
    state.selectedTicketQty.clear();
    await loadEvents();
  } catch (e) {
    toast(e.message, "error");
    btn.disabled = false;
    $("confirmBtnText").textContent = "Confirm booking";
  }
}

function renderTicketQrSvg(ref, size = 76) {
  const n = 15;
  let hash = 2166136261;
  for (let i = 0; i < ref.length; i++) {
    hash ^= ref.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const cell = size / n;
  let rects = "";
  const isFinder = (r, c) =>
    (r < 5 && c < 5) || (r < 5 && c >= n - 5) || (r >= n - 5 && c < 5);
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      let dark = false;
      if (isFinder(r, c)) {
        const lr = r >= n - 5 ? r - (n - 5) : r;
        const lc = c >= n - 5 ? c - (n - 5) : c;
        dark = lr === 0 || lr === 4 || lc === 0 || lc === 4 || (lr === 2 && lc === 2);
      } else {
        hash ^= (r * 31 + c * 17);
        hash = Math.imul(hash, 16777619);
        dark = (hash >>> 0) % 2 === 0;
      }
      if (dark) {
        rects += `<rect x="${(c * cell).toFixed(1)}" y="${(r * cell).toFixed(1)}" width="${cell.toFixed(1)}" height="${cell.toFixed(1)}" fill="#0f172a"/>`;
      }
    }
  }
  return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" style="background:#fff;padding:4px;border-radius:8px;border:1px solid var(--border)" role="img" aria-label="QR ticket for ${esc(ref)}">${rects}</svg>`;
}

function openGoogleCalendar(title, startIso, venueName, bookingRef) {
  const dt = new Date(startIso || Date.now());
  const fmtG = d => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  const endDt = new Date(dt.getTime() + 2 * 3600 * 1000);
  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: `${title} (${bookingRef})`,
    dates: `${fmtG(dt)}/${fmtG(endDt)}`,
    location: venueName || "Gather Venue",
    details: `Confirmed Gather E-Ticket · Booking Ref: ${bookingRef}`,
  });
  window.open(`https://calendar.google.com/calendar/render?${params.toString()}`, "_blank", "noopener");
}

function printSingleETicket({ ref, eventTitle, eventDate, venueName, totalAmount, itemsSummary }) {
  const qrSvg = renderTicketQrSvg(ref || "GATHER", 128);
  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <title>E-Ticket — ${esc(ref)}</title>
  <style>
    @page { size: A4 portrait; margin: 14mm; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 0;
      font-family: "Segoe UI", system-ui, -apple-system, sans-serif;
      color: #0f172a;
      background: #ffffff;
    }
    .ticket-sheet {
      max-width: 640px;
      margin: 0 auto;
      border: 2px solid #e2e8f0;
      border-radius: 18px;
      overflow: hidden;
      page-break-inside: avoid;
    }
    .ticket-head {
      background: linear-gradient(135deg, #5b46f6, #8b5cf6);
      color: #ffffff;
      padding: 22px 28px;
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    .brand { font-size: 22px; font-weight: 800; letter-spacing: -0.02em; }
    .badge {
      padding: 5px 12px;
      border-radius: 999px;
      background: rgba(255,255,255,0.2);
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.08em;
      text-transform: uppercase;
    }
    .ticket-body {
      padding: 26px 28px;
      display: grid;
      grid-template-columns: 1fr auto;
      gap: 24px;
      align-items: center;
    }
    h1 { margin: 0 0 8px; font-size: 22px; line-height: 1.25; }
    .meta { margin: 4px 0; font-size: 13.5px; color: #475569; }
    .grid-info {
      margin-top: 18px;
      padding-top: 16px;
      border-top: 1px dashed #cbd5e1;
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 12px;
    }
    .label { font-size: 10.5px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: #64748b; }
    .val { font-size: 15px; font-weight: 700; color: #0f172a; margin-top: 2px; }
    .mono { font-family: ui-monospace, Consolas, monospace; color: #5b46f6; }
    .qr-box { text-align: center; padding: 12px; border: 1px solid #e2e8f0; border-radius: 12px; background: #f8fafc; }
    .qr-cap { margin-top: 6px; font-size: 10px; font-weight: 700; color: #64748b; letter-spacing: 0.06em; }
    .ticket-foot {
      background: #f8fafc;
      border-top: 1px solid #e2e8f0;
      padding: 14px 28px;
      font-size: 11.5px;
      color: #64748b;
      display: flex;
      justify-content: space-between;
    }
  </style>
</head>
<body>
  <div class="ticket-sheet">
    <div class="ticket-head">
      <div class="brand">gather · E-Ticket</div>
      <div class="badge">Confirmed Pass</div>
    </div>
    <div class="ticket-body">
      <div>
        <h1>${esc(eventTitle)}</h1>
        <p class="meta"><strong>Date &amp; Time:</strong> ${esc(eventDate || "See schedule")}</p>
        <p class="meta"><strong>Venue:</strong> ${esc(venueName || "Gather Venue")}</p>
        <p class="meta"><strong>Tickets / Seats:</strong> ${esc(itemsSummary || "Valid for 1 booking")}</p>
        <div class="grid-info">
          <div>
            <div class="label">Booking Reference</div>
            <div class="val mono">${esc(ref)}</div>
          </div>
          <div>
            <div class="label">Total Paid</div>
            <div class="val">${esc(totalAmount)}</div>
          </div>
        </div>
      </div>
      <div class="qr-box">
        ${qrSvg}
        <div class="qr-cap">SCAN AT GATE</div>
      </div>
    </div>
    <div class="ticket-foot">
      <span>Present this single-page E-Ticket at the venue entrance.</span>
      <span>Ref: ${esc(ref)}</span>
    </div>
  </div>
</body>
</html>`;

  const iframe = document.createElement("iframe");
  iframe.style.position = "fixed";
  iframe.style.right = "0";
  iframe.style.bottom = "0";
  iframe.style.width = "0";
  iframe.style.height = "0";
  iframe.style.border = "0";
  document.body.appendChild(iframe);
  const doc = iframe.contentWindow.document;
  doc.open();
  doc.write(html);
  doc.close();
  setTimeout(() => {
    iframe.contentWindow.focus();
    iframe.contentWindow.print();
    setTimeout(() => iframe.remove(), 1500);
  }, 150);
}

if ($("printTicketBtn")) {
  $("printTicketBtn").addEventListener("click", () => {
    const itemsText = [...document.querySelectorAll("#orderSummaryList .order-item span:first-child")]
      .map(el => el.textContent.trim())
      .join(", ");
    printSingleETicket({
      ref: $("ticketRef")?.textContent || "GATHER",
      eventTitle: $("ticketEventName")?.textContent || "Gather Event",
      eventDate: $("ticketDate")?.textContent || "",
      venueName: $("ticketVenue")?.textContent || "",
      totalAmount: $("ticketAmount")?.textContent || "",
      itemsSummary: itemsText || "Confirmed Booking",
    });
  });
}
if ($("googleCalBtn")) {
  $("googleCalBtn").addEventListener("click", () => {
    openGoogleCalendar(
      $("ticketEventName")?.textContent || "Gather Event",
      state.selectedSchedule?.start_time,
      $("ticketVenue")?.textContent || "",
      $("ticketRef")?.textContent || "GATHER"
    );
  });
}

if ($("copyTicketBtn")) {
  $("copyTicketBtn").addEventListener("click", async () => {
    const summary = [
      `Gather E-Ticket`,
      `Event: ${$("ticketEventName")?.textContent || ""}`,
      `Date: ${$("ticketDate")?.textContent || ""}`,
      `Venue: ${$("ticketVenue")?.textContent || ""}`,
      `Booking Ref: ${$("ticketRef")?.textContent || ""}`,
      `Total: ${$("ticketAmount")?.textContent || ""}`,
    ].join("\n");
    try {
      await navigator.clipboard.writeText(summary);
      toast("Ticket details copied to clipboard!", "success");
    } catch {
      toast("Could not copy automatically — use Print E-Ticket.", "info");
    }
  });
}

/* ─── Confetti ───────────────────────────────────────────── */
function launchConfetti() {
  const container = $("confettiContainer");
  const colors = ["#7c3aed","#ec4899","#22c55e","#f59e0b","#6366f1","#06b6d4"];
  for (let i = 0; i < 60; i++) {
    const el = document.createElement("div");
    el.className = "confetti-piece";
    el.style.cssText = `
      left: ${Math.random()*100}%;
      background: ${colors[Math.floor(Math.random()*colors.length)]};
      width: ${6+Math.random()*8}px;
      height: ${6+Math.random()*8}px;
      animation-delay: ${Math.random()*0.6}s;
      animation-duration: ${0.8+Math.random()*0.6}s;
    `;
    container.appendChild(el);
  }
  setTimeout(() => container.innerHTML = "", 2500);
}

/* ─── Bookings list ──────────────────────────────────────── */
async function loadBookings() {
  if (!state.token) return;
  const list = $("bookingsList");
  list.innerHTML = `<div class="skeleton-line" style="width:60%"></div>
    <div class="skeleton-line" style="width:85%"></div>`;
  try {
    const bookings = await api("/api/bookings/me");
    if (!bookings.length) {
      list.innerHTML = `<p class="text-muted">No bookings yet. Your next outing starts above.</p>`;
      return;
    }
    list.innerHTML = bookings.map(b => {
      const canCancel = ["PENDING","CONFIRMED"].includes(b.status) &&
        b.items.every(it => Date.parse(it.schedule_start_time) > Date.now());
      const statusColors = { CONFIRMED:"var(--green)", PENDING:"var(--amber)", CANCELLED:"var(--muted)", FAILED:"var(--red)" };
      return `
      <article class="booking-row">
        <div class="booking-ref-wrap">
          <span class="booking-ref">${esc(b.booking_ref)}</span>
          <span class="booking-date text-muted">${new Date(b.created_at).toLocaleDateString("en-IN")}</span>
        </div>
        <div class="booking-amount">${fmt(b.total_amount)}</div>
        <div class="booking-actions">
          <span class="status-pill" style="background:${statusColors[b.status]||"var(--muted)"}20;color:${statusColors[b.status]||"var(--muted)"};">${esc(b.status)}</span>
          ${b.status === "CONFIRMED" ? `<button class="btn btn-outline btn-sm print-booking-btn" data-booking-ref="${esc(b.booking_ref)}" data-booking-amt="${esc(fmt(b.total_amount))}" data-booking-date="${esc(b.items?.[0]?.schedule_start_time ? new Date(b.items[0].schedule_start_time).toLocaleString('en-IN') : new Date(b.created_at).toLocaleString('en-IN'))}" data-booking-items="${esc((b.items||[]).map(it => it.event_seat_id ? 'Assigned Seat #' + it.event_seat_id : 'Ticket × ' + it.quantity).join(', '))}" type="button">🖨️ E-Ticket</button>` : ""}
          ${b.status === "PENDING" ? `<button class="btn btn-ghost btn-sm confirm-pay-btn" data-booking-id="${b.id}">Confirm demo</button>` : ""}
          ${canCancel ? `<button class="btn btn-ghost btn-sm cancel-btn" data-booking-id="${b.id}" style="color:var(--red)">Cancel</button>` : ""}
        </div>
      </article>`;
    }).join("");
  } catch (e) { toast(e.message, "error"); }
}

$("bookingsList").addEventListener("click", async e => {
  const printBtn = e.target.closest(".print-booking-btn");
  if (printBtn) {
    printSingleETicket({
      ref: printBtn.dataset.bookingRef,
      eventTitle: "Gather Confirmed Event",
      eventDate: printBtn.dataset.bookingDate,
      venueName: "See event details",
      totalAmount: printBtn.dataset.bookingAmt,
      itemsSummary: printBtn.dataset.bookingItems || "Confirmed Pass",
    });
    return;
  }
  const pay = e.target.closest(".confirm-pay-btn");
  const cancel = e.target.closest(".cancel-btn");
  if (pay) {
    try {
      const b = await api(`/api/bookings/${pay.dataset.bookingId}/payment`, {
        method: "POST", body: JSON.stringify({ method: "bypass" }) });
      toast(`${b.booking_ref} confirmed! Demo payment bypassed.`, "success");
      loadBookings();
    } catch (err) { toast(err.message, "error"); }
  }
  if (cancel) {
    if (!confirm("Cancel this booking? Tickets will be released.")) return;
    try {
      const b = await api(`/api/bookings/${cancel.dataset.bookingId}/cancel`, { method: "POST" });
      toast(`${b.booking_ref} cancelled and tickets released.`, "info");
      loadBookings();
    } catch (err) { toast(err.message, "error"); }
  }
});

$("refreshBookings").addEventListener("click", loadBookings);

/* ─── Nav links ──────────────────────────────────────────── */
$("navHome").addEventListener("click", e => {
  e.preventDefault();
  $("eventsSection").scrollIntoView({ behavior: "smooth" });
});
$("navBookings").addEventListener("click", e => {
  e.preventDefault();
  $("bookingsSection")?.scrollIntoView({ behavior: "smooth" });
});
$("navDashboard").addEventListener("click", e => {
  e.preventDefault();
  $("organizerView")?.scrollIntoView({ behavior: "smooth" });
});
$("brandLink").addEventListener("click", e => {
  e.preventDefault();
  window.scrollTo({ top: 0, behavior: "smooth" });
});

/* ─── Auth form ──────────────────────────────────────────── */
$("authForm").addEventListener("submit", async e => {
  e.preventDefault();
  const btn = $("authSubmit");
  btn.disabled = true;
  btn.textContent = state.registerMode ? "Creating…" : "Signing in…";
  try {
    if (state.registerMode) {
      await api("/api/auth/register", {
        method: "POST", auth: false,
        body: JSON.stringify({
          name: $("nameInput").value.trim(),
          email: $("emailInput").value.trim(),
          password: $("passwordInput").value,
          role: $("accountRole").value,
          business_name: $("businessNameInput").value.trim() || null,
          phone: $("phoneInput").value.trim() || null,
        }),
      });
    }
    const form = new URLSearchParams({
      username: $("emailInput").value.trim(),
      password: $("passwordInput").value,
    });
    const result = await api("/api/auth/login", {
      method: "POST", auth: false,
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form,
    });
    state.token = result.access_token;
    state.user  = result.user;
    sessionStorage.setItem(TOKEN_KEY, state.token);
    updateAuthUi();

    if (state.user.role === "user") {
      await Promise.all([loadEvents(), loadBookings(), loadCategories()]);
      toast(`Welcome back, ${state.user.name}! 🎉`, "success");
    } else {
      await Promise.all([loadCategories(), loadOrganizerData()]);
      toast(`Welcome, ${state.user.name}! Register your venue to get started.`, "success");
    }
  } catch (err) {
    toast(err.message, "error");
  } finally {
    btn.disabled = false;
    btn.textContent = state.registerMode ? "Create account" : "Sign in";
  }
});

$("toggleAuth").addEventListener("click", () => {
  state.registerMode = !state.registerMode;
  $("nameField").hidden         = !state.registerMode;
  $("roleField").hidden         = !state.registerMode;
  $("nameInput").required       = state.registerMode;
  $("passwordInput").autocomplete = state.registerMode ? "new-password" : "current-password";
  $("authSubmit").textContent   = state.registerMode ? "Create account" : "Sign in";
  $("toggleAuth").textContent   = state.registerMode ? "I already have an account" : "Create account";
  $("authHeading").textContent  = state.registerMode ? "Create your account" : "Sign in to Gather";
  updateOwnerFields();
});

function updateOwnerFields() {
  const show = state.registerMode && $("accountRole").value === "venue_owner";
  $("businessNameField").hidden   = !show;
  $("phoneField").hidden          = !show;
  $("businessNameInput").required = show;
}
$("accountRole").addEventListener("change", updateOwnerFields);

$("signOutBtn").addEventListener("click", () => {
  stopPolling();
  state.token = null; state.user = null;
  sessionStorage.removeItem(TOKEN_KEY);
  state.registerMode = false;
  $("authForm").reset();
  $("nameField").hidden = $("roleField").hidden = true;
  updateOwnerFields();
  $("authSubmit").textContent  = "Sign in";
  $("toggleAuth").textContent  = "Create account";
  $("authHeading").textContent = "Sign in to Gather";
  updateAuthUi();
  toast("You've signed out.", "info");
});

/* ─── Organizer dashboard ────────────────────────────────── */
/* Tab switching */
document.querySelectorAll(".tab-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab-btn").forEach(b => {
      b.classList.remove("tab-active");
      b.setAttribute("aria-selected","false");
    });
    document.querySelectorAll(".tab-panel").forEach(p => p.classList.add("hidden"));
    btn.classList.add("tab-active");
    btn.setAttribute("aria-selected","true");
    $(`tab${btn.dataset.tab.charAt(0).toUpperCase() + btn.dataset.tab.slice(1)}`).classList.remove("hidden");
  });
});

/* Section builder (Register a Venue) */
let sectionDefs = [];

$("addSectionBtn")?.addEventListener("click", () => {
  sectionDefs.push({ name: "", capacity: 20, inventory_mode: "assigned", seats_per_row: 10, row_prefix: "A" });
  renderSectionBuilder();
});

function renderSectionBuilder() {
  const container = $("sectionBuilderList");
  if (!container) return;
  if (!sectionDefs.length) {
    container.innerHTML = `<div class="builder-empty-hint">No sections added yet. Click "+ Add section" above to configure your seating layout.</div>`;
    updateSectionsJson();
    renderVenuePreview();
    return;
  }
  container.innerHTML = sectionDefs.map((s, i) => `
    <div class="owner-box-card" data-idx="${i}">
      <div class="owner-box-header">
        <span>Section #${i + 1} ${s.name ? `· ${esc(s.name)}` : ""}</span>
        <button type="button" class="remove-box-btn remove-section-btn" data-idx="${i}">✕ Delete</button>
      </div>
      <div class="owner-box-grid owner-box-grid-venue">
        <div class="form-group">
          <label class="box-field-label">Section name</label>
          <input class="form-input box-input sdef-name" placeholder="e.g. Balcony, Floor, VIP" value="${esc(s.name)}" data-field="name">
        </div>
        <div class="form-group">
          <label class="box-field-label">No. of seats</label>
          <input class="form-input box-input sdef-cap" type="number" min="1" max="5000" placeholder="e.g. 50" value="${s.capacity}" data-field="capacity">
        </div>
        <div class="form-group">
          <label class="box-field-label">Seating type</label>
          <select class="form-select box-input sdef-mode" data-field="inventory_mode">
            <option value="assigned" ${s.inventory_mode==="assigned"?"selected":""}>Assigned seats</option>
            <option value="general"  ${s.inventory_mode==="general"?"selected":""}>General admission</option>
          </select>
        </div>
        <div class="form-group sdef-col-assigned" style="${s.inventory_mode==='general'?'display:none':''}">
          <label class="box-field-label">Seats per row</label>
          <input class="form-input box-input sdef-row-seats" type="number" min="1" max="50" placeholder="10" value="${s.seats_per_row || 10}" data-field="seats_per_row">
        </div>
        <div class="form-group sdef-col-assigned" style="${s.inventory_mode==='general'?'display:none':''}">
          <label class="box-field-label">Row prefix</label>
          <input class="form-input box-input sdef-row" placeholder="A" value="${esc(s.row_prefix || 'A')}" data-field="row_prefix" maxlength="2">
        </div>
      </div>
    </div>
  `).join("");
  updateSectionsJson();
  renderVenuePreview();
}

$("sectionBuilderList")?.addEventListener("input", e => {
  const card = e.target.closest("[data-idx]");
  if (!card) return;
  const idx   = Number(card.dataset.idx);
  const field = e.target.dataset.field;
  if (!field || !sectionDefs[idx]) return;
  let val = e.target.value;
  if (field === "capacity" || field === "seats_per_row") val = Number(val);
  else if (field === "row_prefix") val = val.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 2) || "A";
  sectionDefs[idx][field] = val;
  updateSectionsJson();
  renderVenuePreview();
});

$("sectionBuilderList")?.addEventListener("change", e => {
  const card = e.target.closest("[data-idx]");
  if (!card) return;
  const idx   = Number(card.dataset.idx);
  const field = e.target.dataset.field;
  if (field === "inventory_mode" && sectionDefs[idx]) {
    sectionDefs[idx].inventory_mode = e.target.value;
    renderSectionBuilder();
  }
});

$("sectionBuilderList")?.addEventListener("click", e => {
  const btn = e.target.closest(".remove-section-btn");
  if (!btn) return;
  sectionDefs.splice(Number(btn.dataset.idx), 1);
  renderSectionBuilder();
});

function updateSectionsJson() {
  const totalCap = sectionDefs.reduce((s, d) => s + (Number(d.capacity) || 0), 0);
  const vSecEl = $("venueSections");
  if (vSecEl) vSecEl.value = JSON.stringify(sectionDefs);
  const sumEl = $("venueCapacitySummary");
  if (sumEl) sumEl.textContent = `Venue capacity: ${totalCap}`;
}

function renderVenuePreview() {
  const preview = $("venuePreview");
  if (!preview) return;
  if (!sectionDefs.length) {
    preview.innerHTML = `<p class="text-muted text-sm text-center">Add sections to preview layout</p>`;
    return;
  }
  let html = `<div class="preview-screen">SCREEN</div>`;
  for (const s of sectionDefs) {
    if (s.inventory_mode !== "assigned") {
      html += `<div class="preview-section preview-general">
        <span>${esc(s.name)||"Unnamed"}</span>
        <span class="text-muted text-sm">General · ${s.capacity} tickets</span>
      </div>`;
      continue;
    }
    const rows  = Math.ceil((Number(s.capacity)||0) / (Number(s.seats_per_row)||10));
    const perRow = Number(s.seats_per_row) || 10;
    let seatsHtml = "";
    for (let r = 0; r < Math.min(rows, 8); r++) {
      seatsHtml += `<div class="preview-row">`;
      for (let c = 0; c < Math.min(perRow, 20); c++) {
        seatsHtml += `<span class="preview-seat"></span>`;
      }
      seatsHtml += `</div>`;
    }
    html += `<div class="preview-section">
      <div class="preview-section-name">${esc(s.name)||"Unnamed"}</div>
      ${seatsHtml}
    </div>`;
  }
  preview.innerHTML = html;
}

/* Venue form submit */
$("venueForm")?.addEventListener("submit", async e => {
  e.preventDefault();
  if (!sectionDefs.length) { toast("Add at least one section.", "error"); return; }
  for (const s of sectionDefs) {
    if (!s.name.trim()) { toast("Every section needs a name.", "error"); return; }
    if (!s.capacity || s.capacity < 1) { toast("Section capacity must be ≥ 1.", "error"); return; }
    if (!/^[A-Z]{1,2}$/.test(s.row_prefix)) { toast("Row prefix must be 1-2 uppercase letters.", "error"); return; }
  }
  const names = sectionDefs.map(s => s.name.trim().toLowerCase());
  if (new Set(names).size !== names.length) { toast("Section names must be unique.", "error"); return; }
  const totalCap = sectionDefs.reduce((s,d) => s + (Number(d.capacity)||0), 0);
  const cleanSections = sectionDefs.map(s => ({
    name: s.name.trim(),
    capacity: Number(s.capacity),
    inventory_mode: s.inventory_mode,
    seats_per_row: Number(s.seats_per_row) || 10,
    row_prefix: s.row_prefix.toUpperCase(),
  }));
  try {
    await api("/api/organizer/venues", {
      method: "POST",
      body: JSON.stringify({
        name: $("venueName").value.trim(),
        venue_type: $("venueType").value,
        address: $("venueAddress").value.trim(),
        city: $("venueCity").value.trim(),
        layout_description: $("venueLayout").value.trim() || null,
        capacity: totalCap,
        sections: cleanSections,
      }),
    });
    $("venueForm").reset();
    sectionDefs = [];
    renderSectionBuilder();
    toast("Venue and seat layout saved! 🎪", "success");
    await loadOrganizerData();
  } catch (err) { toast(err.message, "error"); }
});

/* Event form */
$("eventForm")?.addEventListener("submit", async e => {
  e.preventDefault();
  try {
    const created = await api("/api/organizer/events", {
      method: "POST",
      body: JSON.stringify({
        title: $("eventTitle").value.trim(),
        description: $("eventDescription").value.trim() || null,
        category_id: Number($("eventCategory").value),
        venue_id: Number($("eventVenue").value),
      }),
    });
    $("eventForm").reset();
    toast(`Event "${created.title}" created! Add a schedule next.`, "success");
    await loadOrganizerData();
  } catch (err) { toast(err.message, "error"); }
});

/* ─── State for visual Schedule & Metadata builders ─── */
let ticketTierDefs = [];
let sectionPriceDefs = [];
let metaFieldDefs = [];
let cachedOwnerEvents = [];
let cachedOwnerVenues = [];

/* Seat / Ticket Tiers Builder (Name, No. of seats, Price) */
$("addTicketTierBtn")?.addEventListener("click", () => {
  ticketTierDefs.push({
    name: ticketTierDefs.length === 0 ? "General Admission" : `Tier ${ticketTierDefs.length + 1}`,
    quantity: 50,
    price: Number($("schedulePrice")?.value) || 499
  });
  renderTicketTierBuilder();
});

function renderTicketTierBuilder() {
  const container = $("ticketTierBuilderList");
  if (!container) return;
  if (!ticketTierDefs.length) {
    container.innerHTML = `<div class="builder-empty-hint">No seat tiers added. Click "+ Add seat box" to configure seat names, quantity, and pricing.</div>`;
    updateTicketTypesJson();
    return;
  }
  container.innerHTML = ticketTierDefs.map((t, i) => `
    <div class="owner-box-card" data-idx="${i}">
      <div class="owner-box-header">
        <span>Seat Box #${i + 1}</span>
        <button type="button" class="remove-box-btn remove-tier-btn" data-idx="${i}">✕ Remove</button>
      </div>
      <div class="owner-box-grid">
        <div class="form-group">
          <label class="box-field-label">Name of seats / Tier</label>
          <input class="form-input box-input tier-name" placeholder="e.g. VIP, Front Row, Early Bird" value="${esc(t.name)}" data-field="name">
        </div>
        <div class="form-group">
          <label class="box-field-label">No. of seats</label>
          <input class="form-input box-input tier-qty" type="number" min="1" max="10000" placeholder="e.g. 50" value="${t.quantity}" data-field="quantity">
        </div>
        <div class="form-group">
          <label class="box-field-label">Price (₹)</label>
          <input class="form-input box-input tier-price" type="number" min="0" step="0.01" placeholder="e.g. 799" value="${t.price}" data-field="price">
        </div>
      </div>
    </div>
  `).join("");
  updateTicketTypesJson();
}

$("ticketTierBuilderList")?.addEventListener("input", e => {
  const card = e.target.closest("[data-idx]");
  if (!card) return;
  const idx = Number(card.dataset.idx);
  const field = e.target.dataset.field;
  if (!field || !ticketTierDefs[idx]) return;
  let val = e.target.value;
  if (field === "quantity" || field === "price") val = Number(val);
  ticketTierDefs[idx][field] = val;
  updateTicketTypesJson();
});

$("ticketTierBuilderList")?.addEventListener("click", e => {
  const btn = e.target.closest(".remove-tier-btn");
  if (!btn) return;
  ticketTierDefs.splice(Number(btn.dataset.idx), 1);
  renderTicketTierBuilder();
});

function updateTicketTypesJson() {
  const clean = ticketTierDefs
    .filter(t => t.name.trim())
    .map(t => ({
      name: t.name.trim(),
      quantity: Number(t.quantity) || 1,
      price: Number(t.price) || 0
    }));
  const ttEl = $("ticketTypes");
  if (ttEl) ttEl.value = JSON.stringify(clean);
  const totalSeats = clean.reduce((s, t) => s + t.quantity, 0);
  const summaryEl = $("ticketTierSummary");
  if (summaryEl) {
    summaryEl.textContent = clean.length
      ? `Total allocated: ${totalSeats} seats across ${clean.length} tier${clean.length > 1 ? "s" : ""}`
      : "";
  }
}

/* Section price overrides builder */
$("addSectionPriceBtn")?.addEventListener("click", () => {
  sectionPriceDefs.push({
    name: "",
    price: Number($("schedulePrice")?.value) || 499
  });
  renderSectionPriceBuilder();
});

function renderSectionPriceBuilder() {
  const container = $("sectionPriceBuilderList");
  if (!container) return;
  if (!sectionPriceDefs.length) {
    container.innerHTML = `<div class="builder-empty-hint">No section price overrides. All assigned sections will use the base price.</div>`;
    updateSectionPricesJson();
    return;
  }
  container.innerHTML = sectionPriceDefs.map((p, i) => `
    <div class="owner-box-card" data-idx="${i}">
      <div class="owner-box-header">
        <span>Section Price Override #${i + 1}</span>
        <button type="button" class="remove-box-btn remove-secprice-btn" data-idx="${i}">✕ Remove</button>
      </div>
      <div class="owner-box-grid owner-box-grid-2">
        <div class="form-group">
          <label class="box-field-label">Section name</label>
          <input class="form-input box-input secprice-name" placeholder="e.g. Balcony, Orchestra" value="${esc(p.name)}" data-field="name">
        </div>
        <div class="form-group">
          <label class="box-field-label">Price (₹)</label>
          <input class="form-input box-input secprice-price" type="number" min="0" step="0.01" placeholder="e.g. 850" value="${p.price}" data-field="price">
        </div>
      </div>
    </div>
  `).join("");
  updateSectionPricesJson();
}

$("sectionPriceBuilderList")?.addEventListener("input", e => {
  const card = e.target.closest("[data-idx]");
  if (!card) return;
  const idx = Number(card.dataset.idx);
  const field = e.target.dataset.field;
  if (!field || !sectionPriceDefs[idx]) return;
  let val = e.target.value;
  if (field === "price") val = Number(val);
  sectionPriceDefs[idx][field] = val;
  updateSectionPricesJson();
});

$("sectionPriceBuilderList")?.addEventListener("click", e => {
  const btn = e.target.closest(".remove-secprice-btn");
  if (!btn) return;
  sectionPriceDefs.splice(Number(btn.dataset.idx), 1);
  renderSectionPriceBuilder();
});

function updateSectionPricesJson() {
  const out = {};
  for (const p of sectionPriceDefs) {
    if (p.name.trim()) {
      out[p.name.trim()] = Number(p.price) || 0;
    }
  }
  const spEl = $("sectionPrices");
  if (spEl) spEl.value = JSON.stringify(out);
}

/* Event selection change in Schedule form: auto-inspect venue & show guidance */
async function onScheduleEventChange() {
  const sel = $("scheduleEvent");
  if (!sel || !sel.value) return;
  const eventId = Number(sel.value);
  const ev = cachedOwnerEvents.find(e => e.id === eventId);
  if (!ev) return;

  const guidance = $("scheduleVenueGuidance");
  const pillsWrap = $("sectionPriceQuickPills");
  const pillsCont = $("sectionPillsContainer");
  const tierSection = $("ticketTierSection");
  const secPriceSection = $("sectionPriceSection");

  try {
    const venue = await api(`/api/venues/${ev.venue_id}`);
    if (!venue || !venue.sections) return;

    const assignedSecs = venue.sections.filter(s => s.inventory_mode === "assigned");
    const generalSecs  = venue.sections.filter(s => s.inventory_mode === "general");

    if (assignedSecs.length && pillsWrap && pillsCont) {
      pillsWrap.style.display = "flex";
      pillsCont.innerHTML = assignedSecs.map(s => `
        <button type="button" class="quick-tag-pill add-sec-pill" data-sec="${esc(s.name)}">+ ${esc(s.name)} (${s.capacity} seats)</button>
      `).join("");
    } else if (pillsWrap) {
      pillsWrap.style.display = "none";
    }

    if (guidance) {
      guidance.style.display = "flex";
      if (assignedSecs.length && !generalSecs.length) {
        guidance.innerHTML = `<span>🏛️ <strong>${esc(venue.name)}</strong> is an <strong>assigned-seat venue</strong> (${venue.capacity} total seats). Base price applies to all seats. Add section price overrides below if desired.</span>`;
        if (tierSection) tierSection.style.display = "none";
        if (secPriceSection) secPriceSection.style.display = "flex";
        ticketTierDefs = [];
        updateTicketTypesJson();
      } else if (!assignedSecs.length && generalSecs.length) {
        const genCap = generalSecs.reduce((sum, s) => sum + s.capacity, 0);
        guidance.innerHTML = `<span>🎟️ <strong>${esc(venue.name)}</strong> is a <strong>general admission venue</strong> (${genCap} ticket capacity). Add seat boxes below with names, seat allocation, and price.</span>`;
        if (tierSection) tierSection.style.display = "flex";
        if (secPriceSection) secPriceSection.style.display = "none";
        sectionPriceDefs = [];
        updateSectionPricesJson();
        if (!ticketTierDefs.length) {
          ticketTierDefs = [{ name: "Standard Admission", quantity: genCap, price: Number($("schedulePrice")?.value) || 499 }];
          renderTicketTierBuilder();
        }
      } else {
        guidance.innerHTML = `<span>🎪 <strong>${esc(venue.name)}</strong> has both assigned seats and general admission (${venue.capacity} total capacity).</span>`;
        if (tierSection) tierSection.style.display = "flex";
        if (secPriceSection) secPriceSection.style.display = "flex";
      }
    }
  } catch {}
}
$("scheduleEvent")?.addEventListener("change", onScheduleEventChange);

$("sectionPriceQuickPills")?.addEventListener("click", e => {
  const btn = e.target.closest(".add-sec-pill");
  if (!btn) return;
  const secName = btn.dataset.sec;
  if (!sectionPriceDefs.some(p => p.name.toLowerCase() === secName.toLowerCase())) {
    sectionPriceDefs.push({ name: secName, price: Number($("schedulePrice")?.value) || 499 });
    renderSectionPriceBuilder();
  } else {
    toast(`"${secName}" override is already added.`, "info");
  }
});

/* Schedule form submit */
$("scheduleForm")?.addEventListener("submit", async e => {
  e.preventDefault();
  updateTicketTypesJson();
  updateSectionPricesJson();
  try {
    const startTime = new Date($("scheduleStart").value);
    const endVal    = $("scheduleEnd").value;
    const endTime   = endVal ? new Date(endVal) : null;
    if (endTime && endTime <= startTime) throw new Error("End time must be after start time.");

    let sectionPrices = {};
    let ticketTypes   = [];
    try { sectionPrices = JSON.parse($("sectionPrices").value || "{}"); } catch { sectionPrices = {}; }
    try { ticketTypes   = JSON.parse($("ticketTypes").value   || "[]"); } catch { ticketTypes = []; }

    const sched = await api(`/api/organizer/events/${Number($("scheduleEvent").value)}/schedules`, {
      method: "POST",
      body: JSON.stringify({
        start_time: startTime.toISOString(),
        end_time: endTime?.toISOString() || null,
        base_price: Number($("schedulePrice").value),
        section_prices: sectionPrices,
        ticket_types: ticketTypes,
      }),
    });
    $("scheduleForm").reset();
    ticketTierDefs = [];
    sectionPriceDefs = [];
    renderTicketTierBuilder();
    renderSectionPriceBuilder();
    toast("Schedule & seat inventory published! 🗓️", "success");
    await loadOrganizerData();
    $("inventorySchedule").value = String(sched.id);
    await loadOwnerInventory();
  } catch (err) { toast(err.message, "error"); }
});

/* ─── Metadata builder (Flexible event details) ─── */
$("addMetaFieldBtn")?.addEventListener("click", () => {
  metaFieldDefs.push({ key: "", val: "" });
  renderMetaFieldsBuilder();
});

$("metaQuickTags")?.addEventListener("click", e => {
  const btn = e.target.closest(".quick-tag-pill");
  if (!btn) return;
  const key = btn.dataset.key;
  const val = btn.dataset.val;
  if (!metaFieldDefs.some(m => m.key.toLowerCase() === key.toLowerCase())) {
    metaFieldDefs.push({ key, val });
    renderMetaFieldsBuilder();
  } else {
    toast(`"${key}" is already added.`, "info");
  }
});

function renderMetaFieldsBuilder() {
  const container = $("metadataBuilderList");
  if (!container) return;
  if (!metaFieldDefs.length) {
    container.innerHTML = `<div class="builder-empty-hint">No extra details added yet. Click "+ Add detail box" or click a quick suggestion above.</div>`;
    updateMetaJson();
    return;
  }
  container.innerHTML = metaFieldDefs.map((m, i) => `
    <div class="owner-box-card" data-idx="${i}">
      <div class="owner-box-grid owner-box-grid-meta">
        <div class="form-group">
          <label class="box-field-label">Detail / Label</label>
          <input class="form-input box-input meta-key" placeholder="e.g. Age Limit, Dress Code" value="${esc(m.key)}" data-field="key">
        </div>
        <div class="form-group">
          <label class="box-field-label">Information / Value</label>
          <input class="form-input box-input meta-val" placeholder="e.g. 18+, Smart Casual, 2.5 Hours" value="${esc(m.val)}" data-field="val">
        </div>
        <button type="button" class="remove-box-btn remove-meta-btn" data-idx="${i}" title="Remove detail">✕ Remove</button>
      </div>
    </div>
  `).join("");
  updateMetaJson();
}

$("metadataBuilderList")?.addEventListener("input", e => {
  const card = e.target.closest("[data-idx]");
  if (!card) return;
  const idx = Number(card.dataset.idx);
  const field = e.target.dataset.field;
  if (!field || !metaFieldDefs[idx]) return;
  metaFieldDefs[idx][field] = e.target.value;
  updateMetaJson();
});

$("metadataBuilderList")?.addEventListener("click", e => {
  const btn = e.target.closest(".remove-meta-btn");
  if (!btn) return;
  metaFieldDefs.splice(Number(btn.dataset.idx), 1);
  renderMetaFieldsBuilder();
});

function updateMetaJson() {
  const out = {};
  for (const m of metaFieldDefs) {
    const k = m.key.trim();
    if (k) out[k] = m.val.trim();
  }
  const emEl = $("eventMetadata");
  if (emEl) emEl.value = JSON.stringify(out);
}

/* Metadata form submit */
$("metadataForm")?.addEventListener("submit", async e => {
  e.preventDefault();
  updateMetaJson();
  try {
    const metadata = JSON.parse($("eventMetadata").value || "{}");
    await api(`/api/organizer/events/${Number($("metadataEvent").value)}/metadata`, {
      method: "PUT",
      body: JSON.stringify({ metadata }),
    });
    toast("Event details saved! ✨", "success");
  } catch (err) {
    toast(err.message, "error");
  }
});

$("metadataEvent")?.addEventListener("change", async () => {
  const sel = $("metadataEvent");
  if (!sel || !sel.value) return;
  try {
    const r = await api(`/api/events/${Number(sel.value)}/metadata`);
    const meta = r.metadata || {};
    metaFieldDefs = Object.entries(meta).map(([key, val]) => ({ key, val: String(val) }));
    renderMetaFieldsBuilder();
  } catch {
    metaFieldDefs = [];
    renderMetaFieldsBuilder();
  }
});

/* Inventory */
$("inventorySchedule").addEventListener("change", loadOwnerInventory);

async function loadOwnerInventory() {
  const sel = $("inventorySchedule");
  const summary = $("inventorySummary");
  if (!sel.value) {
    summary.innerHTML = `<p class="text-muted">Create a schedule to see inventory and sales.</p>`;
    return;
  }
  try {
    const inv = await api(`/api/organizer/schedules/${Number(sel.value)}/inventory`);
    const totalSeats = Object.values(inv.assigned_seats).reduce((s, v) => s + Number(v), 0);

    const statusBars = Object.entries(inv.assigned_seats).map(([status, count]) => {
      const pct = totalSeats > 0 ? (Number(count) / totalSeats * 100).toFixed(1) : 0;
      const color = { AVAILABLE:"var(--green)", HELD:"var(--amber)", BOOKED:"var(--red)" }[status] || "var(--muted)";
      return `<div class="inv-bar-row">
        <span class="inv-bar-label">${esc(status)}</span>
        <div class="inv-bar-track"><div class="inv-bar-fill" style="width:${pct}%;background:${color}"></div></div>
        <span class="inv-bar-count">${Number(count)}</span>
      </div>`;
    }).join("");

    const ticketRows = inv.ticket_types.map(t => `
      <tr>
        <td>${esc(t.name)}</td><td>${fmt(t.price)}</td>
        <td>${t.capacity}</td><td>${t.sold}</td><td>${t.held}</td>
        <td><strong>${t.available}</strong></td>
      </tr>`).join("");

    summary.innerHTML = `
      <p><strong>${esc(inv.event_title)}</strong> · ${esc(inv.venue_name)} · ${inv.venue_capacity} capacity</p>
      ${statusBars ? `<div class="inv-bars">${statusBars}</div>` : ""}
      ${ticketRows ? `<div class="table-scroll"><table>
        <thead><tr><th>Tier</th><th>Price</th><th>Alloc</th><th>Sold</th><th>Held</th><th>Avail</th></tr></thead>
        <tbody>${ticketRows}</tbody></table></div>` : ""}`;
  } catch (err) {
    summary.textContent = err.message;
  }
}

/* Load all organizer data at once */
async function loadOrganizerData() {
  const [categories, venues, events] = await Promise.all([
    api("/api/categories").catch(() => []),
    api("/api/organizer/venues/me").catch(() => []),
    api("/api/organizer/events/me").catch(() => []),
  ]);

  // Populate category selects
  const catOpts = categories.map(c =>
    `<option value="${c.id}">${esc(c.name)}</option>`).join("");
  $("eventCategory").innerHTML = catOpts;

  // Populate venue select
  $("eventVenue").innerHTML = venues.map(v =>
    `<option value="${v.id}">${esc(v.name)} · ${esc(v.city||"")} · ${v.capacity} cap</option>`
  ).join("") || `<option value="">Register a venue first</option>`;
  $("eventVenue").disabled = venues.length === 0;

  // Venue list
  $("ownerVenueList").innerHTML = venues.length
    ? venues.map(v => `
        <article class="venue-summary-card">
          <strong>${esc(v.name)}</strong>
          <span class="text-muted">${esc(v.venue_type.replace(/_/g," "))} · ${esc(v.city||"")} · ${v.capacity} seats</span>
          <p>${esc(v.layout_description || "")}</p>
        </article>`).join("")
    : `<p class="text-muted text-sm">Register your first venue to start listing events.</p>`;

  cachedOwnerEvents = events;
  cachedOwnerVenues = venues;

  // Event selects
  const evOpts = events.map(ev =>
    `<option value="${ev.id}">${esc(ev.title)}</option>`).join("");
  $("scheduleEvent").innerHTML  = evOpts || `<option value="">Create an event first</option>`;
  $("metadataEvent").innerHTML  = evOpts || `<option value="">Create an event first</option>`;
  $("scheduleEvent").disabled   = events.length === 0;
  $("metadataEvent").disabled   = events.length === 0;
  if ($("metadataEvent").value) $("metadataEvent").dispatchEvent(new Event("change"));
  if ($("scheduleEvent").value) $("scheduleEvent").dispatchEvent(new Event("change"));
  renderTicketTierBuilder();
  renderSectionPriceBuilder();
  renderMetaFieldsBuilder();

  // Schedule options
  const schedOpts = [];
  for (const ev of events) {
    const scheds = await api(`/api/events/${ev.id}/schedules`).catch(() => []);
    for (const s of scheds) {
      schedOpts.push(`<option value="${s.id}">${esc(ev.title)} · ${new Date(s.start_time).toLocaleString("en-IN")}</option>`);
    }
  }
  $("inventorySchedule").innerHTML = schedOpts.join("") || `<option value="">Create a schedule first</option>`;
  if (schedOpts.length) await loadOwnerInventory();
}

/* ─── AI / NLP Assistant Chat Widget ────────────────────── */
const chatHistory = [];

function appendChatMessage(role, text, extra = null) {
  const box = $("aiChatMessages");
  if (!box) return;
  const div = document.createElement("div");
  div.className = `ai-msg ${role === "user" ? "ai-msg-user" : "ai-msg-bot"}`;
  div.textContent = text;

  if (extra && extra.booking_proposal) {
    const p = extra.booking_proposal;
    const card = document.createElement("div");
    card.className = "ai-proposal-card";
    const invDesc = p.seat_labels && p.seat_labels.length
      ? `Seats: ${p.seat_labels.join(", ")}`
      : `${p.quantity} × ${p.ticket_type_name}`;
    card.innerHTML = `
      <div class="ai-proposal-title">${esc(p.event_title)}</div>
      <div class="ai-proposal-meta">${esc(formatEventDateTime(p.schedule_start_time))}</div>
      <div class="ai-proposal-meta">${esc(invDesc)} · <strong>${fmt(p.estimated_total)}</strong></div>
    `;
    const actions = document.createElement("div");
    actions.className = "ai-proposal-actions";

    const confirmBtn = document.createElement("button");
    confirmBtn.type = "button";
    confirmBtn.className = "btn btn-primary btn-sm";
    confirmBtn.textContent = "Confirm & Book Now →";
    confirmBtn.addEventListener("click", async () => {
      if (!state.token) {
        toast("Please sign in as a customer to finalize this booking.", "info");
        return;
      }
      confirmBtn.disabled = true;
      confirmBtn.textContent = "Finalizing…";
      try {
        const payload = {
          event_seat_ids: p.event_seat_ids || [],
          ticket_type_quantities: p.ticket_type_id
            ? [{ ticket_type_id: p.ticket_type_id, quantity: p.quantity }]
            : [],
          bypass_payment: true,
        };
        const booked = await api("/api/bookings", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        confirmBtn.textContent = `Confirmed (${booked.booking_ref}) ✓`;
        toast(`Booking confirmed! Ref: ${booked.booking_ref}`, "success");
        appendChatMessage("bot", `Booking finalized! Reference: ${booked.booking_ref} · Total: ${fmt(booked.total_amount)}`);
        await Promise.all([loadEvents(), loadBookings()]);
      } catch (err) {
        confirmBtn.disabled = false;
        confirmBtn.textContent = "Confirm & Book Now →";
        toast(err.message, "error");
      }
    });

    const mapBtn = document.createElement("button");
    mapBtn.type = "button";
    mapBtn.className = "btn btn-ghost btn-sm";
    mapBtn.textContent = "Open Seat Map";
    mapBtn.addEventListener("click", () => {
      if (!state.token) {
        toast("Please sign in to open the seat map.", "info");
        return;
      }
      $("aiChatPanel").classList.add("hidden");
      openEventSheet(p.event_id);
    });

    actions.appendChild(confirmBtn);
    actions.appendChild(mapBtn);
    card.appendChild(actions);
    div.appendChild(card);
  }

  if (extra && Array.isArray(extra.matched_events) && extra.matched_events.length) {
    const evWrap = document.createElement("div");
    evWrap.className = "ai-msg-events";
    for (const ev of extra.matched_events) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "ai-msg-event-btn";
      btn.textContent = `${ev.title} (${ev.status === "EVENT_CLOSED" ? "Closed" : "Open"}) →`;
      btn.addEventListener("click", () => {
        $("aiChatPanel").classList.add("hidden");
        openEventSheet(ev.id);
      });
      evWrap.appendChild(btn);
    }
    div.appendChild(evWrap);
  }

  if (extra && extra.intent) {
    const meta = document.createElement("span");
    meta.className = "ai-msg-meta";
    meta.textContent = `${extra.intent} · ${extra.provider} · ${extra.latency_ms}ms`;
    div.appendChild(meta);
  }

  box.appendChild(div);
  box.scrollTop = box.scrollHeight;
}

async function sendChatMessage(messageText) {
  const text = (messageText || "").trim();
  if (!text) return;
  const input = $("aiChatInput");
  const sendBtn = $("aiChatSend");
  appendChatMessage("user", text);
  if (input) input.value = "";
  if (sendBtn) sendBtn.disabled = true;

  try {
    const res = await api("/api/chat", {
      method: "POST",
      body: JSON.stringify({ message: text, history: chatHistory.slice(-6) }),
    });
    chatHistory.push({ role: "user", content: text });
    chatHistory.push({ role: "assistant", content: res.reply });
    appendChatMessage("bot", res.reply, res);
  } catch (err) {
    appendChatMessage("bot", `Could not reach AI assistant: ${err.message}`);
  } finally {
    if (sendBtn) sendBtn.disabled = false;
  }
}

if ($("aiChatFab")) {
  $("aiChatFab").addEventListener("click", () => {
    $("aiChatPanel").classList.toggle("hidden");
    if (!$("aiChatPanel").classList.contains("hidden")) {
      $("aiChatInput").focus();
    }
  });
}
if ($("navAiBtn")) {
  $("navAiBtn").addEventListener("click", () => {
    $("aiChatPanel").classList.remove("hidden");
    $("aiChatInput").focus();
  });
}
if ($("aiChatClose")) {
  $("aiChatClose").addEventListener("click", () => {
    $("aiChatPanel").classList.add("hidden");
  });
}
if ($("aiChatChips")) {
  $("aiChatChips").addEventListener("click", e => {
    const chip = e.target.closest("[data-prompt]");
    if (chip) sendChatMessage(chip.dataset.prompt);
  });
}
if ($("aiChatForm")) {
  $("aiChatForm").addEventListener("submit", e => {
    e.preventDefault();
    sendChatMessage($("aiChatInput").value);
  });
}

async function loadEventReviews(eventId) {
  const list = $("sheetReviewsList");
  const badge = $("sheetSentimentBadge");
  if (!list || !badge) return;
  list.innerHTML = `<p class="text-muted text-xs">Loading reviews…</p>`;
  try {
    const data = await api(`/api/events/${eventId}/reviews`);
    const sum = data.sentiment_summary || {};
    if (!sum.total) {
      badge.className = "sentiment-pill sentiment-neutral";
      badge.textContent = "No reviews yet";
      list.innerHTML = `<p class="text-muted text-xs">Be the first to review this event.</p>`;
      return;
    }
    const posPct = Math.round((sum.positive / sum.total) * 100);
    badge.className = `sentiment-pill ${posPct >= 60 ? "sentiment-positive" : posPct <= 30 ? "sentiment-negative" : "sentiment-neutral"}`;
    badge.textContent = `${posPct}% Positive · ★ ${sum.average_rating}`;
    list.innerHTML = data.reviews.map(r => `
      <div class="review-item">
        <div class="review-item-top">
          <strong>${esc(r.user_name)} · ${r.rating}★</strong>
          <span class="sentiment-pill sentiment-${esc(r.sentiment)}">${esc(r.sentiment)}</span>
        </div>
        <p style="margin:0;color:var(--ink-2)">${esc(r.comment)}</p>
      </div>
    `).join("");
  } catch {
    badge.className = "sentiment-pill sentiment-neutral";
    badge.textContent = "Reviews offline";
    list.innerHTML = "";
  }
}

if ($("sheetReviewForm")) {
  $("sheetReviewForm").addEventListener("submit", async e => {
    e.preventDefault();
    if (!state.selectedEvent) return;
    const rating = Number($("reviewRating").value);
    const comment = $("reviewComment").value.trim();
    if (!comment) return;
    try {
      const res = await api(`/api/events/${state.selectedEvent.id}/reviews`, {
        method: "POST",
        body: JSON.stringify({ rating, comment }),
      });
      $("reviewComment").value = "";
      toast(`Review posted (NLP sentiment: ${res.sentiment})`, "success");
      await loadEventReviews(state.selectedEvent.id);
    } catch (err) {
      toast(err.message, "error");
    }
  });
}

/* ─── Init ───────────────────────────────────────────────── */
async function initialize() {
  checkApi();
  if (state.token) {
    try {
      state.user = await api("/api/auth/me");
      updateAuthUi();
      if (state.user.role === "user") {
        await Promise.all([loadCategories(), loadEvents(), loadBookings()]);
      } else {
        await Promise.all([loadCategories(), loadOrganizerData()]);
      }
    } catch {
      state.token = null; state.user = null;
      sessionStorage.removeItem(TOKEN_KEY);
      updateAuthUi();
    }
  } else {
    updateAuthUi();
  }
}

initialize();
