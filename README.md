# SPRS — Smart Pill Reminder System

A browser-based medication reminder system. Patients record what they take, when
they take it and how much is left; SPRS expands that into a daily schedule,
raises reminders as each dose falls due, tracks whether the dose was taken,
skipped or missed, and decrements stock so a refill is never a surprise.

> BE Computer Engineering mini project · HTML · CSS · JavaScript · Web Crypto · Web Notifications

---

## 1. Project overview

SPRS runs entirely in the browser. There is no server, no database and no build
step: open the pages and the application works. All data — accounts, medicines,
dose history and profile details — is held in `localStorage` on the device, so
nothing about a user's health is transmitted anywhere.

That constraint is deliberate for a project of this size, and it is honest about
what it costs. The trade-offs are set out in [Limitations](#14-limitations).

---

## 2. Problem statement

Medication non-adherence is dominated by doses that are simply forgotten, not by
doses taken incorrectly. Patients on several medicines at different times of day
lose track of what has been taken, and often discover an empty strip only when
the next dose is due.

A reminder tool is only useful if it answers three questions reliably:

1. What do I need to take, and when?
2. Did I already take it?
3. Will I run out before I can refill?

SPRS is built around those three questions.

---

## 3. Objectives

- Let a user register medicines with **multiple reminder times per day**.
- Expand medicines into a concrete **daily and weekly schedule**.
- Raise a **reminder** when a dose falls due.
- Record each dose as **taken, skipped or missed**, and keep the history.
- **Track stock** and warn before it runs out.
- Work on **desktop and mobile**, and be usable with a keyboard and a screen reader.
- Keep all health data **on the user's own device**.

---

## 4. Key features

### Authentication
- Registration with username, email, password and a security question.
- Password rules enforced: at least 8 characters, one letter, one number.
- Passwords and security answers are **salted and hashed with SHA-256** through
  the Web Crypto API — plaintext is never written to storage.
- Login compares hashes on a constant path, so a wrong username and a wrong
  password fail identically and neither reveals which was wrong.
- Password reset via the security question. Show/hide toggle on every password field.
- Route guard: dashboard pages redirect to login without a session; the auth
  pages redirect to the dashboard when a session already exists.

### Medicine management
Add, edit, delete and search medicines. Each record carries a name, dosage,
instructions, notes, one or more reminder times, the days of the week it applies
to, a start date, an optional end date, a stock quantity and a reminder type.

### Multiple daily reminders
A medicine holds a list of times, not a single time. Paracetamol at 08:00 AM,
01:00 PM and 08:00 PM is one record producing three doses per day.

### Schedule and dose status
Every dose resolves to one of four states:

| Status | Meaning |
| --- | --- |
| **Upcoming** | Due later, not yet acted on |
| **Taken** | Marked as taken; stock decremented |
| **Skipped** | Deliberately skipped; stock untouched |
| **Missed** | More than an hour past due and never marked |

`Missed` is **derived from the clock**, not written by a background job, so
history stays correct even if the app was closed all day.

### Reminder engine
A timer checks every 20 seconds for doses that have just fallen due, and fires
once per dose:
- an in-app banner with **Mark as taken / Skip / Dismiss**,
- a desktop notification when permission has been granted,
- a two-tone chime synthesised with the Web Audio API — no audio file, so it
  works offline.

Notification permission is requested on demand rather than on page load, and
granted, denied and unsupported states are each handled and shown.

### Stock tracking
Marking a dose taken decrements remaining stock exactly once; undoing restores
it. Levels are shown as a meter with **In stock**, **Low stock** (5 or fewer) and
**Out of stock**. Editing the quantity preserves doses already consumed, so a
refill from 10 to 50 after one dose leaves 49 rather than 50.

### Nearby pharmacies
Uses the Geolocation API to open a map search for pharmacies near the user.
Permission-denied, unavailable, timeout and pop-up-blocked cases are each
reported. Coordinates are used for the single lookup and never stored.

### Other
Dark and light themes, CSV export, a print view, and a profile page for personal
and medical notes.

---

## 5. System architecture

No server, so the layering is entirely client side:

```
Pages          index · login · signup · reset · schedule · profile
   |
app.js         rendering, form handling, search, reminder engine
   |
medicines.js   domain rules - schedule expansion, dose status, stock
auth.js        accounts, hashing, sessions, route guard
   |
core.js        storage, HTML escaping, toasts, dialogs, theme, time helpers
   |
localStorage   sprs_users · sprs_session · sprs_medicines · sprs_dose_log · sprs_profile
```

Each layer only calls the one below it. `medicines.js` holds no DOM code and
`core.js` holds no domain rules, which is what lets the logic be tested in Node
without a browser.

**Data model**

```js
medicine = {
  id, userId, name, dosage, instructions, notes,
  times: ['08:00 AM', '08:00 PM'],
  days:  ['mon', 'wed', 'fri'],
  startDate: '2026-08-01', endDate: null,
  quantity: 30, remaining: 18,
  notify: 'both' | 'popup' | 'sound'
}

doseLog['medId|2026-08-15|08:00 AM'] = { status: 'taken', at: '...' }
```

Doses are never stored as rows. They are expanded from the medicine's `days` and
`times` on demand, and only *decisions* about a dose are persisted. A year of
schedule costs nothing until the user acts on it.

---

## 6. Technology stack

| Layer | Technology |
| --- | --- |
| Markup | HTML5, semantic elements, ARIA where needed |
| Styling | CSS3 — custom properties, Flexbox, Grid, media queries |
| Logic | JavaScript (ES2015+), no framework, no dependencies |
| Storage | Web Storage API (`localStorage`) |
| Security | Web Crypto API (SHA-256), HTML escaping |
| Reminders | Web Notifications API, Web Audio API |
| Location | Geolocation API |
| Tests | `node:test` — no test framework installed |

**There is no backend, no database and no build tooling.** The only runtime
dependency is a modern browser.

---

## 7. Project structure

```
sprs/
├── index.html          Dashboard - summary, medicine form, today's doses
├── schedule.html       Today and the rest of the week
├── profile.html        Personal and medical details
├── login.html
├── signup.html
├── reset.html
├── css/
│   └── style.css       Design tokens, components, responsive, dark theme
├── js/
│   ├── core.js         Storage, escaping, toasts, dialogs, theme, time helpers
│   ├── auth.js         Accounts, hashing, sessions, route guard
│   ├── medicines.js    Domain rules - schedule, status, stock
│   └── app.js          Rendering, forms, search, reminder engine
├── tests/
│   └── logic.test.js   23 tests over the domain rules
├── package.json
├── .gitignore
└── README.md
```

Scripts are plain `<script>` tags rather than ES modules, deliberately: ES
modules are blocked by CORS on `file://`, and this keeps the app openable
directly from disk.

---

## 8. Installation

No dependencies to install.

```bash
git clone https://github.com/Nandangit1/sprs.git
cd sprs
```

Node.js is needed only to run the test suite and the local server.

---

## 9. Configuration

None. There are no environment variables, API keys or secrets — which is why
there is no `.env.example`. The map lookup uses a plain Google Maps URL, which
needs no key.

`.gitignore` covers `node_modules/`, `.env` files, logs, build output and editor
folders so that none of them can be committed if the project grows a backend.

---

## 10. How to run

```bash
npm start          # serves on http://localhost:3000
```

or, without npx:

```bash
npm run start:python    # python -m http.server 3000
```

Then open **http://localhost:3000**.

> **Serve it, don't double-click it.** The Web Crypto API used for password
> hashing is only available in a secure context (`https://` or `localhost`).
> Opening `index.html` from the file system leaves the rest of the app working
> but makes signup and login fail with a clear message.

Run the tests with:

```bash
npm test
```

---

## 11. How to use

1. **Create an account** on the signup page, choosing a security question.
2. **Sign in.**
3. **Add a medicine** — name, dosage, the days it applies to, and one or more
   reminder times via *Add time*. Set a stock quantity to enable tracking.
4. **Enable notifications** from the button on the dashboard for desktop alerts.
5. **Act on doses** as they arrive, from the dashboard, the schedule page or the
   reminder banner. Stock decrements automatically on *Take*.
6. **Watch the stock meter** and refill by editing the quantity.

---

## 12. Screenshots

_Add screenshots here before submission:_

| Screen | File |
| --- | --- |
| Login | `docs/screenshots/login.png` |
| Dashboard (light) | `docs/screenshots/dashboard-light.png` |
| Dashboard (dark) | `docs/screenshots/dashboard-dark.png` |
| Schedule | `docs/screenshots/schedule.png` |
| Mobile | `docs/screenshots/mobile.png` |

---

## 13. Future enhancements

- A backend with real server-side authentication, so accounts work across devices.
- A **service worker** so reminders fire when the tab is closed (see Limitations).
- Adherence charts over weeks and months.
- Caregiver sharing — a second person who sees missed doses.
- Prescription photo import via OCR.
- Export to PDF as well as CSV.

---

## 14. Limitations

These are real constraints, stated plainly rather than hidden.

1. **Reminders only fire while a SPRS tab is open.** A page's timers are
   suspended when it closes, so SPRS cannot alert a user who has shut the
   browser. Background delivery needs a service worker with the Push API, and
   push in turn needs a server to hold subscriptions — neither exists in a
   client-only build. Doses missed while closed are still recorded correctly as
   *missed*, because status is derived from the clock rather than from an event
   that has to fire on time.
2. **Backgrounded tabs throttle timers.** Browsers slow timers in hidden tabs, so
   a reminder may arrive late by up to a minute or two.
3. **Client-side hashing is not authentication.** Hashing stops plaintext being
   written to storage, but anyone with access to the browser profile can read or
   edit `localStorage` directly. This is a demonstration of the auth *flow*, not
   a secure system.
4. **Data is per-browser and per-device.** No sync; clearing site data erases
   everything. Export to CSV to keep a copy.
5. **Nearby pharmacies hands off to Google Maps** rather than listing results
   in-app, which would need a paid Places API key.
6. **No timezone handling.** All times are local to the device.

---

## 15. Security considerations

- **No secrets in the repository.** No API keys, tokens or passwords — there are
  none to store.
- **Passwords never stored in plaintext.** Salted SHA-256 via Web Crypto, with a
  fresh salt per account and re-salting on password change.
- **XSS prevented at the boundary.** Every user-supplied value is escaped before
  it reaches `innerHTML`. A medicine named `<img src=x onerror=...>` renders as
  text.
- **CSV injection prevented.** Exported cells beginning `=`, `+`, `-` or `@` are
  prefixed so spreadsheet software treats them as text.
- **Login does not leak account existence.** Wrong username and wrong password
  produce the same message and the same work.
- **Location is not retained.** Coordinates are read once for the map lookup and
  never written to storage.
- **Records are scoped per user** and filtered by session, with a test covering it.
- **`rel="noopener"`** on the external map link.

---

## 16. Testing

23 automated tests run the real browser modules inside a Node VM with
`localStorage` and DOM stubs, so the rules are verified rather than assumed:

```bash
npm test
```

Coverage: 12-hour time parsing and rejection of malformed input, local-time date
keys, HTML escaping, every validation rule, CRUD, per-user scoping, multiple
daily reminders, start/end date windows, weekday filtering, missed-versus-
upcoming derivation, stock decrement, double-marking, undo, the zero floor,
stock states, quantity edits preserving consumption, dashboard aggregates,
history cleanup on delete, and email validation.

```
ℹ tests 23
ℹ pass 23
ℹ fail 0
```

Manually verified in the browser: login rendering, dashboard with seeded data,
day-of-week filtering, badges and counts, the schedule page at 420 px, and the
dark theme.

---

## 17. Contributors

| Name | Role |
| --- | --- |
| **Nandan M P** | Team lead — architecture, application and domain logic |
| **Shashibhushan S N** | Testing and documentation |

BE Computer Engineering, PES Institute of Technology and Management, Shivamogga.

---

## 18. License

MIT — see `LICENSE`, or use freely with attribution.
