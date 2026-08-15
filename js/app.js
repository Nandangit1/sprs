/* ==========================================================================
   SPRS - app.js
   Dashboard rendering, the medicine form, search and filtering, the schedule
   view, the profile page and the reminder engine.
   ========================================================================== */

(function () {
  'use strict';

  const esc = SPRS.escapeHtml;

  let editingId = null;      // medicine currently being edited, or null
  let pendingTimes = [];     // reminder times staged in the form
  let selectedDays = [];     // day keys staged in the form
  let filterText = '';
  let filterStatus = 'all';

  /* ======================================================================
     Reminder engine
     ====================================================================== */
  const Reminders = (function () {
    const CHECK_INTERVAL_MS = 20000;
    const fired = new Set();
    let timer = null;
    let audioCtx = null;

    function permissionState() {
      if (!('Notification' in window)) return 'unsupported';
      return Notification.permission;
    }

    function requestPermission() {
      if (!('Notification' in window)) {
        SPRS.toast('This browser does not support desktop notifications. In-app reminders still work.', 'warning', 6000);
        return;
      }
      if (Notification.permission === 'granted') {
        SPRS.toast('Desktop notifications are already enabled.', 'info');
        renderPermissionNotice();
        return;
      }
      if (Notification.permission === 'denied') {
        SPRS.toast('Notifications are blocked for this site. Enable them in your browser settings to get desktop alerts.', 'warning', 7000);
        return;
      }
      Notification.requestPermission().then(function (result) {
        renderPermissionNotice();
        if (result === 'granted') SPRS.toast('Desktop notifications enabled.', 'success');
        else SPRS.toast('Notifications not enabled. In-app reminders will still appear while SPRS is open.', 'warning', 6000);
      });
    }

    function renderPermissionNotice() {
      const box = document.getElementById('notifyNotice');
      if (!box) return;
      const state = permissionState();
      if (state === 'granted') {
        box.innerHTML = '<span class="badge badge-success">Notifications on</span>';
      } else if (state === 'denied') {
        box.innerHTML = '<span class="badge badge-danger">Notifications blocked</span>';
      } else if (state === 'unsupported') {
        box.innerHTML = '<span class="badge badge-muted">Notifications unsupported</span>';
      } else {
        box.innerHTML = '<button class="btn btn-secondary btn-sm" id="enableNotifyBtn">Enable notifications</button>';
        const btn = document.getElementById('enableNotifyBtn');
        if (btn) btn.addEventListener('click', requestPermission);
      }
    }

    /** Short two-tone chime generated in the browser - no network needed. */
    function playChime() {
      try {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return;
        audioCtx = audioCtx || new Ctx();
        if (audioCtx.state === 'suspended') audioCtx.resume();
        [0, 0.22].forEach(function (offset, index) {
          const osc = audioCtx.createOscillator();
          const gain = audioCtx.createGain();
          osc.type = 'sine';
          osc.frequency.value = index === 0 ? 880 : 1180;
          const start = audioCtx.currentTime + offset;
          gain.gain.setValueAtTime(0.0001, start);
          gain.gain.exponentialRampToValueAtTime(0.32, start + 0.02);
          gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.2);
          osc.connect(gain); gain.connect(audioCtx.destination);
          osc.start(start); osc.stop(start + 0.22);
        });
      } catch (err) { console.warn('SPRS: chime unavailable', err); }
    }

    function showBanner(dose) {
      const banner = document.getElementById('reminderBanner');
      if (!banner) return;
      banner.innerHTML =
        '<h2 style="margin-bottom:4px">💊 Time for ' + esc(dose.name) + '</h2>' +
        '<p class="muted" style="margin-bottom:12px">' +
          esc(dose.time) + (dose.dosage ? ' &middot; ' + esc(dose.dosage) : '') +
          (dose.instructions ? '<br>' + esc(dose.instructions) : '') +
        '</p>' +
        '<div class="btn-row">' +
          '<button class="btn btn-primary btn-sm" data-dose-action="taken">Mark as taken</button>' +
          '<button class="btn btn-secondary btn-sm" data-dose-action="skipped">Skip</button>' +
          '<button class="btn btn-ghost btn-sm" data-dose-action="dismiss">Dismiss</button>' +
        '</div>';
      banner.hidden = false;

      banner.querySelectorAll('[data-dose-action]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          const action = btn.getAttribute('data-dose-action');
          if (action === 'taken')   Medicines.markTaken(dose.medId, dose.dateStr, dose.time);
          if (action === 'skipped') Medicines.markSkipped(dose.medId, dose.dateStr, dose.time);
          banner.hidden = true;
          if (action !== 'dismiss') { SPRS.toast('Dose recorded.', 'success'); renderDashboard(); }
        });
      });
    }

    function check() {
      const now = Date.now();
      Medicines.dosesForDate(new Date()).forEach(function (dose) {
        if (dose.status !== 'upcoming') return;
        const key = dose.medId + '|' + dose.dateStr + '|' + dose.time;
        if (fired.has(key)) return;

        const delta = now - dose.due.getTime();
        // Fire once the dose is due, within a five minute window.
        if (delta < 0 || delta > 5 * 60 * 1000) return;

        fired.add(key);
        const med = Medicines.byId(dose.medId);
        const mode = med ? med.notify : 'both';

        if (mode === 'popup' || mode === 'both') {
          showBanner(dose);
          if (permissionState() === 'granted') {
            try {
              new Notification('Time to take ' + dose.name, {
                body: dose.dosage ? dose.dosage + ' at ' + dose.time : 'Scheduled for ' + dose.time,
                tag: key
              });
            } catch (err) { console.warn('SPRS: notification failed', err); }
          }
        }
        if (mode === 'sound' || mode === 'both') playChime();
      });
    }

    function start() {
      if (timer) return;
      renderPermissionNotice();
      check();
      timer = window.setInterval(check, CHECK_INTERVAL_MS);
    }

    return { start: start, requestPermission: requestPermission, renderPermissionNotice: renderPermissionNotice };
  })();

  /* ======================================================================
     Rendering helpers
     ====================================================================== */
  function statusBadge(status) {
    const map = {
      taken:    ['badge-success', 'Taken'],
      missed:   ['badge-danger',  'Missed'],
      skipped:  ['badge-muted',   'Skipped'],
      upcoming: ['badge-info',    'Upcoming']
    };
    const entry = map[status] || map.upcoming;
    return '<span class="badge ' + entry[0] + '">' + entry[1] + '</span>';
  }

  function emptyState(icon, message) {
    return '<div class="empty-state"><span class="empty-icon" aria-hidden="true">' + icon + '</span>' +
           '<p class="mb-0">' + esc(message) + '</p></div>';
  }

  function doseRow(dose, showDate) {
    const actions = dose.status === 'taken' || dose.status === 'skipped'
      ? '<button class="btn btn-ghost btn-sm" data-act="undo" data-med="' + esc(dose.medId) + '" data-date="' + esc(dose.dateStr) + '" data-time="' + esc(dose.time) + '">Undo</button>'
      : '<button class="btn btn-primary btn-sm" data-act="take" data-med="' + esc(dose.medId) + '" data-date="' + esc(dose.dateStr) + '" data-time="' + esc(dose.time) + '">Take</button>' +
        '<button class="btn btn-secondary btn-sm" data-act="skip" data-med="' + esc(dose.medId) + '" data-date="' + esc(dose.dateStr) + '" data-time="' + esc(dose.time) + '">Skip</button>';

    return '<li class="dose-item is-' + dose.status + '">' +
      '<span class="dose-time">' + esc(dose.time) + '</span>' +
      '<div class="dose-body">' +
        '<div class="med-name">' + esc(dose.name) + '</div>' +
        '<div class="med-meta">' +
          (showDate ? esc(SPRS.friendlyDate(dose.date)) + ' &middot; ' : '') +
          (dose.dosage ? esc(dose.dosage) : 'No dosage noted') +
        '</div>' +
      '</div>' +
      statusBadge(dose.status) +
      '<div class="dose-actions">' + actions + '</div>' +
    '</li>';
  }

  function stockMarkup(med) {
    const state = Medicines.stockState(med);
    if (state === 'none') return '<div class="med-meta">Stock not tracked</div>';
    const labels = {
      out: ['badge-danger', 'Out of stock'],
      low: ['badge-warning', 'Low stock'],
      ok:  ['badge-success', 'In stock']
    };
    const cls = { out: 'stock-out', low: 'stock-low', ok: 'stock-ok' }[state];
    return '<div class="med-meta">' + med.remaining + ' of ' + med.quantity + ' left ' +
             '<span class="badge ' + labels[state][0] + '">' + labels[state][1] + '</span>' +
           '</div>' +
           '<div class="stock-meter"><div class="stock-fill ' + cls + '" style="width:' + Medicines.stockPercent(med) + '%"></div></div>';
  }

  /* ======================================================================
     Dashboard
     ====================================================================== */
  function renderDashboard() {
    const summary = Medicines.todaySummary();
    const stock = Medicines.stockSummary();
    const next = Medicines.nextDose();

    setText('statActive', stock.active);
    setText('statTaken', summary.taken + ' / ' + summary.total);
    setText('statMissed', summary.missed);
    setText('statLow', stock.low + stock.out);
    setText('statNext', next ? next.time : '—');
    setText('statNextLabel', next ? next.name + ' · ' + SPRS.friendlyDate(next.date) : 'Nothing scheduled');

    renderTodayList(summary.doses);
    renderUpcomingList();
    renderMedicineList();
    renderActivity();
  }

  function setText(id, value) {
    const el = document.getElementById(id);
    if (el) el.textContent = value;
  }

  function renderTodayList(doses) {
    const el = document.getElementById('todayList');
    if (!el) return;
    el.innerHTML = doses.length
      ? doses.map(function (d) { return doseRow(d, false); }).join('')
      : emptyState('📅', 'No doses scheduled for today.');
  }

  function renderUpcomingList() {
    const el = document.getElementById('upcomingList');
    if (!el) return;
    const upcoming = Medicines.upcomingDoses(5);
    el.innerHTML = upcoming.length
      ? upcoming.map(function (d) { return doseRow(d, true); }).join('')
      : emptyState('⏰', 'No upcoming reminders in the next 7 days.');
  }

  function renderActivity() {
    const el = document.getElementById('activityList');
    if (!el) return;
    const entries = Medicines.recentActivity(6);
    el.innerHTML = entries.length
      ? entries.map(function (a) {
          return '<li class="dose-item is-' + a.status + '">' +
            '<div class="dose-body"><div class="med-name">' + esc(a.name) + '</div>' +
            '<div class="med-meta">' + esc(a.dateStr) + ' at ' + esc(a.time) + '</div></div>' +
            statusBadge(a.status) + '</li>';
        }).join('')
      : emptyState('📝', 'No medication activity recorded yet.');
  }

  function renderMedicineList() {
    const el = document.getElementById('medList');
    if (!el) return;

    let meds = Medicines.list();
    if (filterText) {
      const needle = filterText.toLowerCase();
      meds = meds.filter(function (m) {
        return m.name.toLowerCase().indexOf(needle) !== -1 ||
               (m.dosage || '').toLowerCase().indexOf(needle) !== -1 ||
               (m.notes || '').toLowerCase().indexOf(needle) !== -1;
      });
    }
    if (filterStatus !== 'all') {
      meds = meds.filter(function (m) { return Medicines.stockState(m) === filterStatus; });
    }

    const count = document.getElementById('medCount');
    if (count) count.textContent = meds.length + (meds.length === 1 ? ' medicine' : ' medicines');

    if (!meds.length) {
      el.innerHTML = Medicines.list().length
        ? emptyState('🔍', 'No medicines match your search.')
        : emptyState('💊', 'No medicines yet. Add your first one using the form.');
      return;
    }

    el.innerHTML = meds.map(function (m) {
      const dayLabels = m.days.map(function (d) {
        return SPRS.DAY_NAMES[SPRS.DAY_KEYS.indexOf(d)];
      }).join(', ');
      return '<li class="med-item">' +
        '<div class="med-top">' +
          '<div style="min-width:0">' +
            '<div class="med-name">' + esc(m.name) + (m.dosage ? ' <span class="muted">' + esc(m.dosage) + '</span>' : '') + '</div>' +
            '<div class="med-meta">' + esc(dayLabels) + ' &middot; ' + m.times.map(esc).join(', ') + '</div>' +
            (m.instructions ? '<div class="med-meta">' + esc(m.instructions) + '</div>' : '') +
            '<div class="med-meta">From ' + esc(m.startDate) + (m.endDate ? ' to ' + esc(m.endDate) : ' (ongoing)') + '</div>' +
            stockMarkup(m) +
          '</div>' +
          '<div class="med-actions">' +
            '<button class="btn btn-secondary btn-sm" data-act="edit" data-med="' + esc(m.id) + '">Edit</button>' +
            '<button class="btn btn-danger btn-sm" data-act="delete" data-med="' + esc(m.id) + '">Delete</button>' +
          '</div>' +
        '</div>' +
      '</li>';
    }).join('');
  }

  /* ======================================================================
     Medicine form
     ====================================================================== */
  function renderTimeChips() {
    const el = document.getElementById('timesList');
    if (!el) return;
    el.innerHTML = pendingTimes.length
      ? pendingTimes.map(function (t, i) {
          return '<span class="chip">' + esc(t) +
                 '<button type="button" data-remove-time="' + i + '" aria-label="Remove ' + esc(t) + '">×</button></span>';
        }).join('')
      : '<span class="muted">No times added yet.</span>';
  }

  function renderDayToggles() {
    document.querySelectorAll('.day-toggle').forEach(function (btn) {
      const active = selectedDays.indexOf(btn.getAttribute('data-day')) !== -1;
      btn.setAttribute('aria-pressed', String(active));
    });
  }

  function addTime() {
    SPRS.setFieldError('medTimes', '');
    const hourEl = document.getElementById('medHour');
    const minEl  = document.getElementById('medMinute');
    const hour = hourEl.value.trim();
    const minute = minEl.value.trim();
    const period = document.getElementById('medPeriod').value;

    if (hour === '' || minute === '') {
      SPRS.setFieldError('medTimes', 'Enter both hour and minute before adding a time.');
      return;
    }
    const h = Number(hour), m = Number(minute);
    if (!Number.isInteger(h) || h < 1 || h > 12) {
      SPRS.setFieldError('medTimes', 'Hour must be between 1 and 12.');
      return;
    }
    if (!Number.isInteger(m) || m < 0 || m > 59) {
      SPRS.setFieldError('medTimes', 'Minute must be between 0 and 59.');
      return;
    }

    const label = SPRS.formatTime(h, m, period);
    if (pendingTimes.indexOf(label) !== -1) {
      SPRS.setFieldError('medTimes', 'That time is already on the list.');
      return;
    }
    pendingTimes.push(label);
    pendingTimes.sort(function (a, b) { return SPRS.timeToMinutes(a) - SPRS.timeToMinutes(b); });
    hourEl.value = ''; minEl.value = '';
    renderTimeChips();
    hourEl.focus();
  }

  function resetForm() {
    editingId = null;
    pendingTimes = [];
    selectedDays = [];
    const form = document.getElementById('medForm');
    if (form) form.reset();
    document.getElementById('medStart').value = SPRS.dateKey(new Date());
    SPRS.clearErrors(form || document);
    renderTimeChips();
    renderDayToggles();
    setText('medFormTitle', 'Add medicine');
    const submit = document.getElementById('medSubmit');
    if (submit) submit.textContent = 'Save medicine';
    const cancel = document.getElementById('medCancel');
    if (cancel) cancel.hidden = true;
  }

  function startEdit(id) {
    const med = Medicines.byId(id);
    if (!med) return;
    editingId = id;
    pendingTimes = med.times.slice();
    selectedDays = med.days.slice();

    document.getElementById('medName').value = med.name;
    document.getElementById('medDosage').value = med.dosage;
    document.getElementById('medInstructions').value = med.instructions;
    document.getElementById('medNotes').value = med.notes;
    document.getElementById('medStart').value = med.startDate;
    document.getElementById('medEnd').value = med.endDate || '';
    document.getElementById('medQty').value = med.quantity;
    document.getElementById('medNotify').value = med.notify;

    renderTimeChips();
    renderDayToggles();
    setText('medFormTitle', 'Edit medicine');
    document.getElementById('medSubmit').textContent = 'Update medicine';
    document.getElementById('medCancel').hidden = false;
    document.getElementById('medName').focus();
    document.getElementById('medForm').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function submitForm(event) {
    event.preventDefault();
    const form = document.getElementById('medForm');
    SPRS.clearErrors(form);

    const data = {
      name: document.getElementById('medName').value,
      dosage: document.getElementById('medDosage').value,
      instructions: document.getElementById('medInstructions').value,
      notes: document.getElementById('medNotes').value,
      times: pendingTimes,
      days: selectedDays,
      startDate: document.getElementById('medStart').value,
      endDate: document.getElementById('medEnd').value || null,
      quantity: document.getElementById('medQty').value,
      notify: document.getElementById('medNotify').value
    };

    const errors = Medicines.validate(data, editingId);
    const keys = Object.keys(errors);
    if (keys.length) {
      keys.forEach(function (field) { SPRS.setFieldError(field, errors[field]); });
      SPRS.toast('Please fix the highlighted fields.', 'error');
      const first = document.getElementById(keys[0]);
      if (first && first.focus) first.focus();
      return;
    }

    const saved = editingId ? Medicines.update(editingId, data) : Medicines.create(data);
    if (!saved) { SPRS.toast('Could not save the medicine.', 'error'); return; }

    SPRS.toast(editingId ? 'Medicine updated.' : 'Medicine added.', 'success');
    resetForm();
    renderDashboard();
  }

  /* ======================================================================
     Nearby pharmacies (geolocation)
     ====================================================================== */
  function findNearbyStores() {
    const status = document.getElementById('storeStatus');
    function say(message, tone) {
      if (status) status.innerHTML = '<span class="badge ' + (tone || 'badge-muted') + '">' + esc(message) + '</span>';
    }

    if (!('geolocation' in navigator)) {
      say('Location not supported', 'badge-danger');
      SPRS.toast('This browser does not support location services.', 'error');
      return;
    }

    say('Finding your location…', 'badge-info');
    navigator.geolocation.getCurrentPosition(
      function (position) {
        const lat = position.coords.latitude.toFixed(5);
        const lng = position.coords.longitude.toFixed(5);
        // Coordinates are used for this one lookup and never stored.
        const url = 'https://www.google.com/maps/search/pharmacy+medical+store/@' + lat + ',' + lng + ',15z';
        const opened = window.open(url, '_blank', 'noopener');
        if (opened) {
          say('Opened in a new tab', 'badge-success');
        } else {
          say('Pop-up blocked', 'badge-warning');
          SPRS.toast('Your browser blocked the new tab. Allow pop-ups for this site and try again.', 'warning', 6000);
        }
      },
      function (error) {
        const messages = {
          1: ['Permission denied', 'Location permission was denied. Enable it in your browser settings to find nearby pharmacies.'],
          2: ['Location unavailable', 'Your location could not be determined. Check that location services are switched on.'],
          3: ['Timed out', 'Finding your location took too long. Please try again.']
        };
        const entry = messages[error.code] || ['Location failed', 'Could not get your location. Please try again.'];
        say(entry[0], 'badge-danger');
        SPRS.toast(entry[1], 'error', 6000);
      },
      { timeout: 15000, maximumAge: 60000 }
    );
  }

  /* ======================================================================
     CSV export
     ====================================================================== */
  function exportCsv() {
    const meds = Medicines.list();
    if (!meds.length) { SPRS.toast('There are no medicines to export.', 'warning'); return; }

    const header = ['Name', 'Dosage', 'Instructions', 'Days', 'Times', 'Start date', 'End date', 'Quantity', 'Remaining', 'Notes'];
    const rows = meds.map(function (m) {
      return [m.name, m.dosage, m.instructions, m.days.join(' '), m.times.join(' '),
              m.startDate, m.endDate || '', m.quantity, m.remaining, m.notes];
    });

    const csv = [header].concat(rows).map(function (row) {
      return row.map(function (cell) {
        // Prefix formula characters so spreadsheet software treats them as text.
        let value = String(cell == null ? '' : cell);
        if (/^[=+\-@]/.test(value)) value = "'" + value;
        return '"' + value.replace(/"/g, '""') + '"';
      }).join(',');
    }).join('\r\n');

    const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'sprs-medicines-' + SPRS.dateKey(new Date()) + '.csv';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    SPRS.toast('Exported ' + meds.length + ' medicines.', 'success');
  }

  /* ======================================================================
     Delegated events
     ====================================================================== */
  function wireDelegates() {
    document.addEventListener('click', function (e) {
      const dayBtn = e.target.closest('.day-toggle');
      if (dayBtn) {
        const day = dayBtn.getAttribute('data-day');
        const index = selectedDays.indexOf(day);
        if (index === -1) selectedDays.push(day); else selectedDays.splice(index, 1);
        SPRS.setFieldError('medDays', '');
        renderDayToggles();
        return;
      }

      const removeBtn = e.target.closest('[data-remove-time]');
      if (removeBtn) {
        pendingTimes.splice(Number(removeBtn.getAttribute('data-remove-time')), 1);
        renderTimeChips();
        return;
      }

      const actionBtn = e.target.closest('[data-act]');
      if (!actionBtn) return;
      const act = actionBtn.getAttribute('data-act');
      const medId = actionBtn.getAttribute('data-med');
      const dateStr = actionBtn.getAttribute('data-date');
      const time = actionBtn.getAttribute('data-time');

      if (act === 'take')  { Medicines.markTaken(medId, dateStr, time);  SPRS.toast('Marked as taken.', 'success'); renderDashboard(); }
      if (act === 'skip')  { Medicines.markSkipped(medId, dateStr, time); SPRS.toast('Dose skipped.', 'info'); renderDashboard(); }
      if (act === 'undo')  { Medicines.undoDose(medId, dateStr, time);   SPRS.toast('Dose reset.', 'info'); renderDashboard(); }
      if (act === 'edit')  { startEdit(medId); }
      if (act === 'delete') {
        const med = Medicines.byId(medId);
        if (!med) return;
        SPRS.confirmDialog('Delete medicine?', 'This removes "' + med.name + '" and its dose history. This cannot be undone.', 'Delete')
          .then(function (confirmed) {
            if (!confirmed) return;
            Medicines.remove(medId);
            if (editingId === medId) resetForm();
            SPRS.toast('Medicine deleted.', 'success');
            renderDashboard();
          });
      }
    });
  }

  /* ======================================================================
     Page initialisers
     ====================================================================== */
  function initDashboard() {
    if (!Auth.requireSession()) return;
    SPRS.initChrome();

    const user = Auth.currentUser();
    setText('greetingName', user.username);

    document.getElementById('medForm').addEventListener('submit', submitForm);
    document.getElementById('addTimeBtn').addEventListener('click', addTime);
    document.getElementById('medCancel').addEventListener('click', resetForm);
    document.getElementById('logoutBtn').addEventListener('click', Auth.logout);

    const search = document.getElementById('medSearch');
    if (search) search.addEventListener('input', function () { filterText = search.value.trim(); renderMedicineList(); });
    const statusFilter = document.getElementById('stockFilter');
    if (statusFilter) statusFilter.addEventListener('change', function () { filterStatus = statusFilter.value; renderMedicineList(); });

    document.getElementById('findStoresBtn').addEventListener('click', findNearbyStores);
    document.getElementById('exportCsvBtn').addEventListener('click', exportCsv);
    document.getElementById('printBtn').addEventListener('click', function () { window.print(); });

    // Pressing Enter inside the time inputs adds a time rather than submitting.
    ['medHour', 'medMinute'].forEach(function (id) {
      document.getElementById(id).addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); addTime(); }
      });
    });

    wireDelegates();
    resetForm();
    renderDashboard();
    Reminders.start();

    // Keep derived statuses (upcoming -> missed) fresh without a reload.
    window.setInterval(renderDashboard, 60000);
  }

  function initSchedule() {
    if (!Auth.requireSession()) return;
    SPRS.initChrome();
    document.getElementById('logoutBtn').addEventListener('click', Auth.logout);
    wireDelegates();

    function render() {
      const today = Medicines.dosesForDate(new Date());
      const todayEl = document.getElementById('scheduleToday');
      todayEl.innerHTML = today.length
        ? today.map(function (d) { return doseRow(d, false); }).join('')
        : emptyState('📅', 'Nothing scheduled for today.');

      const weekEl = document.getElementById('scheduleWeek');
      let html = '';
      for (let i = 1; i <= 6; i++) {
        const date = SPRS.addDays(new Date(), i);
        const doses = Medicines.dosesForDate(date);
        if (!doses.length) continue;
        html += '<h4 style="margin-top:16px">' + esc(SPRS.friendlyDate(date)) + '</h4>' +
                '<ul class="dose-list">' + doses.map(function (d) { return doseRow(d, false); }).join('') + '</ul>';
      }
      weekEl.innerHTML = html || emptyState('🗓️', 'Nothing scheduled for the rest of the week.');
    }

    document.addEventListener('click', function (e) {
      if (e.target.closest('[data-act]')) window.setTimeout(render, 60);
    });

    render();
    window.setInterval(render, 60000);
  }

  function initProfile() {
    if (!Auth.requireSession()) return;
    SPRS.initChrome();
    document.getElementById('logoutBtn').addEventListener('click', Auth.logout);

    const user = Auth.currentUser();
    const profile = SPRS.read(SPRS.KEYS.profile + '_' + user.id, {});
    document.getElementById('profileName').value = profile.name || '';
    document.getElementById('profileEmail').value = profile.email || user.email || '';
    document.getElementById('profileAge').value = profile.age || '';
    document.getElementById('profileConditions').value = profile.conditions || '';

    document.getElementById('profileForm').addEventListener('submit', function (e) {
      e.preventDefault();
      SPRS.clearErrors(document);

      const name = document.getElementById('profileName').value.trim();
      const email = document.getElementById('profileEmail').value.trim();
      const ageRaw = document.getElementById('profileAge').value;

      let ok = true;
      if (email && !Auth.validateEmail(email)) { SPRS.setFieldError('profileEmail', 'Enter a valid email address.'); ok = false; }
      if (ageRaw !== '') {
        const age = Number(ageRaw);
        if (!Number.isInteger(age) || age < 0 || age > 120) { SPRS.setFieldError('profileAge', 'Enter an age between 0 and 120.'); ok = false; }
      }
      if (!ok) return;

      SPRS.write(SPRS.KEYS.profile + '_' + user.id, {
        name: name, email: email, age: ageRaw,
        conditions: document.getElementById('profileConditions').value.trim()
      });
      SPRS.toast('Profile saved.', 'success');
    });
  }

  function initAuthPage() {
    SPRS.applyTheme();
    SPRS.initChrome();
    Auth.redirectIfSignedIn();
  }

  window.SPRSApp = {
    initDashboard: initDashboard,
    initSchedule: initSchedule,
    initProfile: initProfile,
    initAuthPage: initAuthPage,
    requestNotificationPermission: Reminders.requestPermission
  };
})();
