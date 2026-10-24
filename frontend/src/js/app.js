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
  availableTickets: [],
  selectedTicketQuantities: new Map(),
};

const elements = {
  apiLight: document.querySelector("#apiLight"),
  apiStatus: document.querySelector("#apiStatus"),
  notice: document.querySelector("#appNotice"),
  gateNotice: document.querySelector("#notice"),
  authGate: document.querySelector("#authGate"),
  authGateHeading: document.querySelector("#authGateHeading"),
  appMain: document.querySelector("#appMain"),
  appFooter: document.querySelector("#appFooter"),
  userHeader: document.querySelector("#userHeader"),
  userIdentity: document.querySelector("#userIdentity"),
  searchForm: document.querySelector("#searchForm"),
  searchInput: document.querySelector("#searchInput"),
  cityInput: document.querySelector("#cityInput"),
  categoryFilter: document.querySelector("#categoryFilter"),
  eventsGrid: document.querySelector("#eventsGrid"),
  refreshEvents: document.querySelector("#refreshEvents"),
  eventDetails: document.querySelector("#eventDetails"),
  detailsHeading: document.querySelector("#detailsHeading"),
  selectedEvent: document.querySelector("#selectedEvent"),
  eventMetadataDisplay: document.querySelector("#eventMetadataDisplay"),
  schedules: document.querySelector("#schedules"),
  closeDetails: document.querySelector("#closeDetails"),
  seatPicker: document.querySelector("#seatPicker"),
  seatsGrid: document.querySelector("#seatsGrid"),
  ticketTiers: document.querySelector("#ticketTiers"),
  selectionSummary: document.querySelector("#selectionSummary"),
  bookButton: document.querySelector("#bookButton"),
  authForm: document.querySelector("#authForm"),
  nameField: document.querySelector("#nameField"),
  nameInput: document.querySelector("#nameInput"),
  roleField: document.querySelector("#roleField"),
  accountRole: document.querySelector("#accountRole"),
  businessNameField: document.querySelector("#businessNameField"),
  businessNameInput: document.querySelector("#businessNameInput"),
  phoneField: document.querySelector("#phoneField"),
  phoneInput: document.querySelector("#phoneInput"),
  emailInput: document.querySelector("#emailInput"),
  passwordInput: document.querySelector("#passwordInput"),
  authSubmit: document.querySelector("#authSubmit"),
  toggleAuth: document.querySelector("#toggleAuth"),
  signOut: document.querySelector("#signOut"),
  bookingsList: document.querySelector("#bookingsList"),
  refreshBookings: document.querySelector("#refreshBookings"),
  organizerPanel: document.querySelector("#organizerPanel"),
  eventForm: document.querySelector("#eventForm"),
  eventTitle: document.querySelector("#eventTitle"),
  eventDescription: document.querySelector("#eventDescription"),
  eventCategory: document.querySelector("#eventCategory"),
  eventVenue: document.querySelector("#eventVenue"),
  scheduleForm: document.querySelector("#scheduleForm"),
  scheduleEvent: document.querySelector("#scheduleEvent"),
  scheduleStart: document.querySelector("#scheduleStart"),
  scheduleEnd: document.querySelector("#scheduleEnd"),
  schedulePrice: document.querySelector("#schedulePrice"),
  metadataForm: document.querySelector("#metadataForm"),
  metadataEvent: document.querySelector("#metadataEvent"),
  eventMetadata: document.querySelector("#eventMetadata"),
  venueForm: document.querySelector("#venueForm"),
  venueName: document.querySelector("#venueName"),
  venueType: document.querySelector("#venueType"),
  venueAddress: document.querySelector("#venueAddress"),
  venueCity: document.querySelector("#venueCity"),
  venueLayout: document.querySelector("#venueLayout"),
  venueSections: document.querySelector("#venueSections"),
  venueCapacitySummary: document.querySelector("#venueCapacitySummary"),
  ownerVenueList: document.querySelector("#ownerVenueList"),
  sectionPrices: document.querySelector("#sectionPrices"),
  ticketTypes: document.querySelector("#ticketTypes"),
  inventorySchedule: document.querySelector("#inventorySchedule"),
  inventorySummary: document.querySelector("#inventorySummary"),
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
  const notice = elements.authGate.hidden ? elements.notice : elements.gateNotice;
  notice.textContent = message;
  notice.className = `notice notice-${kind}`;
  notice.hidden = false;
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
  if (elements.categoryFilter.value) {
    params.set("category_id", elements.categoryFilter.value);
  }

  try {
    const events = await api(`/api/events?${params}`);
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
    const event = await api(`/api/events/${eventId}`);
    const schedules = await api(`/api/events/${eventId}/schedules`);
    const venue = await api(`/api/venues/${event.venue_id}`);
    let metadata = {};
    try {
      metadata = (await api(`/api/events/${eventId}/metadata`)).metadata;
    } catch (error) {
      showNotice(`Event details loaded, but metadata is unavailable: ${error.message}`, "error");
    }
    state.selectedEvent = event;
    state.selectedScheduleId = null;
    state.selectedSeatIds.clear();
    elements.detailsHeading.textContent = event.title;
    elements.selectedEvent.innerHTML = `
      <p>${escapeHtml(event.description || "Choose a session and make it a day to remember.")}</p>
      <span class="event-meta">${escapeHtml(venue.name)} · ${escapeHtml(venue.city)} · ${escapeHtml(venue.venue_type.replaceAll("_", " "))} · Capacity ${Number(venue.capacity)}</span>
      <p>${escapeHtml(venue.address || "")}</p>
      <p>${escapeHtml(venue.layout_description || "")}</p>
      <div class="venue-sections">${venue.sections.map((section) =>
        `<span>${escapeHtml(section.name)} · ${Number(section.capacity)} ${section.inventory_mode === "assigned" ? "seats" : "general admission tickets"}</span>`
      ).join("")}</div>
    `;
    const metadataEntries = Object.entries(metadata);
    elements.eventMetadataDisplay.innerHTML = metadataEntries.length
      ? `<dl>${metadataEntries.map(([key, value]) =>
          `<div><dt>${escapeHtml(key.replaceAll("_", " "))}</dt><dd>${escapeHtml(
            typeof value === "string" ? value : JSON.stringify(value),
          )}</dd></div>`
        ).join("")}</dl>`
      : "";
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
  state.selectedTicketQuantities.clear();
  try {
    const [seats, tickets] = await Promise.all([
      api(`/api/schedules/${scheduleId}/seats`),
      api(`/api/schedules/${scheduleId}/tickets`),
    ]);
    state.availableSeats = seats;
    state.availableTickets = tickets;
    elements.seatsGrid.hidden = seats.length === 0;
    elements.ticketTiers.hidden = tickets.length === 0;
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
  elements.ticketTiers.innerHTML = state.availableTickets.map((ticket) => `
    <article class="ticket-tier">
      <div><strong>${escapeHtml(ticket.name)}</strong><span>₹${Number(ticket.price).toFixed(2)} · ${Number(ticket.available_count)} available</span></div>
      <label>Qty
        <input type="number" min="0" max="${Math.min(10, Number(ticket.available_count))}" value="${Number(state.selectedTicketQuantities.get(ticket.id) || 0)}" data-ticket-id="${Number(ticket.id)}">
      </label>
    </article>
  `).join("");
  updateSelectionSummary();
}

function updateSelectionSummary() {
  const selected = state.availableSeats.filter((seat) => state.selectedSeatIds.has(seat.id));
  const seatTotal = selected.reduce((sum, seat) => sum + Number(seat.price), 0);
  const ticketTotal = state.availableTickets.reduce((sum, ticket) =>
    sum + Number(ticket.price) * Number(state.selectedTicketQuantities.get(ticket.id) || 0), 0);
  const ticketCount = [...state.selectedTicketQuantities.values()].reduce((sum, quantity) => sum + quantity, 0);
  const total = seatTotal + ticketTotal;
  const count = selected.length + ticketCount;
  elements.selectionSummary.textContent = count
    ? `${count} ticket${count === 1 ? "" : "s"} · ₹${total.toFixed(2)}`
    : "No seats selected";
  elements.bookButton.disabled = count === 0;
}

function updateAuthUi() {
  const signedIn = Boolean(state.token);
  elements.authGate.hidden = signedIn;
  elements.appMain.hidden = !signedIn;
  elements.appFooter.hidden = !signedIn;
  elements.userHeader.hidden = !signedIn;
  elements.userIdentity.textContent = signedIn
    ? `${state.user?.name || ""} · ${state.user?.role === "venue_owner" || state.user?.role === "organizer" ? "Venue owner" : "Customer"}`
    : "";
  elements.refreshBookings.hidden = !signedIn;
  const isOwner = ["venue_owner", "organizer", "admin"].includes(state.user?.role);
  elements.organizerPanel.hidden = !isOwner;
  document.querySelectorAll(".customer-view").forEach((element) => {
    element.classList.toggle("role-hidden", isOwner);
  });
  if (isOwner) elements.eventDetails.hidden = true;
}

async function loadOrganizerOptions() {
  const categories = await api("/api/categories");
  const venues = ["venue_owner", "organizer", "admin"].includes(state.user?.role)
    ? await api("/api/organizer/venues/me")
    : [];
  elements.eventCategory.innerHTML = categories.map((category) =>
    `<option value="${Number(category.id)}">${escapeHtml(category.name)}</option>`
  ).join("");
  elements.categoryFilter.innerHTML = '<option value="">All categories</option>' + categories.map((category) =>
    `<option value="${Number(category.id)}">${escapeHtml(category.name)}</option>`
  ).join("");
  elements.eventVenue.innerHTML = venues.map((venue) =>
    `<option value="${Number(venue.id)}">${escapeHtml(venue.name)}${venue.city ? ` · ${escapeHtml(venue.city)}` : ""}</option>`
  ).join("");
}

async function loadOrganizerEvents() {
  if (!["venue_owner", "organizer", "admin"].includes(state.user?.role)) return;
  const [events, venues] = await Promise.all([
    api("/api/organizer/events/me"),
    api("/api/organizer/venues/me"),
  ]);
  const options = events.map((event) =>
    `<option value="${Number(event.id)}">${escapeHtml(event.title)}</option>`
  ).join("");
  elements.scheduleEvent.innerHTML = options || '<option value="">Create an event first</option>';
  elements.metadataEvent.innerHTML = options || '<option value="">Create an event first</option>';
  elements.scheduleEvent.disabled = events.length === 0;
  elements.metadataEvent.disabled = events.length === 0;
  elements.eventVenue.innerHTML = venues.map((venue) =>
    `<option value="${Number(venue.id)}">${escapeHtml(venue.name)} · ${escapeHtml(venue.city || "")} · ${Number(venue.capacity)} capacity</option>`
  ).join("") || '<option value="">Register a venue first</option>';
  elements.eventVenue.disabled = venues.length === 0;
  const scheduleOptions = [];
  for (const event of events) {
    const schedules = await api(`/api/events/${event.id}/schedules`);
    for (const schedule of schedules) {
      scheduleOptions.push(
        `<option value="${Number(schedule.id)}">${escapeHtml(event.title)} · ${escapeHtml(new Date(schedule.start_time).toLocaleString())}</option>`,
      );
    }
  }
  elements.inventorySchedule.innerHTML = scheduleOptions.join("") || '<option value="">Create a schedule first</option>';
  if (scheduleOptions.length) await loadOwnerInventory();
  elements.ownerVenueList.innerHTML = venues.length ? venues.map((venue) => `
    <article class="venue-summary-card">
      <strong>${escapeHtml(venue.name)}</strong>
      <span>${escapeHtml(venue.venue_type.replaceAll("_", " "))} · ${escapeHtml(venue.city || "")} · Capacity ${Number(venue.capacity)}</span>
      <p>${escapeHtml(venue.layout_description || "Venue layout configured.")}</p>
    </article>
  `).join("") : '<p class="muted">Register your first venue to start listing events.</p>';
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
    elements.bookingsList.innerHTML = bookings.map((booking) => {
      const canCancel = ["PENDING", "CONFIRMED"].includes(booking.status)
        && booking.items.every((item) => Date.parse(item.schedule_start_time) > Date.now());
      return `
      <article class="booking-row">
        <div>
          <strong>${escapeHtml(booking.booking_ref)}</strong>
          <span>${escapeHtml(new Date(booking.created_at).toLocaleDateString())} · ₹${Number(booking.total_amount).toFixed(2)}</span>
        </div>
        <div class="booking-status">
          <span class="status-pill status-${escapeHtml(booking.status.toLowerCase())}">${escapeHtml(booking.status)}</span>
          ${booking.status === "PENDING"
            ? `<button class="button button-quiet retry-payment" type="button" data-booking-id="${Number(booking.id)}">Confirm demo booking</button>`
            : ""}
          ${canCancel
            ? `<button class="button button-quiet cancel-booking" type="button" data-booking-id="${Number(booking.id)}">Cancel booking</button>`
            : ""}
        </div>
      </article>
    `;
    }).join("");
  } catch (error) {
    showNotice(error.message, "error");
  }
}

async function completePayment(bookingId) {
  try {
    const booking = await api(`/api/bookings/${bookingId}/payment`, {
      method: "POST",
      body: JSON.stringify({ method: "bypass" }),
    });
    showNotice(
      booking.status === "CONFIRMED"
        ? `Booking ${booking.booking_ref} confirmed. Demo payment was bypassed; no money was charged.`
        : `Booking ${booking.booking_ref} could not be confirmed.`,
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

async function cancelBooking(bookingId) {
  if (!window.confirm("Cancel this booking? The tickets will be released. No refund is issued in this demo.")) {
    return;
  }
  try {
    const booking = await api(`/api/bookings/${bookingId}/cancel`, { method: "POST" });
    showNotice(`Booking ${booking.booking_ref} cancelled and its tickets released.`, "success");
    await loadBookings();
    if (state.selectedScheduleId) await openSchedule(state.selectedScheduleId);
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
    const ticketCount = [...state.selectedTicketQuantities.values()]
      .reduce((sum, quantity) => sum + quantity, 0);
    if (state.selectedSeatIds.size + ticketCount >= 10) {
      showNotice("A booking can contain at most 10 tickets.", "error");
      return;
    }
    state.selectedSeatIds.add(seatId);
  }
  renderSeats();
});

elements.ticketTiers.addEventListener("input", (event) => {
  const input = event.target.closest("[data-ticket-id]");
  if (!input) return;
  const ticketId = Number(input.dataset.ticketId);
  const quantity = Math.max(0, Math.min(Number(input.max), Number(input.value) || 0));
  const otherCount = [...state.selectedTicketQuantities.entries()]
    .filter(([id]) => id !== ticketId)
    .reduce((sum, [, count]) => sum + count, 0);
  const allowed = Math.max(0, 10 - state.selectedSeatIds.size - otherCount);
  const selected = Math.min(quantity, allowed);
  input.value = String(selected);
  if (selected) state.selectedTicketQuantities.set(ticketId, selected);
  else state.selectedTicketQuantities.delete(ticketId);
  updateSelectionSummary();
});

elements.bookButton.addEventListener("click", async () => {
  const eventSeatIds = [...state.selectedSeatIds];
  try {
    const booking = await api("/api/bookings", {
      method: "POST",
      body: JSON.stringify({
        event_seat_ids: eventSeatIds,
        ticket_type_quantities: [...state.selectedTicketQuantities.entries()].map(
          ([ticket_type_id, quantity]) => ({ ticket_type_id, quantity }),
        ),
        bypass_payment: true,
      }),
    });
    state.selectedSeatIds.clear();
    state.selectedTicketQuantities.clear();
    showNotice(
      `Booking ${booking.booking_ref} confirmed. Demo payment was bypassed; no money was charged.`,
      "success",
    );
    await loadBookings();
    if (state.selectedScheduleId) await openSchedule(state.selectedScheduleId);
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
          role: elements.accountRole.value,
          business_name: elements.businessNameInput.value.trim() || null,
          phone: elements.phoneInput.value.trim() || null,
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
    await loadEvents();
    if (result.user.role === "user") {
      await loadBookings();
    } else {
      await loadOrganizerOptions();
      await loadOrganizerEvents();
    }
    showNotice(
      result.user.role === "venue_owner"
        ? `Welcome, ${result.user.name}. Register your venue to get started.`
        : `You're signed in as ${result.user.name}.`,
      "success",
    );
  } catch (error) {
    showNotice(error.message, "error");
  }
});

elements.toggleAuth.addEventListener("click", () => {
  state.registerMode = !state.registerMode;
  elements.nameField.hidden = !state.registerMode;
  elements.roleField.hidden = !state.registerMode;
  elements.nameInput.required = state.registerMode;
  elements.passwordInput.autocomplete = state.registerMode ? "new-password" : "current-password";
  elements.authSubmit.textContent = state.registerMode ? "Create account" : "Sign in";
  elements.toggleAuth.textContent = state.registerMode ? "I already have an account" : "Create account";
  elements.authGateHeading.textContent = state.registerMode ? "Create your account" : "Sign in to continue";
  updateOwnerSignupFields();
});

function updateOwnerSignupFields() {
  const showOwnerFields = state.registerMode && elements.accountRole.value === "venue_owner";
  elements.businessNameField.hidden = !showOwnerFields;
  elements.phoneField.hidden = !showOwnerFields;
  elements.businessNameInput.required = showOwnerFields;
}

elements.accountRole.addEventListener("change", updateOwnerSignupFields);

elements.signOut.addEventListener("click", () => {
  state.token = null;
  state.user = null;
  sessionStorage.removeItem(TOKEN_KEY);
  updateAuthUi();
  elements.appMain.hidden = true;
  elements.authGate.hidden = false;
  state.registerMode = false;
  elements.authForm.reset();
  elements.nameField.hidden = true;
  elements.roleField.hidden = true;
  updateOwnerSignupFields();
  elements.authSubmit.textContent = "Sign in";
  elements.toggleAuth.textContent = "Create account";
  elements.authGateHeading.textContent = "Sign in to continue";
  showNotice("You've signed out.", "info");
});

elements.refreshBookings.addEventListener("click", loadBookings);
elements.bookingsList.addEventListener("click", (event) => {
  const cancelButton = event.target.closest(".cancel-booking");
  if (cancelButton) {
    cancelBooking(Number(cancelButton.dataset.bookingId));
    return;
  }
  const paymentButton = event.target.closest(".retry-payment");
  if (paymentButton) completePayment(Number(paymentButton.dataset.bookingId));
});

function parseJsonField(input, label) {
  try {
    return JSON.parse(input.value);
  } catch {
    throw new Error(`${label} must be valid JSON.`);
  }
}

function updateVenueCapacitySummary() {
  try {
    const sections = parseJsonField(elements.venueSections, "Sections");
    if (!Array.isArray(sections)) throw new Error("Sections must be a JSON array.");
    const capacity = sections.reduce((total, section) => total + Number(section.capacity || 0), 0);
    elements.venueCapacitySummary.textContent = `Venue capacity: ${capacity}`;
  } catch (error) {
    elements.venueCapacitySummary.textContent = error.message;
  }
}

elements.venueSections.addEventListener("input", updateVenueCapacitySummary);

elements.venueForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    const sections = parseJsonField(elements.venueSections, "Sections");
    if (!Array.isArray(sections) || sections.length === 0) {
      throw new Error("Add at least one venue section.");
    }
    const capacity = sections.reduce((total, section) => total + Number(section.capacity || 0), 0);
    await api("/api/organizer/venues", {
      method: "POST",
      body: JSON.stringify({
        name: elements.venueName.value.trim(),
        venue_type: elements.venueType.value,
        address: elements.venueAddress.value.trim(),
        city: elements.venueCity.value.trim(),
        layout_description: elements.venueLayout.value.trim() || null,
        capacity,
        sections,
      }),
    });
    elements.venueForm.reset();
    elements.venueSections.value = "[]";
    updateVenueCapacitySummary();
    showNotice("Venue and section layout saved. You can now publish events there.", "success");
    await loadOrganizerOptions();
    await loadOrganizerEvents();
  } catch (error) {
    showNotice(error.message, "error");
  }
});

elements.eventForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    const created = await api("/api/organizer/events", {
      method: "POST",
      body: JSON.stringify({
        title: elements.eventTitle.value.trim(),
        description: elements.eventDescription.value.trim() || null,
        category_id: Number(elements.eventCategory.value),
        venue_id: Number(elements.eventVenue.value),
      }),
    });
    elements.eventForm.reset();
    showNotice(`Event "${created.title}" created. Add a schedule and ticket inventory next.`, "success");
    await Promise.all([loadOrganizerEvents(), loadEvents()]);
  } catch (error) {
    showNotice(error.message, "error");
  }
});

elements.scheduleForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    const startTime = new Date(elements.scheduleStart.value);
    const endTime = elements.scheduleEnd.value ? new Date(elements.scheduleEnd.value) : null;
    if (endTime && endTime <= startTime) {
      throw new Error("End time must be after start time.");
    }
    const sectionPrices = parseJsonField(elements.sectionPrices, "Section prices");
    const ticketTypes = parseJsonField(elements.ticketTypes, "Ticket tiers");
    if (!sectionPrices || Array.isArray(sectionPrices) || typeof sectionPrices !== "object") {
      throw new Error("Section prices must be a JSON object.");
    }
    if (!Array.isArray(ticketTypes)) throw new Error("Ticket tiers must be a JSON array.");
    const schedule = await api(`/api/organizer/events/${Number(elements.scheduleEvent.value)}/schedules`, {
      method: "POST",
      body: JSON.stringify({
        start_time: startTime.toISOString(),
        end_time: endTime?.toISOString() || null,
        base_price: Number(elements.schedulePrice.value),
        section_prices: sectionPrices,
        ticket_types: ticketTypes,
      }),
    });
    elements.scheduleForm.reset();
    elements.ticketTypes.value = "[]";
    elements.sectionPrices.value = "{}";
    showNotice("Schedule and ticket inventory published.", "success");
    await Promise.all([loadEvents(), loadOrganizerEvents()]);
    elements.inventorySchedule.value = String(schedule.id);
    await loadOwnerInventory();
  } catch (error) {
    showNotice(error.message, "error");
  }
});

elements.metadataForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    const metadata = JSON.parse(elements.eventMetadata.value);
    if (!metadata || Array.isArray(metadata) || typeof metadata !== "object") {
      throw new Error("Metadata must be a JSON object.");
    }
    await api(`/api/organizer/events/${Number(elements.metadataEvent.value)}/metadata`, {
      method: "PUT",
      body: JSON.stringify({ metadata }),
    });
    showNotice("Event metadata saved.", "success");
  } catch (error) {
    showNotice(error instanceof SyntaxError ? "Metadata must be valid JSON." : error.message, "error");
  }
});

elements.metadataEvent.addEventListener("change", async () => {
  if (!elements.metadataEvent.value) return;
  try {
    const result = await api(`/api/events/${Number(elements.metadataEvent.value)}/metadata`);
    elements.eventMetadata.value = JSON.stringify(result.metadata, null, 2);
  } catch (error) {
    showNotice(error.message, "error");
  }
});

async function loadOwnerInventory() {
  if (!elements.inventorySchedule.value) {
    elements.inventorySummary.innerHTML = '<p class="muted">Create a schedule to see inventory and sales.</p>';
    return;
  }
  try {
    const inventory = await api(
      `/api/organizer/schedules/${Number(elements.inventorySchedule.value)}/inventory`,
    );
    const statuses = Object.entries(inventory.assigned_seats)
      .map(([status, count]) => `<span>${escapeHtml(status)}: ${Number(count)}</span>`)
      .join("");
    const ticketRows = inventory.ticket_types.map((ticket) => `
      <tr><td>${escapeHtml(ticket.name)}</td><td>₹${Number(ticket.price).toFixed(2)}</td>
      <td>${Number(ticket.capacity)}</td><td>${Number(ticket.sold)}</td>
      <td>${Number(ticket.held)}</td><td>${Number(ticket.available)}</td></tr>
    `).join("");
    elements.inventorySummary.innerHTML = `
      <p><strong>${escapeHtml(inventory.event_title)}</strong> · ${escapeHtml(inventory.venue_name)} · Venue capacity ${Number(inventory.venue_capacity)}</p>
      <div class="inventory-status">${statuses || "<span>No assigned-seat inventory</span>"}</div>
      ${ticketRows ? `<div class="table-scroll"><table><thead><tr><th>Tier</th><th>Price</th><th>Allocated</th><th>Sold</th><th>Held</th><th>Available</th></tr></thead><tbody>${ticketRows}</tbody></table></div>` : ""}
    `;
  } catch (error) {
    elements.inventorySummary.textContent = error.message;
  }
}

elements.inventorySchedule.addEventListener("change", loadOwnerInventory);

async function initialize() {
  checkApi();
  if (state.token) {
    try {
      state.user = await api("/api/auth/me");
      updateAuthUi();
      if (state.user.role === "user") {
        await Promise.all([loadEvents(), loadBookings(), loadOrganizerOptions()]);
      } else {
        await loadOrganizerOptions();
        await loadOrganizerEvents();
        if (elements.metadataEvent.value) elements.metadataEvent.dispatchEvent(new Event("change"));
      }
    } catch {
      state.token = null;
      state.user = null;
      sessionStorage.removeItem(TOKEN_KEY);
      updateAuthUi();
    }
  } else {
    updateAuthUi();
    elements.authGate.hidden = false;
    elements.appMain.hidden = true;
    elements.appFooter.hidden = true;
  }
}

initialize();
