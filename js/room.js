// ============================================================
//  room.js  —  Room Status Screen (one room on one date)
//  URL: room.html?room=101&date=YYYY-MM-DD
// ============================================================

const qs = new URLSearchParams(location.search);
let selectedDate = isValidDateStr(qs.get('date')) ? qs.get('date') : localDateStr();
let selectedRoomNumber = qs.get('room');
let allRooms = [];
let loadToken = 0;

const pickRoom = document.getElementById('pick-room');
const pickDate = document.getElementById('pick-date');
const body     = document.getElementById('room-body');

async function init() {
  const session = await requireSession();
  if (!session) return;
  initShell('room');

  allRooms = await getAllRooms();
  if (allRooms.length === 0) {
    body.innerHTML = '<p class="state-message">No rooms found. Add the rooms in Supabase.</p>';
    return;
  }
  if (!allRooms.some(r => String(r.room_number) === String(selectedRoomNumber))) {
    selectedRoomNumber = String(allRooms[0].room_number);
  }
  allRooms.forEach(r => {
    const o = document.createElement('option');
    o.value = r.room_number;
    o.textContent = `Room ${r.room_number}`;
    pickRoom.appendChild(o);
  });
  pickRoom.value = selectedRoomNumber;
  pickDate.value = selectedDate;
  await load();
}

pickRoom.addEventListener('change', () => { selectedRoomNumber = pickRoom.value; load(); });
pickDate.addEventListener('change', () => {
  if (!isValidDateStr(pickDate.value)) return;
  selectedDate = pickDate.value;
  load();
});

function currentRoom() {
  return allRooms.find(r => String(r.room_number) === String(selectedRoomNumber));
}

// First day on/after `from` that no booking holds
function nextFreeDate(roomBookings, from) {
  let day = from;
  for (let guard = 0; guard < 400; guard++) {
    const b = roomBookings.find(x => bookingHoldsDate(x, day));
    if (!b) return day;
    day = b.check_out;
  }
  return null;
}

async function load() {
  const token = ++loadToken;
  history.replaceState(null, '', `room.html?room=${encodeURIComponent(selectedRoomNumber)}&date=${selectedDate}`);
  document.getElementById('back-day').href = `day.html?date=${selectedDate}`;

  const room = currentRoom();
  body.innerHTML = '<p class="state-message">Loading…</p>';

  // Bookings from 30 days before (to show recent history) to a year ahead
  const [roomBookings, openProblems] = await Promise.all([
    getBookingsBetween(addDays(selectedDate, -30), addDays(selectedDate, 366), room.id),
    getMaintenanceReports({ status: 'open', roomId: room.id }),
  ]);
  if (token !== loadToken) return;
  if (roomBookings === null) {
    body.innerHTML = '<p class="error-banner">Could not load this room. Check your connection and refresh.</p>';
    return;
  }

  // A guest leaving today still holds the room until 11:00 AM
  const dueOut  = roomBookings.find(b => departingToday(b, selectedDate)) || null;
  const booking = dueOut || roomBookings.find(b => bookingHoldsDate(b, selectedDate)) || null;
  const status  = roomStatusOn(room, booking, selectedDate);
  const st      = ROOM_STATUS[status];

  body.innerHTML = `
    <div class="date-banner">${escapeHtml(longDate(selectedDate))}</div>
    <div class="room-cards">
      <section class="rcard rcard-features">
        <h2>Room ${escapeHtml(room.room_number)}</h2>
        <ul>
          <li>${escapeHtml(room.room_type)}</li>
          <li>${room.accessible ? 'Handicap accessible' : 'Not handicap accessible'}</li>
          <li>${room.smoking ? 'Smoking' : 'Non-smoking'}</li>
          <li>Up to ${escapeHtml(room.max_guests)} guests</li>
          <li>${money(room.base_price)} / night, tax included</li>
          <li>${room.needs_cleaning ? '<strong>Needs cleaning</strong>' : 'Clean'}</li>
        </ul>
        ${room.notes ? `<p class="small muted">${escapeHtml(room.notes)}</p>` : ''}
      </section>
      <section class="rcard rcard-status ${st.cls}" id="status-card"></section>
    </div>
    <section class="rcard rcard-details ${st.cls}" id="details-card"></section>
    <div class="room-actions" id="room-actions"></div>
    <section class="upcoming room-problems" id="room-problems"></section>
    <section class="upcoming">
      <h3>Current &amp; upcoming stays</h3>
      <div id="upcoming-list"></div>
    </section>
    <section class="upcoming history">
      <div class="history-head">
        <h3>Room ${escapeHtml(room.room_number)} history</h3>
        <div class="history-tools">
          <select id="hist-year" aria-label="Year"></select>
          <label class="small"><input type="checkbox" id="hist-cancelled" /> Show cancelled</label>
          <button class="btn btn-ghost btn-sm" id="hist-export" disabled>Export to Excel (CSV)</button>
        </div>
      </div>
      <div class="tot-summary" id="hist-summary"></div>
      <div id="history-list"><p class="muted small">Loading history…</p></div>
    </section>`;

  renderStatusCard(room, booking, status, roomBookings);
  renderDetails(booking);
  renderActions(room, booking, status, openProblems || []);
  renderProblems(room, openProblems);
  renderUpcoming(roomBookings);
  loadHistory(room, token);
}

function renderStatusCard(room, booking, status, roomBookings) {
  const el = document.getElementById('status-card');
  const n = escapeHtml(room.room_number);
  if (status === 'down') {
    el.innerHTML = `
      <h2>Room ${n}</h2>
      <p class="big">Room is down</p>
      <p>${escapeHtml(room.out_of_service_note || 'Out of service')}</p>
      <p>Not available to book until it is marked back in service.</p>`;
    return;
  }
  if (booking && departingToday(booking, selectedDate)) {
    el.innerHTML = `
      <h2>Room ${n}</h2>
      <p class="big">Checking out today by 11:00 AM</p>
      <p>${escapeHtml(booking.guests ? booking.guests.full_name : 'Guest')} stayed ${escapeHtml(shortDate(booking.check_in))} – ${escapeHtml(shortDate(addDays(booking.check_out, -1)))}</p>
      <p>After checkout the room will need cleaning before the next guest.</p>`;
    return;
  }
  if (status === 'cleaning') {
    el.innerHTML = `
      <h2>Room ${n}</h2>
      <p class="big">Needs cleaning</p>
      <p>The last guest checked out. Press <strong>Mark clean</strong> when housekeeping is done to make it available.</p>`;
    return;
  }
  if (!booking) {
    const next = roomBookings.find(b => b.check_in > selectedDate && b.status !== 'checked-out');
    el.innerHTML = `
      <h2>Room ${n}</h2>
      <p class="big">Available</p>
      <p>${next ? `Free until ${escapeHtml(longDate(next.check_in))} (${nightsBetween(selectedDate, next.check_in)} night${nightsBetween(selectedDate, next.check_in) !== 1 ? 's' : ''})` : 'No upcoming bookings'}</p>`;
    return;
  }
  const nights  = nightsBetween(selectedDate, booking.check_out);
  const lastNight = addDays(booking.check_out, -1);
  const freeFrom  = nextFreeDate(roomBookings, booking.check_out);
  const word = status === 'reserved' ? 'Reserved' : 'Occupied';
  el.innerHTML = `
    <h2>Room ${n}</h2>
    <p class="big">${word} ${nights === 1 ? 'tonight' : `for the next ${nights} nights`}</p>
    <p>${escapeHtml(shortDate(selectedDate))}${nights > 1 ? ' – ' + escapeHtml(shortDate(lastNight)) : ''}</p>
    ${status === 'reserved' ? '<p>Guest has not checked in yet</p>' : ''}
    <p>Will be available from <strong>${freeFrom ? escapeHtml(longDate(freeFrom)) : 'a date over a year away'}</strong></p>`;
}

function renderDetails(booking) {
  const el = document.getElementById('details-card');
  if (!booking) { el.hidden = true; return; }
  const p = priceBreakdown(booking);
  const g = booking.guests || {};
  const statusLabel = { reserved: 'Reserved', pending: 'Reserved', confirmed: 'Checked in', 'long-stay': 'Checked in (long stay)', 'checked-out': 'Checked out' }[booking.status] || booking.status;
  el.innerHTML = `
    <div class="details-grid">
      <div>
        <h3>Guest</h3>
        <p class="big">${escapeHtml(g.full_name || 'Unknown guest')}</p>
        ${g.phone ? `<p>${escapeHtml(g.phone)}</p>` : ''}
        ${g.email ? `<p>${escapeHtml(g.email)}</p>` : ''}
        <p>Stay: ${escapeHtml(shortDate(booking.check_in))} → ${escapeHtml(shortDate(booking.check_out))} (${p.nights} night${p.nights !== 1 ? 's' : ''})</p>
        <p>Status: ${escapeHtml(statusLabel)}</p>
        ${booking.notes ? `<p class="muted">Notes: ${escapeHtml(booking.notes)}</p>` : ''}
      </div>
      <div>
        <h3>Payment details</h3>
        <table class="charges">
          <tr><td>Room rate ${money(p.rate)}/night × ${p.nights} night${p.nights !== 1 ? 's' : ''}</td><td>${money(p.total)}</td></tr>
          <tr class="muted"><td>Room before tax</td><td>${money(p.subtotal)}</td></tr>
          <tr class="muted"><td>Includes ${(TAX_RATE * 100).toFixed(1)}% room tax${p.known ? '' : ' (worked out from total)'}</td><td>${money(p.tax)}</td></tr>
          <tr class="total"><td>Total charged</td><td>${money(p.total)}</td></tr>
          <tr><td>Paid using</td><td>${escapeHtml(paymentLabel(booking))}</td></tr>
        </table>
      </div>
    </div>`;
}

function actionButton(label, cls, handler, title = '') {
  const b = document.createElement('button');
  b.className = `btn ${cls}`;
  b.textContent = label;
  if (title) b.title = title;
  b.addEventListener('click', handler);
  return b;
}

function renderProblems(room, openProblems) {
  const el = document.getElementById('room-problems');
  const reportLink = `maintenance.html?room=${encodeURIComponent(room.room_number)}`;
  if (openProblems === null) {
    el.innerHTML = '<h3>Damage / repairs</h3><p class="muted small">Could not load the damage log.</p>';
    return;
  }
  if (openProblems.length === 0) {
    el.innerHTML = `<h3>Damage / repairs</h3><p class="muted small">No open problems. <a href="${reportLink}">Report a problem</a></p>`;
    return;
  }
  el.innerHTML = `<h3>Open problems (${openProblems.length})</h3><ul></ul>
    <a class="small" href="${reportLink}">Open the damage log to mark these fixed or report another problem</a>`;
  const ul = el.querySelector('ul');
  openProblems.forEach(p => {
    const li = document.createElement('li');
    li.innerHTML = `<strong>${escapeHtml(maintCategoryLabel(p.category))}</strong>: <span></span>
      <div class="muted small">Reported by ${escapeHtml(p.reported_by)}${p.shut_down ? ' · room shut down' : ''}</div>`;
    li.querySelector('span').textContent = p.description;
    ul.appendChild(li);
  });
}

function renderActions(room, booking, status, openProblems = []) {
  const el = document.getElementById('room-actions');
  const today = localDateStr();
  if (room.needs_cleaning) {
    el.appendChild(actionButton('Mark clean (available)', 'btn-primary', async () => {
      const err = await setRoomCleaning(room.id, false);
      if (err) { alert('Could not update room: ' + err); return; }
      room.needs_cleaning = false;
      load();
    }));
  }
  if ((status === 'available' || status === 'cleaning') && selectedDate >= today) {
    el.appendChild(actionButton('+ Book this room', 'btn-primary', () => openBookingModal(room, selectedDate, async () => { await load(); refreshArrivals(); })));
  }
  if (booking && booking.status !== 'checked-out') {
    if (status === 'reserved' && booking.check_in <= today) {
      el.appendChild(actionButton('Check In', 'btn-primary', async () => {
        const err = await checkInBooking(booking.id);
        if (err) { alert('Could not check in: ' + err); return; }
        load();
        refreshArrivals();
      }));
    }
    if (status === 'occupied') {
      el.appendChild(actionButton('Check Out', 'btn-danger-soft', async () => {
        const name = booking.guests ? booking.guests.full_name : 'this guest';
        if (!confirm(`Check out ${name} from Room ${room.room_number}? The sale stays in reports.`)) return;
        const err = await checkOutBooking(booking);
        if (err) { alert('Error checking out: ' + err); return; }
        room.needs_cleaning = true;
        load();
      }, 'Guest has left. Frees the room and keeps the sale in reports.'));
    }
    el.appendChild(actionButton('Cancel booking', 'btn-ghost', async () => {
      if (!confirm('Cancel this booking? It will be removed from sales reports. Use "Check Out" if the guest stayed and paid.')) return;
      const err = await cancelBooking(booking.id);
      if (err) { alert('Error cancelling booking: ' + err); return; }
      load();
    }, 'Booking was a mistake or a no-show. Removes it from sales reports.'));
  }
  if (!room.needs_cleaning) {
    el.appendChild(actionButton('Mark needs cleaning', 'btn-ghost', async () => {
      const err = await setRoomCleaning(room.id, true);
      if (err) { alert('Could not update room: ' + err); return; }
      room.needs_cleaning = true;
      load();
    }));
  }
  if (room.out_of_service) {
    el.appendChild(actionButton('Mark room back in service', 'btn-ghost', async () => {
      const blocking = openProblems.filter(p => p.shut_down).length;
      if (blocking && !confirm(`Room ${room.room_number} has ${blocking} open problem${blocking !== 1 ? 's' : ''} in the damage log. Put it back in service anyway? (The problems stay open in the log.)`)) return;
      const err = await updateRoom(room.id, { out_of_service: false, out_of_service_note: null });
      if (err) { alert('Could not update room: ' + err); return; }
      room.out_of_service = false; room.out_of_service_note = null;
      load();
    }));
  } else {
    el.appendChild(actionButton('Report a problem', 'btn-danger-soft', () => {
      location.href = `maintenance.html?room=${encodeURIComponent(room.room_number)}`;
    }, 'Log something broken and shut the room down until it is fixed'));
    el.appendChild(actionButton('Mark room down', 'btn-ghost', async () => {
      const note = prompt(`Why is Room ${room.room_number} down? (e.g. plumbing repair)`, '');
      if (note === null) return;
      const err = await updateRoom(room.id, { out_of_service: true, out_of_service_note: note.trim() || null });
      if (err) { alert('Could not update room: ' + err); return; }
      room.out_of_service = true; room.out_of_service_note = note.trim() || null;
      load();
    }, 'Room cannot be rented (repairs, cleaning problem, etc.)'));
  }
}

function renderUpcoming(roomBookings) {
  const el = document.getElementById('upcoming-list');
  const today = localDateStr();
  const list = roomBookings.filter(b => b.check_out > today && b.status !== 'checked-out');
  if (list.length === 0) { el.innerHTML = '<p class="muted small">No current or upcoming stays.</p>'; return; }
  el.appendChild(bookingTable(list, false));
}

// Table of bookings; full = history view with phone, payment and tax columns
function bookingTable(list, full) {
  const table = document.createElement('table');
  table.className = 'simple-table';
  table.innerHTML = full
    ? '<thead><tr><th>Check-in</th><th>Check-out</th><th>Nights</th><th>Guest</th><th>Phone</th><th>Status</th><th>Payment</th><th>Room tax</th><th>Total</th><th>Notes</th></tr></thead>'
    : '<thead><tr><th>Guest</th><th>Check-in</th><th>Check-out</th><th>Nights</th><th>Status</th><th>Total</th></tr></thead>';
  const tbody = document.createElement('tbody');
  list.forEach(b => {
    const p = priceBreakdown(b);
    const tr = document.createElement('tr');
    if (bookingHoldsDate(b, selectedDate)) tr.classList.add('current');
    if (b.status === 'cancelled') tr.classList.add('cancelled');
    const guest = escapeHtml(b.guests ? b.guests.full_name : '—');
    tr.innerHTML = full ? `
      <td>${escapeHtml(formatFull(b.check_in))}</td>
      <td>${escapeHtml(formatFull(b.check_out))}</td>
      <td>${p.nights}</td>
      <td><strong>${guest}</strong></td>
      <td>${escapeHtml(b.guests?.phone || '—')}</td>
      <td>${escapeHtml(statusText(b))}</td>
      <td>${escapeHtml(paymentLabel(b))}</td>
      <td>${money(p.tax)}${p.known ? '' : ' <span class="muted small" title="Worked out from the total">est.</span>'}</td>
      <td><strong>${money(p.total)}</strong></td>
      <td class="muted small">${escapeHtml(b.notes || '')}</td>` : `
      <td>${guest}</td>
      <td>${escapeHtml(shortDate(b.check_in))}</td>
      <td>${escapeHtml(shortDate(b.check_out))}</td>
      <td>${p.nights}</td>
      <td>${escapeHtml(statusText(b))}</td>
      <td>${money(b.total_price)}</td>`;
    tr.title = 'Show this stay';
    tr.addEventListener('click', () => {
      selectedDate = b.check_in < selectedDate && b.check_out > selectedDate ? selectedDate : b.check_in;
      pickDate.value = selectedDate;
      load();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
    tbody.appendChild(tr);
  });
  table.appendChild(tbody);
  return table;
}

function formatFull(d) {
  return new Date(d + 'T12:00:00').toLocaleDateString('default', { month: 'short', day: 'numeric', year: 'numeric' });
}

// ── Room history: every past renter and what they paid ───────
let historyAll = [];
let historyYear = 'all';

async function loadHistory(room, token) {
  const all = await getRoomHistory(room.id);
  if (token !== loadToken) return;
  const listEl = document.getElementById('history-list');
  if (all === null) { listEl.innerHTML = '<p class="error-banner">Could not load this room\'s history.</p>'; return; }
  const today = localDateStr();
  // History = stays that have started (or ended), newest first
  historyAll = all.filter(b => b.check_in <= today);

  const years = [...new Set(historyAll.map(b => b.check_in.slice(0, 4)))].sort().reverse();
  if (!years.includes(historyYear)) historyYear = 'all';
  const sel = document.getElementById('hist-year');
  sel.innerHTML = '<option value="all">All years</option>' + years.map(y => `<option value="${y}">${y}</option>`).join('');
  sel.value = historyYear;
  sel.addEventListener('change', () => { historyYear = sel.value; renderHistory(room); });
  document.getElementById('hist-cancelled').addEventListener('change', () => renderHistory(room));
  document.getElementById('hist-export').addEventListener('click', () => {
    const rows = visibleHistory();
    downloadCsv(`room-${room.room_number}-history_${historyYear === 'all' ? 'all-years' : historyYear}.csv`, bookingsToCsvLines(rows));
  });
  renderHistory(room);
}

function visibleHistory() {
  const showCancelled = document.getElementById('hist-cancelled').checked;
  return historyAll.filter(b =>
    (historyYear === 'all' || b.check_in.startsWith(historyYear)) &&
    (showCancelled || b.status !== 'cancelled'));
}

function renderHistory(room) {
  const rows = visibleHistory();
  const paid = rows.filter(b => b.status !== 'cancelled');
  let nights = 0, total = 0, tax = 0;
  paid.forEach(b => { const p = priceBreakdown(b); nights += p.nights; total += p.total; tax += p.tax; });
  const guests = new Set(paid.map(b => b.guest_id).filter(Boolean)).size;

  document.getElementById('hist-summary').innerHTML = `
    <div><span>Stays</span><strong>${paid.length}</strong></div>
    <div><span>Different guests</span><strong>${guests}</strong></div>
    <div><span>Nights rented</span><strong>${nights}</strong></div>
    <div><span>Room tax</span><strong>${money(tax)}</strong></div>
    <div class="hl"><span>Total earned</span><strong>${money(total)}</strong></div>`;

  document.getElementById('hist-export').disabled = rows.length === 0;
  const listEl = document.getElementById('history-list');
  listEl.innerHTML = '';
  if (rows.length === 0) {
    listEl.innerHTML = `<p class="muted small">No past stays for Room ${escapeHtml(room.room_number)}${historyYear === 'all' ? '' : ' in ' + escapeHtml(historyYear)}.</p>`;
    return;
  }
  listEl.appendChild(bookingTable(rows, true));
}

// Checkout time (11:00 AM) passed while the page was open
document.addEventListener('stays-updated', async () => { allRooms = await getAllRooms(); load(); refreshArrivals(); });

init();
