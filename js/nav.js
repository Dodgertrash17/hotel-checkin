// ============================================================
//  nav.js  —  shared header + left sidebar (reports menu)
//  Each page has <header id="app-header"></header> and
//  <aside id="sidebar"></aside>; call initShell() after login.
// ============================================================

const SIDEBAR_LINKS = [
  { section: 'Calendar' },
  { href: 'index.html', label: 'Monthly Room Calendar', page: 'index' },
  { href: `day.html?date=${localDateStr()}`, label: "Today's Rooms", page: 'day' },
  { href: 'room.html', label: 'Room Status Update', page: 'room' },
  { section: 'Housekeeping' },
  { href: 'maintenance.html', label: 'Damage / Repair Log', page: 'maintenance' },
  { section: 'Reports' },
  { href: 'reports.html?range=today',  label: 'Today',      page: 'reports', range: 'today'  },
  { href: 'reports.html?range=week',   label: 'This Week',  page: 'reports', range: 'week'   },
  { href: 'reports.html?range=month',  label: 'This Month', page: 'reports', range: 'month'  },
  { href: 'reports.html?range=custom', label: 'Custom',     page: 'reports', range: 'custom' },
  { href: 'reports.html?range=tot',    label: 'TOT (Room Tax)', page: 'reports', range: 'tot' },
  { section: 'Other' },
  { href: 'index.html#events', label: 'Special Events', page: 'events' },
];

function initShell(activePage) {
  const header = document.getElementById('app-header');
  header.innerHTML = `
    <a href="index.html" class="brand">
      <img src="assets/DerGhanLogo.png" alt="" />
      <span>Der Ghan Motel</span>
    </a>
    <div class="header-right">
      <span class="today-label"></span>
      <button class="btn btn-ghost btn-sm" id="logout-btn">Log Out</button>
    </div>`;
  header.querySelector('.today-label').textContent = longDate(localDateStr());
  header.querySelector('#logout-btn').addEventListener('click', async () => {
    await db.auth.signOut();
    window.location.replace('login.html');
  });

  const range = new URLSearchParams(location.search).get('range') || 'today';
  const sidebar = document.getElementById('sidebar');
  sidebar.innerHTML = '';

  // Today's arrivals first, so the owner sees at a glance who is coming
  const arrivals = document.createElement('section');
  arrivals.className = 'arrivals';
  arrivals.id = 'arrivals';
  arrivals.innerHTML = '<p class="side-section">Arriving Today</p><p class="arr-empty">Loading…</p>';
  sidebar.appendChild(arrivals);
  refreshArrivals();

  SIDEBAR_LINKS.forEach(item => {
    if (item.section) {
      const p = document.createElement('p');
      p.className = 'side-section';
      p.textContent = item.section;
      sidebar.appendChild(p);
      return;
    }
    const a = document.createElement('a');
    a.href = item.href;
    a.className = 'side-link';
    a.textContent = item.label;
    const isActive = item.page === activePage && (item.page !== 'reports' || item.range === range);
    if (isActive) a.classList.add('active');
    sidebar.appendChild(a);
  });

  startInactivityTimer();
}

// Fill the sidebar's "Arriving Today" box. Pages call this again after a
// booking or check-in so it stays current.
async function refreshArrivals() {
  const box = document.getElementById('arrivals');
  if (!box) return;
  const today = localDateStr();
  const list = await getArrivals(today);
  const waiting = list ? list.filter(b => b.status === 'reserved' || b.status === 'pending').length : 0;

  box.innerHTML = '';
  const head = document.createElement('p');
  head.className = 'side-section';
  head.textContent = list && list.length ? `Arriving Today (${list.length})` : 'Arriving Today';
  box.appendChild(head);

  if (list === null) { box.insertAdjacentHTML('beforeend', '<p class="arr-empty">Could not load arrivals.</p>'); return; }
  if (list.length === 0) { box.insertAdjacentHTML('beforeend', '<p class="arr-empty">No reservations today.</p>'); return; }
  if (list.length) {
    const sum = document.createElement('p');
    sum.className = 'arr-summary';
    sum.textContent = waiting ? `${waiting} still to check in` : 'Everyone has checked in';
    box.appendChild(sum);
  }

  list.forEach(b => {
    const arrived = !(b.status === 'reserved' || b.status === 'pending');
    const nights = nightsBetween(b.check_in, b.check_out);
    const a = document.createElement('a');
    a.className = 'arr-item ' + (arrived ? 'arrived' : 'waiting');
    a.href = `room.html?room=${encodeURIComponent(b.rooms ? b.rooms.room_number : '')}&date=${today}`;
    a.innerHTML = `
      <span class="arr-room">Rm ${escapeHtml(b.rooms ? b.rooms.room_number : '?')}</span>
      <span class="arr-guest">${escapeHtml(b.guests ? b.guests.full_name : 'Unknown guest')}</span>
      <span class="arr-meta">${nights} night${nights !== 1 ? 's' : ''} · ${arrived ? '&#10003; Checked in' : 'Not here yet'}</span>`;
    box.appendChild(a);
  });
}
