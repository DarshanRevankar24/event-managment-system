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
  const el = document.createElement("div");
  el.className = `toast toast-${kind}`;
  el.setAttribute("role", "alert");
  el.innerHTML = `<span>${esc(msg)}</span><button class="toast-close" aria-label="Dismiss">✕</button>`;
  el.querySelector(".toast-close").onclick = () => dismissToast(el);
  container.appendChild(el);
  requestAnimationFrame(() => el.classList.add("toast-visible"));
  setTimeout(() => dismissToast(el), 5000);
}

function dismissToast(el) {
  el.classList.remove("toast-visible");
  el.classList.add("toast-hiding");
  el.addEventListener("transitionend", () => el.remove(), { once: true });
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
  $("appFooter").hidden  = !in_;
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

async function loadEvents() {
  const grid = $("eventsGrid");
  grid.innerHTML = skeletonCards();

  const params = new URLSearchParams({ limit: "50" });
  const q_search = $("searchInput").value.trim();
  const q_city   = $("cityInput").value.trim();
  if (q_search) params.set("search", q_search);
  if (q_city)   params.set("city", q_city);
  if (state.selectedCategory) params.set("category_id", state.selectedCategory);

  try {
    const events = await api(`/api/events?${params}`);
    if (!events.length) {
      grid.innerHTML = `<p class="text-muted">No events found. Try a different search.</p>`;
      return;
    }
    grid.innerHTML = events.map(ev => `
      <article class="event-card" data-event-id="${ev.id}">
        <div class="event-art" style="background:${eventGradient(ev.id)}">
          <span class="event-art-letter">${esc(ev.title[0].toUpperCase())}</span>
        </div>
        <div class="event-card-body">
          <p class="event-meta">EVENT · ${esc(ev.created_at ? new Date(ev.created_at).getFullYear() : "")}</p>
          <h3>${esc(ev.title)}</h3>
          <p class="event-desc">${esc(ev.description || "A new experience is waiting for you.")}</p>
          <button class="btn btn-outline btn-sm view-event-btn"
            data-event-id="${ev.id}" type="button">View sessions →</button>
        </div>
      </article>
    `).join("");
  } catch (e) {
    grid.innerHTML = `<p class="text-muted">Could not load events. Check that the API is running.</p>`;
    toast(e.message, "error");
  }
}

/* click on event card → open detail sheet */
$("eventsGrid").addEventListener("click", e => {
  const btn = e.target.closest("[data-event-id]");
  if (btn) openEventSheet(Number(btn.dataset.eventId));
});
$("refreshEvents").addEventListener("click", loadEvents);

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

    // Schedules
    if (!schedules.length) {
      $("sheetSchedules").innerHTML = `<p class="text-muted text-sm">No sessions available yet.</p>`;
    } else {
      $("sheetSchedules").innerHTML = schedules.map(s => `
        <button class="schedule-btn" data-schedule-id="${s.id}" data-start-time="${s.start_time}" type="button">
          <span class="schedule-date">${new Date(s.start_time).toLocaleDateString("en-IN",{weekday:"short",day:"numeric",month:"short"})}</span>
          <span class="schedule-time">${new Date(s.start_time).toLocaleTimeString("en-IN",{hour:"2-digit",minute:"2-digit"})}</span>
          <span class="schedule-price">${fmt(s.base_price)}</span>
          ${s.end_time ? `<span class="schedule-end">Ends ${new Date(s.end_time).toLocaleTimeString("en-IN",{hour:"2-digit",minute:"2-digit"})}</span>` : ""}
        </button>
      `).join("");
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
async function openBookingModal(scheduleId) {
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

function renderSeatMap() {
  const container = $("seatMapContainer");
  const sections  = groupSeatsBySection(state.seats);

  if (sections.size === 0 && state.tickets.length > 0) {
    container.innerHTML = `<p class="text-muted text-sm" style="padding:1rem">
      This event uses general admission only. Select tickets below.</p>`;
    return;
  }

  let html = "";
  for (const [secName, rows] of sections) {
    html += `<div class="seat-section">
      <div class="seat-section-label">${esc(secName)}</div>`;
    for (const [rowLabel, rowSeats] of rows) {
      html += `<div class="seat-row">
        <span class="row-label">${esc(rowLabel)}</span>`;
      for (const seat of rowSeats) {
        const cls    = seatColorClass(seat);
        const avail  = seat.status === "AVAILABLE";
        const sel    = state.selectedSeatIds.has(seat.id);
        html += `<button
          class="seat ${cls}"
          type="button"
          data-seat-id="${seat.id}"
          data-seat-num="${esc(seat.seat_number)}"
          data-seat-price="${Number(seat.price).toFixed(0)}"
          ${avail || sel ? "" : "disabled"}
          aria-pressed="${sel}"
          aria-label="Seat ${esc(seat.seat_number)}, ${avail ? fmt(seat.price) : seat.status.toLowerCase()}"
        ><span class="seat-num">${esc(seat.seat_number)}</span></button>`;
      }
      html += `</div>`;
    }
    html += `</div>`;
  }

  container.innerHTML = html;
  applyZoom();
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

/* seat tooltip */
$("seatMapContainer").addEventListener("mouseover", e => {
  const btn = e.target.closest("[data-seat-id]");
  const tip = $("seatTooltip");
  if (!btn) { tip.hidden = true; return; }
  tip.hidden = false;
  tip.textContent = `${btn.dataset.seatNum}  ·  ₹${btn.dataset.seatPrice}`;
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
    items.push({ label: `Seat ${seat.seat_number} (${seat.section_name || ""})`, price: Number(seat.price) });
    total += Number(seat.price);
  }
  for (const [tid, qty] of state.selectedTicketQty) {
    const t = state.tickets.find(x => x.id === tid);
    if (!t || qty === 0) continue;
    items.push({ label: `${t.name} × ${qty}`, price: Number(t.price) * qty });
    total += Number(t.price) * qty;
  }

  const listEl = $("orderSummaryList");
  listEl.innerHTML = items.length
    ? items.map(it => `
        <div class="order-item">
          <span>${esc(it.label)}</span>
          <span>${fmt(it.price)}</span>
        </div>`).join("")
    : `<p class="text-muted text-sm">No seats selected yet.</p>`;

  $("orderTotalAmount").textContent = fmt(total);
  $("toConfirmBtn").disabled = items.length === 0;
  $("sheetBookNow").disabled = !state.selectedSchedule;
}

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
          ${b.status === "PENDING" ? `<button class="btn btn-ghost btn-sm confirm-pay-btn" data-booking-id="${b.id}">Confirm demo</button>` : ""}
          ${canCancel ? `<button class="btn btn-ghost btn-sm cancel-btn" data-booking-id="${b.id}" style="color:var(--red)">Cancel</button>` : ""}
        </div>
      </article>`;
    }).join("");
  } catch (e) { toast(e.message, "error"); }
}

$("bookingsList").addEventListener("click", async e => {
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

/* Section builder */
let sectionDefs = [];

$("addSectionBtn").addEventListener("click", () => {
  const idx = sectionDefs.length;
  sectionDefs.push({ name:"", capacity: 20, inventory_mode:"assigned", seats_per_row:10, row_prefix:"A" });
  renderSectionBuilder();
});

function renderSectionBuilder() {
  $("sectionBuilderList").innerHTML = sectionDefs.map((s, i) => `
    <div class="section-def-row" data-idx="${i}">
      <input class="form-input sdef-name" placeholder="Section name" value="${esc(s.name)}" data-field="name">
      <input class="form-input sdef-cap" type="number" min="1" max="5000" placeholder="Capacity" value="${s.capacity}" data-field="capacity" style="width:90px">
      <select class="form-select sdef-mode" data-field="inventory_mode" style="width:160px">
        <option value="assigned" ${s.inventory_mode==="assigned"?"selected":""}>Assigned seats</option>
        <option value="general"  ${s.inventory_mode==="general"?"selected":""}>General admission</option>
      </select>
      <input class="form-input sdef-row" placeholder="Row prefix e.g. A" value="${esc(s.row_prefix)}" data-field="row_prefix" maxlength="2" style="width:100px">
      <button class="btn btn-ghost btn-sm remove-section-btn" data-idx="${i}" type="button">✕</button>
    </div>
  `).join("");
  updateSectionsJson();
  renderVenuePreview();
}

$("sectionBuilderList").addEventListener("input", e => {
  const row = e.target.closest("[data-idx]");
  if (!row) return;
  const idx   = Number(row.dataset.idx);
  const field = e.target.dataset.field;
  if (!field) return;
  let val = e.target.value;
  if (field === "capacity") val = Number(val);
  else if (field === "row_prefix") val = val.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 2) || "A";
  sectionDefs[idx][field] = val;
  updateSectionsJson();
  renderVenuePreview();
});

$("sectionBuilderList").addEventListener("click", e => {
  const btn = e.target.closest(".remove-section-btn");
  if (!btn) return;
  sectionDefs.splice(Number(btn.dataset.idx), 1);
  renderSectionBuilder();
});

function updateSectionsJson() {
  const totalCap = sectionDefs.reduce((s, d) => s + (Number(d.capacity) || 0), 0);
  $("venueSections").value = JSON.stringify(sectionDefs);
  $("venueCapacitySummary").textContent = `Venue capacity: ${totalCap}`;
}

function renderVenuePreview() {
  const preview = $("venuePreview");
  if (!sectionDefs.length) {
    preview.innerHTML = `<p class="text-muted text-sm text-center">Add sections to preview layout</p>`;
    return;
  }
  // Simple visual preview using CSS grid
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
$("venueForm").addEventListener("submit", async e => {
  e.preventDefault();
  if (!sectionDefs.length) { toast("Add at least one section.", "error"); return; }
  // Validate sections locally before sending
  for (const s of sectionDefs) {
    if (!s.name.trim()) { toast("Every section needs a name.", "error"); return; }
    if (!s.capacity || s.capacity < 1) { toast("Section capacity must be ≥ 1.", "error"); return; }
    if (!/^[A-Z]{1,2}$/.test(s.row_prefix)) { toast("Row prefix must be 1-2 uppercase letters.", "error"); return; }
  }
  const names = sectionDefs.map(s => s.name.trim().toLowerCase());
  if (new Set(names).size !== names.length) { toast("Section names must be unique.", "error"); return; }
  const totalCap = sectionDefs.reduce((s,d) => s + (Number(d.capacity)||0), 0);
  // Build clean payload with only fields the backend expects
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
$("eventForm").addEventListener("submit", async e => {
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

/* Schedule form */
$("scheduleForm").addEventListener("submit", async e => {
  e.preventDefault();
  try {
    const startTime = new Date($("scheduleStart").value);
    const endVal    = $("scheduleEnd").value;
    const endTime   = endVal ? new Date(endVal) : null;
    if (endTime && endTime <= startTime) throw new Error("End time must be after start time.");
    let sectionPrices = {};
    let ticketTypes   = [];
    try { sectionPrices = JSON.parse($("sectionPrices").value || "{}"); } catch { throw new Error("Section prices must be valid JSON."); }
    try { ticketTypes   = JSON.parse($("ticketTypes").value   || "[]"); } catch { throw new Error("Ticket tiers must be valid JSON."); }
    if (Array.isArray(sectionPrices)) throw new Error("Section prices must be a JSON object.");
    if (!Array.isArray(ticketTypes))  throw new Error("Ticket tiers must be a JSON array.");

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
    $("ticketTypes").value  = '[{"name":"Early bird","price":499,"quantity":30},{"name":"Standard","price":799,"quantity":30}]';
    $("sectionPrices").value = "{}";
    toast("Schedule & inventory published! 🗓️", "success");
    await loadOrganizerData();
    $("inventorySchedule").value = String(sched.id);
    await loadOwnerInventory();
  } catch (err) { toast(err.message, "error"); }
});

/* Metadata form */
$("metadataForm").addEventListener("submit", async e => {
  e.preventDefault();
  try {
    const metadata = JSON.parse($("eventMetadata").value);
    if (!metadata || Array.isArray(metadata)) throw new Error("Metadata must be a JSON object.");
    await api(`/api/organizer/events/${Number($("metadataEvent").value)}/metadata`, {
      method: "PUT",
      body: JSON.stringify({ metadata }),
    });
    toast("Event metadata saved.", "success");
  } catch (err) {
    toast(err instanceof SyntaxError ? "Metadata must be valid JSON." : err.message, "error");
  }
});

$("metadataEvent").addEventListener("change", async () => {
  if (!$("metadataEvent").value) return;
  try {
    const r = await api(`/api/events/${Number($("metadataEvent").value)}/metadata`);
    $("eventMetadata").value = JSON.stringify(r.metadata, null, 2);
  } catch {}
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

  // Event selects
  const evOpts = events.map(ev =>
    `<option value="${ev.id}">${esc(ev.title)}</option>`).join("");
  $("scheduleEvent").innerHTML  = evOpts || `<option value="">Create an event first</option>`;
  $("metadataEvent").innerHTML  = evOpts || `<option value="">Create an event first</option>`;
  $("scheduleEvent").disabled   = events.length === 0;
  $("metadataEvent").disabled   = events.length === 0;
  if ($("metadataEvent").value) $("metadataEvent").dispatchEvent(new Event("change"));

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
