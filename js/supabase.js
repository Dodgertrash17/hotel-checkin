// ============================================================
//  supabase.js  —  shared Supabase client + data helpers
// ============================================================
//  The anon key is public by design. Data is protected by Row Level
//  Security: only users listed in public.staff can read or write.
//  See supabase/schema.sql.

const SUPABASE_URL  = 'https://pvnckvnfwvqicppemeup.supabase.co';
const SUPABASE_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB2bmNrdm5md3ZxaWNwcGVtZXVwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODEwMzkzNDcsImV4cCI6MjA5NjYxNTM0N30.q6RKMTjirgzBKrLE3AKrMjLyIsRd9Iv5kZTCOSpA5hk';

const { createClient } = supabase;
const db = createClient(SUPABASE_URL, SUPABASE_ANON);

// Room tax charged on every stay (12.5%)
const TAX_RATE = 0.125;

// ── Shared helpers ───────────────────────────────────────────

// Escape text before putting it inside innerHTML (prevents XSS from
// guest names, notes, etc.).
function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// 'YYYY-MM-DD' in the browser's local time zone
function localDateStr(d = new Date()) {
  return d.toLocaleDateString('en-CA');
}

// Add n days to a 'YYYY-MM-DD' string
function addDays(dateStr, n) {
  const d = new Date(dateStr + 'T12:00:00');
  d.setDate(d.getDate() + n);
  return localDateStr(d);
}

function isValidDateStr(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(new Date(s + 'T12:00:00'));
}

function nightsBetween(a, b) {
  return Math.max(1, Math.round((new Date(b + 'T12:00:00') - new Date(a + 'T12:00:00')) / 86400000));
}

function money(n) { return `$${Number(n || 0).toFixed(2)}`; }

// 'Dec 20'
function shortDate(dateStr) {
  return new Date(dateStr + 'T12:00:00').toLocaleDateString('default', { month: 'short', day: 'numeric' });
}
// 'Sunday, December 20, 2026'
function longDate(dateStr) {
  return new Date(dateStr + 'T12:00:00').toLocaleDateString('default', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
}

// Redirect to login unless there is a session. Returns the session or null.
async function requireSession() {
  const { data } = await db.auth.getSession();
  if (!data.session) {
    window.location.replace('login.html');
    return null;
  }
  await autoCheckoutPastStays();
  scheduleCheckoutSweep();
  return data.session;
}

// ── 11:00 AM checkout ────────────────────────────────────────
//  A night's stay ends at 11:00 AM (motel local time = this computer's
//  clock) on the departure day. Until then the guest still holds the
//  room; after that the stay is checked out automatically and the room
//  needs cleaning until staff press "Mark Clean".
const CHECKOUT_HOUR = 11;

function pastCheckoutTime(now = new Date()) {
  return now.getHours() >= CHECKOUT_HOUR;
}

function isInHouse(b) {
  return b.status === 'confirmed' || b.status === 'long-stay';
}

// Guest due out today who may still be in the room (before 11:00 AM)
function departingToday(b, date) {
  return isInHouse(b) && b.check_out === date && date === localDateStr() && !pastCheckoutTime();
}

// Check out every in-house stay whose checkout time has passed, and mark
// recently vacated rooms as needing cleaning. Returns how many changed.
async function autoCheckoutPastStays() {
  const today = localDateStr();
  let q = db.from('bookings').select('id, room_id, check_out').in('status', ['confirmed', 'long-stay']);
  q = pastCheckoutTime() ? q.lte('check_out', today) : q.lt('check_out', today);
  const { data, error } = await q;
  if (error) { console.error('autoCheckoutPastStays:', error); return 0; }
  if (data.length === 0) return 0;

  const { error: upErr } = await db
    .from('bookings')
    .update({ status: 'checked-out' })
    .in('id', data.map(b => b.id))
    .in('status', ['confirmed', 'long-stay']);
  if (upErr) { console.error('autoCheckoutPastStays (update):', upErr); return 0; }

  // Only rooms left in the last day need cleaning; very old stays that were
  // never checked out just get closed.
  const dirty = [...new Set(data.filter(b => b.check_out >= addDays(today, -1)).map(b => b.room_id))];
  if (dirty.length) {
    const { error: roomErr } = await db.from('rooms').update({ needs_cleaning: true }).in('id', dirty);
    if (roomErr) console.error('autoCheckoutPastStays (rooms):', roomErr);
  }
  return data.length;
}

// If the page stays open past 11:00 AM, run the checkout and tell the page
// (pages listen for the 'stays-updated' event and reload their data).
function scheduleCheckoutSweep() {
  const now = new Date();
  const next = new Date(now);
  next.setHours(CHECKOUT_HOUR, 0, 30, 0);
  if (next <= now) next.setDate(next.getDate() + 1);
  setTimeout(async () => {
    await autoCheckoutPastStays();
    document.dispatchEvent(new CustomEvent('stays-updated'));
    scheduleCheckoutSweep();
  }, next - now);
}

// Sign out after 10 minutes without activity
function startInactivityTimer(minutes = 10) {
  let timer;
  const reset = () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      await db.auth.signOut();
      window.location.replace('login.html');
    }, minutes * 60 * 1000);
  };
  ['click', 'mousemove', 'keydown', 'scroll', 'touchstart'].forEach(evt => {
    document.addEventListener(evt, reset, { passive: true });
  });
  reset();
}

// ── Data model ───────────────────────────────────────────────
//  check_in  = arrival day
//  check_out = departure day (the guest does NOT stay that night)
//  A booking holds a room on day D when check_in <= D < check_out.
//  'cancelled' never holds a room. 'checked-out' held the room only on
//  past days (its check_out is moved to the day the guest left).
//
//  Room status on a day (colours from the owner's slides):
//    down      – room is out of service (red), today and later
//    occupied  – guest checked in (brown)
//    reserved  – booked, guest not checked in yet (blue)
//    cleaning  – guest left, room needs cleaning before it can be sold
//                tonight (yellow). Only shown for today: staff mark it
//                clean by hand. Future days still count it as available.
//    available – free (white)

const ROOM_STATUS = {
  available: { label: 'Available', cls: 'st-available' },
  occupied:  { label: 'Occupied',  cls: 'st-occupied'  },
  reserved:  { label: 'Reserved',  cls: 'st-reserved'  },
  cleaning:  { label: 'Needs Cleaning', cls: 'st-cleaning' },
  down:      { label: 'Down',      cls: 'st-down'      },
};

function bookingState(b) {
  return (b.status === 'reserved' || b.status === 'pending') ? 'reserved' : 'occupied';
}

// Does booking b hold its room on date?
function bookingHoldsDate(b, date) {
  if (b.status === 'cancelled') return false;
  if (!(b.check_in <= date && date < b.check_out)) return false;
  if (b.status === 'checked-out' && date >= localDateStr()) return false;
  return true;
}

function roomStatusOn(room, booking, date) {
  if (booking) return bookingState(booking);
  if (room.out_of_service && date >= localDateStr()) return 'down';
  if (room.needs_cleaning && date === localDateStr()) return 'cleaning';
  return 'available';
}

async function getAllRooms() {
  const { data, error } = await db
    .from('rooms')
    .select('*')
    .order('room_number', { ascending: true });
  if (error) { console.error('getAllRooms:', error); return []; }
  return data;
}

async function getRoomByNumber(roomNumber) {
  const { data, error } = await db.from('rooms').select('*').eq('room_number', roomNumber).maybeSingle();
  if (error) { console.error('getRoomByNumber:', error); return null; }
  return data;
}

async function updateRoom(roomId, fields) {
  const { error } = await db.from('rooms').update(fields).eq('id', roomId);
  if (error) { console.error('updateRoom:', error); return error.message; }
  return null;
}

// Non-cancelled bookings that overlap [from, toExclusive), with guest + room.
// Returns null on error.
async function getBookingsBetween(from, toExclusive, roomId = null) {
  let q = db
    .from('bookings')
    .select(`*, rooms ( id, room_number, room_type, base_price ), guests ( id, full_name, email, phone )`)
    .lt('check_in', toExclusive)
    .gt('check_out', from)
    .neq('status', 'cancelled')
    .order('check_in', { ascending: true });
  if (roomId) q = q.eq('room_id', roomId);
  const { data, error } = await q;
  if (error) { console.error('getBookingsBetween:', error); return null; }
  return data;
}

// { room_id: booking } for the bookings holding a room on date
async function getBookingMapForDate(date) {
  const bookings = await getBookingsBetween(date, addDays(date, 1));
  if (bookings === null) return null;
  const map = {};
  bookings.filter(b => bookingHoldsDate(b, date)).forEach(b => { map[b.room_id] = b; });
  return map;
}

// Returns { booking } on success or { error } with a readable message.
async function createBooking(fields) {
  const row = {
    room_id: fields.room_id,
    guest_id: fields.guest_id,
    check_in: fields.check_in,
    check_out: fields.check_out,
    nightly_rate: fields.nightly_rate ?? null,
    tax_amount: fields.tax_amount ?? null,
    total_price: fields.total_price,
    payment_method: fields.payment_method || null,
    card_type: fields.card_type || null,
    status: fields.status || 'confirmed',
    notes: fields.notes || null,
  };
  const { data, error } = await db.from('bookings').insert([row]).select();
  if (error) {
    console.error('createBooking:', error);
    if (error.code === '23P01') return { error: 'This room is already booked for some of those nights.' };
    return { error: error.message };
  }
  return { booking: data[0] };
}

// Reuse a guest when the email matches (and refresh their name/phone);
// otherwise create a new guest. Guests without email are always new.
async function upsertGuest({ full_name, email, phone }) {
  email = email ? email.toLowerCase() : null;
  if (email) {
    const { data: existing, error: findErr } = await db
      .from('guests')
      .select('*')
      .eq('email', email)
      .maybeSingle();
    if (findErr) { console.error('upsertGuest (find):', findErr); return null; }
    if (existing) {
      const { data, error } = await db
        .from('guests')
        .update({ full_name, phone: phone || existing.phone })
        .eq('id', existing.id)
        .select();
      if (error) { console.error('upsertGuest (update):', error); return existing; }
      return data[0];
    }
  }
  const { data, error } = await db
    .from('guests')
    .insert([{ full_name, email, phone: phone || null }])
    .select();
  if (error) { console.error('upsertGuest:', error); return null; }
  return data[0];
}

// Reserved guest has arrived.
async function checkInBooking(bookingId) {
  const { error } = await db.from('bookings').update({ status: 'confirmed' }).eq('id', bookingId);
  if (error) { console.error('checkInBooking:', error); return error.message; }
  return null;
}

// Guest left: keep the sale, free the room from today on, and flag the
// room as needing cleaning.
async function checkOutBooking(booking) {
  const today = localDateStr();
  // check_out must stay after check_in
  let newCheckOut = booking.check_out;
  if (today < booking.check_out) newCheckOut = today > booking.check_in ? today : addDays(booking.check_in, 1);
  const { error } = await db
    .from('bookings')
    .update({ status: 'checked-out', check_out: newCheckOut })
    .eq('id', booking.id);
  if (error) { console.error('checkOutBooking:', error); return error.message; }
  const roomErr = await updateRoom(booking.room_id, { needs_cleaning: true });
  if (roomErr) return 'Guest checked out, but the room could not be marked for cleaning: ' + roomErr;
  return null;
}

// Housekeeping: mark a room clean (ready to sell) or dirty.
async function setRoomCleaning(roomId, needsCleaning) {
  return updateRoom(roomId, { needs_cleaning: needsCleaning });
}

// Booking was a mistake / no-show: remove it from occupancy AND sales.
async function cancelBooking(bookingId) {
  const { error } = await db
    .from('bookings')
    .update({ status: 'cancelled' })
    .eq('id', bookingId);
  if (error) { console.error('cancelBooking:', error); return error.message; }
  return null;
}

// Guests whose stay starts on `date` (not cancelled), by room number
async function getArrivals(date) {
  const { data, error } = await db
    .from('bookings')
    .select('id, status, check_in, check_out, rooms ( room_number ), guests ( full_name, phone )')
    .eq('check_in', date)
    .neq('status', 'cancelled');
  if (error) { console.error('getArrivals:', error); return null; }
  return data.sort((a, b) => (a.rooms?.room_number || 0) - (b.rooms?.room_number || 0));
}

// ── Special events ───────────────────────────────────────────
async function getEventsBetween(from, to) {
  const { data, error } = await db
    .from('special_events')
    .select('*')
    .gte('event_date', from)
    .lte('event_date', to)
    .order('event_date', { ascending: true });
  if (error) { console.error('getEventsBetween:', error); return []; }
  return data;
}

async function addEvent({ event_date, title, notes }) {
  const { error } = await db.from('special_events').insert([{ event_date, title, notes: notes || null }]);
  if (error) { console.error('addEvent:', error); return error.message; }
  return null;
}

async function deleteEvent(id) {
  const { error } = await db.from('special_events').delete().eq('id', id);
  if (error) { console.error('deleteEvent:', error); return error.message; }
  return null;
}

// ── Damage / repair log ──────────────────────────────────────
//  Cleaning staff log anything broken in a room. A report can shut the
//  room down (rooms.out_of_service) until every such report is fixed.

const MAINT_CATEGORIES = {
  remote:       'TV remote',
  tv:           'TV',
  furniture:    'Furniture',
  plumbing:     'Plumbing (toilet, sink, shower)',
  electrical:   'Lights / outlets',
  'heating-ac': 'Heating / AC',
  appliance:    'Fridge / microwave',
  other:        'Other',
};

function maintCategoryLabel(c) { return MAINT_CATEGORIES[c] || c; }

// Short text shown as the room's "down" reason
function maintDownNote(r) {
  const text = `${maintCategoryLabel(r.category)}: ${r.description}`;
  return text.length > 140 ? text.slice(0, 137) + '…' : text;
}

// Reports newest first. status: 'open' | 'fixed' | null (all). Returns null on error.
async function getMaintenanceReports({ status = null, roomId = null, limit = 500 } = {}) {
  let q = db
    .from('maintenance_reports')
    .select('*, rooms ( id, room_number, out_of_service )')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (status) q = q.eq('status', status);
  if (roomId) q = q.eq('room_id', roomId);
  const { data, error } = await q;
  if (error) { console.error('getMaintenanceReports:', error); return null; }
  return data;
}

// Log a problem; when shut_down is true the room is taken out of service.
// Returns an error message or null.
async function logMaintenanceReport({ room_id, category, description, reported_by, shut_down }) {
  const row = { room_id, category, description, reported_by, shut_down: !!shut_down };
  const { data, error } = await db.from('maintenance_reports').insert([row]).select();
  if (error) { console.error('logMaintenanceReport:', error); return error.message; }
  if (shut_down) {
    const roomErr = await updateRoom(room_id, { out_of_service: true, out_of_service_note: maintDownNote(data[0]) });
    if (roomErr) return 'The problem was logged, but the room could not be shut down: ' + roomErr;
  }
  return null;
}

// Mark a report fixed. If no other open report is keeping the room shut,
// the room goes back in service. Returns { error } or { reopened }.
async function markMaintenanceFixed(report, { fixed_by, fix_notes }) {
  const { error } = await db
    .from('maintenance_reports')
    .update({ status: 'fixed', fixed_at: new Date().toISOString(), fixed_by, fix_notes: fix_notes || null })
    .eq('id', report.id);
  if (error) { console.error('markMaintenanceFixed:', error); return { error: error.message }; }
  if (!report.shut_down) return { reopened: false };

  const { data: stillOpen, error: openErr } = await db
    .from('maintenance_reports')
    .select('*')
    .eq('room_id', report.room_id)
    .eq('status', 'open')
    .eq('shut_down', true)
    .order('created_at', { ascending: false });
  if (openErr) { console.error('markMaintenanceFixed (open):', openErr); return { error: 'Marked fixed, but could not check the room: ' + openErr.message }; }

  const fields = stillOpen.length === 0
    ? { out_of_service: false, out_of_service_note: null }
    : { out_of_service: true, out_of_service_note: maintDownNote(stillOpen[0]) };
  const roomErr = await updateRoom(report.room_id, fields);
  if (roomErr) return { error: 'Marked fixed, but the room status could not be updated: ' + roomErr };
  return { reopened: stillOpen.length === 0 };
}

// Tax contained in a tax-included amount
function taxIncluded(total) {
  return Math.round((Number(total || 0) - Number(total || 0) / (1 + TAX_RATE)) * 100) / 100;
}

// Price breakdown for a booking. Rates are quoted WITH tax included
// (e.g. $130/night). Older bookings saved before the breakdown existed
// only have total_price, so their tax is worked out from the total.
function priceBreakdown(b) {
  const nights = nightsBetween(b.check_in, b.check_out);
  const total  = Number(b.total_price || 0);
  const known  = b.tax_amount != null;
  const tax    = known ? Number(b.tax_amount) : taxIncluded(total);
  const rate   = b.nightly_rate != null ? Number(b.nightly_rate) : total / nights;
  return { nights, rate, subtotal: Math.round((total - tax) * 100) / 100, tax, total, known };
}

function paymentLabel(b) {
  if (b.payment_method === 'card') return b.card_type ? `Card (${b.card_type})` : 'Card';
  if (b.payment_method === 'cash') return 'Cash';
  return 'Not paid yet';
}

function statusText(b) {
  return { confirmed: 'checked in', pending: 'reserved', 'long-stay': 'long stay' }[b.status] || b.status;
}

// Every booking ever made for one room (cancelled included), newest first.
async function getRoomHistory(roomId) {
  const { data, error } = await db
    .from('bookings')
    .select(`*, rooms ( id, room_number, room_type ), guests ( id, full_name, email, phone )`)
    .eq('room_id', roomId)
    .order('check_in', { ascending: false });
  if (error) { console.error('getRoomHistory:', error); return null; }
  return data;
}

// ── CSV export (opens in Excel) ──────────────────────────────
function csvCell(v) {
  let s = String(v ?? '');
  // Stop spreadsheet formulas sneaking in through guest names or notes
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

// One row per booking plus a TOTAL row. Cancelled bookings are listed
// but left out of the totals.
function bookingsToCsvLines(bookings) {
  const lines = [['Check-In', 'Check-Out', 'Nights', 'Room', 'Guest', 'Phone', 'Status', 'Payment',
                  'Room Charge (before tax)', `Room Tax (${(TAX_RATE * 100).toFixed(1)}%)`, 'Total', 'Tax Estimated', 'Notes']];
  let count = 0, nights = 0, net = 0, tax = 0, total = 0;
  bookings.forEach(b => {
    const p = priceBreakdown(b);
    if (b.status !== 'cancelled') { count++; nights += p.nights; net += p.subtotal; tax += p.tax; total += p.total; }
    lines.push([
      b.check_in, b.check_out, p.nights,
      b.rooms ? b.rooms.room_number : '',
      b.guests ? b.guests.full_name : '',
      b.guests ? b.guests.phone : '',
      statusText(b), paymentLabel(b),
      p.subtotal.toFixed(2), p.tax.toFixed(2), p.total.toFixed(2),
      p.known ? '' : 'yes', b.notes || '',
    ]);
  });
  lines.push(['TOTAL', '', nights, '', `${count} booking${count !== 1 ? 's' : ''}`, '', '', '',
              net.toFixed(2), tax.toFixed(2), total.toFixed(2), '', '']);
  return lines;
}

function downloadCsv(filename, lines) {
  const csv = '\ufeff' + lines.map(r => r.map(csvCell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
