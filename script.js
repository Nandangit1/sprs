/* ==========================
   Smart Pill Reminder - script.js
   ========================== */

/* --------- Utilities --------- */
function save(key, val) { localStorage.setItem(key, JSON.stringify(val)); }
function load(key, fallback=null) {
  const v = localStorage.getItem(key);
  return v ? JSON.parse(v) : fallback;
}
function simpleSaveRaw(key, val) { localStorage.setItem(key, val); }
function simpleLoadRaw(key) { return localStorage.getItem(key); }

/* -----------------------------
   AUTH: signup / login / reset
   ----------------------------- */
function signUp() {
  const user = document.getElementById("signupUser").value?.trim();
  const pass = document.getElementById("signupPass").value;
  const q = document.getElementById("signupQuestion").value?.trim();
  const a = document.getElementById("signupAnswer").value?.trim();

  if (!user || !pass || !q || !a) { alert("Fill all fields"); return; }

  // Save credentials (simple localStorage; for production use backend + hashing)
  simpleSaveRaw("sprs_user", user);
  simpleSaveRaw("sprs_pass", pass);
  simpleSaveRaw("sprs_q", q);
  simpleSaveRaw("sprs_a", a.toLowerCase());

  alert("Account created. Please login.");
  window.location.href = "login.html";
}

function login() {
  const user = document.getElementById("loginUser").value;
  const pass = document.getElementById("loginPass").value;

  const u = simpleLoadRaw("sprs_user");
  const p = simpleLoadRaw("sprs_pass");

  if (user === u && pass === p) {
    simpleSaveRaw("sprs_logged", "true");
    window.location.href = "dashboard.html";
  } else {
    alert("Incorrect username or password");
  }
}

function loadSecurityQuestion() {
  const q = simpleLoadRaw("sprs_q") || "No security question set. Create account first.";
  const el = document.getElementById("securityQuestion");
  if (el) el.innerText = "Security Question: " + q;
}

function resetPassword() {
  const ans = (document.getElementById("resetAnswer").value || "").toLowerCase();
  if (!ans) { alert("Enter answer"); return; }
  const correct = simpleLoadRaw("sprs_a");
  if (ans !== correct) { alert("Incorrect answer"); return; }
  const newPass = document.getElementById("newPass").value;
  if (!newPass) { alert("Enter new password"); return; }
  simpleSaveRaw("sprs_pass", newPass);
  alert("Password reset. Login with new password.");
  window.location.href = "login.html";
}

function logout() {
  localStorage.removeItem("sprs_logged");
  window.location.href = "login.html";
}

/* -----------------------------
   PROFILE
   ----------------------------- */
function saveProfile() {
  const name = document.getElementById("name").value || "";
  const email = document.getElementById("email").value || "";
  const age = document.getElementById("age").value || "";
  const conditions = document.getElementById("conditions").value || "";
  save("sprs_profile", { name, email, age, conditions });
  alert("Profile saved.");
}
function loadProfile() {
  const p = load("sprs_profile", {});
  if (document.getElementById("name")) {
    document.getElementById("name").value = p.name || "";
    document.getElementById("email").value = p.email || "";
    document.getElementById("age").value = p.age || "";
    document.getElementById("conditions").value = p.conditions || "";
  }
}

/* -----------------------------
   STORAGE: medicines & reminders
   Structure:
   medicines = [
     {
       id: 'uuid',
       name: 'Paracetamol',
       note: '500mg',
       times: ['08:00 AM','06:00 PM', ...], // multiple times
       days: ['mon','tue'],
       notify: 'both'|'popup'|'sound',
       qty: 10
     }
   ]
   ----------------------------- */
function uid() { return Math.random().toString(36).slice(2,9); }
let medicines = load("sprs_medicines", []);
let pendingTimes = []; // temporary times for current medicine being added

/* --------- Helper to ensure user logged (dashboard pages) --------- */
function ensureLoggedOrRedirect() {
  if (simpleLoadRaw("sprs_logged") !== "true") window.location.href = "login.html";
}

/* -----------------------------
   Dashboard init
   ----------------------------- */
function initApp() {
  ensureLoggedOrRedirect();
  loadProfile();
  medicines = load("sprs_medicines", []);
  renderTimesList();
  renderDashboard();
  requestNotificationPermission();
  startAlarmChecker();
  setInterval(() => { renderDashboard(); }, 30*1000); // refresh numbers every 30s
}

/* -----------------------------
   Add time (multiple times)
   ----------------------------- */
function addTime() {
  const h = (document.getElementById("hour").value || "").padStart(2,'0');
  const m = (document.getElementById("minute").value || "").padStart(2,'0');
  const p = document.getElementById("period").value || "AM";
  if (!h || !m) { alert("Enter hour and minute"); return; }
  const t = `${h}:${m} ${p}`;
  pendingTimes.push(t);
  renderTimesList();
}

/* -----------------------------
   Render temporary times list
   ----------------------------- */
function renderTimesList() {
  const el = document.getElementById("timesList");
  if (!el) return;
  if (pendingTimes.length === 0) { el.innerHTML = '<em class="muted">No times added yet</em>'; return; }
  el.innerHTML = pendingTimes.map((t, i) => `<div class="time-item">${t} <button onclick="removePendingTime(${i})">Remove</button></div>`).join('');
}

function removePendingTime(i) {
  pendingTimes.splice(i,1);
  renderTimesList();
}

/* -----------------------------
   Day buttons toggle
   ----------------------------- */
document.addEventListener('click', function(e){
  if (e.target && e.target.classList.contains('day')) {
    e.target.classList.toggle('active');
  }
});

function selectedDays() {
  const nodes = document.querySelectorAll('.day.active');
  return Array.from(nodes).map(n => n.dataset.day);
}

/* -----------------------------
   Add Medicine (with times, days)
   ----------------------------- */
function addMedicine() {
  const name = document.getElementById("pillName").value.trim();
  const note = document.getElementById("pillNote").value.trim();
  const days = selectedDays();
  const notify = document.getElementById("notifyType").value;
  const qty = parseInt(document.getElementById("stockQty").value || "0", 10);

  if (!name) { alert("Enter medicine name"); return; }
  if (pendingTimes.length === 0) { alert("Add at least one time"); return; }
  if (days.length === 0) { alert("Select at least one day"); return; }

  const item = {
    id: uid(),
    name, note,
    times: [...pendingTimes],
    days,
    notify,
    qty
  };

  medicines.push(item);
  save("sprs_medicines", medicines);
  pendingTimes = [];
  // clear inputs
  document.getElementById("pillName").value = "";
  document.getElementById("pillNote").value = "";
  document.getElementById("stockQty").value = 0;
  document.querySelectorAll('.day.active').forEach(d => d.classList.remove('active'));
  renderDashboard();
  renderTimesList();
  alert("Medicine saved.");
}

/* -----------------------------
   Render Dashboard / Lists
   ----------------------------- */
function renderDashboard() {
  medicines = load("sprs_medicines", []);
  document.getElementById("totalMeds").innerText = medicines.length;

  // low stock count (<3)
  const low = medicines.filter(m => m.qty <= 3).length;
  document.getElementById("lowStock").innerText = low;

  // upcoming next 24h
  const upcoming = computeUpcoming(24);
  document.getElementById("todayRem").innerText = upcoming.length;

  const upEl = document.getElementById("upcomingList");
  upEl.innerHTML = upcoming.map(u => `<li>${u.time} — ${u.name} ${u.note ? '('+u.note+')' : ''}</li>`).join('') || '<em class="muted">No reminders</em>';

  // medicine list with edit/delete
  const medEl = document.getElementById("medList");
  medEl.innerHTML = medicines.length ? medicines.map(m => `
    <li>
      <div style="display:flex;justify-content:space-between;align-items:center">
        <div>
          <strong>${m.name}</strong> <div class="muted">${m.note}</div>
          <div class="muted">Days: ${m.days.join(', ')} • Times: ${m.times.join(', ')}</div>
        </div>
        <div style="text-align:right">
          <div>Qty: <strong ${m.qty<=3?'style="color:#d9534f"':''}>${m.qty}</strong></div>
          <div style="margin-top:6px">
            <button onclick="editMedicine('${m.id}')">Edit</button>
            <button onclick="deleteMedicine('${m.id}')">Delete</button>
          </div>
        </div>
      </div>
    </li>
  `).join('') : '<em class="muted">No medicines yet</em>';
}

/* -----------------------------
   Compute upcoming reminders in next N hours
   ----------------------------- */
function computeUpcoming(hours=24) {
  const out = [];
  const now = new Date();
  const end = new Date(now.getTime() + hours*3600*1000);
  medicines.forEach(m => {
    m.times.forEach(t => {
      // each time string like "08:05 AM"
      const [hm, period] = t.split(' ');
      const [hh, mm] = hm.split(':').map(x => parseInt(x,10));
      // build next occurrence for each selected day
      m.days.forEach(day => {
        const next = nextOccurrenceOfDayAndTime(day, hh, mm, period);
        if (next >= now && next <= end) {
          out.push({ name: m.name, note: m.note, time: formatDateTime(next), when: next });
        }
      });
    });
  });
  out.sort((a,b)=>a.when - b.when);
  return out.slice(0, 50);
}

function dayIndex(day) {
  const map = { sun:0, mon:1, tue:2, wed:3, thu:4, fri:5, sat:6 };
  return map[day];
}
function nextOccurrenceOfDayAndTime(dayStr, hour12, minute, period) {
  const now = new Date();
  const target = new Date(now.getTime());
  // convert to 24h
  let hh = hour12 % 12;
  if (period === 'PM') hh += 12;
  target.setHours(hh, minute, 0, 0);
  const todayIndex = now.getDay();
  const targetIndex = dayIndex(dayStr);
  let delta = (targetIndex - todayIndex + 7) % 7;
  // if same day but time already passed, delta should be 7 (next week)
  if (delta === 0 && target <= now) delta = 7;
  target.setDate(now.getDate() + delta);
  return target;
}

function formatDateTime(d) {
  const h = d.getHours();
  const m = String(d.getMinutes()).padStart(2,'0');
  const period = h>=12 ? 'PM' : 'AM';
  const h12 = (h%12) || 12;
  const dayNames = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
  return `${dayNames[d.getDay()]} ${String(h12).padStart(2,'0')}:${m} ${period}`;
}

/* -----------------------------
   Edit / Delete medicine
   ----------------------------- */
function editMedicine(id) {
  const m = medicines.find(x=>x.id===id);
  if (!m) return;
  // populate form and pendingTimes / days
  document.getElementById("pillName").value = m.name;
  document.getElementById("pillNote").value = m.note;
  document.getElementById("stockQty").value = m.qty;
  pendingTimes = [...m.times];
  renderTimesList();
  // set days
  document.querySelectorAll('.day').forEach(el=>{
    if (m.days.includes(el.dataset.day)) el.classList.add('active'); else el.classList.remove('active');
  });
  // delete old then user will save new
  deleteMedicine(id);
}

function deleteMedicine(id) {
  medicines = medicines.filter(m => m.id !== id);
  save("sprs_medicines", medicines);
  renderDashboard();
}

/* -----------------------------
   Notification permission + alarm check
   ----------------------------- */
function requestNotificationPermission() {
  if ("Notification" in window && Notification.permission !== "granted") {
    Notification.requestPermission().then(result => {
      console.log("Notification permission:", result);
    });
  }
}

let alarmChecker = null;
function startAlarmChecker() {
  if (alarmChecker) return;
  alarmChecker = setInterval(checkAlarms, 1000); // every second
}

function checkAlarms() {
  const now = new Date();
  const hh = now.getHours();
  const mm = now.getMinutes();
  const period = hh>=12?'PM':'AM';
  const hh12 = (hh%12) || 12;
  const timeStr = `${String(hh12).padStart(2,'0')}:${String(mm).padStart(2,'0')} ${period}`;

  // for today’s weekday name
  const dayMap = ['sun','mon','tue','wed','thu','fri','sat'];
  const todayKey = dayMap[now.getDay()];

  medicines.forEach(m => {
    if (!m.days.includes(todayKey)) return;
    m.times.forEach(t => {
      if (t === timeStr) {
        // avoid repeating alerts many times within the same minute: use lastFired store
        const lastKey = `sprs_lastfire_${m.id}_${t.replace(/[: ]/g,'')}`;
        const last = simpleLoadRaw(lastKey);
        const nowMin = Math.floor(Date.now()/60000);
        if (last && parseInt(last,10) === nowMin) return; // already fired this minute
        simpleSaveRaw(lastKey, String(nowMin));
        // trigger notification & sound based on m.notify
        if (m.notify === 'popup' || m.notify === 'both') {
          showNotification(`Time to take ${m.name}`, m.note || '');
        }
        if (m.notify === 'sound' || m.notify === 'both') {
          playSound();
        }
      }
    });
  });
}

/* -----------------------------
   showNotification - browser Notification fallback to alert
   ----------------------------- */
function showNotification(title, body) {
  if ("Notification" in window && Notification.permission === "granted") {
    new Notification(title, { body });
  } else {
    alert(`${title}\n${body}`);
  }
}
function playSound() {
  const a = document.getElementById('alarmSound');
  try { a.currentTime = 0; a.play(); } catch(e) { console.warn(e); }
}

/* -----------------------------
   NEARBY MEDICAL STORES
   ----------------------------- */
function findMedicalStores() {
  if (!navigator.geolocation) { alert("Location not supported"); return; }
  navigator.geolocation.getCurrentPosition(pos => {
    const lat = pos.coords.latitude;
    const lng = pos.coords.longitude;
    const url = `https://www.google.com/maps/search/medical+store/@${lat},${lng},15z`;
    window.open(url, '_blank');
  }, err => {
    alert("Allow location permission or try again.");
  }, { timeout: 15000 });
}

/* -----------------------------
   Export CSV
   ----------------------------- */
function exportAsCSV() {
  medicines = load("sprs_medicines", []);
  if (!medicines.length) { alert("No data to export"); return; }
  const rows = [["name","note","days","times","qty","notify"]];
  medicines.forEach(m => rows.push([m.name,m.note,m.days.join('|'),m.times.join('|'),m.qty,m.notify]));
  const csv = rows.map(r => r.map(field => `"${String(field).replace(/"/g,'""')}"`).join(",")).join("\r\n");
  const blob = new Blob([csv], {type: 'text/csv'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = 'sprs_medicines.csv'; a.click();
  URL.revokeObjectURL(url);
}

/* -----------------------------
   Export PDF (lightweight using window.print)
   ----------------------------- */
function downloadPDF() {
  // simple printable view
  const popup = window.open('', '_blank');
  popup.document.write('<html><head><title>Medicines</title>');
  popup.document.write('<style>body{font-family:Arial;padding:20px;}h1{font-size:18px;}li{margin:6px 0;}</style>');
  popup.document.write('</head><body><h1>Medicines</h1><ul>');
  medicines = load("sprs_medicines", []);
  medicines.forEach(m => popup.document.write(`<li><strong>${m.name}</strong> - ${m.note} - Qty: ${m.qty} - Days:${m.days.join(', ')} - Times:${m.times.join(', ')}</li>`));
  popup.document.write('</ul></body></html>');
  popup.document.close();
  popup.print();
}

/* -----------------------------
   Edit helpers + navigation
   ----------------------------- */
function gotoProfile() { window.location.href = 'profile.html'; }
function gotoDashboard() { window.location.href = 'dashboard.html'; }

/* -----------------------------
   THEME - dark/light
   ----------------------------- */
function applySavedTheme() {
  const t = simpleLoadRaw('sprs_theme') || 'light';
  if (t === 'dark') document.body.classList.add('dark');
  const btn = document.getElementById('themeBtn');
  if (btn) btn.innerText = t === 'dark' ? '☀️' : '🌙';
}
function toggleTheme() {
  const isDark = document.body.classList.toggle('dark');
  simpleSaveRaw('sprs_theme', isDark ? 'dark' : 'light');
  const btn = document.getElementById('themeBtn');
  if (btn) btn.innerText = isDark ? '☀️' : '🌙';
}

/* -----------------------------
   Start-up for pages using onload other than dashboard
   ----------------------------- */
window.addEventListener('load', () => {
  // apply theme and if on login page do nothing else
  applySavedTheme();
  // if on login page or signup page nothing else
  if (document.getElementById('loginUser')) return;
  if (document.getElementById('signupUser')) return;
  if (document.getElementById('newPass')) return;
  // If profile page, load profile (handled by onload earlier)
  // If dashboard, initApp will be called from onload in dashboard.html
});