// ============================================================
//  app.js  —  Monthly Room Calendar (owner's home page)
// ============================================================

const now = new Date();
let currentYear  = now.getFullYear();
let currentMonth = now.getMonth() + 1;   // 1-based
// index.html?month=YYYY-MM opens that month (used by "Back to calendar")
const monthParam = new URLSearchParams(location.search).get('month');
if (/^\d{4}-(0[1-9]|1[0-2])$/.test(monthParam || '')) {
  [currentYear, currentMonth] = monthParam.split('-').map(Number);
}
let allRooms     = [];
let monthEvents  = [];
let renderToken  = 0;

const calTitle = document.getElementById('cal-title');
const calGrid  = document.getElementById('cal-grid');
const calError = document.getElementById('cal-error');

function pad(n) { return String(n).padStart(2, '0'); }
function monthStart(y, m) { return `${y}-${pad(m)}-01`; }

async function init() {
  const session = await requireSession();
  if (!session) return;
  initShell('index');

  allRooms = await getAllRooms();
  await renderCalendar();
  if (location.hash === '#events') openEvents();
}

// ── Calendar ─────────────────────────────────────────────────
async function renderCalendar() {
  const token = ++renderToken;
  const y = currentYear, m = currentMonth;
  calTitle.textContent = new Date(y, m - 1, 1).toLocaleString('default', { month: 'long', year: 'numeric' });

  const start = monthStart(y, m);
  const next  = m === 12 ? monthStart(y + 1, 1) : monthStart(y, m + 1);
  const daysInMonth = new Date(y, m, 0).getDate();

  const [bookings, events] = await Promise.all([
    getBookingsBetween(start, next),
    getEventsBetween(start, addDays(next, -1)),
  ]);
  if (token !== renderToken) return;   // user already moved to another month
  monthEvents = events;

  calError.hidden = bookings !== null;
  if (bookings === null) calError.textContent = 'Could not load bookings. Check your connection and refresh.';

  const today = localDateStr();
  const totalRooms = allRooms.length;
  const downRooms  = allRooms.filter(r => r.out_of_service);

  calGrid.innerHTML = '';
  const firstDow = new Date(y, m - 1, 1).getDay();
  for (let i = 0; i < firstDow; i++) {
    const blank = document.createElement('div');
    blank.className = 'm-cell empty';
    calGrid.appendChild(blank);
  }

  for (let d = 1; d <= daysInMonth; d++) {
    const date = `${y}-${pad(m)}-${pad(d)}`;
    const held = new Set();
    (bookings || []).forEach(b => { if (bookingHoldsDate(b, date)) held.add(b.room_id); });
    let unavailable = held.size;
    if (date >= today) downRooms.forEach(r => { if (!held.has(r.id)) unavailable++; });
    // Rooms waiting for housekeeping can't be sold tonight
    if (date === today) allRooms.forEach(r => { if (r.needs_cleaning && !r.out_of_service && !held.has(r.id)) unavailable++; });
    const available = Math.max(0, totalRooms - unavailable);

    const ratio = totalRooms ? available / totalRooms : 0;
    const lvl = available === 0 ? 'lvl-none' : ratio <= 0.25 ? 'lvl-low' : ratio <= 0.5 ? 'lvl-mid' : 'lvl-high';

    const cell = document.createElement('a');
    cell.className = 'm-cell';
    cell.href = `day.html?date=${date}`;
    if (date === today) cell.classList.add('today');
    if (date < today)   cell.classList.add('past');

    const num = document.createElement('div');
    num.className = 'm-num';
    num.textContent = d;
    cell.appendChild(num);

    if (bookings !== null && totalRooms) {
      const avail = document.createElement('div');
      avail.className = `m-avail ${lvl}`;
      avail.innerHTML = `<strong>${available}</strong> of ${totalRooms}<span>available</span>`;
      cell.appendChild(avail);
    }

    events.filter(ev => ev.event_date === date).forEach(ev => {
      const tag = document.createElement('div');
      tag.className = 'm-event';
      tag.textContent = ev.title;
      tag.title = ev.title;
      cell.appendChild(tag);
    });

    calGrid.appendChild(cell);
  }
}

function changeMonth(delta) {
  currentMonth += delta;
  if (currentMonth < 1)  { currentMonth = 12; currentYear--; }
  if (currentMonth > 12) { currentMonth = 1;  currentYear++; }
  renderCalendar();
}
document.getElementById('prev-month').addEventListener('click', () => changeMonth(-1));
document.getElementById('next-month').addEventListener('click', () => changeMonth(1));
document.getElementById('this-month').addEventListener('click', () => {
  currentYear = now.getFullYear(); currentMonth = now.getMonth() + 1; renderCalendar();
});

// ── Special events ───────────────────────────────────────────
const eventsModal = document.getElementById('events-modal');
const eventList   = document.getElementById('event-list');

function renderEventList() {
  eventList.innerHTML = '';
  if (monthEvents.length === 0) {
    eventList.innerHTML = `<li class="muted small">No events in ${escapeHtml(calTitle.textContent)}.</li>`;
    return;
  }
  monthEvents.forEach(ev => {
    const li = document.createElement('li');
    li.innerHTML = `<span><strong>${escapeHtml(shortDate(ev.event_date))}</strong> ${escapeHtml(ev.title)}</span>`;
    const del = document.createElement('button');
    del.className = 'btn btn-link danger';
    del.textContent = 'Remove';
    del.addEventListener('click', async () => {
      if (!confirm(`Remove "${ev.title}"?`)) return;
      const err = await deleteEvent(ev.id);
      if (err) { alert('Could not remove event: ' + err); return; }
      await renderCalendar();
      renderEventList();
    });
    li.appendChild(del);
    eventList.appendChild(li);
  });
}

function openEvents() {
  // Default the date to today when viewing this month, else the 1st of the shown month
  const today = localDateStr();
  const shown = `${currentYear}-${pad(currentMonth)}`;
  document.getElementById('ev-date').value = today.startsWith(shown) ? today : monthStart(currentYear, currentMonth);
  renderEventList();
  eventsModal.classList.add('open');
}
function closeEvents() {
  eventsModal.classList.remove('open');
  if (location.hash === '#events') history.replaceState(null, '', 'index.html');
}
window.addEventListener('hashchange', () => { if (location.hash === '#events') openEvents(); });
document.getElementById('events-close').addEventListener('click', closeEvents);
eventsModal.addEventListener('click', e => { if (e.target === eventsModal) closeEvents(); });

document.getElementById('event-form').addEventListener('submit', async e => {
  e.preventDefault();
  const event_date = document.getElementById('ev-date').value;
  const title = document.getElementById('ev-title').value.trim();
  if (!event_date || !title) return;
  const err = await addEvent({ event_date, title });
  if (err) { alert('Could not add event: ' + err); return; }
  document.getElementById('ev-title').value = '';
  // Show the month the event was added to
  const [y, m] = event_date.split('-').map(Number);
  currentYear = y; currentMonth = m;
  await renderCalendar();
  renderEventList();
});

init();
