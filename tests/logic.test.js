/* ==========================================================================
   SPRS - logic tests
   Runs the real browser modules (core.js, auth.js, medicines.js) inside a
   Node VM with minimal localStorage/DOM stubs, so the scheduling, validation,
   status and stock rules are verified rather than assumed.

   Run:  npm test        (or: node --test tests/)
   ========================================================================== */

const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

/* ---------- Minimal browser environment ---------- */
function makeContext() {
  const store = new Map();
  const localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
    clear: () => store.clear()
  };

  const noopEl = {
    textContent: '', innerHTML: '', value: '', hidden: false,
    setAttribute() {}, removeAttribute() {}, getAttribute() { return null; },
    addEventListener() {}, appendChild() {}, remove() {}, focus() {},
    querySelectorAll() { return []; }, querySelector() { return null; },
    classList: { add() {}, remove() {}, toggle() { return false; }, contains() { return false; } }
  };

  const document = {
    body: Object.assign({}, noopEl),
    getElementById() { return null; },
    createElement() { return Object.assign({}, noopEl); },
    querySelectorAll() { return []; },
    querySelector() { return null; },
    addEventListener() {}, removeEventListener() {}
  };

  const context = {
    localStorage,
    document,
    console,
    crypto: globalThis.crypto,
    TextEncoder,
    setTimeout, clearTimeout, setInterval, clearInterval,
    Date, Math, JSON, Object, Array, Number, String, Boolean, Error, Promise, Set, Map, RegExp, isNaN
  };
  context.window = context;
  context.globalThis = context;
  vm.createContext(context);
  return context;
}

function loadApp() {
  const ctx = makeContext();
  ['js/core.js', 'js/auth.js', 'js/medicines.js'].forEach((file) => {
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), ctx, { filename: file });
  });
  // The modules declare `const SPRS/Auth/Medicines`, which land in the context's
  // global lexical scope rather than on the context object, so they have to be
  // pulled out by evaluating an expression inside the same context.
  const exported = vm.runInContext('({ SPRS: SPRS, Auth: Auth, Medicines: Medicines })', ctx);
  ctx.SPRS = exported.SPRS;
  ctx.Auth = exported.Auth;
  ctx.Medicines = exported.Medicines;
  return ctx;
}

/** Signs a user in directly, bypassing the async hashing path. */
function signIn(ctx, username) {
  const user = { id: 'user-1', username, email: username + '@example.com', salt: 's', passHash: 'x', question: 'q', answerHash: 'y' };
  ctx.localStorage.setItem('sprs_users', JSON.stringify([user]));
  ctx.localStorage.setItem('sprs_session', JSON.stringify({ userId: user.id, username }));
  return user;
}

/* Values created inside the VM carry the VM's prototypes, which
   deepStrictEqual treats as a mismatch. Re-wrap them in host objects first. */
function hostArray(value) { return Array.from(value); }
function hostKeys(value) { return Object.keys(value); }

function isoDay(offsetDays) {
  const d = new Date();
  d.setDate(d.getDate() + (offsetDays || 0));
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

function todayDayKey() {
  return ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][new Date().getDay()];
}

/* ---------- Time parsing ---------- */
test('timeToMinutes parses 12-hour times correctly', () => {
  const { SPRS } = loadApp();
  assert.strictEqual(SPRS.timeToMinutes('12:00 AM'), 0, 'midnight is 0');
  assert.strictEqual(SPRS.timeToMinutes('01:30 AM'), 90);
  assert.strictEqual(SPRS.timeToMinutes('12:00 PM'), 720, 'noon is 720');
  assert.strictEqual(SPRS.timeToMinutes('08:00 PM'), 1200);
  assert.strictEqual(SPRS.timeToMinutes('11:59 PM'), 1439);
});

test('timeToMinutes rejects malformed and out-of-range input', () => {
  const { SPRS } = loadApp();
  ['', 'abc', '25:00 AM', '00:00 AM', '08:60 PM', '8:00', '08:00 XM'].forEach((bad) => {
    assert.strictEqual(SPRS.timeToMinutes(bad), null, 'should reject "' + bad + '"');
  });
});

test('minutesToLabel round-trips with timeToMinutes', () => {
  const { SPRS } = loadApp();
  ['12:00 AM', '07:05 AM', '12:00 PM', '09:45 PM'].forEach((label) => {
    assert.strictEqual(SPRS.minutesToLabel(SPRS.timeToMinutes(label)), label);
  });
});

test('dateKey uses local time, not UTC', () => {
  const { SPRS } = loadApp();
  const d = new Date(2026, 0, 1, 23, 30, 0); // 1 Jan, late evening
  assert.strictEqual(SPRS.dateKey(d), '2026-01-01', 'must not roll into the next day');
});

/* ---------- Escaping ---------- */
test('escapeHtml neutralises injection attempts', () => {
  const { SPRS } = loadApp();
  const out = SPRS.escapeHtml('<img src=x onerror="alert(1)">');
  assert.ok(!out.includes('<'), 'angle brackets escaped');
  assert.ok(out.includes('&lt;img'), 'renders as text');
});

/* ---------- Validation ---------- */
test('validate rejects empty name, no times and no days', () => {
  const ctx = loadApp();
  signIn(ctx, 'nandan');
  const errors = ctx.Medicines.validate({ name: '', times: [], days: [], startDate: isoDay(0), quantity: 0 });
  assert.ok(errors.medName, 'name required');
  assert.ok(errors.medTimes, 'at least one time required');
  assert.ok(errors.medDays, 'at least one day required');
});

test('validate rejects an end date before the start date', () => {
  const ctx = loadApp();
  signIn(ctx, 'nandan');
  const errors = ctx.Medicines.validate({
    name: 'Paracetamol', times: ['08:00 AM'], days: ['mon'],
    startDate: '2026-05-10', endDate: '2026-05-01', quantity: 10
  });
  assert.ok(errors.medEnd, 'end-before-start must be caught');
});

test('validate rejects negative quantity and accepts a valid record', () => {
  const ctx = loadApp();
  signIn(ctx, 'nandan');
  const base = { name: 'Vitamin D', times: ['09:00 AM'], days: ['mon'], startDate: isoDay(0) };

  assert.ok(ctx.Medicines.validate(Object.assign({}, base, { quantity: -5 })).medQty, 'negative rejected');
  assert.deepStrictEqual(hostKeys(ctx.Medicines.validate(Object.assign({}, base, { quantity: 30 }))), [], 'valid record passes');
});

test('validate rejects a duplicate medicine name', () => {
  const ctx = loadApp();
  signIn(ctx, 'nandan');
  const data = { name: 'Aspirin', times: ['08:00 AM'], days: ['mon'], startDate: isoDay(0), quantity: 5 };
  ctx.Medicines.create(data);
  assert.ok(ctx.Medicines.validate(data).medName, 'duplicate name rejected');
});

/* ---------- CRUD ---------- */
test('create, update and delete a medicine', () => {
  const ctx = loadApp();
  signIn(ctx, 'nandan');

  const med = ctx.Medicines.create({
    name: 'Metformin', dosage: '500 mg', times: ['08:00 AM', '08:00 PM'],
    days: ['mon', 'tue'], startDate: isoDay(0), quantity: 60
  });
  assert.ok(med && med.id, 'record created');
  assert.strictEqual(med.remaining, 60, 'remaining seeded from quantity');
  assert.strictEqual(ctx.Medicines.list().length, 1);

  ctx.Medicines.update(med.id, {
    name: 'Metformin XR', dosage: '1000 mg', times: ['09:00 AM'],
    days: ['wed'], startDate: isoDay(0), quantity: 30
  });
  assert.strictEqual(ctx.Medicines.byId(med.id).name, 'Metformin XR');
  assert.strictEqual(ctx.Medicines.byId(med.id).times.length, 1);

  ctx.Medicines.remove(med.id);
  assert.strictEqual(ctx.Medicines.list().length, 0, 'record deleted');
});

test('medicines are scoped to the signed-in user', () => {
  const ctx = loadApp();
  signIn(ctx, 'nandan');
  ctx.Medicines.create({ name: 'Aspirin', times: ['08:00 AM'], days: ['mon'], startDate: isoDay(0), quantity: 1 });
  assert.strictEqual(ctx.Medicines.list().length, 1);

  // A different session must not see the first user's records.
  ctx.localStorage.setItem('sprs_session', JSON.stringify({ userId: 'user-2', username: 'other' }));
  ctx.localStorage.setItem('sprs_users', JSON.stringify([
    { id: 'user-1', username: 'nandan' }, { id: 'user-2', username: 'other' }
  ]));
  assert.strictEqual(ctx.Medicines.list().length, 0, 'other user sees nothing');
});

/* ---------- Multiple daily reminders ---------- */
test('a medicine supports multiple reminder times in one day', () => {
  const ctx = loadApp();
  signIn(ctx, 'nandan');
  ctx.Medicines.create({
    name: 'Paracetamol', times: ['08:00 AM', '01:00 PM', '08:00 PM'],
    days: ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'],
    startDate: isoDay(0), quantity: 20
  });

  const doses = ctx.Medicines.dosesForDate(new Date());
  assert.strictEqual(doses.length, 3, 'all three times expand into doses');
  assert.deepStrictEqual(hostArray(doses.map((d) => d.time)), ['08:00 AM', '01:00 PM', '08:00 PM'], 'sorted chronologically');
});

/* ---------- Schedule window ---------- */
test('doses do not appear before the start date or after the end date', () => {
  const ctx = loadApp();
  signIn(ctx, 'nandan');
  const everyDay = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

  ctx.Medicines.create({ name: 'Future', times: ['10:00 AM'], days: everyDay, startDate: isoDay(3), quantity: 5 });
  ctx.Medicines.create({ name: 'Expired', times: ['10:00 AM'], days: everyDay, startDate: isoDay(-10), endDate: isoDay(-1), quantity: 5 });
  ctx.Medicines.create({ name: 'Current', times: ['10:00 AM'], days: everyDay, startDate: isoDay(-1), quantity: 5 });

  const names = hostArray(ctx.Medicines.dosesForDate(new Date()).map((d) => d.name));
  assert.deepStrictEqual(names, ['Current'], 'only the in-window medicine is scheduled today');
});

test('doses only appear on the selected weekdays', () => {
  const ctx = loadApp();
  signIn(ctx, 'nandan');
  const otherDay = todayDayKey() === 'mon' ? 'tue' : 'mon';

  ctx.Medicines.create({ name: 'WrongDay', times: ['10:00 AM'], days: [otherDay], startDate: isoDay(-5), quantity: 5 });
  assert.strictEqual(ctx.Medicines.dosesForDate(new Date()).length, 0, 'not scheduled on an unselected day');
});

/* ---------- Status derivation ---------- */
test('a past unmarked dose becomes missed; a future one stays upcoming', () => {
  const ctx = loadApp();
  signIn(ctx, 'nandan');
  const everyDay = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

  ctx.Medicines.create({ name: 'EarlyBird', times: ['12:00 AM'], days: everyDay, startDate: isoDay(-1), quantity: 5 });
  ctx.Medicines.create({ name: 'NightOwl',  times: ['11:59 PM'], days: everyDay, startDate: isoDay(-1), quantity: 5 });

  const byName = {};
  ctx.Medicines.dosesForDate(new Date()).forEach((d) => { byName[d.name] = d.status; });

  const now = new Date();
  const minutesSinceMidnight = now.getHours() * 60 + now.getMinutes();
  if (minutesSinceMidnight > 60) {
    assert.strictEqual(byName.EarlyBird, 'missed', 'midnight dose is missed later in the day');
  }
  if (minutesSinceMidnight < 23 * 60 + 59) {
    assert.strictEqual(byName.NightOwl, 'upcoming', 'end-of-day dose is still upcoming');
  }
});

/* ---------- Stock ---------- */
test('marking taken decrements stock exactly once, and undo restores it', () => {
  const ctx = loadApp();
  signIn(ctx, 'nandan');
  const everyDay = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  const med = ctx.Medicines.create({ name: 'Ibuprofen', times: ['09:00 AM'], days: everyDay, startDate: isoDay(0), quantity: 10 });
  const today = isoDay(0);

  ctx.Medicines.markTaken(med.id, today, '09:00 AM');
  assert.strictEqual(ctx.Medicines.byId(med.id).remaining, 9, 'one dose consumed');

  ctx.Medicines.markTaken(med.id, today, '09:00 AM');
  assert.strictEqual(ctx.Medicines.byId(med.id).remaining, 9, 'repeat marking does not double-decrement');

  ctx.Medicines.undoDose(med.id, today, '09:00 AM');
  assert.strictEqual(ctx.Medicines.byId(med.id).remaining, 10, 'undo restores stock');
});

test('skipping a dose does not change stock', () => {
  const ctx = loadApp();
  signIn(ctx, 'nandan');
  const everyDay = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  const med = ctx.Medicines.create({ name: 'Zinc', times: ['09:00 AM'], days: everyDay, startDate: isoDay(0), quantity: 8 });

  ctx.Medicines.markSkipped(med.id, isoDay(0), '09:00 AM');
  assert.strictEqual(ctx.Medicines.byId(med.id).remaining, 8, 'skip leaves stock untouched');
});

test('stock never falls below zero', () => {
  const ctx = loadApp();
  signIn(ctx, 'nandan');
  const everyDay = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  const med = ctx.Medicines.create({ name: 'Calcium', times: ['09:00 AM'], days: everyDay, startDate: isoDay(-5), quantity: 2 });

  for (let i = 0; i < 5; i++) ctx.Medicines.markTaken(med.id, isoDay(-i), '09:00 AM');
  assert.ok(ctx.Medicines.byId(med.id).remaining >= 0, 'remaining is clamped at zero');
});

test('stockState reports ok, low, out and untracked', () => {
  const ctx = loadApp();
  signIn(ctx, 'nandan');
  const S = ctx.Medicines;
  assert.strictEqual(S.stockState({ quantity: 0,  remaining: 0 }),  'none', 'quantity 0 means untracked');
  assert.strictEqual(S.stockState({ quantity: 30, remaining: 20 }), 'ok');
  assert.strictEqual(S.stockState({ quantity: 30, remaining: 5 }),  'low', 'threshold is inclusive');
  assert.strictEqual(S.stockState({ quantity: 30, remaining: 0 }),  'out');
});

test('editing quantity preserves doses already consumed', () => {
  const ctx = loadApp();
  signIn(ctx, 'nandan');
  const everyDay = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  const med = ctx.Medicines.create({ name: 'Folate', times: ['09:00 AM'], days: everyDay, startDate: isoDay(0), quantity: 10 });

  ctx.Medicines.markTaken(med.id, isoDay(0), '09:00 AM');   // remaining 9, consumed 1
  ctx.Medicines.update(med.id, { name: 'Folate', times: ['09:00 AM'], days: everyDay, startDate: isoDay(0), quantity: 50 });

  assert.strictEqual(ctx.Medicines.byId(med.id).remaining, 49, 'refill keeps the one consumed dose');
});

/* ---------- Aggregates ---------- */
test('todaySummary counts taken, skipped and remaining doses', () => {
  const ctx = loadApp();
  signIn(ctx, 'nandan');
  const everyDay = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  const med = ctx.Medicines.create({
    name: 'Multi', times: ['12:00 AM', '11:58 PM', '11:59 PM'],
    days: everyDay, startDate: isoDay(0), quantity: 10
  });

  ctx.Medicines.markTaken(med.id, isoDay(0), '11:58 PM');
  ctx.Medicines.markSkipped(med.id, isoDay(0), '11:59 PM');

  const summary = ctx.Medicines.todaySummary();
  assert.strictEqual(summary.total, 3, 'three doses scheduled today');
  assert.strictEqual(summary.taken, 1);
  assert.strictEqual(summary.skipped, 1);
});

test('deleting a medicine also clears its dose history', () => {
  const ctx = loadApp();
  signIn(ctx, 'nandan');
  const everyDay = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  const med = ctx.Medicines.create({ name: 'Temp', times: ['09:00 AM'], days: everyDay, startDate: isoDay(0), quantity: 5 });

  ctx.Medicines.markTaken(med.id, isoDay(0), '09:00 AM');
  assert.strictEqual(ctx.Medicines.recentActivity(10).length, 1);

  ctx.Medicines.remove(med.id);
  assert.strictEqual(ctx.Medicines.recentActivity(10).length, 0, 'orphaned log entries removed');
});

/* ---------- Auth validation ---------- */
test('email validation accepts valid addresses and rejects malformed ones', () => {
  const { Auth } = loadApp();
  ['a@b.co', 'nandan.mp@example.in'].forEach((good) => assert.ok(Auth.validateEmail(good), good));
  ['', 'plain', 'a@b', 'a b@c.com', '@no.com'].forEach((bad) => assert.ok(!Auth.validateEmail(bad), bad));
});
