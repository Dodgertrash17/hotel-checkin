// ============================================================
//  booking.js  —  shared "Book this room" modal
//  Usage: openBookingModal(room, 'YYYY-MM-DD', onSavedCallback)
// ============================================================

(function () {
  const html = `
  <div id="booking-modal" class="modal-overlay">
    <div class="modal" role="dialog" aria-labelledby="modal-room-title">
      <h3 id="modal-room-title">Book Room</h3>
      <form id="booking-form">
        <div class="form-group">
          <label for="f-name">Guest Name *</label>
          <input id="f-name" type="text" placeholder="Full name" required />
        </div>
        <div class="form-row">
          <div class="form-group">
            <label for="f-email">Email</label>
            <input id="f-email" type="email" placeholder="email@example.com" />
          </div>
          <div class="form-group">
            <label for="f-phone">Phone</label>
            <input id="f-phone" type="tel" placeholder="+1-555-0100" />
          </div>
        </div>
        <div class="form-row">
          <div class="form-group">
            <label for="f-checkin">Check-In *</label>
            <input id="f-checkin" type="date" required />
          </div>
          <div class="form-group">
            <label for="f-nights">Nights *</label>
            <input id="f-nights" type="number" min="1" step="1" value="1" required />
          </div>
        </div>
        <div class="form-group">
          <label for="f-status">Guest status</label>
          <select id="f-status">
            <option value="confirmed">Checked in now (occupied)</option>
            <option value="reserved">Reservation, not arrived yet</option>
            <option value="long-stay">Checked in, long stay / monthly</option>
          </select>
        </div>
        <div class="form-row">
          <div class="form-group">
            <label for="f-rate">Nightly Rate, tax included ($) *</label>
            <input id="f-rate" type="number" min="0" step="0.01" required />
          </div>
          <div class="form-group">
            <label for="f-payment">Payment Type</label>
            <select id="f-payment">
              <option value="">Not paid yet</option>
              <option value="cash">Cash</option>
              <option value="card">Card</option>
            </select>
          </div>
        </div>
        <div class="form-group" id="f-card-wrap" hidden>
          <label for="f-card">Card</label>
          <select id="f-card">
            <option>Visa</option>
            <option>Mastercard</option>
            <option>American Express</option>
            <option>Discover</option>
            <option>Debit</option>
            <option>Other</option>
          </select>
        </div>
        <div class="price-summary" id="f-summary"></div>
        <div class="form-group">
          <label for="f-notes">Notes</label>
          <textarea id="f-notes" rows="2" placeholder="Any special requests…"></textarea>
        </div>
        <div class="modal-actions">
          <button type="button" class="btn btn-ghost" id="modal-close">Cancel</button>
          <button type="submit" class="btn btn-primary">Save Booking</button>
        </div>
      </form>
    </div>
  </div>`;
  document.body.insertAdjacentHTML('beforeend', html);

  const modal = document.getElementById('booking-modal');
  const form  = document.getElementById('booking-form');
  const $ = id => document.getElementById(id);
  let activeRoom = null;
  let onSaved = null;

  function calc() {
    const nights = parseInt($('f-nights').value, 10) || 0;
    const rate   = parseFloat($('f-rate').value) || 0;
    // Rates are quoted with tax included: tax is the part of the total above the pre-tax price
    const total    = Math.round(rate * nights * 100) / 100;
    const tax      = Math.round((total - total / (1 + TAX_RATE)) * 100) / 100;
    return { nights, rate, subtotal: Math.round((total - tax) * 100) / 100, tax, total };
  }

  function renderSummary() {
    const c = calc();
    const checkIn = $('f-checkin').value;
    const leave = checkIn && c.nights > 0 ? ` · leaves ${shortDate(addDays(checkIn, c.nights))}` : '';
    $('f-summary').innerHTML = `
      <div><span>${money(c.rate)} × ${c.nights} night${c.nights !== 1 ? 's' : ''}${escapeHtml(leave)}</span><span>${money(c.total)}</span></div>
      <div class="muted"><span>Room before tax</span><span>${money(c.subtotal)}</span></div>
      <div class="muted"><span>Includes room tax ${(TAX_RATE * 100).toFixed(1)}%</span><span>${money(c.tax)}</span></div>
      <div class="total"><span>Total</span><span>${money(c.total)}</span></div>`;
  }

  ['f-nights', 'f-rate', 'f-checkin'].forEach(id => $(id).addEventListener('input', renderSummary));
  $('f-payment').addEventListener('change', () => { $('f-card-wrap').hidden = $('f-payment').value !== 'card'; });

  window.openBookingModal = function (room, date, savedCallback) {
    activeRoom = room;
    onSaved = savedCallback;
    $('modal-room-title').textContent = `Book Room ${room.room_number} (${room.room_type})`;
    form.reset();
    $('f-checkin').value = date;
    $('f-nights').value  = 1;
    $('f-rate').value    = Number(room.base_price).toFixed(2);
    $('f-status').value  = date > localDateStr() ? 'reserved' : 'confirmed';
    $('f-card-wrap').hidden = true;
    renderSummary();
    modal.classList.add('open');
    $('f-name').focus();
  };

  function closeModal() {
    modal.classList.remove('open');
    activeRoom = null;
  }
  $('modal-close').addEventListener('click', closeModal);
  modal.addEventListener('click', e => { if (e.target === modal) closeModal(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && modal.classList.contains('open')) closeModal(); });

  form.addEventListener('submit', async e => {
    e.preventDefault();
    const checkIn = $('f-checkin').value;
    const name    = $('f-name').value.trim();
    const c       = calc();
    if (!checkIn || c.nights < 1 || !name) { alert('Please fill in guest name, check-in date and number of nights.'); return; }
    if (!($('f-rate').value !== '' && c.rate >= 0)) { alert('Please enter the room rate.'); return; }

    const payment = $('f-payment').value || null;
    const submitBtn = form.querySelector('[type=submit]');
    submitBtn.textContent = 'Saving…';
    submitBtn.disabled = true;
    try {
      const guest = await upsertGuest({ full_name: name, email: $('f-email').value.trim(), phone: $('f-phone').value.trim() });
      if (!guest) throw new Error('Could not save guest');
      const { error } = await createBooking({
        room_id:        activeRoom.id,
        guest_id:       guest.id,
        check_in:       checkIn,
        check_out:      addDays(checkIn, c.nights),   // departure day
        nightly_rate:   c.rate.toFixed(2),
        tax_amount:     c.tax.toFixed(2),
        total_price:    c.total.toFixed(2),
        payment_method: payment,
        card_type:      payment === 'card' ? $('f-card').value : null,
        status:         $('f-status').value,
        notes:          $('f-notes').value.trim(),
      });
      if (error) throw new Error(error);
      const cb = onSaved;
      closeModal();
      if (cb) await cb();
    } catch (err) {
      alert('Error saving booking: ' + err.message);
    } finally {
      submitBtn.textContent = 'Save Booking';
      submitBtn.disabled = false;
    }
  });
})();
