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
