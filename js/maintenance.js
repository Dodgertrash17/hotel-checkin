// ============================================================
//  maintenance.js  —  Damage / Repair Log
//  URL: maintenance.html?room=5  (pre-selects room 5 in the form)
// ============================================================

const mqs = new URLSearchParams(location.search);
let allRooms = [];
let reports = [];
let statusFilter = 'open';
let roomFilter = 'all';
let selectedCategory = null;

const form      = document.getElementById('maint-form');
const roomSel   = document.getElementById('m-room');
const nameInput = document.getElementById('m-name');
const descInput = document.getElementById('m-desc');
const shutBox   = document.getElementById('m-shut');
const catsEl    = document.getElementById('m-cats');
const errEl     = document.getElementById('m-error');
const okEl      = document.getElementById('m-ok');
const submitBtn = document.getElementById('m-submit');
const roomFilterSel = document.getElementById('room-filter');

const NAME_KEY = 'derghan.staffName';

async function init() {
  const session = await requireSession();
  if (!session) return;
  initShell('maintenance');

  allRooms = await getAllRooms();
  roomSel.innerHTML = '<option value="">Choose a room…</option>';
  roomFilterSel.innerHTML = '<option value="all">All rooms</option>';
  allRooms.forEach(r => {
    roomSel.appendChild(new Option(`Room ${r.room_number}`, r.id));
    roomFilterSel.appendChild(new Option(`Room ${r.room_number}`, r.id));
  });
  const pre = allRooms.find(r => String(r.room_number) === mqs.get('room'));
  if (pre) roomSel.value = pre.id;

  nameInput.value = localStorage.getItem(NAME_KEY) || '';
  renderCategories();
  renderStatusPills();
  await loadReports();
}

// ── Form ─────────────────────────────────────────────────────
function renderCategories() {
  catsEl.innerHTML = '';
  Object.entries(MAINT_CATEGORIES).forEach(([key, label]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pill' + (key === selectedCategory ? ' active' : '');
    b.textContent = label;
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', String(key === selectedCategory));
    b.addEventListener('click', () => { selectedCategory = key; renderCategories(); });
    catsEl.appendChild(b);
  });
}

function showFormError(msg) { errEl.textContent = msg; errEl.hidden = !msg; if (msg) okEl.hidden = true; }

form.addEventListener('submit', async e => {
  e.preventDefault();
  showFormError('');
  const room = allRooms.find(r => r.id === roomSel.value);
  const name = nameInput.value.trim();
  const desc = descInput.value.trim();
  if (!room) return showFormError('Choose the room.');
  if (!name) return showFormError('Enter your name.');
  if (!selectedCategory) return showFormError('Choose what is broken.');
  if (!desc) return showFormError('Describe the problem.');

  submitBtn.disabled = true;
  const err = await logMaintenanceReport({
    room_id: room.id, category: selectedCategory, description: desc,
    reported_by: name, shut_down: shutBox.checked,
  });
  submitBtn.disabled = false;
  if (err) return showFormError('Could not log the problem: ' + err);

  localStorage.setItem(NAME_KEY, name);
  okEl.textContent = shutBox.checked
    ? `Logged. Room ${room.room_number} is shut down until the problem is fixed.`
    : `Logged for Room ${room.room_number}. The room stays open for booking.`;
  okEl.hidden = false;
  descInput.value = '';
  selectedCategory = null;
  shutBox.checked = true;
  renderCategories();
  allRooms = await getAllRooms();
  await loadReports();
});

// ── Log ──────────────────────────────────────────────────────
function renderStatusPills() {
  const el = document.getElementById('status-pills');
  el.innerHTML = '';
  const openCount = reports.filter(r => r.status === 'open').length;
  [['open', `Open${reports.length ? ` (${openCount})` : ''}`], ['fixed', 'Fixed'], ['all', 'All']].forEach(([key, label]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pill' + (key === statusFilter ? ' active' : '');
    b.textContent = label;
    b.addEventListener('click', () => { statusFilter = key; renderStatusPills(); renderLog(); });
    el.appendChild(b);
  });
}

roomFilterSel.addEventListener('change', () => { roomFilter = roomFilterSel.value; renderLog(); });

async function loadReports() {
  const data = await getMaintenanceReports();
  const listEl = document.getElementById('log-list');
  if (data === null) {
    listEl.innerHTML = '<p class="error-banner">Could not load the log. If this is the first time, run supabase/maintenance-log.sql in Supabase, then refresh.</p>';
    document.getElementById('down-list').innerHTML = '';
    return;
  }
  reports = data;
  renderStatusPills();
  renderDown();
  renderLog();
}

function renderDown() {
  const el = document.getElementById('down-list');
  const down = allRooms.filter(r => r.out_of_service);
  if (down.length === 0) { el.innerHTML = '<p class="muted small">All rooms are in service.</p>'; return; }
  el.innerHTML = '';
  const ul = document.createElement('ul');
  ul.className = 'down-list';
  down.forEach(r => {
    const open = reports.filter(x => x.room_id === r.id && x.status === 'open' && x.shut_down).length;
    const li = document.createElement('li');
    li.innerHTML = `
      <a href="room.html?room=${encodeURIComponent(r.room_number)}"><strong>Room ${escapeHtml(r.room_number)}</strong></a>
      <span>${escapeHtml(r.out_of_service_note || 'Out of service')}</span>
      <span class="muted small">${open ? `${open} open problem${open !== 1 ? 's' : ''}` : 'Marked down by hand'}</span>`;
    ul.appendChild(li);
  });
  el.appendChild(ul);
}

function formatWhen(ts) {
  return new Date(ts).toLocaleString('default', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function renderLog() {
  const el = document.getElementById('log-list');
  const rows = reports.filter(r =>
    (statusFilter === 'all' || r.status === statusFilter) &&
    (roomFilter === 'all' || r.room_id === roomFilter));
  el.innerHTML = '';
  if (rows.length === 0) {
    const what = statusFilter === 'open' ? 'No open problems' : statusFilter === 'fixed' ? 'Nothing marked fixed yet' : 'No problems logged yet';
    el.innerHTML = `<p class="state-message">${what}.</p>`;
    return;
  }
  rows.forEach(r => el.appendChild(reportCard(r)));
}

function reportCard(r) {
  const card = document.createElement('article');
  card.className = `maint-item ${r.status === 'open' ? 'is-open' : 'is-fixed'}`;
  const roomNo = r.rooms ? r.rooms.room_number : '?';
  card.innerHTML = `
    <div class="mi-head">
      <span class="mi-room">Room ${escapeHtml(roomNo)}</span>
      <span class="mi-cat">${escapeHtml(maintCategoryLabel(r.category))}</span>
      <span class="mi-status">${r.status === 'open' ? (r.shut_down ? 'Open · room shut down' : 'Open · room still bookable') : 'Fixed'}</span>
    </div>
    <p class="mi-desc"></p>
    <p class="muted small">Reported by ${escapeHtml(r.reported_by)} on ${escapeHtml(formatWhen(r.created_at))}</p>
    ${r.status === 'fixed' ? `<p class="small mi-fixed">Fixed by ${escapeHtml(r.fixed_by || '—')} on ${escapeHtml(formatWhen(r.fixed_at))}${r.fix_notes ? ': ' + escapeHtml(r.fix_notes) : ''}</p>` : ''}
    <div class="mi-actions"></div>`;
  card.querySelector('.mi-desc').textContent = r.description;

  if (r.status === 'open') {
    const actions = card.querySelector('.mi-actions');
    const btn = document.createElement('button');
    btn.className = 'btn btn-primary btn-sm';
    btn.textContent = 'Mark fixed';
    btn.addEventListener('click', () => { btn.hidden = true; actions.appendChild(fixForm(r, () => { btn.hidden = false; })); });
    actions.appendChild(btn);
  }
  return card;
}

function fixForm(r, onCancel) {
  const f = document.createElement('form');
  f.className = 'fix-form';
  f.innerHTML = `
    <div class="form-row">
      <div class="form-group">
        <label>Fixed by *</label>
        <input type="text" name="by" maxlength="80" required />
      </div>
      <div class="form-group">
        <label>What was done</label>
        <input type="text" name="notes" maxlength="1000" placeholder="e.g. Replaced remote" />
      </div>
    </div>
    <p class="error-banner" hidden></p>
    <div class="fix-actions">
      <button type="button" class="btn btn-ghost btn-sm" data-act="cancel">Cancel</button>
      <button type="submit" class="btn btn-primary btn-sm">Confirm fixed${r.shut_down ? ' & reopen room' : ''}</button>
    </div>`;
  f.by.value = localStorage.getItem(NAME_KEY) || '';
  const err = f.querySelector('.error-banner');
  f.querySelector('[data-act="cancel"]').addEventListener('click', () => { f.remove(); onCancel(); });
  f.addEventListener('submit', async e => {
    e.preventDefault();
    const by = f.by.value.trim();
    if (!by) { err.textContent = 'Enter who fixed it.'; err.hidden = false; return; }
    const submit = f.querySelector('[type="submit"]');
    submit.disabled = true;
    const res = await markMaintenanceFixed(r, { fixed_by: by, fix_notes: f.notes.value.trim() });
    if (res.error) { submit.disabled = false; err.textContent = res.error; err.hidden = false; return; }
    allRooms = await getAllRooms();
    await loadReports();
  });
  setTimeout(() => f.by.focus(), 0);
  return f;
}

init();
