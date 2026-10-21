const API_BASE_URL = "http://127.0.0.1:8000";
const TOKEN_KEY = "gather_access_token";

const state = {
  token: sessionStorage.getItem(TOKEN_KEY),
  user: null,
  registerMode: false,
  selectedEvent: null,
  selectedScheduleId: null,
  availableSeats: [],
  selectedSeatIds: new Set(),
};

const elements = {
  apiLight: document.querySelector("#apiLight"),
  apiStatus: document.querySelector("#apiStatus"),
  notice: document.querySelector("#notice"),
  searchForm: document.querySelector("#searchForm"),
  searchInput: document.querySelector("#searchInput"),
  cityInput: document.querySelector("#cityInput"),
  eventsGrid: document.querySelector("#eventsGrid"),
  refreshEvents: document.querySelector("#refreshEvents"),
  eventDetails: document.querySelector("#eventDetails"),
  detailsHeading: document.querySelector("#detailsHeading"),
  selectedEvent: document.querySelector("#selectedEvent"),
  schedules: document.querySelector("#schedules"),
  closeDetails: document.querySelector("#closeDetails"),
  seatPicker: document.querySelector("#seatPicker"),
  seatsGrid: document.querySelector("#seatsGrid"),
  selectionSummary: document.querySelector("#selectionSummary"),
  paymentOutcome: document.querySelector("#paymentOutcome"),
  bookButton: document.querySelector("#bookButton"),
  accountHeading: document.querySelector("#accountHeading"),
  accountMessage: document.querySelector("#accountMessage"),
  authForm: document.querySelector("#authForm"),
  nameField: document.querySelector("#nameField"),
  nameInput: document.querySelector("#nameInput"),
  emailInput: document.querySelector("#emailInput"),
  passwordInput: document.querySelector("#passwordInput"),
  authSubmit: document.querySelector("#authSubmit"),
  toggleAuth: document.querySelector("#toggleAuth"),
  signOut: document.querySelector("#signOut"),
  bookingsList: document.querySelector("#bookingsList"),
  refreshBookings: document.querySelector("#refreshBookings"),
};

async function api(path, options = {}) {
  const headers = new Headers(options.headers || {});
  headers.set("Accept", "application/json");
  if (options.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (state.token && options.auth !== false) {
    headers.set("Authorization", `Bearer ${state.token}`);
  }

  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers,
  });
  const payload = response.status === 204 ? null : await response.json();
  if (!response.ok) {
    const message = payload?.detail;
    throw new Error(typeof message === "string" ? message : JSON.stringify(message || response.statusText));
  }
  return payload;
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]);
}

function showNotice(message, kind = "info") {
  elements.notice.textContent = message;
  elements.notice.className = `notice notice-${kind}`;
  elements.notice.hidden = false;
}

function setApiStatus(connected) {
  elements.apiLight.classList.toggle("status-light-error", !connected);
  elements.apiStatus.textContent = connected ? "API connected" : "API unavailable";
}

async function checkApi() {
  try {
    await api("/health", { auth: false });
    setApiStatus(true);
  } catch {
    setApiStatus(false);
  }
}

async function loadEvents() {
  elements.eventsGrid.innerHTML = '<p class="muted">Loading events…</p>';
  const params = new URLSearchParams({ limit: "50" });
  if (elements.searchInput.value.trim()) {
    params.set("search", elements.searchInput.value.trim());
  }
  if (elements.cityInput.value.trim()) {
    params.set("city", elements.cityInput.value.trim());
  }

  try {
    const events = await api(`/api/events?${params}`, { auth: false });
    if (events.length === 0) {
      elements.eventsGrid.innerHTML = '<p class="muted">No events found. Try a different search.</p>';
      return;
    }

    elements.eventsGrid.innerHTML = events.map((event) => `
      <article class="event-card">
        <div class="event-art"><span>${escapeHtml(event.title.slice(0, 1).toUpperCase())}</span></div>
        <div class="event-card-body">
          <p class="event-meta">EVENT · ${escapeHtml(event.created_at ? new Date(event.created_at).getFullYear() : "")}</p>
          <h3>${escapeHtml(event.title)}</h3>
          <p class="event-description">${escapeHtml(event.description || "A new experience is waiting for you.")}</p>
          <button class="button button-outline" type="button" data-event-id="${Number(event.id)}">View sessions</button>
        </div>
      </article>
    `).join("");
  } catch (error) {
    elements.eventsGrid.innerHTML = '<p class="muted">Could not load events. Check that the API is running, then refresh.</p>';
    setApiStatus(false);
    showNotice(error.message, "error");
  }
}

async function openEvent(eventId) {
  try {
    const event = await api(`/api/events/${eventId}`, { auth: false });
    const schedules = await api(`/api/events/${eventId}/schedules`, { auth: false });
    state.selectedEvent = event;
    state.selectedScheduleId = null;
    state.selectedSeatIds.clear();
    elements.detailsHeading.textContent = event.title;
    elements.selectedEvent.innerHTML = `
      <p>${escapeHtml(event.description || "Choose a session and make it a day to remember.")}</p>
      <span class="event-meta">Event #${Number(event.id)} · Category #${Number(event.category_id)} · Venue #${Number(event.venue_id)}</span>
    `;
    elements.seatPicker.hidden = true;
    if (schedules.length === 0) {
      elements.schedules.innerHTML = '<p class="muted">There are no sessions available for this event yet.</p>';
    } else {
      elements.schedules.innerHTML = schedules.map((schedule) => `
        <button class="schedule-option" type="button" data-schedule-id="${Number(schedule.id)}">
          <span><strong>${escapeHtml(new Date(schedule.start_time).toLocaleString())}</strong>
          <small>${schedule.end_time ? `Ends ${escapeHtml(new Date(schedule.end_time).toLocaleTimeString())}` : "Scheduled session"}</small></span>
          <span class="schedule-price">₹${Number(schedule.base_price).toFixed(2)}</span>
        </button>
      `).join("");
    }
    elements.eventDetails.hidden = false;
    elements.eventDetails.scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (error) {
    showNotice(error.message, "error");
  }
}

async function openSchedule(scheduleId) {
  state.selectedScheduleId = scheduleId;
  state.selectedSeatIds.clear();
  try {
    state.availableSeats = await api(`/api/schedules/${scheduleId}/seats`, { auth: false });
    renderSeats();
    elements.seatPicker.hidden = false;
  } catch (error) {
    showNotice(error.message, "error");
  }
}

function renderSeats() {
  elements.seatsGrid.innerHTML = state.availableSeats.map((seat) => {
    const available = seat.status === "AVAILABLE";
    const selected = state.selectedSeatIds.has(seat.id);
    return `
      <button class="seat ${available ? "" : "seat-unavailable"} ${selected ? "seat-selected" : ""}"
        type="button" data-seat-id="${Number(seat.id)}" ${available ? "" : "disabled"}
        aria-pressed="${selected}" aria-label="Seat ${escapeHtml(seat.seat_number)}, ${available ? `₹${Number(seat.price).toFixed(2)}` : "unavailable"}">
        <span>${escapeHtml(seat.seat_number)}</span><small>₹${Number(seat.price).toFixed(0)}</small>
      </button>
    `;
  }).join("");
  updateSelectionSummary();
}

function updateSelectionSummary() {
  const selected = state.availableSeats.filter((seat) => state.selectedSeatIds.has(seat.id));
  const total = selected.reduce((sum, seat) => sum + Number(seat.price), 0);
  elements.selectionSummary.textContent = selected.length
    ? `${selected.length} seat${selected.length === 1 ? "" : "s"} · ₹${total.toFixed(2)}`
    : "No seats selected";
  elements.bookButton.disabled = selected.length === 0;
}

function updateAuthUi() {
  const signedIn = Boolean(state.token);
  elements.authForm.hidden = signedIn;
  elements.signOut.hidden = !signedIn;
  elements.toggleAuth.hidden = signedIn;
  elements.accountHeading.textContent = signedIn ? `Welcome, ${state.user?.name || "back"}` : "Sign in to book";
  elements.accountMessage.textContent = signedIn
    ? `Signed in as ${state.user?.email || "your account"}.`
    : "Sign in or create an account to reserve seats.";
  elements.refreshBookings.hidden = !signedIn;
}

async function loadBookings() {
  if (!state.token) {
    elements.bookingsList.innerHTML = '<p class="muted">Sign in to see your bookings.</p>';
    return;
  }
  try {
    const bookings = await api("/api/bookings/me");
    if (bookings.length === 0) {
      elements.bookingsList.innerHTML = '<p class="muted">No bookings yet. Your next outing starts above.</p>';
      return;
    }
    elements.bookingsList.innerHTML = bookings.map((booking) => `
      <article class="booking-row">
        <div>
          <strong>${escapeHtml(booking.booking_ref)}</strong>
          <span>${escapeHtml(new Date(booking.created_at).toLocaleDateString())} · ₹${Number(booking.total_amount).toFixed(2)}</span>
        </div>
        <div class="booking-status">
          <span class="status-pill status-${escapeHtml(booking.status.toLowerCase())}">${escapeHtml(booking.status)}</span>
          ${booking.status === "PENDING"
            ? `<button class="button button-quiet retry-payment" type="button" data-booking-id="${Number(booking.id)}">Complete payment</button>`
            : ""}
        </div>
      </article>
    `).join("");
  } catch (error) {
    showNotice(error.message, "error");
  }
}

async function completePayment(bookingId, forceFail) {
  try {
    const booking = await api(`/api/bookings/${bookingId}/payment`, {
      method: "POST",
      body: JSON.stringify({ method: "simulated", force_fail: forceFail }),
    });
    showNotice(
      booking.status === "CONFIRMED"
        ? `Booking ${booking.booking_ref} confirmed. Have a great time!`
        : `Payment failed for ${booking.booking_ref}. The seats have been released.`,
      booking.status === "CONFIRMED" ? "success" : "error",
    );
    await loadBookings();
    if (state.selectedScheduleId) {
      await openSchedule(state.selectedScheduleId);
    }
  } catch (error) {
    showNotice(error.message, "error");
    await loadBookings();
  }
}

elements.searchForm.addEventListener("submit", (event) => {
  event.preventDefault();
  loadEvents();
});

elements.refreshEvents.addEventListener("click", loadEvents);
elements.eventsGrid.addEventListener("click", (event) => {
  const button = event.target.closest("[data-event-id]");
  if (button) openEvent(Number(button.dataset.eventId));
});

elements.schedules.addEventListener("click", (event) => {
  const button = event.target.closest("[data-schedule-id]");
  if (button) openSchedule(Number(button.dataset.scheduleId));
});

elements.closeDetails.addEventListener("click", () => {
  elements.eventDetails.hidden = true;
});

elements.seatsGrid.addEventListener("click", (event) => {
  const button = event.target.closest("[data-seat-id]");
  if (!button || button.disabled) return;
  const seatId = Number(button.dataset.seatId);
  if (state.selectedSeatIds.has(seatId)) {
    state.selectedSeatIds.delete(seatId);
  } else {
    state.selectedSeatIds.add(seatId);
  }
  renderSeats();
});

elements.bookButton.addEventListener("click", async () => {
  if (!state.token) {
    showNotice("Sign in before booking seats.", "error");
    elements.emailInput.focus();
    document.querySelector(".account-card").scrollIntoView({ behavior: "smooth", block: "center" });
    return;
  }
  const eventSeatIds = [...state.selectedSeatIds];
  try {
    const booking = await api("/api/bookings", {
      method: "POST",
      body: JSON.stringify({ event_seat_ids: eventSeatIds }),
    });
    state.selectedSeatIds.clear();
    await completePayment(booking.id, elements.paymentOutcome.value === "failure");
  } catch (error) {
    showNotice(error.message, "error");
    if (state.selectedScheduleId) await openSchedule(state.selectedScheduleId);
  }
});

elements.authForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const email = elements.emailInput.value.trim();
  const password = elements.passwordInput.value;
  try {
    if (state.registerMode) {
      await api("/api/auth/register", {
        method: "POST",
        auth: false,
        body: JSON.stringify({
          name: elements.nameInput.value.trim(),
          email,
          password,
        }),
      });
    }

    const form = new URLSearchParams({ username: email, password });
    const result = await api("/api/auth/login", {
      method: "POST",
      auth: false,
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form,
    });
    state.token = result.access_token;
    state.user = result.user;
    sessionStorage.setItem(TOKEN_KEY, state.token);
    updateAuthUi();
    await loadBookings();
    showNotice(`You're signed in as ${result.user.name}.`, "success");
  } catch (error) {
    showNotice(error.message, "error");
  }
});

elements.toggleAuth.addEventListener("click", () => {
  state.registerMode = !state.registerMode;
  elements.nameField.hidden = !state.registerMode;
  elements.nameInput.required = state.registerMode;
  elements.passwordInput.autocomplete = state.registerMode ? "new-password" : "current-password";
  elements.authSubmit.textContent = state.registerMode ? "Create account" : "Sign in";
  elements.toggleAuth.textContent = state.registerMode ? "I already have an account" : "Create account";
  elements.accountHeading.textContent = state.registerMode ? "Create your account" : "Sign in to book";
});

elements.signOut.addEventListener("click", () => {
  state.token = null;
  state.user = null;
  sessionStorage.removeItem(TOKEN_KEY);
  updateAuthUi();
  loadBookings();
  showNotice("You've signed out.", "info");
});

elements.refreshBookings.addEventListener("click", loadBookings);
elements.bookingsList.addEventListener("click", (event) => {
  const button = event.target.closest(".retry-payment");
  if (button) completePayment(Number(button.dataset.bookingId), false);
});

checkApi();
loadEvents();
updateAuthUi();
if (state.token) loadBookings();
