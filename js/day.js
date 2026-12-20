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
  const from = selectedDate < stripStart ? selectedDate : stripStart;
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

function roomsForDate(date) {
  return allRooms.map(room => {
    const booking = bookings.find(b => b.room_id === room.id && bookingHoldsDate(b, date)) || null;
    return { room, booking, status: roomStatusOn(room, booking, date) };
  });
}

// ── Render ───────────────────────────────────────────────────
function render() {
  history.replaceState(null, '', `day.html?date=${selectedDate}`);
  const [y, m] = selectedDate.split('-');
  document.getElementById('back-cal').href = `index.html?month=${y}-${m}`;

  renderStrip();
  const rows = roomsForDate(selectedDate);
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

  let list = filter === 'all' ? rows : rows.filter(r => r.status === filter);
  if (document.getElementById('sort-by').value === 'status') {
    list = [...list].sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || a.room.room_number - b.room.room_number);
  }

  const listEl = document.getElementById('room-list');
  listEl.innerHTML = '';
  if (allRooms.length === 0) {
    listEl.innerHTML = '<p class="state-message">No rooms found. Add the rooms in Supabase.</p>';
    return;
  }
  if (list.length === 0) {
    listEl.innerHTML = '<p class="state-message">No rooms match this filter.</p>';
    return;
  }
  list.forEach(r => listEl.appendChild(buildRow(r)));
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
    b.textContent = `${labels[key]} (${counts[key]})`;
    b.addEventListener('click', () => { filter = key; render(); });
    wrap.appendChild(b);
  });
}

function featureText(room) {
  const parts = [room.room_type];
  if (room.accessible) parts.push('Handicap');
  parts.push(room.smoking ? 'Smoking' : 'Non-smoking');
  return parts.join(' · ');
}

function buildRow({ room, booking, status }) {
  const st = ROOM_STATUS[status];
  const roomUrl = `room.html?room=${encodeURIComponent(room.room_number)}&date=${selectedDate}`;

  const row = document.createElement('div');
  row.className = `room-row ${st.cls}`;
  row.tabIndex = 0;
  row.setAttribute('role', 'link');
  row.addEventListener('click', e => { if (!e.target.closest('button,a')) location.href = roomUrl; });
  row.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target === row) location.href = roomUrl; });

  // Column 1: tag + room number (like the fare tag + flight times)
  let middle, right;
  if (status === 'down') {
    middle = `
      <div class="rr-guest">Out of service</div>
      <div class="rr-sub">${escapeHtml(room.out_of_service_note || 'Room is down')}</div>`;
    right = `<div class="rr-fare unavailable">Unavailable</div>`;
  } else if (status === 'cleaning') {
    middle = `
      <div class="rr-guest">Needs cleaning</div>
      <div class="rr-sub">Guest checked out. Mark it clean when housekeeping is done.</div>`;
    right = `<div class="rr-fare"><span class="rr-price">${money(room.base_price)}</span><span class="rr-sub">per night, tax incl.</span></div>`;
  } else if (booking) {
    const p = priceBreakdown(booking);
    const guest = booking.guests ? booking.guests.full_name : 'Unknown guest';
    const remaining = nightsBetween(selectedDate, booking.check_out);
    middle = `
      <div class="rr-guest">${escapeHtml(guest)}</div>
      <div class="rr-dates">
        <span class="rr-time">${escapeHtml(shortDate(booking.check_in))}</span>
        <span class="rr-arrow" aria-hidden="true">&#10148;</span>
        <span class="rr-time">${escapeHtml(shortDate(booking.check_out))}</span>
      </div>`;
    right = `
      <div class="rr-stops">
        <div class="rr-big">${p.nights} night${p.nights !== 1 ? 's' : ''}</div>
        <div class="rr-sub">${status === 'reserved' ? 'arriving ' + escapeHtml(shortDate(booking.check_in)) : remaining + ' left, free ' + escapeHtml(shortDate(booking.check_out))}</div>
      </div>
      <div class="rr-fare"><span class="rr-price">${money(p.total)}</span><span class="rr-sub">${escapeHtml(paymentLabel(booking))}</span></div>`;
  } else {
    middle = `
      <div class="rr-guest muted">Open tonight</div>
      <div class="rr-sub">${escapeHtml(featureText(room))}</div>`;
    right = `<div class="rr-fare"><span class="rr-price">${money(room.base_price)}</span><span class="rr-sub">per night, tax incl.</span></div>`;
  }

  row.innerHTML = `
    <div class="rr-main">
      <div class="rr-tagline"><span class="rr-tag">${st.label}</span><span class="rr-type">${escapeHtml(room.room_type)}</span></div>
      <div class="rr-room">Room ${escapeHtml(room.room_number)}</div>
      <div class="rr-links"><a href="${roomUrl}">Room details</a></div>
    </div>
    <div class="rr-middle">${middle}</div>
    ${right}`;

  if (status === 'cleaning') {
    const btn = document.createElement('button');
    btn.className = 'btn btn-primary btn-sm';
    btn.textContent = 'Mark Clean';
    btn.addEventListener('click', async () => {
      const err = await setRoomCleaning(room.id, false);
      if (err) { alert('Could not update room: ' + err); return; }
      room.needs_cleaning = false;
      render();
    });
    row.querySelector('.rr-fare').appendChild(btn);
  } else if (status === 'available') {
    const btn = document.createElement('button');
    btn.className = 'btn btn-primary btn-sm';
    btn.textContent = 'Book';
    btn.addEventListener('click', () => openBookingModal(room, selectedDate, load));
    row.querySelector('.rr-fare').appendChild(btn);
  } else if (status === 'reserved' && booking.check_in <= localDateStr() && selectedDate === localDateStr()) {
    const btn = document.createElement('button');
    btn.className = 'btn btn-primary btn-sm';
    btn.textContent = 'Check In';
    btn.addEventListener('click', async () => {
      const err = await checkInBooking(booking.id);
      if (err) { alert('Could not check in: ' + err); return; }
      load();
    });
    row.querySelector('.rr-fare').appendChild(btn);
  }
  return row;
}

// ── Controls ─────────────────────────────────────────────────
document.getElementById('strip-prev').addEventListener('click', () => { stripStart = addDays(stripStart, -7); load(); });
document.getElementById('strip-next').addEventListener('click', () => { stripStart = addDays(stripStart, 7); load(); });
document.getElementById('sort-by').addEventListener('change', render);

init();
