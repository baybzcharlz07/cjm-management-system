const $ = (selector) => document.querySelector(selector);
const reservation = $('#reservation');
const reserve = $('#reserve-form');
const handover = $('#handover');
const choice = $('#handover-operator');
const vehicleForm = $('#vehicle-form');
const ownerForm = $('#owner-form');
const operatorsForm = $('#operators-form');
const headerMenu = $('#header-menu');
const headerToggle = headerMenu.querySelector('summary');
const fields = reserve.elements;
const dates = new Intl.DateTimeFormat(undefined, {dateStyle: 'medium', timeStyle: 'short'});
const pesos = new Intl.NumberFormat('en-PH', {style: 'currency', currency: 'PHP'});
let browserDevice = localStorage.getItem('fleet-device');
if (!browserDevice) {
  browserDevice = crypto.randomUUID();
  localStorage.setItem('fleet-device', browserDevice);
}
let dashboard;
let activeHandover;
let availabilityRequest = 0;

async function api(path, data) {
  const headers = {'X-Fleet-Device': browserDevice};
  const config = {headers};
  if (data !== undefined) {
    config.method = 'POST';
    headers['Content-Type'] = 'application/json';
    config.body = JSON.stringify(data);
  }
  const response = await fetch('/api/v1/' + path, config);
  const result = await response.json();
  if (!response.ok) {
    if (response.status === 401 && path !== 'login') showLogin();
    throw new Error(result.error);
  }
  return result;
}

function message(text = '') {
  $('#message').textContent = text;
  $('#message').hidden = !text;
}

function showLogin() {
  dashboard = undefined;
  if (handover.open) handover.close();
  document.querySelectorAll('dialog[open]').forEach(dialog => dialog.close());
  reservation.hidden = true;
  $('#bookings').replaceChildren();
  setBookingsVisible(false);
  $('#fleet').replaceChildren();
  $('#removed-fleet').replaceChildren();
  $('#fleet-search').value = '';
  setFleetStatus(null);
  $('#fleet-name-suggestions').replaceChildren();
  $('#dashboard').hidden = true;
  headerMenu.open = false;
  $('#header-tools').hidden = true;
  setUnreadCount(0);
  $('#signin').hidden = false;
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

function options(select, placeholder, values) {
  select.replaceChildren(new Option(placeholder, ''), ...values.map(value => new Option(value, value)));
}

function modelName(vehicle) {
  return [vehicle.make, vehicle.model].filter(Boolean).join(' ');
}

function searchKey(value) {
  return value.toLowerCase().replace(/\bnavarra\b/g, 'navara').replace(/[^\p{L}\p{N}]/gu, '');
}

function nameKey(value) {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

function updateNameSuggestions() {
  const names = new Map();
  for (const name of [...dashboard.team.map(person => person.name), ...dashboard.owners]) {
    names.set(nameKey(name), name);
  }
  $('#fleet-name-suggestions').replaceChildren(
    ...[...names.values()].sort((left, right) => left.localeCompare(right)).map(name => new Option(name))
  );
}

function isSuggestedName(value) {
  return [...$('#fleet-name-suggestions').options].some(option => nameKey(option.value) === nameKey(value));
}

const fleetFilters = $('#fleet-filters');
let fleetStatus = null;

function setFleetStatus(status) {
  fleetStatus = status;
  $('#fleet-back').hidden = status === null;
  for (const button of fleetFilters.querySelectorAll('button[data-status]')) {
    button.setAttribute('aria-pressed', String(button.dataset.status === status));
  }
}

function filterFleet() {
  $('#fleet').hidden = fleetStatus === null;
  const value = $('#fleet-search').value;
  const query = searchKey(value);
  const exactName = isSuggestedName(value);
  for (const [list, empty] of [['#fleet', '#fleet-empty'], ['#bookings', '#bookings-empty']]) {
    const cards = [...$(list).querySelectorAll('[data-fleet-search]')];
    const matching = cards.filter(card => {
      const people = [card.dataset.owner, card.dataset.ownerAtBooking, card.dataset.bookedBy].filter(Boolean);
      return exactName ? people.some(person => nameKey(person) === nameKey(value))
        : card.dataset.fleetSearch.includes(query) || people.some(person => searchKey(person).includes(query));
    });
    const matches = new Set(matching);
    for (const card of cards) {
      const statusFits = list !== '#fleet' || fleetStatus === 'all' ||
        (fleetStatus === 'reserved' ? card.dataset.hasReservation === 'true' : card.dataset.fleetStatus === fleetStatus);
      card.hidden = !matches.has(card) || !statusFits;
    }
    $(empty).hidden = (!query && list !== '#fleet') || cards.some(card => !card.hidden);
    if (list === '#fleet') {
      if (fleetStatus === null) $(empty).hidden = true;
      const available = matching.filter(card => card.dataset.fleetStatus === 'available').length;
      const count = matching.length;
      const summary = count + (count === 1 ? ' car listed' : ' cars listed') + ' · ' + available + ' available now';
      if ($('#fleet-counts').textContent !== summary) $('#fleet-counts').textContent = summary;
      $(empty).textContent = matching.length ? 'No cars in this view.'
        : query ? 'No cars match your search.' : 'No active cars.';
    }
  }
  const placeholder = $('#bookings > p');
  if (placeholder) placeholder.hidden = Boolean(query);
}

$('#fleet-search').addEventListener('input', event => {
  setFleetStatus(event.currentTarget.value.trim() ? 'all' : null);
  if (isSuggestedName(event.currentTarget.value)) setBookingsVisible(true);
  filterFleet();
});
$('#garage-search').addEventListener('submit', event => {
  event.preventDefault();
  setFleetStatus('all');
  if ($('#fleet-search').value.trim()) setBookingsVisible(true);
  filterFleet();
});
fleetFilters.addEventListener('click', event => {
  const button = event.target.closest('button[data-status]');
  if (!button) return;
  if (button.dataset.status === fleetStatus) {
    collapseFleet();
    return;
  }
  setFleetStatus(button.dataset.status);
  filterFleet();
});

function collapseFleet() {
  $('#fleet-search').value = '';
  setFleetStatus(null);
  filterFleet();
  fleetFilters.querySelector('button[data-status]').focus();
}

$('#fleet-back').addEventListener('click', collapseFleet);

const bookingListToggle = $('#toggle-bookings');

function setBookingsVisible(visible) {
  $('#booking-list').hidden = !visible;
  bookingListToggle.setAttribute('aria-expanded', String(visible));
  bookingListToggle.textContent = visible ? 'Hide bookings' : 'View bookings';
}

bookingListToggle.addEventListener('click', () => setBookingsVisible($('#booking-list').hidden));

function dateText(timestamp) {
  return timestamp == null ? 'Unknown' : dates.format(timestamp * 1000);
}

function moneyText(cents) {
  return pesos.format(cents / 100);
}

function exclamation() {
  const mark = element('span', '!', 'exclamation');
  mark.setAttribute('aria-hidden', 'true');
  return mark;
}

function rentalCost(total) {
  const value = element('span', '', 'rental-cost');
  value.append(exclamation(), document.createTextNode(moneyText(total)));
  return value;
}

function reportDetails(parent, rows) {
  const details = document.createElement('dl');
  for (const [label, value] of rows) {
    const definition = document.createElement('dd');
    definition.append(value);
    details.append(element('dt', label), definition);
  }
  parent.append(details);
}

function paymentStatus(booking) {
  if (booking.dp_required == null) return 'No payment recorded';
  const paid = booking.dp_received ?? 0;
  const state = paid >= booking.dp_required ? 'Met' : (paid ? 'Partial' : 'Unpaid');
  return state + ' · ' + moneyText(paid) + ' received / ' + moneyText(booking.dp_required) + ' required';
}

function bookingHeading(booking) {
  const status = booking.cancelled_at ? 'Cancelled' : booking.returned_at ? 'Returned' : booking.released_at
    ? (booking.due <= dashboard.now ? 'Overdue · Out' :
      booking.due - dashboard.now <= 7200 ? 'Due soon · Out' : 'Released') : 'Reserved';
  const heading = element('div', '', 'heading');
  const title = element('div', '');
  title.append(element('h2', booking.plate), element('p', modelName(booking), 'model'));
  const statuses = element('div', '', 'actions');
  statuses.append(element('span', status, 'status ' + status.toLowerCase().split(' ')[0]));
  if (booking.needs_attention) statuses.append(element('span', 'Needs Attention', 'status overdue'));
  heading.append(title, statuses);
  return heading;
}

const bookingDetailsDialog = $('#booking-details-dialog');
let viewedBookingId;

function renderBookingSummary(booking) {
  const card = element('article', '', 'panel booking-summary');
  card.dataset.fleetSearch = searchKey(booking.plate + ' ' + modelName(booking));
  card.dataset.owner = booking.current_owner ?? booking.owner_at_booking ?? '';
  card.dataset.ownerAtBooking = booking.owner_at_booking ?? '';
  card.dataset.bookedBy = booking.booked_by;
  const actions = element('div', '', 'actions booking-summary-actions');
  actions.append(bookingDetailsButton(booking));
  const handoverButton = bookingHandoverButton(booking);
  if (handoverButton) actions.append(handoverButton);
  card.append(bookingHeading(booking),
    element('p', dateText(booking.pickup) + ' to ' + dateText(booking.due), 'model'),
    element('p', 'Booked by ' + booking.booked_by, 'model'), actions);
  return card;
}

function bookingDetailsButton(booking) {
  const button = element('button', 'View details', 'secondary');
  button.type = 'button';
  button.dataset.bookingId = booking.id;
  button.setAttribute('aria-label', 'View details for booking #' + booking.id + ' · ' + booking.plate);
  button.addEventListener('click', () => {
    viewedBookingId = booking.id;
    renderViewedBooking();
    bookingDetailsDialog.showModal();
  });
  return button;
}

function bookingHandoverButton(booking) {
  if (booking.returned_at || booking.cancelled_at ||
      (booking.vehicle_removed_at && !booking.released_at)) return null;
  const step = booking.released_at ? 'return' : 'release';
  const button = element('button', step === 'return' ? 'Mark returned' : 'Release car', 'secondary');
  button.type = 'button';
  button.addEventListener('click', () => openHandover(booking, step));
  return button;
}

function renderViewedBooking() {
  const booking = dashboard.bookings.find(item => item.id === viewedBookingId);
  $('#booking-details').replaceChildren(booking
    ? renderBooking(booking) : element('p', 'This booking is unavailable.'));
}

bookingDetailsDialog.addEventListener('close', () => {
  const openers = document.querySelectorAll('[data-booking-id="' + viewedBookingId + '"]');
  if (dashboard) [...openers].find(button => !button.closest('[hidden]'))?.focus();
  viewedBookingId = undefined;
});

function renderBooking(booking, archived = false) {
  const article = element('article', '', archived ? 'panel booking' : 'booking');
  article.append(bookingHeading(booking));
  reportDetails(article, [
    ['Booking', '#' + booking.id],
    ['Owner at booking', booking.owner_at_booking ?? booking.current_owner],
    ['Planned pickup', dateText(booking.pickup)],
    ['Planned return', dateText(booking.due)],
    ['Booked by', booking.booked_by + ' · ' + dateText(booking.booked_at)],
    ['Released by', booking.released_at ? booking.released_by + ' · ' + dateText(booking.released_at) : 'Pending'],
    ['Returned by', booking.returned_at ? booking.returned_by + ' · ' + dateText(booking.returned_at) : 'Pending'],
    ...(booking.cancelled_at ? [
      ['Cancelled by', booking.cancelled_by + ' · ' + dateText(booking.cancelled_at)],
      ['Cancellation fee', booking.cancellation_fee_paid ? 'Payment confirmed' : 'Unconfirmed'],
    ] : []),
    ['Down payment (sample)', paymentStatus(booking)],
    ...(booking.rental_total == null ? [] :
      [['Rental cost', rentalCost(booking.rental_total)],
        ['Remaining balance', moneyText(booking.rental_total - booking.dp_received)]]),
  ]);
  if (!archived && !booking.returned_at && !booking.cancelled_at) {
    const actions = element('div', '', 'actions');
    const handoverButton = bookingHandoverButton(booking);
    if (handoverButton) actions.append(handoverButton);
    if (!booking.released_at) {
      const cancel = element('button', 'Cancel reservation', 'secondary');
      cancel.addEventListener('click', () => openCancellation(booking));
      actions.append(cancel);
    }
    if (booking.needs_attention && !booking.released_at) {
      const resolve = element('button', 'Resolve conflict');
      resolve.addEventListener('click', () => openResolution(booking));
      actions.append(resolve);
    }
    article.append(actions);
  }
  return article;
}

function vehicleMenu(vehicle, hasPause) {
  const menu = element('details', '', 'vehicle-menu');
  const toggle = element('summary', '⋯');
  toggle.setAttribute('aria-label', 'Options for car ' + vehicle.plate);
  const actions = element('div', '', 'menu-actions');
  const choices = [
    ['Edit car', 'Edit car ' + vehicle.plate, () => openVehicle(vehicle)],
    ['Pause rentals', 'Pause rentals ' + vehicle.plate, () => openPause(vehicle)],
    ['Rental history', 'Rental history for ' + vehicle.plate, () => openHistory(vehicle.plate)],
    ['Vehicle activity', 'Vehicle activity for ' + vehicle.plate, () => openVehicleActivity(vehicle)],
  ];
  if (hasPause) choices.splice(2, 0,
    ['Rental pause details', 'Rental pause details for ' + vehicle.plate, () => openPauseDetails(vehicle.plate)]);
  function closeMenu() {
    menu.open = false;
    toggle.focus();
  }
  function addAction(label, accessibleName, action, className) {
    const button = element('button', label, className);
    button.setAttribute('aria-label', accessibleName);
    button.addEventListener('click', () => {
      closeMenu();
      action();
    });
    actions.append(button);
  }
  for (const [label, name, action] of choices) addAction(label, name, action);
  if (vehicle.gps_url) {
    const tracking = element('a', 'Open SYNOTRACK GPS');
    tracking.href = vehicle.gps_url;
    tracking.target = '_blank';
    tracking.rel = 'noopener noreferrer';
    tracking.addEventListener('click', closeMenu);
    actions.append(tracking);
  }
  addAction('Remove car', 'Remove car ' + vehicle.plate, () => openRemoveCar(vehicle), 'remove-car-action');
  menu.append(toggle, actions);
  menu.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !menu.open) return;
    event.preventDefault();
    closeMenu();
  });
  return menu;
}

function closeHeaderMenu() {
  headerMenu.open = false;
  headerToggle.focus();
}

headerMenu.addEventListener('click', event => {
  if (event.target.closest('button')) closeHeaderMenu();
}, true);
headerMenu.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || !headerMenu.open) return;
  event.preventDefault();
  closeHeaderMenu();
});

document.addEventListener('click', event => {
  for (const menu of document.querySelectorAll('.vehicle-menu[open], .header-menu[open]')) {
    if (!menu.contains(event.target)) menu.open = false;
  }
});

const pauseDetailsDialog = $('#pause-details-dialog');
let viewedPausePlate;

function openPausesFor(plate) {
  return dashboard.pauses.filter(pause => pause.plate === plate && !pause.resumed_at);
}

const calendarDialog = $('#vehicle-calendar');
const calendarMonthName = new Intl.DateTimeFormat(undefined, {month: 'long', year: 'numeric'});
const calendarDateName = new Intl.DateTimeFormat(undefined, {dateStyle: 'full'});
let calendarPlate;
let calendarMonth;

function calendarBlocks(plate) {
  const now = dashboard.now;
  const bookings = dashboard.bookings.filter(booking =>
    booking.plate === plate && !booking.cancelled_at && !booking.returned_at);
  return [
    ...bookings.map(booking => ({
      start: booking.released_at ?? booking.pickup,
      end: booking.released_at && booking.due <= now ? Infinity : booking.due,
      status: 'Booked',
    })),
    ...openPausesFor(plate).map(pause => ({
      start: pause.pickup,
      end: pause.due == null || pause.due <= now ? Infinity : pause.due,
      status: 'Paused',
    })),
  ];
}

function monthCells(firstDay, renderDay) {
  const year = firstDay.getFullYear();
  const month = firstDay.getMonth();
  const cells = Array.from({length: firstDay.getDay()}, () => {
    const cell = element('li', '');
    cell.setAttribute('aria-hidden', 'true');
    return cell;
  });
  const days = new Date(year, month + 1, 0).getDate();
  for (let day = 1; day <= days; day++) {
    cells.push(renderDay(new Date(year, month, day)));
  }
  return cells;
}

function renderCalendar() {
  const blocks = calendarBlocks(calendarPlate);
  const now = dashboard.now;
  const cells = monthCells(calendarMonth, date => {
    const start = date.getTime() / 1000;
    const end = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime() / 1000;
    const overlaps = block => block.start < end && block.end > Math.max(start, now);
    const status = end <= now ? 'Past' :
      blocks.some(block => block.status === 'Paused' && overlaps(block)) ? 'Paused' :
      blocks.some(overlaps) ? 'Booked' : 'Available';
    const cell = element('li', String(date.getDate()), 'calendar-day calendar-' + status.toLowerCase());
    cell.setAttribute('aria-label', calendarDateName.format(date) + ' · ' + status);
    cell.title = status;
    return cell;
  });
  $('#calendar-month').textContent = calendarMonthName.format(calendarMonth);
  $('#calendar-days').replaceChildren(...cells);
}

const returnCalendar = $('#return-calendar');
let returnMonth;
let selectedReturnDay;

function scheduledReturns(firstDay) {
  const year = firstDay.getFullYear();
  const month = firstDay.getMonth();
  const byDay = new Map();
  for (const booking of dashboard.bookings) {
    if (booking.returned_at || booking.cancelled_at || (booking.vehicle_removed_at && !booking.released_at)) continue;
    const due = new Date(booking.due * 1000);
    if (due.getFullYear() !== year || due.getMonth() !== month) continue;
    const day = due.getDate();
    if (!byDay.has(day)) byDay.set(day, []);
    byDay.get(day).push(booking);
  }
  for (const bookings of byDay.values()) bookings.sort((a, b) => a.due - b.due || a.id - b.id);
  return byDay;
}

function showReturnsForDay(date, bookings) {
  selectedReturnDay = date.getDate();
  for (const button of $('#return-days').querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(Number(button.dataset.day) === selectedReturnDay));
  }
  const label = calendarDateName.format(date);
  $('#return-date').textContent = label + ' · ' + bookings.length + (bookings.length === 1 ? ' return' : ' returns');
  $('#return-empty').hidden = bookings.length > 0;
  $('#return-list').replaceChildren(...bookings.map(booking => {
    const row = element('li', '', 'panel booking-summary');
    row.append(bookingHeading(booking), element('p', 'Due ' + dateText(booking.due), 'model'),
      bookingDetailsButton(booking));
    return row;
  }));
}

function renderReturnCalendar() {
  const byDay = scheduledReturns(returnMonth);
  $('#return-month').textContent = calendarMonthName.format(returnMonth);
  $('#return-days').replaceChildren(...monthCells(returnMonth, date => {
    const day = date.getDate();
    const bookings = byDay.get(day) ?? [];
    const cell = element('li', '');
    const button = element('button', '', 'secondary return-day');
    button.type = 'button';
    button.dataset.day = day;
    button.setAttribute('aria-label', calendarDateName.format(date) + ', ' + bookings.length +
      (bookings.length === 1 ? ' return due' : ' returns due'));
    button.append(element('span', String(day)));
    if (bookings.length) button.append(element('small', String(bookings.length), 'return-count'));
    button.addEventListener('click', () => showReturnsForDay(date, bookings));
    cell.append(button);
    return cell;
  }));
  const date = new Date(returnMonth.getFullYear(), returnMonth.getMonth(), selectedReturnDay);
  showReturnsForDay(date, byDay.get(selectedReturnDay) ?? []);
}

$('#show-return-calendar').addEventListener('click', () => {
  const today = new Date();
  returnMonth = new Date(today.getFullYear(), today.getMonth(), 1);
  selectedReturnDay = today.getDate();
  renderReturnCalendar();
  returnCalendar.showModal();
});

for (const [selector, offset] of [['#return-prev', -1], ['#return-next', 1]]) {
  $(selector).addEventListener('click', () => {
    returnMonth.setMonth(returnMonth.getMonth() + offset);
    selectedReturnDay = 1;
    renderReturnCalendar();
  });
}

function openCalendar(vehicle) {
  calendarPlate = vehicle.plate;
  const today = new Date();
  calendarMonth = new Date(today.getFullYear(), today.getMonth(), 1);
  $('#calendar-vehicle').textContent = vehicle.plate + ' · ' + modelName(vehicle);
  renderCalendar();
  calendarDialog.showModal();
}

for (const [selector, offset] of [['#calendar-prev', -1], ['#calendar-next', 1]]) {
  $(selector).addEventListener('click', () => {
    calendarMonth.setMonth(calendarMonth.getMonth() + offset);
    renderCalendar();
  });
}

function renderViewedPauses() {
  const cards = openPausesFor(viewedPausePlate).map(pause => {
    const card = pauseRecord(pause);
    const resume = element('button', 'Resume rentals', 'secondary');
    resume.addEventListener('click', () => openResume(pause));
    card.append(resume);
    return card;
  });
  $('#pause-details').replaceChildren(...(cards.length ? cards : [element('p', 'No open rental pauses.')]));
}

function openPauseDetails(plate) {
  viewedPausePlate = plate;
  $('#pause-details-title').textContent = 'Rental pause details · ' + plate;
  renderViewedPauses();
  pauseDetailsDialog.showModal();
}

function vehicleStatus(vehicle, hasPause) {
  const row = element('div', '', 'vehicle-status');
  const status = hasPause && vehicle.status === 'Available now' ? 'Rentals paused' : vehicle.status;
  row.append(element('span', status, 'status ' +
    (status === 'Rentals paused' ? 'overdue' : status === 'Out' ? 'released' :
      status === 'Reserved' ? 'reserved' : 'returned')));
  if (hasPause) {
    const warning = element('button', '', 'pause-warning');
    const label = 'Rental pause details for ' + vehicle.plate;
    warning.setAttribute('aria-label', label);
    warning.title = label;
    warning.append(exclamation());
    warning.addEventListener('click', () => openPauseDetails(vehicle.plate));
    row.append(warning);
  }
  return row;
}

async function refresh() {
  dashboard = await api('dashboard');
  $('#signin').hidden = true;
  $('#header-tools').hidden = false;
  $('#dashboard').hidden = false;
  const activeBookingsByPlate = new Map();
  for (const booking of dashboard.bookings) {
    if (booking.cancelled_at || booking.returned_at) continue;
    if (!activeBookingsByPlate.has(booking.plate)) activeBookingsByPlate.set(booking.plate, []);
    activeBookingsByPlate.get(booking.plate).push(booking);
  }
  $('#fleet').replaceChildren(...dashboard.vehicles.map(vehicle => {
    const card = element('li', '', 'panel fleet-car');
    card.dataset.fleetSearch = searchKey(vehicle.plate + ' ' + modelName(vehicle));
    card.dataset.owner = vehicle.owner ?? '';
    const hasPause = openPausesFor(vehicle.plate).length > 0;
    const activeBookings = activeBookingsByPlate.get(vehicle.plate) ?? [];
    const hasReservation = activeBookings.some(booking => !booking.released_at);
    card.dataset.hasReservation = String(hasReservation);
    card.dataset.fleetStatus = hasPause ? 'other' : ({
      'Available now': 'available', Reserved: 'reserved',
    }[vehicle.status] ?? 'other');
    const title = element('div', '', 'vehicle-card-title');
    title.append(element('h2', vehicle.plate), vehicleMenu(vehicle, hasPause));
    card.append(title, element('p', modelName(vehicle), 'model vehicle-description'),
      element('p', vehicle.owner, 'model vehicle-description'), vehicleStatus(vehicle, hasPause));
    const calendar = element('button', 'Availability calendar', 'secondary');
    calendar.type = 'button';
    calendar.setAttribute('aria-label', 'Availability calendar for ' + vehicle.plate);
    calendar.addEventListener('click', () => openCalendar(vehicle));
    card.append(calendar);
    if (hasReservation && vehicle.status !== 'Reserved') {
      card.append(element('span', 'Reservation on file', 'status reserved'));
    }
    if (activeBookings.length === 1) {
      const actions = element('div', '', 'actions booking-summary-actions fleet-booking-actions');
      actions.append(bookingDetailsButton(activeBookings[0]));
      const handoverButton = bookingHandoverButton(activeBookings[0]);
      if (handoverButton) actions.append(handoverButton);
      card.append(actions);
    } else if (activeBookings.length > 1) {
      const bookings = element('button', 'View bookings', 'secondary');
      bookings.type = 'button';
      bookings.setAttribute('aria-label', 'View bookings for ' + vehicle.plate);
      bookings.addEventListener('click', () => {
        $('#fleet-search').value = vehicle.plate;
        setBookingsVisible(true);
        filterFleet();
        $('#bookings .booking-summary:not([hidden]) button')?.focus();
      });
      card.append(bookings);
    }
    return card;
  }));
  if (pauseDetailsDialog.open) renderViewedPauses();
  renderRemovedCars();
  $('#bookings').replaceChildren(...(dashboard.bookings.length
    ? dashboard.bookings.map(renderBookingSummary)
    : [element('p', 'No bookings yet.', 'panel')]));
  if (bookingDetailsDialog.open) {
    renderViewedBooking();
    if (!document.querySelector('dialog[open]:not(#booking-details-dialog)')) $('#close-booking-details').focus();
  }
  if (calendarDialog.open) renderCalendar();
  if (returnCalendar.open) renderReturnCalendar();
  updateNameSuggestions();
  filterFleet();
  if (!reservation.hidden) {
    updateReservationOptions();
    await loadPlates();
  }
}

function updateReservationOptions() {
  const model = fields.model.value;
  const bookedBy = fields.booked_by.value;
  const models = [...new Set(dashboard.vehicles.map(modelName))];
  options(fields.model, 'Select a model', models);
  options(fields.booked_by, 'Select an operator', dashboard.operators);
  if (models.includes(model)) fields.model.value = model;
  if (dashboard.operators.includes(bookedBy)) fields.booked_by.value = bookedBy;
}

function localInput(date) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function nextDayInput(date) {
  const nextDay = new Date(date);
  nextDay.setDate(nextDay.getDate() + 1);
  return localInput(nextDay);
}

function windowData() {
  const pickup = new Date(fields.pickup.value);
  const due = new Date(fields.due.value);
  return pickup < due ? {pickup: pickup.toISOString(), due: due.toISOString()} : null;
}

async function loadPlates() {
  const request = ++availabilityRequest;
  const selected = fields.plate.value;
  const hint = $('#availability');
  const summary = $('#plate-summary');
  summary.hidden = true;
  options(fields.plate, 'Select a plate', []);
  const window = windowData();
  if (!fields.model.value) {
    hint.textContent = 'Choose a car model to see its plates.';
    return;
  }
  const cars = dashboard.vehicles.filter(vehicle => modelName(vehicle) === fields.model.value);
  if (!window) {
    for (const {plate} of cars) {
      const option = new Option(plate + ' · check dates', plate);
      option.disabled = true;
      fields.plate.add(option);
    }
    hint.textContent = 'Set the planned return after pickup to check these plates.';
    return;
  }
  hint.textContent = 'Checking availability…';
  try {
    const availability = await api('availability', window);
    if (!dashboard || request !== availabilityRequest) return;
    for (const {plate} of cars) {
      const info = availability[plate];
      fields.plate.add(plateOption(plate, info));
      if (plate === selected && info.available) fields.plate.value = plate;
    }
    const available = cars.filter(({plate}) => availability[plate].available).map(({plate}) => plate);
    summary.textContent = available.length ? 'Available plates (' + available.length + ' of ' +
      cars.length + '): ' + available.join(', ') : 'No plates available for these times.';
    summary.hidden = false;
    hint.textContent = '';
  } catch (error) {
    if (request === availabilityRequest) hint.textContent = error.message;
  }
}

function openHandover(booking, step) {
  activeHandover = {id: booking.id, step};
  const releasing = step === 'release';
  const action = releasing ? 'Release car' : 'Mark returned';
  const label = releasing ? 'Released by' : 'Returned by';
  $('#handover-title').textContent = action + ' · ' + booking.plate;
  $('#operator-label').textContent = label;
  $('#confirm-handover').textContent = action;
  $('#handover-error').hidden = true;
  options(choice, 'Select an operator', dashboard.operators);
  handover.showModal();
}

async function submit(form, action, onError = error => message(error.message)) {
  const button = form.querySelector('button:not([type="button"])');
  button.disabled = true;
  try {
    await action();
  } catch (error) {
    onError(error);
  } finally {
    button.disabled = false;
  }
}

$('#login-form').addEventListener('submit', event => {
  event.preventDefault();
  const form = event.currentTarget;
  submit(form, async () => {
    await api('login', Object.fromEntries(new FormData(form)));
    form.reset();
    message();
    await refresh();
    await refreshAlerts();
  });
});
$('#logout').addEventListener('click', async () => {
  try {
    await api('logout', {});
    showLogin();
    message();
  } catch (error) {
    message(error.message);
  }
});
$('#new-booking').addEventListener('click', () => {
  if (!reservation.hidden) {
    fields.pickup.focus();
    return;
  }
  message();
  reserve.reset();
  updatePayment();
  const pickup = new Date();
  fields.pickup.value = localInput(pickup);
  fields.due.value = nextDayInput(pickup);
  updateReservationOptions();
  fields.model.value = '';
  fields.booked_by.value = '';
  reservation.hidden = false;
  fields.pickup.focus();
  loadPlates();
});
fields.pickup.addEventListener('change', () => {
  const pickup = new Date(fields.pickup.value);
  if (fields.pickup.value && !windowData()) fields.due.value = nextDayInput(pickup);
  loadPlates();
});
for (const name of ['due', 'model']) fields[name].addEventListener('change', loadPlates);
$('#cancel-reserve').addEventListener('click', () => {
  reservation.hidden = true;
  $('#new-booking').focus();
});
reserve.addEventListener('submit', event => {
  event.preventDefault();
  const window = windowData();
  if (!window) {
    message('Planned return must be after planned pickup.');
    return;
  }
  submit(reserve, async () => {
    const {id} = await api('bookings', {...window, plate: fields.plate.value, booked_by: fields.booked_by.value,
      rental_total: fields.rental_total.value.trim(), dp_received: fields.dp_received.value.trim() || '0'});
    reservation.hidden = true;
    message('Reservation saved.');
    await refresh();
    await refreshAlerts();
    const booking = $('#bookings [data-booking-id="' + id + '"]');
    if (booking?.closest('.booking-summary').hidden) {
      $('#fleet-search').value = '';
      filterFleet();
    }
    setBookingsVisible(true);
    (booking ?? bookingListToggle).focus();
  }, error => {
    message(error.message);
    if (dashboard) loadPlates();
  });
});
$('#cancel-handover').addEventListener('click', () => handover.close());
$('#handover-form').addEventListener('submit', event => {
  event.preventDefault();
  const {id, step} = activeHandover;
  const field = step === 'release' ? 'released_by' : 'returned_by';
  submit(event.currentTarget, async () => {
    $('#handover-error').hidden = true;
    await api('bookings/' + id + '/' + step, {[field]: choice.value});
    handover.close();
    message(step === 'release' ? 'Car released.' : 'Car marked returned.');
    await refresh();
  }, error => {
    const notice = $('#handover-error');
    notice.textContent = error.message;
    notice.hidden = false;
    if (!handover.open) message(error.message);
  });
});
refresh().then(() => refreshAlerts()).catch(error => {
  if (error.message !== 'Sign in with the shared team account.') message(error.message);
});
window.addEventListener('focus', () => {
  if (dashboard && !document.querySelector('dialog[open], .vehicle-menu[open]')) refresh().catch(error => message(error.message));
});

function formError(form, text = '') {
  const notice = form.querySelector('.form-error');
  notice.textContent = text;
  notice.hidden = !text;
}

function setOwners(selected) {
  const select = vehicleForm.elements.owner;
  options(select, 'Select an owner', ['Company-owned', ...dashboard.owners]);
  select.value = selected;
}

function openVehicle(vehicle = {}) {
  vehicleForm.reset();
  formError(vehicleForm);
  $('#vehicle-title').textContent = vehicle.plate ? 'Edit car · ' + vehicle.plate : 'Add car';
  for (const name of ['plate', 'make', 'model', 'year', 'color', 'gps_url']) {
    vehicleForm.elements[name].value = vehicle[name] ?? '';
  }
  vehicleForm.elements.original_plate.value = vehicle.plate ?? '';
  $('#vehicle-added-by').hidden = Boolean(vehicle.plate);
  vehicleForm.elements.added_by.disabled = Boolean(vehicle.plate);
  options(vehicleForm.elements.added_by, 'Select an operator', dashboard.operators);
  setOwners(vehicle.owner ?? 'Company-owned');
  $('#vehicle-dialog').showModal();
}

$('#add-vehicle').addEventListener('click', () => openVehicle());
$('#add-owner').addEventListener('click', () => {
  ownerForm.reset();
  formError(ownerForm);
  $('#owner-dialog').showModal();
});
document.querySelectorAll('[data-close]').forEach(button => {
  button.addEventListener('click', () => button.closest('dialog').close());
});

vehicleForm.addEventListener('submit', event => {
  event.preventDefault();
  formError(vehicleForm);
  submit(vehicleForm, async () => {
    await api('vehicles', Object.fromEntries(new FormData(vehicleForm)));
    $('#vehicle-dialog').close();
    message('Car saved.');
    await refresh();
  }, error => formError(vehicleForm, error.message));
});
ownerForm.addEventListener('submit', event => {
  event.preventDefault();
  formError(ownerForm);
  submit(ownerForm, async () => {
    const {name} = await api('owners', Object.fromEntries(new FormData(ownerForm)));
    await refresh();
    setOwners(name);
    $('#owner-dialog').close();
  }, error => formError(ownerForm, error.message));
});

const operatorCarForm = $('#operator-car-form');
let operatorForCar;

function openOperatorCar(name) {
  operatorForCar = name;
  operatorCarForm.reset();
  options(operatorCarForm.elements.added_by, 'Select an operator', dashboard.operators);
  formError(operatorCarForm);
  $('#operator-car-title').textContent = 'Add car for ' + name;
  $('#operator-car-dialog').showModal();
}

operatorCarForm.addEventListener('submit', event => {
  event.preventDefault();
  actionForm(operatorCarForm, async () => {
    const name = operatorForCar;
    await api('operators/cars', {name, ...formData(operatorCarForm)});
    $('#operator-car-dialog').close();
    await refresh();
    renderTeam(name);
  });
});

function renderTeam(focusName) {
  let focusTarget;
  $('#operator-list').replaceChildren(...dashboard.team.map(({name, active, cars}) => {
    const item = element('li', '');
    const button = element('button', active ? 'Deactivate' : 'Reactivate', 'secondary');
    button.setAttribute('aria-label', button.textContent + ' ' + name);
    button.addEventListener('click', async () => {
      button.disabled = true;
      formError(operatorsForm);
      try {
        await api('operators/status', {name, active: !active});
        await refresh();
        renderTeam(name);
      } catch (error) {
        formError(operatorsForm, error.message);
        button.disabled = false;
      }
    });
    const details = element('div', '', 'operator-details');
    details.append(element('strong', active ? name : name + ' · Inactive'));
    if (cars.length) {
      const list = element('ul', '', 'operator-cars');
      for (const car of cars) {
        const info = [modelName(car), car.plate, car.color, car.in_fleet ? 'Fleet car' : ''].filter(Boolean);
        list.append(element('li', info.join(' · '), 'model'));
      }
      details.append(list);
    }
    const menu = element('details', '', 'operator-options');
    const summary = element('summary', 'Options');
    summary.setAttribute('aria-label', 'Options for ' + name);
    const addCar = element('button', 'Add car', 'secondary');
    addCar.setAttribute('aria-label', 'Add car for ' + name);
    addCar.addEventListener('click', () => openOperatorCar(name));
    const actions = element('div', '', 'operator-actions');
    actions.append(addCar, button);
    menu.append(summary, actions);
    item.append(details, menu);
    if (name === focusName) focusTarget = summary;
    return item;
  }));
  focusTarget?.focus();
}

$('#manage-operators').addEventListener('click', async event => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    await refresh();
    operatorsForm.reset();
    options(operatorsForm.elements.added_by, 'Select an operator', dashboard.operators);
    formError(operatorsForm);
    renderTeam();
    $('#operators-dialog').showModal();
  } catch (error) {
    message(error.message);
  } finally {
    button.disabled = false;
  }
});
operatorsForm.addEventListener('submit', event => {
  event.preventDefault();
  formError(operatorsForm);
  submit(operatorsForm, async () => {
    await api('operators', Object.fromEntries(new FormData(operatorsForm)));
    operatorsForm.reset();
    await refresh();
    renderTeam();
  }, error => formError(operatorsForm, error.message));
});

function plateOption(label, info, value = label) {
  const suffix = info.available ? '' : info.expected_after
    ? ' · unavailable until ' + dateText(info.expected_after)
    : info.reason === 'pause' ? ' · rentals paused, return pending' : ' · out, return pending';
  const option = new Option(label + suffix, value);
  option.disabled = !info.available;
  return option;
}

function updatePayment() {
  const total = fields.rental_total.value.trim();
  const received = fields.dp_received.value.trim();
  const valid = value => /^[0-9]{1,7}(\.[0-9]{1,2})?$/.test(value);
  if ((total && !valid(total)) || (received && !valid(received))) {
    $('#payment-summary').textContent = 'Enter amounts with up to two decimal places.';
    return;
  }
  const totalCents = total === '' ? null : Math.round(Number(total) * 100);
  const receivedCents = Math.round(Number(received) * 100);
  const required = totalCents == null ? dashboard.sample_dp : Math.min(totalCents, dashboard.sample_dp);
  let summary = 'Required sample down payment ' + moneyText(required) + '.';
  if (totalCents != null) {
    summary += receivedCents <= totalCents ? ' Remaining balance ' + moneyText(totalCents - receivedCents) + '.'
      : ' Amount received exceeds the rental total.';
  }
  $('#payment-summary').textContent = summary;
}

fields.rental_total.addEventListener('input', updatePayment);
fields.dp_received.addEventListener('input', updatePayment);

const pauseForm = $('#pause-form');
const resumeForm = $('#resume-form');
const resolveForm = $('#resolve-form');
const historyForm = $('#history-filters');
let pauseVehicle;
let pauseReview;
let resumePauseId;
let cancellingScheduledPause;
let resolutionBooking;
let resolutionRequest = 0;

function actionForm(form, action) {
  formError(form);
  return submit(form, action, error => {
    formError(form, error.message);
    if (!form.closest('dialog').open) message(error.message);
  });
}

function formData(form) {
  return Object.fromEntries(new FormData(form));
}

function bookingDescription(booking) {
  return '#' + (booking.booking_id ?? booking.id) + ' · ' + dateText(booking.pickup) +
    ' to ' + dateText(booking.due) + ' · Booked by ' + booking.booked_by;
}

function clearPauseReview() {
  pauseReview = undefined;
  $('#pause-preview').hidden = true;
  $('#confirm-pause').hidden = true;
}

function openPause(vehicle) {
  pauseVehicle = vehicle;
  pauseForm.reset();
  formError(pauseForm);
  clearPauseReview();
  const fields = pauseForm.elements;
  if (vehicle.owner === 'Company-owned') fields.reason.value = 'Taken by Operator';
  fields.taken_by.value = fields.reason.value === 'Taken by Owner' ? vehicle.owner : '';
  fields.pickup.value = localInput(new Date());
  options(fields.entered_by, 'Select an operator', dashboard.operators);
  $('#pause-title').textContent = 'Pause rentals · ' + vehicle.plate;
  $('#pause-dialog').showModal();
}

pauseForm.addEventListener('input', clearPauseReview);
pauseForm.elements.reason.addEventListener('change', () => {
  pauseForm.elements.taken_by.value = pauseForm.elements.reason.value === 'Taken by Owner'
    && pauseVehicle.owner !== 'Company-owned' ? pauseVehicle.owner : '';
});

pauseForm.addEventListener('submit', event => {
  event.preventDefault();
  clearPauseReview();
  const input = formData(pauseForm);
  const payload = {...input, plate: pauseVehicle.plate,
    pickup: new Date(input.pickup).toISOString(), due: input.due ? new Date(input.due).toISOString() : null};
  actionForm(pauseForm, async () => {
    const review = await api('pauses/preview', payload);
    if (JSON.stringify(input) !== JSON.stringify(formData(pauseForm))) return;
    pauseReview = {...payload, reviewed: review.reviewed};
    const preview = $('#pause-preview');
    preview.replaceChildren(element('p', review.affected.length
      ? 'Affected bookings. Confirm to flag these bookings and alert the fleet.'
      : 'No bookings are affected.'));
    if (review.affected.length) {
      const list = document.createElement('ul');
      for (const booking of review.affected) {
        list.append(element('li', bookingDescription(booking) + (booking.released_at ? ' · Already out' : '')));
      }
      preview.append(list);
    }
    preview.hidden = false;
    $('#confirm-pause').hidden = false;
  });
});

$('#confirm-pause').addEventListener('click', async event => {
  if (!pauseReview) return;
  const button = event.currentTarget;
  button.disabled = true;
  await actionForm(pauseForm, async () => {
    await api('pauses', pauseReview);
    $('#pause-dialog').close();
    message('Rental pause saved.');
    await refresh();
    await refreshAlerts();
  });
  clearPauseReview();
  button.disabled = false;
});

function openResume(pause) {
  resumePauseId = pause.id;
  cancellingScheduledPause = pause.pickup * 1000 > Date.now();
  formError(resumeForm);
  options(resumeForm.elements.returned_by, 'Select an operator', dashboard.operators);
  $('#resume-context').textContent = pause.plate + ' · ' + pause.taken_by;
  $('#resume-title').textContent = cancellingScheduledPause ? 'Cancel scheduled pause' : 'Return and resume rentals';
  $('#resume-operator-label').textContent = cancellingScheduledPause ? 'Cancelled by' : 'Returned by';
  $('#confirm-resume').textContent = cancellingScheduledPause ? 'Cancel pause and resume rentals' : 'Record return and resume';
  $('#resume-dialog').showModal();
}

resumeForm.addEventListener('submit', event => {
  event.preventDefault();
  actionForm(resumeForm, async () => {
    const name = resumeForm.elements.returned_by.value;
    await api('pauses/' + resumePauseId + '/resume', cancellingScheduledPause
      ? {cancel_scheduled: true, cancelled_by: name} : {returned_by: name});
    $('#resume-dialog').close();
    message(cancellingScheduledPause ? 'Scheduled pause cancelled.' : 'Return recorded and rentals resumed.');
    await refresh();
    await refreshAlerts();
  });
});

async function loadResolutionPlates() {
  const request = ++resolutionRequest;
  const fields = resolveForm.elements;
  const selected = fields.plate.value || resolutionBooking.plate;
  options(fields.plate, 'Checking available plates…', []);
  const start = new Date(fields.pickup.value);
  const end = new Date(fields.due.value);
  if (!(start < end)) {
    options(fields.plate, 'Enter valid dates first', []);
    return;
  }
  try {
    const result = await api('availability', {pickup: start.toISOString(), due: end.toISOString(),
      exclude: resolutionBooking.id});
    if (request !== resolutionRequest || !dashboard) return;
    options(fields.plate, 'Select an available plate', []);
    for (const vehicle of dashboard.vehicles) {
      const plate = vehicle.plate;
      fields.plate.add(plateOption(plate + ' · ' + modelName(vehicle), result[plate], plate));
      if (plate === selected && result[plate].available) fields.plate.value = plate;
    }
  } catch (error) {
    if (request === resolutionRequest) formError(resolveForm, error.message);
  }
}

function openResolution(booking) {
  resolutionBooking = booking;
  formError(resolveForm);
  $('#resolve-context').textContent = 'Booking #' + booking.id + ' · ' + booking.plate;
  const fields = resolveForm.elements;
  fields.pickup.value = localInput(new Date(booking.pickup * 1000));
  fields.due.value = localInput(new Date(booking.due * 1000));
  options(fields.changed_by, 'Select an operator', dashboard.operators);
  options(fields.plate, 'Select a replacement plate', []);
  $('#resolve-dialog').showModal();
  loadResolutionPlates();
}

for (const name of ['pickup', 'due']) resolveForm.elements[name].addEventListener('change', loadResolutionPlates);
resolveForm.addEventListener('submit', event => {
  event.preventDefault();
  const input = formData(resolveForm);
  actionForm(resolveForm, async () => {
    await api('bookings/' + resolutionBooking.id + '/resolve', {...input,
      pickup: new Date(input.pickup).toISOString(), due: new Date(input.due).toISOString()});
    $('#resolve-dialog').close();
    message('Booking conflict resolved.');
    await refresh();
    await refreshAlerts();
  });
});

async function refreshAlerts(render = false) {
  if (!dashboard) return;
  const alerts = await api('alerts');
  if (!dashboard) return;
  const unread = alerts.filter(alert => !alert.read_at).length;
  setUnreadCount(unread);
  if (render) {
    $('#alert-list').replaceChildren(...(alerts.length
      ? alerts.map(renderAlert) : [element('p', 'No booking conflict alerts.')]));
  }
}

function setUnreadCount(unread) {
  const badge = $('#alerts-count');
  badge.textContent = unread;
  badge.hidden = unread === 0;
  $('#show-alerts').setAttribute('aria-label', unread ? 'Alerts, ' + unread + ' unread' : 'Alerts');
}

function renderAlert(alert) {
  const card = element('article', '', 'panel');
  card.append(element('h3', alert.plate + ' · ' + alert.model));
  reportDetails(card, [
    ['Taken by', alert.taken_by],
    ['Planned pickup', dateText(alert.pickup)],
    ['Alert created', dateText(alert.entered_at)],
    ['On this browser', alert.read_at ? 'Read' : 'Unread'],
  ]);
  const list = document.createElement('ul');
  for (const booking of alert.bookings) {
    list.append(element('li', bookingDescription(booking) +
      (booking.resolved_at ? ' · Closed' : ' · Needs Attention')));
  }
  card.append(list);
  if (!alert.read_at) {
    const button = element('button', 'Mark read', 'secondary');
    button.addEventListener('click', async () => {
      button.disabled = true;
      try {
        await api('alerts/read', {id: alert.id});
        await refreshAlerts(true);
      } catch (error) {
        message(error.message);
        button.disabled = false;
      }
    });
    card.append(button);
  }
  return card;
}

$('#show-alerts').addEventListener('click', async () => {
  try {
    await refreshAlerts(true);
    $('#alerts-dialog').showModal();
  } catch (error) {
    message(error.message);
  }
});

setInterval(() => {
  if ($('#sales-dialog').open) refreshSales();
  refreshAlerts($('#alerts-dialog').open).catch(error => message(error.message));
  if (dashboard && !document.querySelector('dialog[open], .vehicle-menu[open]') && reservation.hidden) {
    refresh().catch(error => message(error.message));
  }
}, 30000);

function pauseRecord(pause) {
  const card = element('article', '', 'panel');
  card.append(element('h3', pause.plate + ' · ' + pause.reason));
  reportDetails(card, [
    ['Vehicle', pause.model],
    ['Owner at pickup', pause.owner],
    ['Taken by', pause.taken_by],
    ['Recorded by', pause.entered_by + ' · ' + dateText(pause.entered_at)],
    ['Planned pickup', dateText(pause.pickup)],
    ['Expected return', dateText(pause.due)],
    pause.cancelled_by
      ? ['Cancelled by', pause.cancelled_by + ' · ' + dateText(pause.resumed_at)]
      : ['Returned by', pause.returned_at ? pause.returned_by + ' · ' + dateText(pause.returned_at) : 'Pending'],
    ['Rentals resumed', pause.resumed_at ? dateText(pause.resumed_at) : 'Pending'],
  ]);
  return card;
}

function renderHistory() {
  const {month, plate, operator} = formData(historyForm);
  const [year, number] = month.split('-').map(Number);
  const start = new Date(year, number - 1, 1).getTime() / 1000;
  const end = new Date(year, number, 1).getTime() / 1000;
  const includes = value => value != null && start <= value && value < end;
  const overlaps = (from, to) => from < end && to > start;
  const matches = (record, names) => (!plate || record.plate === plate) && (!operator || names.includes(operator));
  const records = [];
  for (const booking of dashboard.bookings) {
    if (matches(booking, [booking.booked_by, booking.released_by, booking.returned_by, booking.cancelled_by]) &&
        (overlaps(booking.pickup, booking.due) ||
         [booking.booked_at, booking.released_at, booking.returned_at, booking.cancelled_at].some(includes))) {
      records.push({date: booking.pickup, card: renderBooking(booking, true)});
    }
  }
  for (const pause of dashboard.pauses) {
    const through = pause.resumed_at ?? Math.max(pause.due ?? 0, dashboard.now);
    if (matches(pause, [pause.entered_by, pause.returned_by, pause.cancelled_by]) &&
        (overlaps(pause.pickup, through) || [pause.entered_at, pause.pickup, pause.resumed_at].some(includes))) {
      records.push({date: pause.pickup, card: pauseRecord(pause)});
    }
  }
  for (const change of dashboard.resolutions) {
    if ((!plate || [change.old_plate, change.new_plate].includes(plate)) &&
        (!operator || change.changed_by === operator) && includes(change.changed_at)) {
      const card = element('article', '', 'panel');
      card.append(element('h3', 'Booking #' + change.booking_id + ' · Conflict resolved'));
      reportDetails(card, [
        ['Previous booking', change.old_plate + ' · ' + dateText(change.old_pickup) + ' to ' + dateText(change.old_due)],
        ['Updated booking', change.new_plate + ' · ' + dateText(change.new_pickup) + ' to ' + dateText(change.new_due)],
        ['Resolved by', change.changed_by + ' · ' + dateText(change.changed_at)],
      ]);
      records.push({date: change.changed_at, card});
    }
  }
  records.sort((left, right) => right.date - left.date);
  $('#history-list').replaceChildren(...(records.length
    ? records.map(record => record.card) : [element('p', 'No records for these filters.')]));
}

function openHistory(plate = '') {
  historyForm.elements.month.value = localInput(new Date()).slice(0, 7);
  const historicalPlates = dashboard.resolutions.flatMap(change => [change.old_plate, change.new_plate]);
  options(historyForm.elements.plate, 'All plates',
    [...new Set([...dashboard.vehicles, ...dashboard.removed_vehicles].map(vehicle => vehicle.plate)
      .concat(historicalPlates))].sort());
  options(historyForm.elements.operator, 'All operators', dashboard.team.map(person => person.name));
  historyForm.elements.plate.value = plate;
  renderHistory();
  $('#history-dialog').showModal();
}

$('#show-history').addEventListener('click', () => openHistory());

function salesTotals(bookings) {
  const totals = {reserved: 0, out: 0, returned: 0, cancelled: 0, missingPrice: 0,
    rentalValue: 0, deposits: 0, remaining: 0};
  for (const booking of bookings) {
    if (booking.cancelled_at) {
      totals.cancelled++;
      continue;
    }
    if (booking.returned_at) totals.returned++;
    else if (booking.released_at) totals.out++;
    else totals.reserved++;
    const paid = booking.dp_received ?? 0;
    totals.deposits += paid;
    if (booking.rental_total == null) {
      totals.missingPrice++;
      continue;
    }
    totals.rentalValue += booking.rental_total;
    totals.remaining += Math.max(0, booking.rental_total - paid);
  }
  return totals;
}

const salesChangeFormat = new Intl.NumberFormat(undefined, {
  style: 'percent', signDisplay: 'exceptZero', maximumFractionDigits: 1,
});

function salesPercentChange(current, baseline) {
  if (baseline === 0) return current === 0 ? 'No change (both zero)' : 'Up from zero';
  return salesChangeFormat.format((current - baseline) / baseline);
}

function salesDateRange(now, preset, from, to) {
  if (preset === 'all') return {start: -Infinity, end: Infinity};
  const today = new Date(now * 1000);
  today.setHours(0, 0, 0, 0);
  let start = new Date(today);
  let end = new Date(today);
  if (preset === 'custom') {
    start = new Date(from + 'T00:00:00');
    end = new Date(to + 'T00:00:00');
    if (!(start <= end)) return null;
  } else if (preset === 'month' || preset === 'previous-month') {
    start.setDate(1);
    if (preset === 'previous-month') {
      start.setMonth(start.getMonth() - 1);
      end.setDate(0);
    }
  } else {
    start.setDate(start.getDate() - Number(preset) + 1);
  }
  end.setDate(end.getDate() + 1);
  return {start: start.getTime() / 1000, end: end.getTime() / 1000};
}

function salesTrend(bookings, range, now, comparisonDays = 0) {
  if (!Number.isFinite(range.start) && !bookings.length) return [];
  const earliest = bookings.reduce((earliest, booking) => Math.min(earliest, booking.booked_at), now);
  const start = new Date((Number.isFinite(range.start) ? range.start : earliest) * 1000);
  start.setHours(0, 0, 0, 0);
  const end = new Date((Number.isFinite(range.end) ? range.end : now) * 1000);
  if (!Number.isFinite(range.end)) end.setHours(24, 0, 0, 0);
  const days = Math.max((end - start) / 86400000, comparisonDays);
  const months = days > 3650 ? 12 : days > 182 ? 1 : 0;
  const stepDays = days > 42 ? 7 : 1;
  const ordered = [...bookings].sort((a, b) => a.booked_at - b.booked_at);
  const buckets = [];
  let index = 0;
  for (let from = start; from < end;) {
    const to = new Date(from);
    if (months) to.setMonth(to.getMonth() + months, 1);
    else to.setDate(to.getDate() + stepDays);
    const limit = Math.min(to.getTime(), end.getTime());
    const bucket = {from, to: new Date(limit - 1), bookings: 0, value: 0};
    while (index < ordered.length && ordered[index].booked_at * 1000 < limit) {
      const booking = ordered[index++];
      bucket.bookings++;
      if (!booking.cancelled_at) bucket.value += booking.rental_total ?? 0;
    }
    buckets.push(bucket);
    from = to;
  }
  return buckets;
}

const salesDayLabel = new Intl.DateTimeFormat(undefined, {month: 'short', day: 'numeric'});
const salesPeriodLabel = new Intl.DateTimeFormat(undefined, {dateStyle: 'medium'});
function formatSalesPeriod(start, end) {
  if (typeof salesPeriodLabel.formatRange === 'function') return salesPeriodLabel.formatRange(start, end);
  const first = salesPeriodLabel.format(start);
  const last = salesPeriodLabel.format(end);
  return first === last ? first : first + ' – ' + last;
}
let salesBuckets = [];
let comparisonBuckets = [];
let salesPeriodNames = [];
const salesPointCount = () => Math.max(salesBuckets.length, comparisonBuckets.length);
let salesPlot;
let salesPoint = -1;
const salesCanvas = $('#sales-chart');

function drawSalesCharts() {
  const count = salesPointCount();
  if (!count || !$('#sales-dialog').open) return;
  const canvas = salesCanvas;
  const width = canvas.clientWidth;
  if (!width) return;
  const height = 190;
  const scale = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext('2d');
  const series = [
    {field: 'bookings', color: '#255bb5', format: String, max: 1, dash: []},
    {field: 'value', color: '#187450', format: moneyText, max: 100, dash: [6, 4]},
  ];
  ctx.scale(scale, scale);
  ctx.font = '11px system-ui';
  for (const line of series) {
    line.max = [...salesBuckets, ...comparisonBuckets].reduce((max, bucket) => Math.max(max, bucket[line.field]), line.max);
  }
  const left = Math.ceil(ctx.measureText(series[0].format(series[0].max)).width) + 10;
  const right = width - Math.ceil(ctx.measureText(series[1].format(series[1].max)).width) - 10;
  salesPlot = {left, right};
  const x = index => left + (right - left) * (count === 1 ? .5 : index / (count - 1));
  const top = 20;
  const bottom = 160;

  ctx.strokeStyle = '#d6e5e0';
  for (const y of [top, (top + bottom) / 2, bottom]) {
    ctx.beginPath();
    ctx.moveTo(left, y);
    ctx.lineTo(right, y);
    ctx.stroke();
  }
  ctx.fillStyle = '#455967';
  ctx.textAlign = 'left';
  ctx.fillText(comparisonBuckets.length ? 'Period 1' : salesDayLabel.format(salesBuckets[0].from), left, 183);
  if (count > 1) {
    ctx.textAlign = 'right';
    ctx.fillText(comparisonBuckets.length ? 'Period ' + count : salesDayLabel.format(salesBuckets.at(-1).to), right, 183);
  }

  for (const [index, line] of series.entries()) {
    ctx.strokeStyle = ctx.fillStyle = line.color;
    ctx.textAlign = index === 0 ? 'right' : 'left';
    const axis = index === 0 ? left - 6 : right + 6;
    ctx.fillText(line.format(line.max), axis, top + 4);
    ctx.fillText(line.format(0), axis, bottom + 4);
    const y = value => bottom - (bottom - top) * value / line.max;
    ctx.lineWidth = 2;
    for (const [period, buckets] of [comparisonBuckets, salesBuckets].entries()) {
      ctx.globalAlpha = period === 0 ? .48 : 1;
      ctx.setLineDash(period === 0 ? [2, 4] : line.dash);
      ctx.beginPath();
      buckets.forEach((bucket, point) => {
        if (point === 0) ctx.moveTo(x(point), y(bucket[line.field]));
        else ctx.lineTo(x(point), y(bucket[line.field]));
      });
      ctx.stroke();
      if (buckets.length === 1) {
        ctx.beginPath();
        ctx.arc(x(0), y(buckets[0][line.field]), 3, 0, 2 * Math.PI);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
    ctx.setLineDash([]);
    if (salesBuckets.length <= 28) {
      salesBuckets.forEach((bucket, point) => {
        ctx.beginPath();
        ctx.arc(x(point), y(bucket[line.field]), 3, 0, 2 * Math.PI);
        ctx.fill();
      });
    }
  }
  if (salesPoint >= 0) selectSalesPoint(salesPoint);
}

function salesPointAt(position, {left, right}, count) {
  if (count <= 1 || right <= left) return 0;
  return Math.max(0, Math.min(count - 1, Math.round((position - left) / (right - left) * (count - 1))));
}

function selectSalesPoint(index) {
  const tooltip = $('#sales-chart-tooltip');
  const marker = $('#sales-chart-marker');
  const buckets = [salesBuckets[index], comparisonBuckets[index]];
  const hasPoint = buckets.some(Boolean);
  salesPoint = hasPoint ? index : -1;
  tooltip.hidden = marker.hidden = !hasPoint;
  if (!hasPoint || !salesPlot) return;
  const {left, right} = salesPlot;
  const count = salesPointCount();
  const x = left + (right - left) * (count === 1 ? .5 : index / (count - 1));
  tooltip.replaceChildren();
  buckets.forEach((bucket, period) => {
    if (!bucket) return;
    const label = salesPeriodNames[period];
    tooltip.append(element('strong', (label ? label + ' · ' : '') +
      formatSalesPeriod(bucket.from, bucket.to)),
    element('p', 'Bookings · ' + bucket.bookings),
    element('p', 'Recorded rental value · ' + moneyText(bucket.value)));
  });
  marker.style.left = x + 'px';
  const tooltipX = x + 10 + tooltip.offsetWidth <= salesCanvas.clientWidth ? x + 10 : x - tooltip.offsetWidth - 10;
  tooltip.style.left = Math.max(0, tooltipX) + 'px';
}

function inspectSalesPointer(event) {
  if (!salesPlot || !salesPointCount()) return;
  selectSalesPoint(salesPointAt(event.clientX - salesCanvas.getBoundingClientRect().left, salesPlot, salesPointCount()));
}

salesCanvas.addEventListener('pointermove', event => {
  if (event.pointerType !== 'touch') inspectSalesPointer(event);
});
salesCanvas.addEventListener('click', inspectSalesPointer);
salesCanvas.addEventListener('pointerleave', event => {
  if (event.pointerType !== 'touch') selectSalesPoint(-1);
});
salesCanvas.addEventListener('blur', () => selectSalesPoint(-1));
salesCanvas.addEventListener('keydown', event => {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  const step = event.key === 'ArrowLeft' ? -1 : 1;
  selectSalesPoint(Math.max(0, Math.min(salesPointCount() - 1, salesPoint + step)));
});

function renderSalesTrend(bookings, range, now, comparison) {
  const selectedDate = salesBuckets[salesPoint]?.from.getTime();
  const span = comparison ? Math.max(range.end - range.start, comparison.range.end - comparison.range.start) / 86400 : 0;
  salesBuckets = salesTrend(bookings, range, now, span);
  comparisonBuckets = comparison ? salesTrend(comparison.bookings, comparison.range, now, span) : [];
  salesPeriodNames = comparison?.names ?? [];
  salesPoint = salesBuckets.findIndex(bucket => bucket.from.getTime() === selectedDate);
  if (salesPoint === -1) selectSalesPoint(-1);
  $('#sales-trends').hidden = !comparison && !bookings.length;
  $('#sales-compare-legend').hidden = !comparison;
  const table = $('#sales-trend-data');
  table.replaceChildren();
  if (!comparison && !bookings.length) return;
  [salesBuckets, comparisonBuckets].forEach((buckets, period) => {
    for (const bucket of buckets) {
      const row = document.createElement('tr');
      const name = salesPeriodNames[period];
      row.append(element('td', (name ? name + ' · ' : '') + formatSalesPeriod(bucket.from, bucket.to)),
        element('td', bucket.bookings), element('td', moneyText(bucket.value)));
      table.append(row);
    }
  });
  drawSalesCharts();
}

window.addEventListener('resize', drawSalesCharts);

async function refreshSales() {
  const dialog = $('#sales-dialog');
  const updated = $('#sales-updated');
  try {
    const {bookings, now} = await api('dashboard');
    if (!dialog.open) return;
    const stats = $('#sales-stats');
    stats.replaceChildren();
    const summary = $('#sales-comparison-summary');
    summary.replaceChildren();
    summary.hidden = true;
    const mode = $('#sales-compare').value;
    const range = salesDateRange(now, mode === 'off' ? $('#sales-range').value : mode,
      $('#sales-start').value, $('#sales-end').value);
    const previous = mode === 'off' ? null : salesDateRange(now, mode === 'month' ? 'previous-month' : 'custom',
      $('#sales-compare-start').value, $('#sales-compare-end').value);
    if (!range || (mode !== 'off' && !previous)) {
      $('#sales-trends').hidden = true;
      updated.textContent = 'Choose a start and end date. The end date must be on or after the start.';
      return;
    }
    const matching = bookings.filter(booking => booking.booked_at >= range.start && booking.booked_at < range.end);
    const total = salesTotals(matching);
    let comparison;
    if (previous) {
      const previousBookings = bookings.filter(booking => booking.booked_at >= previous.start && booking.booked_at < previous.end);
      const previousTotal = salesTotals(previousBookings);
      const names = mode === 'month' ? ['This month to date', 'Last month'] : ['First range', 'Comparison range'];
      comparison = {bookings: previousBookings, range: previous, names};
      const periodLabel = span => formatSalesPeriod(new Date(span.start * 1000), new Date(span.end * 1000 - 1));
      for (const [index, result] of [[range, matching.length, total.rentalValue],
        [previous, previousBookings.length, previousTotal.rentalValue]].entries()) {
        const [span, count, value] = result;
        const panel = element('div', '', 'panel');
        panel.append(element('h3', names[index]), element('p', periodLabel(span), 'model'));
        const rows = [['Bookings', count], ['Recorded rental value', moneyText(value)]];
        if (index === 0) {
          rows.push(
            ['Bookings change', salesPercentChange(count, previousBookings.length)],
            ['Rental value change', salesPercentChange(value, previousTotal.rentalValue)],
          );
        }
        reportDetails(panel, rows);
        summary.append(panel);
      }
      summary.hidden = false;
    }
    renderSalesTrend(matching, range, now, comparison);
    reportDetails(stats, [
      ['Total bookings', matching.length],
      ['Reserved', total.reserved],
      ['Cars out', total.out],
      ['Completed rentals', total.returned],
      ['Cancelled', total.cancelled],
      ['Recorded rental value', moneyText(total.rentalValue)],
      ['Down payments recorded', moneyText(total.deposits)],
      ['Balance after recorded down payments', moneyText(total.remaining)],
      ['Bookings without a rental price', total.missingPrice],
    ]);
    updated.textContent = 'By booking creation date · Updated ' + dateText(now);
  } catch (error) {
    if (dialog.open) updated.textContent = 'Could not update figures. ' + error.message;
  }
}

function changeSalesRange() {
  const mode = $('#sales-compare').value;
  $('#sales-range-label').hidden = mode !== 'off';
  $('#sales-custom').hidden = mode !== 'custom' && !(mode === 'off' && $('#sales-range').value === 'custom');
  $('#sales-compare-custom').hidden = mode !== 'custom';
  selectSalesPoint(-1);
  refreshSales();
}
for (const field of ['#sales-range', '#sales-compare', '#sales-start', '#sales-end', '#sales-compare-start', '#sales-compare-end']) {
  $(field).addEventListener('change', changeSalesRange);
}

$('#show-sales').addEventListener('click', () => {
  selectSalesPoint(-1);
  $('#sales-stats').replaceChildren();
  $('#sales-trends').hidden = true;
  $('#sales-comparison-summary').hidden = true;
  $('#sales-updated').textContent = 'Loading sales figures…';
  $('#sales-dialog').showModal();
  refreshSales();
});
historyForm.addEventListener('change', renderHistory);
historyForm.addEventListener('submit', event => event.preventDefault());

const cancelForm = $('#cancel-form');
let cancellationBookingId;

function updateCancellation() {
  const answer = cancelForm.elements.fee_paid.value;
  $('#unpaid-cancellation').hidden = answer !== 'no';
  cancelForm.querySelector('button[type="submit"]').disabled = answer !== 'yes';
}

function openCancellation(booking) {
  cancellationBookingId = booking.id;
  cancelForm.reset();
  formError(cancelForm);
  updateCancellation();
  options(cancelForm.elements.cancelled_by, 'Select an operator', dashboard.operators);
  $('#cancel-context').textContent = 'Booking #' + booking.id + ' · ' + booking.plate +
    ' · ' + modelName(booking);
  $('#cancel-dialog').showModal();
}

cancelForm.elements.fee_paid.addEventListener('change', updateCancellation);
cancelForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (cancelForm.elements.fee_paid.value !== 'yes') return;
  await actionForm(cancelForm, async () => {
    await api('bookings/' + cancellationBookingId + '/cancel', {
      cancellation_fee_paid: true,
      cancelled_by: cancelForm.elements.cancelled_by.value,
    });
    $('#cancel-dialog').close();
    message('Reservation cancelled.');
    await refresh();
    await refreshAlerts();
  });
  updateCancellation();
});

const removeCarForm = $('#remove-car-form');
let removalPlate;
let restoringCar;

function openRemoveCar(vehicle, restoring = false) {
  removalPlate = vehicle.plate;
  restoringCar = restoring;
  formError(removeCarForm);
  options(removeCarForm.elements.recorded_by, 'Select an operator', dashboard.operators);
  $('#remove-car-title').textContent = restoring ? 'Restore car' : 'Remove car';
  $('#fleet-change-operator').textContent = restoring ? 'Restored by' : 'Removed by';
  $('#fleet-change-description').textContent = restoring
    ? 'The car will return to the active fleet and booking choices.'
    : 'The car will leave the active fleet and booking choices. Existing records stay in history.';
  const confirm = $('#confirm-fleet-change');
  confirm.textContent = restoring ? 'Restore car' : 'Remove car';
  confirm.classList.toggle('danger', !restoring);
  $('#remove-car-context').textContent = vehicle.plate + ' · ' + modelName(vehicle);
  $('#remove-car-dialog').showModal();
}

removeCarForm.addEventListener('submit', event => {
  event.preventDefault();
  actionForm(removeCarForm, async () => {
    const name = removeCarForm.elements.recorded_by.value;
    await api(restoringCar ? 'vehicles/restore' : 'vehicles/remove', {
      plate: removalPlate, [restoringCar ? 'restored_by' : 'removed_by']: name,
    });
    $('#remove-car-dialog').close();
    message(restoringCar ? 'Car restored to the active fleet.' : 'Car removed from the active fleet.');
    await refresh();
  });
});

function openVehicleActivity(vehicle) {
  $('#vehicle-activity-title').textContent = 'Vehicle activity · ' + vehicle.plate;
  const activity = dashboard.vehicle_activity.filter(entry => entry.plate === vehicle.plate);
  const list = element('ul', '', 'activity-list');
  if (!activity.some(entry => entry.action === 'Added')) {
    list.append(element('li', 'Added by · No record'));
  }
  for (const entry of activity) {
    list.append(element('li', entry.action + ' by ' + (entry.operator_name ?? 'Unknown') +
      ' · ' + dateText(entry.happened_at)));
  }
  $('#vehicle-activity').replaceChildren(list);
  $('#vehicle-activity-dialog').showModal();
}

$('#show-removed-cars').addEventListener('click', () => $('#removed-cars-dialog').showModal());

function renderRemovedCars() {
  const empty = dashboard.removed_vehicles.length === 0;
  $('#removed-cars-empty').hidden = !empty;
  $('#removed-fleet').hidden = empty;
  $('#removed-fleet').replaceChildren(...dashboard.removed_vehicles.map(vehicle => {
    const card = element('li', '', 'panel fleet-car');
    const restore = element('button', 'Restore car', 'secondary');
    restore.setAttribute('aria-label', 'Restore car ' + vehicle.plate);
    restore.addEventListener('click', () => openRemoveCar(vehicle, true));
    const history = element('button', 'Vehicle activity', 'secondary');
    history.addEventListener('click', () => openVehicleActivity(vehicle));
    card.append(element('h2', vehicle.plate), element('p', modelName(vehicle), 'model'),
      element('p', 'Removed by ' + vehicle.removed_by + ' · ' + dateText(vehicle.removed_at), 'model'),
      restore, history);
    return card;
  }));
}
