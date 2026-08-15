/* ==========================================================================
   SPRS - auth.js
   Signup, login, password reset, logout and the route guard.

   SECURITY NOTE
   This is a client-side-only application: accounts live in localStorage, so
   the account store is only as private as the browser profile it sits in.
   Passwords are salted and hashed with SHA-256 via the Web Crypto API so that
   plaintext is never written to disk, but client-side hashing is NOT a
   substitute for server-side authentication. The data layer is deliberately
   isolated behind these functions so it can be swapped for a real API without
   touching the rest of the app. See README - "Limitations".
   ========================================================================== */

const Auth = (function () {
  'use strict';

  const MIN_PASSWORD = 8;

  /* ---------- Hashing ---------- */
  function randomSalt() {
    const bytes = new Uint8Array(16);
    (window.crypto || {}).getRandomValues
      ? crypto.getRandomValues(bytes)
      : bytes.forEach(function (_, i) { bytes[i] = Math.floor(Math.random() * 256); });
    return Array.from(bytes).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
  }

  /** SHA-256(salt + value). Requires a secure context (https or localhost). */
  async function hash(value, salt) {
    if (!window.crypto || !crypto.subtle) {
      throw new Error('INSECURE_CONTEXT');
    }
    const data = new TextEncoder().encode(salt + ':' + value);
    const digest = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(digest))
      .map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
  }

  /* ---------- User store ---------- */
  function allUsers()      { return SPRS.read(SPRS.KEYS.users, []); }
  function saveUsers(list) { return SPRS.write(SPRS.KEYS.users, list); }

  function findUser(identifier) {
    const needle = String(identifier || '').trim().toLowerCase();
    return allUsers().find(function (u) {
      return u.username.toLowerCase() === needle || (u.email || '').toLowerCase() === needle;
    }) || null;
  }

  function currentUser() {
    const session = SPRS.read(SPRS.KEYS.session, null);
    if (!session) return null;
    return allUsers().find(function (u) { return u.id === session.userId; }) || null;
  }

  /* ---------- Validation ---------- */
  function validateEmail(email) { return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email); }

  function passwordProblem(password) {
    if (password.length < MIN_PASSWORD) return 'Use at least ' + MIN_PASSWORD + ' characters.';
    if (!/[A-Za-z]/.test(password))     return 'Include at least one letter.';
    if (!/[0-9]/.test(password))        return 'Include at least one number.';
    return null;
  }

  function reportCryptoFailure(err) {
    if (err && err.message === 'INSECURE_CONTEXT') {
      SPRS.toast('Password hashing needs a secure context. Run the app via "npm start" (http://localhost) rather than opening the file directly.', 'error', 9000);
    } else {
      SPRS.toast('Something went wrong. Please try again.', 'error');
      console.error(err);
    }
  }

  /* ---------- Signup ---------- */
  async function signUp(event) {
    if (event) event.preventDefault();
    SPRS.clearErrors(document);

    const username = document.getElementById('signupUser').value.trim();
    const email    = document.getElementById('signupEmail').value.trim();
    const password = document.getElementById('signupPass').value;
    const confirm  = document.getElementById('signupConfirm').value;
    const question = document.getElementById('signupQuestion').value;
    const answer   = document.getElementById('signupAnswer').value.trim();

    let ok = true;
    if (username.length < 3) { SPRS.setFieldError('signupUser', 'Username must be at least 3 characters.'); ok = false; }
    if (!validateEmail(email)) { SPRS.setFieldError('signupEmail', 'Enter a valid email address.'); ok = false; }

    const pwProblem = passwordProblem(password);
    if (pwProblem) { SPRS.setFieldError('signupPass', pwProblem); ok = false; }
    if (password !== confirm) { SPRS.setFieldError('signupConfirm', 'Passwords do not match.'); ok = false; }
    if (!question) { SPRS.setFieldError('signupQuestion', 'Choose a security question.'); ok = false; }
    if (answer.length < 2) { SPRS.setFieldError('signupAnswer', 'Enter your answer.'); ok = false; }

    if (ok && findUser(username)) { SPRS.setFieldError('signupUser', 'That username is already taken.'); ok = false; }
    if (ok && findUser(email))    { SPRS.setFieldError('signupEmail', 'An account with this email already exists.'); ok = false; }

    if (!ok) { SPRS.toast('Please fix the highlighted fields.', 'error'); return; }

    try {
      const salt = randomSalt();
      const user = {
        id: SPRS.uid(),
        username: username,
        email: email,
        salt: salt,
        passHash: await hash(password, salt),
        question: question,
        answerHash: await hash(answer.toLowerCase(), salt),
        createdAt: new Date().toISOString()
      };
      const users = allUsers();
      users.push(user);
      if (!saveUsers(users)) return;

      SPRS.toast('Account created. Please sign in.', 'success');
      window.setTimeout(function () { window.location.href = 'login.html'; }, 700);
    } catch (err) { reportCryptoFailure(err); }
  }

  /* ---------- Login ---------- */
  async function login(event) {
    if (event) event.preventDefault();
    SPRS.clearErrors(document);

    const identifier = document.getElementById('loginUser').value.trim();
    const password   = document.getElementById('loginPass').value;

    let ok = true;
    if (!identifier) { SPRS.setFieldError('loginUser', 'Enter your username or email.'); ok = false; }
    if (!password)   { SPRS.setFieldError('loginPass', 'Enter your password.'); ok = false; }
    if (!ok) return;

    const user = findUser(identifier);
    try {
      // Hash regardless of whether the user exists, so a wrong username and a
      // wrong password take the same amount of time and look identical.
      const candidate = await hash(password, user ? user.salt : 'no-such-user');
      if (!user || candidate !== user.passHash) {
        SPRS.setFieldError('loginPass', 'Incorrect username or password.');
        SPRS.toast('Incorrect username or password.', 'error');
        return;
      }
      SPRS.write(SPRS.KEYS.session, { userId: user.id, username: user.username, at: Date.now() });
      SPRS.toast('Welcome back, ' + user.username + '.', 'success');
      window.setTimeout(function () { window.location.href = 'index.html'; }, 500);
    } catch (err) { reportCryptoFailure(err); }
  }

  /* ---------- Password reset ---------- */
  function loadSecurityQuestion() {
    const identifier = document.getElementById('resetUser').value.trim();
    const target = document.getElementById('securityQuestion');
    const answerField = document.getElementById('resetStep2');
    const user = findUser(identifier);

    if (!identifier) { SPRS.setFieldError('resetUser', 'Enter your username or email.'); return; }
    if (!user) {
      SPRS.setFieldError('resetUser', 'No account found with those details.');
      if (answerField) answerField.hidden = true;
      return;
    }
    SPRS.setFieldError('resetUser', '');
    target.textContent = user.question;
    answerField.hidden = false;
    document.getElementById('resetAnswer').focus();
  }

  async function resetPassword(event) {
    if (event) event.preventDefault();
    SPRS.clearErrors(document);

    const identifier = document.getElementById('resetUser').value.trim();
    const answer     = document.getElementById('resetAnswer').value.trim();
    const newPass    = document.getElementById('newPass').value;
    const confirm    = document.getElementById('newPassConfirm').value;

    const user = findUser(identifier);
    if (!user) { SPRS.setFieldError('resetUser', 'No account found with those details.'); return; }

    let ok = true;
    if (!answer) { SPRS.setFieldError('resetAnswer', 'Enter your answer.'); ok = false; }
    const pwProblem = passwordProblem(newPass);
    if (pwProblem) { SPRS.setFieldError('newPass', pwProblem); ok = false; }
    if (newPass !== confirm) { SPRS.setFieldError('newPassConfirm', 'Passwords do not match.'); ok = false; }
    if (!ok) return;

    try {
      const answerHash = await hash(answer.toLowerCase(), user.salt);
      if (answerHash !== user.answerHash) {
        SPRS.setFieldError('resetAnswer', 'That answer is incorrect.');
        return;
      }
      const salt = randomSalt();
      user.salt = salt;
      user.passHash = await hash(newPass, salt);
      user.answerHash = await hash(answer.toLowerCase(), salt);

      const users = allUsers().map(function (u) { return u.id === user.id ? user : u; });
      if (!saveUsers(users)) return;

      SPRS.toast('Password updated. Please sign in.', 'success');
      window.setTimeout(function () { window.location.href = 'login.html'; }, 800);
    } catch (err) { reportCryptoFailure(err); }
  }

  /* ---------- Session ---------- */
  function logout() {
    SPRS.remove(SPRS.KEYS.session);
    window.location.href = 'login.html';
  }

  /** Redirects to login when there is no valid session. Returns the user. */
  function requireSession() {
    const user = currentUser();
    if (!user) { window.location.replace('login.html'); return null; }
    return user;
  }

  /** Sends already-signed-in visitors away from the auth pages. */
  function redirectIfSignedIn() {
    if (currentUser()) window.location.replace('index.html');
  }

  return {
    signUp: signUp, login: login, logout: logout,
    loadSecurityQuestion: loadSecurityQuestion, resetPassword: resetPassword,
    currentUser: currentUser, requireSession: requireSession, redirectIfSignedIn: redirectIfSignedIn,
    validateEmail: validateEmail
  };
})();
