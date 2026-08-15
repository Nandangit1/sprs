/* ==========================================================================
   SPRS - medicines.js
   Medicine records, schedule expansion, dose status tracking and stock.

   Medicine shape
     { id, userId, name, dosage, instructions, notes,
       times: ['08:00 AM', ...],   // one or many per day
       days:  ['mon','wed', ...],
       startDate: 'YYYY-MM-DD', endDate: 'YYYY-MM-DD'|null,
       quantity, remaining, notify, createdAt }

   Dose log
     key 'medId|YYYY-MM-DD|08:00 AM' -> { status: 'taken'|'skipped', at }
   A dose with no log entry is derived as 'upcoming' or 'missed' from the clock,
   so history stays correct without a background process.
   ========================================================================== */

const Medicines = (function () {
  'use strict';

  const LOW_STOCK_THRESHOLD = 5;
  const MISSED_GRACE_MINUTES = 60;

  /* ---------- Persistence ---------- */
  function allRecords() { return SPRS.read(SPRS.KEYS.medicines, []); }
  function persist(list) { return SPRS.write(SPRS.KEYS.medicines, list); }

  function list() {
    const user = Auth.currentUser();
    if (!user) return [];
    return allRecords().filter(function (m) { return m.userId === user.id; });
  }

  function byId(id) {
    return list().find(function (m) { return m.id === id; }) || null;
  }

  function doseLog()          { return SPRS.read(SPRS.KEYS.doseLog, {}); }
  function saveDoseLog(log)   { return SPRS.write(SPRS.KEYS.doseLog, log); }
  function doseKey(medId, dateStr, time) { return medId + '|' + dateStr + '|' + time; }

  /* ---------- Validation ---------- */
  /** Returns a map of fieldId -> message. Empty map means the input is valid. */
  function validate(data, editingId) {
    const errors = {};

    if (!data.name || data.name.trim().length < 2) {
      errors.medName = 'Enter a medicine name (at least 2 characters).';
    } else {
      const clash = list().some(function (m) {
        return m.id !== editingId && m.name.trim().toLowerCase() === data.name.trim().toLowerCase();
      });
      if (clash) errors.medName = 'You already have a medicine with this name.';
    }

    if (!data.times || data.times.length === 0) {
      errors.medTimes = 'Add at least one reminder time.';
    }
    if (!data.days || data.days.length === 0) {
      errors.medDays = 'Select at least one day of the week.';
    }

    if (!data.startDate) {
      errors.medStart = 'Choose a start date.';
    }
    if (data.endDate && data.startDate && data.endDate < data.startDate) {
      errors.medEnd = 'End date cannot be before the start date.';
    }

    const qty = Number(data.quantity);
    if (!Number.isFinite(qty) || qty < 0) {
      errors.medQty = 'Enter a quantity of 0 or more.';
    } else if (qty > 100000) {
      errors.medQty = 'That quantity looks too large.';
    }

    return errors;
  }

  /* ---------- Create / update / delete ---------- */
  function create(data) {
    const user = Auth.currentUser();
    if (!user) return null;

    const record = {
      id: SPRS.uid(),
      userId: user.id,
      name: data.name.trim(),
      dosage: (data.dosage || '').trim(),
      instructions: (data.instructions || '').trim(),
      notes: (data.notes || '').trim(),
      times: data.times.slice(),
      days: data.days.slice(),
      startDate: data.startDate,
      endDate: data.endDate || null,
      quantity: Number(data.quantity) || 0,
      remaining: Number(data.quantity) || 0,
      notify: data.notify || 'both',
      createdAt: new Date().toISOString()
    };

    const all = allRecords();
    all.push(record);
    return persist(all) ? record : null;
  }

  function update(id, data) {
    const all = allRecords();
    const index = all.findIndex(function (m) { return m.id === id; });
    if (index === -1) return null;

    const existing = all[index];
    const newQuantity = Number(data.quantity) || 0;
    // Preserve doses already taken: remaining shifts by the change in total.
    const consumed = existing.quantity - existing.remaining;
    const remaining = Math.max(0, newQuantity - consumed);

    all[index] = Object.assign({}, existing, {
      name: data.name.trim(),
      dosage: (data.dosage || '').trim(),
      instructions: (data.instructions || '').trim(),
      notes: (data.notes || '').trim(),
      times: data.times.slice(),
      days: data.days.slice(),
      startDate: data.startDate,
      endDate: data.endDate || null,
      quantity: newQuantity,
      remaining: remaining,
      notify: data.notify || 'both',
      updatedAt: new Date().toISOString()
    });

    return persist(all) ? all[index] : null;
  }

  function remove(id) {
    const all = allRecords().filter(function (m) { return m.id !== id; });
    const log = doseLog();
    Object.keys(log).forEach(function (key) {
      if (key.indexOf(id + '|') === 0) delete log[key];
    });
    saveDoseLog(log);
    return persist(all);
  }

  /* ---------- Stock ---------- */
  function stockState(med) {
    if (med.quantity === 0) return 'none';           // stock tracking not used
    if (med.remaining <= 0) return 'out';
    if (med.remaining <= LOW_STOCK_THRESHOLD) return 'low';
    return 'ok';
  }

  function stockPercent(med) {
    if (!med.quantity) return 0;
    return Math.max(0, Math.min(100, Math.round((med.remaining / med.quantity) * 100)));
  }

  /* ---------- Schedule expansion ---------- */
  function isActiveOn(med, date) {
    const key = SPRS.dateKey(date);
    if (med.startDate && key < med.startDate) return false;
    if (med.endDate && key > med.endDate) return false;
    return med.days.indexOf(SPRS.DAY_KEYS[date.getDay()]) !== -1;
  }

  function statusOf(med, date, time) {
    const entry = doseLog()[doseKey(med.id, SPRS.dateKey(date), time)];
    if (entry) return entry.status;

    const minutes = SPRS.timeToMinutes(time);
    if (minutes === null) return 'upcoming';

    const due = new Date(date.getTime());
    due.setHours(Math.floor(minutes / 60), minutes % 60, 0, 0);
    if (Date.now() - due.getTime() > MISSED_GRACE_MINUTES * 60 * 1000) return 'missed';
    return 'upcoming';
  }

  /** Every dose scheduled on `date`, sorted by time. */
  function dosesForDate(date) {
    const out = [];
    list().forEach(function (med) {
      if (!isActiveOn(med, date)) return;
      med.times.forEach(function (time) {
        const minutes = SPRS.timeToMinutes(time);
        if (minutes === null) return;
        const due = new Date(date.getTime());
        due.setHours(Math.floor(minutes / 60), minutes % 60, 0, 0);
        out.push({
          medId: med.id, name: med.name, dosage: med.dosage,
          instructions: med.instructions,
          time: time, minutes: minutes, date: new Date(date.getTime()),
          dateStr: SPRS.dateKey(date), due: due,
          status: statusOf(med, date, time)
        });
      });
    });
    out.sort(function (a, b) { return a.minutes - b.minutes; });
    return out;
  }

  /** Doses across `days` calendar days starting today. */
  function dosesForRange(days) {
    let out = [];
    for (let i = 0; i < days; i++) {
      out = out.concat(dosesForDate(SPRS.addDays(new Date(), i)));
    }
    return out;
  }

  function upcomingDoses(limit) {
    const now = Date.now();
    return dosesForRange(7)
      .filter(function (d) { return d.status === 'upcoming' && d.due.getTime() >= now; })
      .sort(function (a, b) { return a.due - b.due; })
      .slice(0, limit || 5);
  }

  function nextDose() { return upcomingDoses(1)[0] || null; }

  /* ---------- Marking doses ---------- */
  function setStatus(medId, dateStr, time, status) {
    const all = allRecords();
    const med = all.find(function (m) { return m.id === medId; });
    if (!med) return false;

    const log = doseLog();
    const key = doseKey(medId, dateStr, time);
    const previous = log[key] ? log[key].status : null;
    if (previous === status) return false;

    // Stock moves only on 'taken', and only once per dose.
    if (status === 'taken' && previous !== 'taken' && med.quantity > 0) {
      med.remaining = Math.max(0, med.remaining - 1);
    } else if (previous === 'taken' && status !== 'taken' && med.quantity > 0) {
      med.remaining = Math.min(med.quantity, med.remaining + 1);
    }

    if (status === 'upcoming') delete log[key];
    else log[key] = { status: status, at: new Date().toISOString() };

    saveDoseLog(log);
    persist(all);
    return true;
  }

  function markTaken(medId, dateStr, time)   { return setStatus(medId, dateStr, time, 'taken'); }
  function markSkipped(medId, dateStr, time) { return setStatus(medId, dateStr, time, 'skipped'); }
  function undoDose(medId, dateStr, time)    { return setStatus(medId, dateStr, time, 'upcoming'); }

  /* ---------- Aggregates for the dashboard ---------- */
  function todaySummary() {
    const doses = dosesForDate(new Date());
    return {
      total:    doses.length,
      taken:    doses.filter(function (d) { return d.status === 'taken'; }).length,
      missed:   doses.filter(function (d) { return d.status === 'missed'; }).length,
      skipped:  doses.filter(function (d) { return d.status === 'skipped'; }).length,
      upcoming: doses.filter(function (d) { return d.status === 'upcoming'; }).length,
      doses:    doses
    };
  }

  function stockSummary() {
    const meds = list();
    return {
      active: meds.length,
      low:    meds.filter(function (m) { return stockState(m) === 'low'; }).length,
      out:    meds.filter(function (m) { return stockState(m) === 'out'; }).length
    };
  }

  function recentActivity(limit) {
    const log = doseLog();
    const meds = list();
    return Object.keys(log)
      .map(function (key) {
        const parts = key.split('|');
        const med = meds.find(function (m) { return m.id === parts[0]; });
        if (!med) return null;
        return { name: med.name, dateStr: parts[1], time: parts[2], status: log[key].status, at: log[key].at };
      })
      .filter(Boolean)
      .sort(function (a, b) { return new Date(b.at) - new Date(a.at); })
      .slice(0, limit || 6);
  }

  return {
    LOW_STOCK_THRESHOLD: LOW_STOCK_THRESHOLD,
    list: list, byId: byId, validate: validate,
    create: create, update: update, remove: remove,
    stockState: stockState, stockPercent: stockPercent,
    dosesForDate: dosesForDate, dosesForRange: dosesForRange,
    upcomingDoses: upcomingDoses, nextDose: nextDose,
    markTaken: markTaken, markSkipped: markSkipped, undoDose: undoDose,
    todaySummary: todaySummary, stockSummary: stockSummary, recentActivity: recentActivity,
    isActiveOn: isActiveOn
  };
})();
