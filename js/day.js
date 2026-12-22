// ============================================================
//  day.js  —  every room for one day, flight-board style
//  URL: day.html?date=YYYY-MM-DD
// ============================================================

const params = new URLSearchParams(location.search);
let selectedDate = isValidDateStr(params.get('date')) ? params.get('date') : localDateStr();
let stripStart   = addDays(selectedDate, -3);
let filter       = 'all';
let allRooms     = [];
let bookings     = [];      // non-cancelled bookings covering the strip + selected day
let dayEvents    = [];
let loadToken    = 0;

const STATUS_ORDER = { occupied: 0, reserved: 1, cleaning: 2, available: 3, down: 4 };

async function init() {
  const session = await requireSession();
  if (!session) return;
  initShell('day');
  allRooms = await getAllRooms();
  await load();
}

// ── Data ─────────────────────────────────────────────────────
async function load() {
  const token = ++loadToken;
  // one day earlier so guests leaving today (before 11 AM) are included
  const from = addDays(selectedDate < stripStart ? selectedDate : stripStart, -1);
  const stripEnd = addDays(stripStart, 7);
  const to = addDays(selectedDate, 1) > stripEnd ? addDays(selectedDate, 1) : stripEnd;

  const [b, ev] = await Promise.all([getBookingsBetween(from, to), getEventsBetween(selectedDate, selectedDate)]);
  if (token !== loadToken) return;
  if (b === null) {
    document.getElementById('room-list').innerHTML =
      '<p class="error-banner">Could not load bookings. Check your connection and refresh.</p>';
    return;
  }
  bookings = b;
  dayEvents = ev;
  render();
}

// withDueOut: show a guest who is leaving today as still in the room until
// 11:00 AM (used for the room grid; the strip counts rooms open tonight).
function roomsForDate(date, withDueOut = false) {
  return allRooms.map(room => {
    let booking = bookings.find(b => b.room_id === room.id && bookingHoldsDate(b, date)) || null;
    const dueOut = withDueOut ? bookings.find(b => b.room_id === room.id && departingToday(b, date)) : null;
    if (dueOut) booking = dueOut;
    return { room, booking, dueOut: !!dueOut, status: roomStatusOn(room, booking, date) };
  });
}

// ── Render ───────────────────────────────────────────────────
function render() {
  history.replaceState(null, '', `day.html?date=${selectedDate}`);
  const [y, m] = selectedDate.split('-');
  document.getElementById('back-cal').href = `index.html?month=${y}-${m}`;

  renderStrip();
  const rows = roomsForDate(selectedDate, true);
  renderFilters(rows);
  document.getElementById('day-title').textContent = longDate(selectedDate);

  const evBox = document.getElementById('day-events');
  evBox.innerHTML = '';
  dayEvents.forEach(ev => {
    const div = document.createElement('div');
    div.className = 'event-banner';
    div.textContent = `★ Special event: ${ev.title}`;
    evBox.appendChild(div);
  });

  // All rooms always stay on screen; a filter just fades the others.
  let list = rows;
  if (document.getElementById('sort-by').value === 'status') {
    list = [...list].sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || a.room.room_number - b.room.room_number);
  }

  const listEl = document.getElementById('room-list');
  listEl.innerHTML = '';
  if (allRooms.length === 0) {
    listEl.innerHTML = '<p class="state-message">No rooms found. Add the rooms in Supabase.</p>';
    return;
  }
  list.forEach(r => {
    const tile = buildTile(r);
    if (filter !== 'all' && r.status !== filter) tile.classList.add('faded');
    listEl.appendChild(tile);
  });
}

function renderStrip() {
  const wrap = document.getElementById('strip-days');
  wrap.innerHTML = '';
  const today = localDateStr();
  for (let i = 0; i < 7; i++) {
    const date = addDays(stripStart, i);
    const d = new Date(date + 'T12:00:00');
    const open = roomsForDate(date).filter(r => r.status === 'available').length;
    const btn = document.createElement('button');
    btn.className = 'strip-day';
    if (date === selectedDate) btn.classList.add('active');
    if (date === today) btn.classList.add('is-today');
    btn.innerHTML = `
      <span class="sd-dow">${escapeHtml(d.toLocaleDateString('default', { weekday: 'short' }))}</span>
      <span class="sd-date">${escapeHtml(shortDate(date))}</span>
      <span class="sd-open">${open} open</span>`;
    btn.addEventListener('click', () => { selectedDate = date; load(); });
    wrap.appendChild(btn);
  }
}

function renderFilters(rows) {
  const counts = { all: rows.length, available: 0, occupied: 0, reserved: 0, cleaning: 0, down: 0 };
  rows.forEach(r => counts[r.status]++);
  const labels = { all: 'All rooms', available: 'Available', occupied: 'Occupied', reserved: 'Reserved', cleaning: 'Needs Cleaning', down: 'Down' };
  const wrap = document.getElementById('filter-pills');
  wrap.innerHTML = '';
  Object.keys(labels).forEach(key => {
    const b = document.createElement('button');
    b.className = 'pill' + (filter === key ? ' active' : '');
    b.innerHTML = `${key === 'all' ? '' : `<i class="key ${ROOM_STATUS[key].cls}"></i>`}${escapeHtml(labels[key])} (${counts[key]})`;
    b.addEventListener('click', () => { filter = filter === key ? 'all' : key; render(); });
    wrap.appendChild(b);
  });
}

function featureText(room) {
  const parts = [room.room_type];
  if (room.accessible) parts.push('Handicap');
  parts.push(room.smoking ? 'Smoking' : 'Non-smoking');
  return parts.join(' · ');
}

function actionBtn(label, handler) {
  const btn = document.createElement('button');
  btn.className = 'btn btn-primary btn-sm';
  btn.textContent = label;
  btn.addEventListener('click', handler);
  return btn;
}

// One room as a grid tile (keeps the Southwest look: fare tag, big
// room number, date ➤ date, price box on the right)
function buildTile({ room, booking, status, dueOut }) {
  const st = ROOM_STATUS[status];
  const roomUrl = `room.html?room=${encodeURIComponent(room.room_number)}&date=${selectedDate}`;
  const today = localDateStr();

  const tile = document.createElement('div');
  tile.className = `room-tile ${st.cls}${dueOut ? ' due-out' : ''}`;
  tile.tabIndex = 0;
  tile.setAttribute('role', 'link');
  tile.setAttribute('aria-label', `Room ${room.room_number}: ${st.label}`);
  tile.addEventListener('click', e => { if (!e.target.closest('button,a')) location.href = roomUrl; });
  tile.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target === tile) location.href = roomUrl; });

  let body, price;
  if (status === 'down') {
    body = `<div class="rt-guest">Out of service</div>
            <div class="rt-sub">${escapeHtml(room.out_of_service_note || 'Room is down')}</div>`;
    price = `<span class="rt-unavail">Unavailable</span>`;
  } else if (status === 'cleaning') {
    body = `<div class="rt-guest">Needs cleaning</div>
            <div class="rt-sub">Guest checked out</div>`;
    price = `<span class="rt-price">${money(room.base_price)}</span><span class="rt-sub">/ night</span>`;
  } else if (booking) {
    const p = priceBreakdown(booking);
    const guest = booking.guests ? booking.guests.full_name : 'Unknown guest';
    const note = dueOut ? 'Checking out today by 11:00 AM'
      : status === 'reserved'
      ? (booking.check_in === selectedDate ? 'Arriving today' : 'Arriving ' + shortDate(booking.check_in))
      : `${p.nights} night${p.nights !== 1 ? 's' : ''} · free ${shortDate(booking.check_out)}`;
    body = `<div class="rt-guest" title="${escapeHtml(guest)}">${escapeHtml(guest)}</div>
            <div class="rt-dates"><span>${escapeHtml(shortDate(booking.check_in))}</span><span class="rt-arrow" aria-hidden="true">&#10148;</span><span>${escapeHtml(shortDate(booking.check_out))}</span></div>
            <div class="rt-sub">${escapeHtml(note)}</div>`;
    price = `<span class="rt-price">${money(p.total)}</span><span class="rt-sub">${escapeHtml(paymentLabel(booking))}</span>`;
  } else {
    body = `<div class="rt-guest muted">Open tonight</div>
            <div class="rt-sub">${escapeHtml(featureText(room))}</div>`;
    price = `<span class="rt-price">${money(room.base_price)}</span><span class="rt-sub">/ night, tax incl.</span>`;
  }

  tile.innerHTML = `
    <div class="rt-top">
      <span class="rt-tag">${st.label}</span>
      <span class="rt-type">${escapeHtml(room.room_type)}</span>
    </div>
    <div class="rt-room">Room ${escapeHtml(room.room_number)}</div>
    <div class="rt-body">${body}</div>
    <div class="rt-foot"><div class="rt-fare">${price}</div><div class="rt-action"></div></div>`;

  const action = tile.querySelector('.rt-action');
  if (status === 'cleaning') {
    action.appendChild(actionBtn('Mark Clean', async () => {
      const err = await setRoomCleaning(room.id, false);
      if (err) { alert('Could not update room: ' + err); return; }
      room.needs_cleaning = false;
      render();
    }));
  } else if (status === 'available' && selectedDate >= today) {
    action.appendChild(actionBtn('Book', () => openBookingModal(room, selectedDate, async () => { await load(); refreshArrivals(); })));
  } else if (dueOut) {
    action.appendChild(actionBtn('Check Out', async () => {
      const name = booking.guests ? booking.guests.full_name : 'this guest';
      if (!confirm(`Check out ${name} from Room ${room.room_number}? The room will need cleaning.`)) return;
      const err = await checkOutBooking(booking);
      if (err) { alert('Error checking out: ' + err); return; }
      room.needs_cleaning = true;
      await load();
    }));
  } else if (status === 'reserved' && booking.check_in <= today && selectedDate === today) {
    action.appendChild(actionBtn('Check In', async () => {
      const err = await checkInBooking(booking.id);
      if (err) { alert('Could not check in: ' + err); return; }
      await load();
      refreshArrivals();
    }));
  }
  return tile;
}

// ── Controls ─────────────────────────────────────────────────
document.getElementById('strip-prev').addEventListener('click', () => { stripStart = addDays(stripStart, -7); load(); });
document.getElementById('strip-next').addEventListener('click', () => { stripStart = addDays(stripStart, 7); load(); });
document.getElementById('sort-by').addEventListener('change', render);

// Checkout time (11:00 AM) passed while the page was open
document.addEventListener('stays-updated', async () => { allRooms = await getAllRooms(); load(); refreshArrivals(); });

init();
