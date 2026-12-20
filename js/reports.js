// ============================================================
//  HOTEL CHECK-IN  —  reports.js
// ============================================================

// ── State ────────────────────────────────────────────────
let activeRange = 'today';
let fromDate    = '';
let toDate      = '';
let allRooms    = [];
let summaryData = []; // [{room, bookings[]}]
let exportRows  = null; // { bookings, from, to, label } for the report on screen

// ── Helpers ──────────────────────────────────────────────
function todayStr() { return localDateStr(); }

function weekRange() {
  // Sunday → Saturday of the current week
  const today = todayStr();
  const dow = new Date(today + 'T12:00:00').getDay();
  const from = addDays(today, -dow);
  return { from, to: addDays(from, 6) };
}

function monthRange() {
  const now   = new Date();
  const year  = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const last  = new Date(year, now.getMonth() + 1, 0).getDate();
  return { from: `${year}-${month}-01`, to: `${year}-${month}-${last}` };
}

function yearRange() {
  const year = new Date().getFullYear();
  return { from: `${year}-01-01`, to: `${year}-12-31` };
}

function formatDate(d) {
  return new Date(d + 'T12:00:00').toLocaleDateString('default', { month: 'short', day: 'numeric', year: 'numeric' });
}

// ── Fetch bookings in range ──────────────────────────────
// A sale is counted on its check-in date. Cancelled bookings are not sales;
// checked-out bookings are. Reservations not yet checked in count too.
async function fetchBookingsInRange(from, to) {
  const { data, error } = await db
    .from('bookings')
    .select(`*, rooms ( id, room_number, room_type ), guests ( id, full_name, email, phone )`)
    .gte('check_in', from)
    .lte('check_in', to)
    .neq('status', 'cancelled')
    .order('check_in', { ascending: true });
  if (error) { console.error(error); return null; }
  return data;
}

// ── Fetch today's room status ────────────────────────────
async function fetchStatusToday() {
  const map = await getBookingMapForDate(todayStr());
  return map || {};
}

// ── Show the right section ───────────────────────────────
function showSection(isTot) {
  document.getElementById('sales-section').style.display = isTot ? 'none' : 'block';
  document.getElementById('tot-section').style.display   = isTot ? 'block' : 'none';
  document.getElementById('reports-heading').textContent = isTot ? 'TOT — Room Tax Report' : 'Sales Report';
  if (isTot) closeDetail();
}

// ── Build summary table ──────────────────────────────────
async function buildReport(from, to, label) {
  showSection(false);
  document.getElementById('report-label').textContent = label;
  document.getElementById('summary-body').innerHTML =
    '<tr><td colspan="5" class="empty-msg">Loading…</td></tr>';
  document.getElementById('revenue-total').style.display = 'none';
  closeDetail();

  setExport(null);
  const [bookings, statusMap] = await Promise.all([
    fetchBookingsInRange(from, to),
    fetchStatusToday()
  ]);
  setExport(bookings && { bookings, from, to, label });

  const tbody = document.getElementById('summary-body');
  if (bookings === null) {
    tbody.innerHTML = '<tr><td colspan="5" class="empty-msg">Could not load bookings. Check your connection and try again.</td></tr>';
    return;
  }

  const byRoom = {};
  allRooms.forEach(r => { byRoom[r.id] = { room: r, bookings: [] }; });
  bookings.forEach(b => {
    if (byRoom[b.room_id]) byRoom[b.room_id].bookings.push(b);
  });
  summaryData = Object.values(byRoom);

  tbody.innerHTML = '';

  let grandTotal = 0;
  const byPayment = { cash: 0, card: 0, other: 0 };
  bookings.forEach(b => {
    const key = b.payment_method === 'cash' || b.payment_method === 'card' ? b.payment_method : 'other';
    byPayment[key] += Number(b.total_price || 0);
  });

  const today = todayStr();
  summaryData.forEach(({ room, bookings: rBookings }, idx) => {
    const revenue = rBookings.reduce((s, b) => s + Number(b.total_price || 0), 0);
    grandTotal += revenue;
    const status = roomStatusOn(room, statusMap[room.id] || null, today);
    const st = ROOM_STATUS[status];

    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><a class="room-link" href="room.html?room=${encodeURIComponent(room.room_number)}"><strong>Room ${escapeHtml(room.room_number)}</strong></a></td>
      <td>${escapeHtml(room.room_type)}</td>
      <td>
        <button class="times-sold-btn" data-idx="${idx}" ${rBookings.length === 0 ? 'disabled' : ''}>
          ${rBookings.length}
        </button>
      </td>
      <td><span class="status-pill ${st.cls}">${st.label}</span></td>
      <td style="color:var(--accent); font-weight:600;">${money(revenue)}</td>
    `;
    tbody.appendChild(tr);
  });

  if (summaryData.length === 0) {
    tbody.innerHTML = '<tr><td colspan="5" class="empty-msg">No data found for this range.</td></tr>';
  }

  const split = [`Cash ${money(byPayment.cash)}`, `Card ${money(byPayment.card)}`];
  if (byPayment.other > 0) split.push(`Not recorded ${money(byPayment.other)}`);
  document.getElementById('total-revenue-val').textContent = money(grandTotal);
  document.getElementById('revenue-split').textContent = split.join(' · ');
  document.getElementById('revenue-total').style.display = 'block';

  tbody.querySelectorAll('.times-sold-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const idx = parseInt(btn.dataset.idx, 10);
      showDetail(summaryData[idx], from, to);
    });
  });
}

// ── TOT (room tax) report ────────────────────────────────
async function buildTotReport(from, to) {
  showSection(true);
  document.getElementById('tot-label').textContent = `Room tax collected — ${formatDate(from)} to ${formatDate(to)}`;
  const tbody = document.getElementById('tot-body');
  const summary = document.getElementById('tot-summary');
  tbody.innerHTML = '<tr><td colspan="7" class="empty-msg">Loading…</td></tr>';
  summary.innerHTML = '';

  setExport(null);
  const bookings = await fetchBookingsInRange(from, to);
  setExport(bookings && { bookings, from, to, label: 'TOT room tax' });
  if (bookings === null) {
    tbody.innerHTML = '<tr><td colspan="7" class="empty-msg">Could not load bookings. Check your connection and try again.</td></tr>';
    return;
  }

  let gross = 0, tax = 0, nights = 0, estimated = 0;
  tbody.innerHTML = '';
  bookings.forEach(b => {
    const p = priceBreakdown(b);
    gross += p.total; tax += p.tax; nights += p.nights;
    if (!p.known) estimated++;
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${formatDate(b.check_in)}</td>
      <td>Room ${escapeHtml(b.rooms ? b.rooms.room_number : '?')}</td>
      <td>${escapeHtml(b.guests ? b.guests.full_name : '—')}</td>
      <td>${p.nights}</td>
      <td>${money(p.subtotal)}</td>
      <td>${money(p.tax)}${p.known ? '' : ' <span class="muted small" title="Older booking: worked out from the total">est.</span>'}</td>
      <td>${money(p.total)}</td>`;
    tbody.appendChild(tr);
  });
  if (bookings.length === 0) {
    tbody.innerHTML = '<tr><td colspan="7" class="empty-msg">No stays in this range.</td></tr>';
  }

  const net = gross - tax;
  summary.innerHTML = `
    <div><span>Room nights sold</span><strong>${nights}</strong></div>
    <div><span>Total collected (tax incl.)</span><strong>${money(gross)}</strong></div>
    <div><span>Room revenue before tax</span><strong>${money(net)}</strong></div>
    <div class="hl"><span>Room tax owed (${(TAX_RATE * 100).toFixed(1)}%)</span><strong>${money(tax)}</strong></div>
    ${estimated ? `<p class="muted small">${estimated} older booking${estimated !== 1 ? 's' : ''} had no tax recorded; their tax is worked out from the total.</p>` : ''}`;
}

// ── Export to Excel (CSV) ─────────────────────────────────
// One row per booking plus a totals row, for the owner's accountant.
function setExport(data) {
  exportRows = data;
  document.getElementById('export-btn').disabled = !data;
}

function exportCsv() {
  if (!exportRows) return;
  const { bookings, from, to } = exportRows;
  downloadCsv(`der-ghan-${activeRange === 'tot' ? 'room-tax' : 'sales'}_${from}_to_${to}.csv`, bookingsToCsvLines(bookings));
}
document.getElementById('export-btn').addEventListener('click', exportCsv);

// ── Detail panel ─────────────────────────────────────────
function showDetail({ room, bookings: rBookings }, from, to) {
  document.getElementById('detail-title').textContent =
    `Room ${room.room_number} — Guest History (${formatDate(from)} → ${formatDate(to)})`;

  const tbody = document.getElementById('detail-body');
  tbody.innerHTML = '';

  if (rBookings.length === 0) {
    tbody.innerHTML = '<tr><td colspan="7" class="empty-msg">No bookings in this range.</td></tr>';
  } else {
    rBookings.forEach(b => {
      const nights = nightsBetween(b.check_in, b.check_out);
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td><strong>${escapeHtml(b.guests ? b.guests.full_name : '—')}</strong><br>
          <span style="font-size:.75rem;color:var(--text-muted)">${escapeHtml(b.guests?.phone || '')}</span>
        </td>
        <td>${formatDate(b.check_in)}</td>
        <td>${formatDate(b.check_out)}</td>
        <td>${nights} night${nights !== 1 ? 's' : ''}</td>
        <td style="color:var(--accent);font-weight:600;">${money(b.total_price)}</td>
        <td>${escapeHtml(paymentLabel(b))}</td>
        <td style="color:var(--text-muted);font-size:.8rem;">${escapeHtml(b.notes || '—')}</td>
      `;
      tbody.appendChild(tr);
    });
  }

  document.getElementById('detail-panel').classList.add('open');
  document.getElementById('detail-panel').scrollIntoView({ behavior: 'smooth' });
}

function closeDetail() {
  document.getElementById('detail-panel').classList.remove('open');
}
document.getElementById('close-detail').addEventListener('click', closeDetail);

// ── Tab switching ────────────────────────────────────────
function setRange(range) {
  activeRange = range;
  document.querySelectorAll('.range-tab').forEach(t => t.classList.toggle('active', t.dataset.range === range));
  history.replaceState(null, '', `reports.html?range=${range}`);
  // keep the sidebar highlight in step
  document.querySelectorAll('.side-link').forEach(a => {
    a.classList.toggle('active', a.getAttribute('href') === `reports.html?range=${range}`);
  });

  const customBar = document.getElementById('custom-range-bar');
  if (range === 'custom' || range === 'tot') {
    customBar.style.display = 'flex';
    if (range === 'tot' && (!fromDate || !toDate)) {
      ({ from: fromDate, to: toDate } = monthRange());
      document.getElementById('range-from').value = fromDate;
      document.getElementById('range-to').value = toDate;
    }
  } else {
    customBar.style.display = 'none';
  }
  loadRange();
}

document.querySelectorAll('.range-tab').forEach(tab => {
  tab.addEventListener('click', () => setRange(tab.dataset.range));
});

document.getElementById('apply-range').addEventListener('click', () => {
  fromDate = document.getElementById('range-from').value;
  toDate   = document.getElementById('range-to').value;
  if (!fromDate || !toDate) { alert('Please select both dates.'); return; }
  if (fromDate > toDate)    { alert('From date must be before To date.'); return; }
  loadRange();
});

function loadRange() {
  const today = todayStr();
  if (activeRange === 'today') {
    buildReport(today, today, `Sales — Today (${formatDate(today)})`);
  } else if (activeRange === 'week') {
    const { from, to } = weekRange();
    buildReport(from, to, `Sales — This Week (${formatDate(from)} to ${formatDate(to)})`);
  } else if (activeRange === 'month') {
    const { from, to } = monthRange();
    buildReport(from, to, `Sales — ${new Date().toLocaleString('default', { month: 'long', year: 'numeric' })}`);
  } else if (activeRange === 'year') {
    const { from, to } = yearRange();
    buildReport(from, to, `Sales — Full Year ${new Date().getFullYear()}`);
  } else if (activeRange === 'tot') {
    buildTotReport(fromDate, toDate);
  } else if (activeRange === 'custom') {
    if (fromDate && toDate) {
      buildReport(fromDate, toDate, `Sales — ${formatDate(fromDate)} to ${formatDate(toDate)}`);
    } else {
      showSection(false);
      setExport(null);
      document.getElementById('report-label').textContent = 'Pick a date range and press Apply.';
      document.getElementById('summary-body').innerHTML =
        '<tr><td colspan="5" class="empty-msg">No range selected yet.</td></tr>';
      document.getElementById('revenue-total').style.display = 'none';
    }
  }
}

// ── Init ─────────────────────────────────────────────────
async function init() {
  const session = await requireSession();
  if (!session) return;
  initShell('reports');

  allRooms = await getAllRooms();

  const params  = new URLSearchParams(window.location.search);
  const allowed = ['today', 'week', 'month', 'year', 'custom', 'tot'];
  setRange(allowed.includes(params.get('range')) ? params.get('range') : 'today');
}

init();
