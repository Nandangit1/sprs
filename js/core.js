/* ==========================================================================
   SPRS - core.js
   Storage, escaping, notifications UI, theme, navigation, shared helpers.
   Loaded first on every page. Uses classic script scope (no ES modules) so
   the app also works when opened directly from the file system.
   ========================================================================== */

const SPRS = (function () {
  'use strict';

  const KEYS = {
    users:    'sprs_users',
    session:  'sprs_session',
    medicines:'sprs_medicines',
    doseLog:  'sprs_dose_log',
    profile:  'sprs_profile',
    theme:    'sprs_theme'
  };

  /* ---------- Storage ---------- */
  function read(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw === null ? fallback : JSON.parse(raw);
    } catch (err) {
      console.warn('SPRS: could not read "' + key + '"', err);
      return fallback;
    }
  }

  function write(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (err) {
      toast('Storage is full or unavailable. Changes were not saved.', 'error');
      return false;
    }
  }

  function remove(key) { localStorage.removeItem(key); }

  /* ---------- Escaping ----------
     Every value that originates from the user is escaped before it reaches
     innerHTML. Without this, a medicine named <img onerror=...> would run. */
  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function uid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 9);
  }

  /* ---------- Toast notifications ---------- */
  function toastRegion() {
    let region = document.getElementById('toastRegion');
    if (!region) {
      region = document.createElement('div');
      region.id = 'toastRegion';
      region.className = 'toast-region';
      region.setAttribute('role', 'status');
      region.setAttribute('aria-live', 'polite');
      document.body.appendChild(region);
    }
    return region;
  }

  function toast(message, type, timeout) {
    const el = document.createElement('div');
    el.className = 'toast toast-' + (type || 'info');
    el.textContent = message;
    toastRegion().appendChild(el);
    window.setTimeout(function () { el.remove(); }, timeout || 3800);
  }

  /* ---------- Confirmation dialog ---------- */
  function confirmDialog(title, message, confirmLabel) {
    return new Promise(function (resolve) {
      const backdrop = document.createElement('div');
      backdrop.className = 'modal-backdrop';
      backdrop.innerHTML =
        '<div class="modal" role="dialog" aria-modal="true" aria-labelledby="dlgTitle">' +
          '<h2 id="dlgTitle">' + escapeHtml(title) + '</h2>' +
          '<p class="muted">' + escapeHtml(message) + '</p>' +
          '<div class="btn-row" style="justify-content:flex-end">' +
            '<button class="btn btn-secondary" data-act="cancel">Cancel</button>' +
            '<button class="btn btn-danger" data-act="ok">' + escapeHtml(confirmLabel || 'Confirm') + '</button>' +
          '</div>' +
        '</div>';
      document.body.appendChild(backdrop);

      const okBtn = backdrop.querySelector('[data-act="ok"]');
      okBtn.focus();

      function close(result) {
        document.removeEventListener('keydown', onKey);
        backdrop.remove();
        resolve(result);
      }
      function onKey(e) { if (e.key === 'Escape') close(false); }

      backdrop.addEventListener('click', function (e) {
        const act = e.target.getAttribute('data-act');
        if (act === 'ok') close(true);
        if (act === 'cancel' || e.target === backdrop) close(false);
      });
      document.addEventListener('keydown', onKey);
    });
  }

  /* ---------- Field-level validation helpers ---------- */
  function setFieldError(inputId, message) {
    const input = document.getElementById(inputId);
    const err = document.getElementById(inputId + 'Error');
    if (!input) return;
    if (message) {
      input.setAttribute('aria-invalid', 'true');
      if (err) err.textContent = message;
    } else {
      input.removeAttribute('aria-invalid');
      if (err) err.textContent = '';
    }
  }

  function clearErrors(scope) {
    const root = scope || document;
    root.querySelectorAll('[aria-invalid]').forEach(function (el) { el.removeAttribute('aria-invalid'); });
    root.querySelectorAll('.error-text').forEach(function (el) { el.textContent = ''; });
  }

  /* ---------- Time helpers ---------- */
  const DAY_KEYS  = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  /** "08:30 AM" -> minutes since midnight. Returns null when unparseable. */
  function timeToMinutes(label) {
    const match = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec(String(label).trim());
    if (!match) return null;
    let hours = parseInt(match[1], 10);
    const mins = parseInt(match[2], 10);
    const period = match[3].toUpperCase();
    if (hours < 1 || hours > 12 || mins < 0 || mins > 59) return null;
    hours = hours % 12;
    if (period === 'PM') hours += 12;
    return hours * 60 + mins;
  }

  function minutesToLabel(minutes) {
    const h24 = Math.floor(minutes / 60);
    const mm = minutes % 60;
    const period = h24 >= 12 ? 'PM' : 'AM';
    const h12 = (h24 % 12) || 12;
    return String(h12).padStart(2, '0') + ':' + String(mm).padStart(2, '0') + ' ' + period;
  }

  function formatTime(hour12, minute, period) {
    return String(hour12).padStart(2, '0') + ':' + String(minute).padStart(2, '0') + ' ' + period;
  }

  /** Local YYYY-MM-DD. Avoids toISOString(), which shifts across time zones. */
  function dateKey(date) {
    const d = date || new Date();
    return d.getFullYear() + '-' +
           String(d.getMonth() + 1).padStart(2, '0') + '-' +
           String(d.getDate()).padStart(2, '0');
  }

  function parseDateKey(key) {
    const parts = String(key).split('-');
    if (parts.length !== 3) return null;
    const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    return isNaN(d.getTime()) ? null : d;
  }

  function addDays(date, count) {
    const d = new Date(date.getTime());
    d.setDate(d.getDate() + count);
    return d;
  }

  function friendlyDate(date) {
    const today = dateKey(new Date());
    const key = dateKey(date);
    if (key === today) return 'Today';
    if (key === dateKey(addDays(new Date(), 1))) return 'Tomorrow';
    return DAY_NAMES[date.getDay()] + ' ' + date.getDate() + '/' + (date.getMonth() + 1);
  }

  /* ---------- Theme ---------- */
  function applyTheme() {
    const saved = localStorage.getItem(KEYS.theme) || 'light';
    document.body.classList.toggle('dark', saved === 'dark');
    updateThemeButton(saved === 'dark');
  }

  function updateThemeButton(isDark) {
    const btn = document.getElementById('themeBtn');
    if (!btn) return;
    btn.textContent = isDark ? '☀️' : '🌙';
    btn.setAttribute('aria-label', isDark ? 'Switch to light theme' : 'Switch to dark theme');
  }

  function toggleTheme() {
    const isDark = document.body.classList.toggle('dark');
    localStorage.setItem(KEYS.theme, isDark ? 'dark' : 'light');
    updateThemeButton(isDark);
  }

  /* ---------- Shared page chrome ---------- */
  function initChrome() {
    applyTheme();

    const themeBtn = document.getElementById('themeBtn');
    if (themeBtn) themeBtn.addEventListener('click', toggleTheme);

    const navToggle = document.getElementById('navToggle');
    const navLinks = document.getElementById('navLinks');
    if (navToggle && navLinks) {
      navToggle.addEventListener('click', function () {
        const open = navLinks.classList.toggle('is-open');
        navToggle.setAttribute('aria-expanded', String(open));
      });
    }

    // Password visibility toggles
    document.querySelectorAll('.toggle-pass').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const input = document.getElementById(btn.getAttribute('data-target'));
        if (!input) return;
        const show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        btn.textContent = show ? 'Hide' : 'Show';
        btn.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
      });
    });
  }

  return {
    KEYS: KEYS,
    DAY_KEYS: DAY_KEYS,
    DAY_NAMES: DAY_NAMES,
    read: read, write: write, remove: remove,
    escapeHtml: escapeHtml, uid: uid,
    toast: toast, confirmDialog: confirmDialog,
    setFieldError: setFieldError, clearErrors: clearErrors,
    timeToMinutes: timeToMinutes, minutesToLabel: minutesToLabel, formatTime: formatTime,
    dateKey: dateKey, parseDateKey: parseDateKey, addDays: addDays, friendlyDate: friendlyDate,
    applyTheme: applyTheme, toggleTheme: toggleTheme, initChrome: initChrome
  };
})();
