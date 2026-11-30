/**
 * TicketGo web giriş ve oturum — aynı origin /api/v1/web/auth ve /api/v1/web/profile
 * Oturum yalnızca sunucunun HttpOnly çerezlerindedir; token tarayıcı deposuna yazılmaz.
 * Oturum durumu her zaman GET /session yanıtıyla belirlenir.
 * SESSION_REVOKED gibi kesin sonlanma yanıtlarında refresh denenmez.
 */
(function () {
  "use strict";

  var PATH = {
    csrf: "/api/v1/web/auth/csrf",
    login: "/api/v1/web/auth/login",
    otpSend: "/api/v1/web/auth/otp/send",
    otpVerify: "/api/v1/web/auth/otp/verify",
    session: "/api/v1/web/auth/session",
    refresh: "/api/v1/web/auth/refresh",
    logout: "/api/v1/web/auth/logout",
    phoneStart: "/api/v1/web/profile/phone/change-start",
    phoneConfirm: "/api/v1/web/profile/phone/change-confirm",
  };
  var REFRESH_LOCK = "tg-web-auth-refresh";
  var CHANNEL = "tg-web-auth";
  var RENEWABLE = { UNAUTHENTICATED: true, TOKEN_EXPIRED: true, TOKEN_INVALID: true };
  var ENDED = {
    SESSION_REVOKED: true,
    USER_DISABLED: true,
    USER_NOT_FOUND: true,
    ACCOUNT_TEMPORARILY_LOCKED: true,
    PORTAL_MISMATCH: true,
  };

  function $(id) { return document.getElementById(id); }

  var loginBtn = $("login-open");
  var regBtn = $("reg-open");
  var account = $("account");
  var accountBtn = $("account-btn");
  var accountMenu = $("account-menu");
  var accountName = $("account-name");
  var accountPhone = $("account-phone");
  var accountPhoneBtn = $("account-phone-verify");
  var accountError = $("account-error");
  var logoutBtn = $("logout-btn");
  var ticketsMenuBtn = $("account-tickets");
  var profileMenuBtn = $("account-profile");
  var settingsMenuBtn = $("account-settings");
  var notice = $("auth-notice");
  var shell = $("login-shell");
  var dialog = $("login-dialog");
  var form = $("login-form");
  if (!loginBtn || !account || !shell || !dialog || !form) return;

  var leadEl = $("login-lead");
  var statusEl = $("login-status");
  var alertEl = $("login-alert");
  var idInput = $("login-identifier");
  var pwInput = $("login-password");
  var toggleBtn = $("login-toggle");
  var submitBtn = $("login-submit");
  var modePasswordBtn = $("login-mode-password");
  var modeSmsBtn = $("login-mode-sms");

  var sms = {
    section: $("login-sms"),
    form: $("login-sms-form"),
    phoneInput: $("login-sms-phone"),
    sendBtn: $("login-sms-send"),
    otpBox: $("login-sms-otp"),
    dest: $("login-sms-dest"),
    timer: $("login-sms-timer"),
    wait: $("login-sms-wait"),
    codeInput: $("login-sms-code"),
    verifyBtn: $("login-sms-verify"),
    resendBtn: $("login-sms-resend"),
    changeBtn: $("login-sms-change"),
    challengeId: "",
    phone: "",
    busy: false,
    expiryTimer: 0,
    resendTimer: 0,
  };

  var phone = {
    shell: $("phone-shell"),
    dialog: $("phone-dialog"),
    state: $("phone-state"),
    status: $("phone-status"),
    alert: $("phone-alert"),
    startBox: $("phone-start"),
    sendBtn: $("phone-send"),
    skipBtn: $("phone-skip"),
    otpBox: $("phone-otp"),
    dest: $("phone-dest"),
    timer: $("phone-timer"),
    wait: $("phone-wait"),
    codeInput: $("phone-code"),
    verifyBtn: $("phone-verify"),
    resendBtn: $("phone-resend"),
    doneBox: $("phone-done"),
    doneText: $("phone-done-text"),
    challengeId: "",
    busy: false,
    expiryTimer: 0,
    resendTimer: 0,
    lastFocus: null,
  };

  var LEAD = {
    password: "E-posta adresiniz, cep telefonunuz veya kullanıcı adınız ile giriş yapın. Ticket-Go mobil uygulamasındaki hesabınızla da giriş yapabilirsiniz.",
    sms: "Telefon numarası doğrulanmış hesabınıza, SMS ile gönderilen tek kullanımlık kodla giriş yapın.",
  };

  var csrfToken = "";
  var authenticated = false;
  var currentUser = null;
  var generation = 0;
  var loginBusy = false;
  var logoutBusy = false;
  var checking = null;
  var refreshing = null;
  var lastFocus = null;
  var noticeTimer = 0;
  var mode = "password";
  var channel = typeof window.BroadcastChannel === "function" ? new window.BroadcastChannel(CHANNEL) : null;

  function wait(ms) {
    return new Promise(function (resolve) { window.setTimeout(resolve, ms); });
  }

  function parseRetryAfter(raw) {
    if (!raw) return 0;
    var text = String(raw).trim();
    var sec = Number(text);
    if (Number.isFinite(sec) && sec > 0) return Math.ceil(sec);
    var dt = Date.parse(text);
    if (Number.isFinite(dt)) {
      var diff = Math.ceil((dt - Date.now()) / 1000);
      return diff > 0 ? diff : 0;
    }
    return 0;
  }

  async function request(path, options) {
    var method = (options && options.method) || "GET";
    var headers = { Accept: "application/json" };
    if (options && options.body !== undefined) headers["Content-Type"] = "application/json";
    if (method !== "GET" && csrfToken) headers["X-CSRF-Token"] = csrfToken;
    if (options && options.idempotencyKey && /^[A-Za-z0-9_.:-]{8,128}$/.test(String(options.idempotencyKey))) {
      headers["Idempotency-Key"] = String(options.idempotencyKey);
    }
    var response;
    try {
      response = await fetch(path, {
        method: method,
        credentials: "same-origin",
        headers: headers,
        body: options && options.body !== undefined ? JSON.stringify(options.body) : undefined,
      });
    } catch (err) {
      return { ok: false, network: true, status: 0, code: "NETWORK", message: "", details: null, data: null, retryAfterSec: 0 };
    }
    var payload = null;
    try { payload = await response.json(); } catch (err) { payload = null; }
    var error = payload && payload.error ? payload.error : {};
    var result = {
      ok: response.ok && payload !== null && payload.success === true,
      network: false,
      status: response.status,
      code: error.code || (payload ? "" : "BAD_RESPONSE"),
      message: error.message || "",
      details: error.details || null,
      data: payload && payload.data ? payload.data : null,
      meta: payload && payload.meta ? payload.meta : null,
      retryAfterSec: parseRetryAfter(response.headers.get("Retry-After")),
    };
    if (!options.retry && method !== "GET" && result.code === "CSRF_TOKEN_INVALID") {
      var fresh = await loadCsrf();
      if (fresh === true) return request(path, Object.assign({}, options, { retry: true }));
    }
    return result;
  }

  async function loadCsrf() {
    var result = await request(PATH.csrf, { method: "GET" });
    if (result.ok && result.data && result.data.csrfToken) {
      csrfToken = String(result.data.csrfToken);
      return true;
    }
    csrfToken = "";
    return result;
  }

  async function ensureCsrf() {
    if (csrfToken) return true;
    return loadCsrf();
  }

  function takeCsrf(data) {
    if (data && data.csrfToken) csrfToken = String(data.csrfToken);
  }

  function isSignedIn(result) {
    return Boolean(result && result.ok && result.data && result.data.authenticated === true && result.data.user);
  }

  function isTransient(result) {
    return Boolean(result && (result.network || result.status >= 500 || result.status === 429 || result.code === "STALE"));
  }

  function isEnded(result) {
    return Boolean(result && (result.status === 401 || result.status === 403) && ENDED[result.code]);
  }

  function isRenewable(result) {
    return Boolean(result && result.status === 401 && (RENEWABLE[result.code] || !result.code));
  }

  function validPhone(raw) {
    var digits = String(raw || "").replace(/\D/g, "");
    return /^05\d{9}$/.test(digits) || /^5\d{9}$/.test(digits) || /^905\d{9}$/.test(digits);
  }

  function maskPhone(raw) {
    var digits = String(raw || "").replace(/\D/g, "");
    if (digits.length < 10) return "";
    var local = digits.slice(-10);
    return "+90\u00a0" + local.slice(0, 3) + "\u00a0***\u00a0**\u00a0" + local.slice(-2);
  }

  function minutesText(seconds) {
    var n = Number(seconds);
    if (!Number.isFinite(n) || n <= 0) return "";
    if (n < 60) return Math.ceil(n) + " saniye";
    return Math.ceil(n / 60) + " dakika";
  }

  function resendSeconds(result) {
    var n = Number(result && result.details ? result.details.resendAvailableIn : NaN);
    return Number.isFinite(n) && n > 0 ? Math.ceil(n) : 0;
  }

  function retrySeconds(result) {
    var details = result && result.details ? result.details : {};
    var sec = Number(details.retryAfterSec || (details.retryAfterMs ? details.retryAfterMs / 1000 : 0) || (result ? result.retryAfterSec : 0));
    return Number.isFinite(sec) && sec > 0 ? Math.ceil(sec) : 0;
  }

  function loginMessage(result) {
    var details = result.details || {};
    switch (result.code) {
      case "INVALID_CREDENTIALS":
        return "Giriş bilgileri hatalı. Lütfen bilgilerinizi kontrol edip tekrar deneyin.";
      case "ACCOUNT_TEMPORARILY_LOCKED": {
        var lockLeft = minutesText(details.remainingSeconds);
        return "Çok fazla başarısız deneme nedeniyle hesabınız geçici olarak kilitlendi." +
          (lockLeft ? " Yaklaşık " + lockLeft + " sonra tekrar deneyin." : " Lütfen daha sonra tekrar deneyin.");
      }
      case "RATE_LIMIT": {
        var retryLeft = minutesText(retrySeconds(result));
        return "Çok fazla giriş denemesi yapıldı." +
          (retryLeft ? " Lütfen " + retryLeft + " sonra tekrar deneyin." : " Lütfen biraz bekleyip tekrar deneyin.");
      }
      case "ACCOUNT_LOCKED":
      case "ACCOUNT_MANUALLY_LOCKED":
      case "USER_DISABLED":
        return "Bu hesapla şu anda giriş yapılamıyor. Lütfen destek ekibimizle iletişime geçin.";
      case "WEB_AUTH_DISABLED":
        return "Web sitesi üzerinden giriş şu anda kapalı.";
      case "VALIDATION_ERROR":
        return "Giriş bilgilerinizi kontrol edip tekrar deneyin.";
      case "CSRF_TOKEN_INVALID":
      case "ORIGIN_REQUIRED":
      case "ORIGIN_NOT_ALLOWED":
        return "Güvenlik doğrulaması tamamlanamadı. Sayfayı yenileyip tekrar deneyin.";
      case "NETWORK":
        return "Sunucuya bağlanılamadı. İnternet bağlantınızı kontrol edip tekrar deneyin.";
      default:
        return "Giriş şu anda yapılamıyor. Lütfen daha sonra tekrar deneyin.";
    }
  }

  function otpMessage(result) {
    switch (result.code) {
      case "OTP_INVALID":
        return "Doğrulama kodu hatalı veya geçersiz. Kodu kontrol edip tekrar deneyin.";
      case "OTP_EXPIRED":
        return "Kodun süresi doldu veya kod daha önce kullanıldı. Lütfen yeni kod isteyin.";
      case "OTP_CHALLENGE_REQUIRED":
        return "Doğrulama oturumu bulunamadı. Lütfen yeni kod isteyin.";
      case "OTP_RESEND_WAIT": {
        var left = resendSeconds(result);
        return left ? "Yeni kod için " + left + " sn bekleyin." : "Yeni kod istemeden önce biraz bekleyin.";
      }
      case "OTP_RATE_LIMIT":
        return "Bu numara için çok fazla kod istendi. Lütfen daha sonra tekrar deneyin.";
      case "OTP_SEND_FAILED":
      case "OTP_SERVICE_UNAVAILABLE":
      case "OTP_AUTH_NOT_CONFIGURED":
        return "SMS servisi şu anda kullanılamıyor. Lütfen daha sonra tekrar deneyin.";
      case "PHONE_INVALID":
        return "Telefon numarasını kontrol edin.";
      default:
        return "";
    }
  }

  function smsMessage(result) {
    switch (result.code) {
      case "INVALID_CREDENTIALS":
        return "SMS ile giriş yapılamadı. Telefon numarası doğrulanmış bir hesap için tekrar deneyin veya e-posta adresiniz ya da kullanıcı adınız ve şifrenizle giriş yapın.";
      case "AMBIGUOUS_PHONE_ACCOUNT":
        return "Bu telefon numarasıyla SMS ile giriş yapılamıyor. Lütfen e-posta adresiniz veya kullanıcı adınız ve şifrenizle giriş yapın.";
      case "VALIDATION_ERROR":
        return "Telefon numarasını ve doğrulama kodunu kontrol edin.";
      default:
        return otpMessage(result) || loginMessage(result);
    }
  }

  function phoneMessage(result) {
    var detailCode = result.details && typeof result.details.code === "string" ? result.details.code : "";
    switch (detailCode || result.code) {
      case "PHONE_UNCHANGED":
        return "Girdiğiniz telefon numarası zaten hesabınızda kayıtlı.";
      case "CURRENT_PASSWORD_REQUIRED":
      case "INVALID_CREDENTIALS":
        return "Doğrulanmış telefon numarasının değiştirilmesi mevcut şifre doğrulaması gerektirir ve bu ekrandan yapılamaz.";
      case "PHONE_INVALID":
        return "Doğrulama bekleyen telefon numarası geçersiz. Yardım için destek ekibimizle iletişime geçin.";
      case "OTP_INVALID":
        return "Doğrulama kodu hatalı. Kodu kontrol edip tekrar deneyin.";
      case "RATE_LIMIT": {
        var retryLeft = minutesText(retrySeconds(result));
        return "Çok fazla deneme yapıldı." +
          (retryLeft ? " Lütfen " + retryLeft + " sonra tekrar deneyin." : " Lütfen biraz bekleyip tekrar deneyin.");
      }
      case "OTP_RATE_LIMIT":
        return "Çok fazla deneme yapıldı. Lütfen daha sonra tekrar deneyin.";
      case "NETWORK":
        return "Sunucuya bağlanılamadı. İnternet bağlantınızı kontrol edip tekrar deneyin.";
      default:
        return otpMessage(result) || "Telefon doğrulaması şu anda yapılamıyor. Lütfen daha sonra tekrar deneyin.";
    }
  }

  function startCountdown(seconds, onTick, onDone) {
    if (!Number.isFinite(seconds) || seconds <= 0) {
      onDone();
      return 0;
    }
    // Arka plan sekmeleri zamanlayıcıları kısar veya dondurur; kalan süre gerçek saatten hesaplanır.
    var deadline = Date.now() + Math.floor(seconds) * 1000;
    var id = 0;
    function tick() {
      var left = Math.ceil((deadline - Date.now()) / 1000);
      if (left <= 0) {
        if (id) window.clearInterval(id);
        onDone();
        return;
      }
      onTick(left);
    }
    tick();
    id = window.setInterval(tick, 1000);
    return id;
  }

  function armExpiry(box, seconds) {
    if (box.expiryTimer) window.clearInterval(box.expiryTimer);
    box.expiryTimer = 0;
    if (!Number.isFinite(seconds)) {
      box.timer.textContent = "";
      return;
    }
    box.expiryTimer = startCountdown(
      seconds,
      function (left) { box.timer.textContent = "Kodun geçerlilik süresi: " + left + " sn"; },
      function () {
        box.expiryTimer = 0;
        box.timer.textContent = "Kodun süresi doldu. Yeni kod isteyebilirsiniz.";
      }
    );
  }

  function armResend(box, seconds) {
    if (box.resendTimer) window.clearInterval(box.resendTimer);
    box.resendTimer = 0;
    if (!Number.isFinite(seconds) || seconds <= 0) {
      box.wait.textContent = "";
      box.resendBtn.disabled = box.busy;
      return;
    }
    box.resendBtn.disabled = true;
    box.resendTimer = startCountdown(
      seconds,
      function (left) { box.wait.textContent = "Yeni kod için " + left + " sn bekleyin"; },
      function () {
        box.resendTimer = 0;
        box.wait.textContent = "";
        box.resendBtn.disabled = box.busy;
      }
    );
  }

  function clearOtpTimers(box) {
    if (box.expiryTimer) window.clearInterval(box.expiryTimer);
    if (box.resendTimer) window.clearInterval(box.resendTimer);
    box.expiryTimer = 0;
    box.resendTimer = 0;
    box.timer.textContent = "";
    box.wait.textContent = "";
  }

  function showNotice(message) {
    if (noticeTimer) window.clearTimeout(noticeTimer);
    notice.textContent = message || "";
    notice.hidden = !message;
    if (message) {
      noticeTimer = window.setTimeout(function () {
        notice.hidden = true;
        notice.textContent = "";
        noticeTimer = 0;
      }, 6000);
    }
  }

  function displayName(user) {
    var name = String(user.displayName || "").trim();
    if (!name) name = [user.firstName, user.lastName].filter(Boolean).join(" ").trim();
    if (!name) name = String(user.username || "").trim();
    return name;
  }

  function needsPhoneVerification(user) {
    return Boolean(user && user.phoneVerified !== true && user.phoneVerificationRequired === true && user.pendingPhone);
  }

  function anyModalOpen() {
    return Boolean(document.querySelector(".reg-shell:not([hidden])"));
  }

  function closeMenu(returnFocus) {
    if (accountMenu.hidden) return;
    accountMenu.hidden = true;
    accountBtn.setAttribute("aria-expanded", "false");
    accountError.hidden = true;
    accountError.textContent = "";
    if (returnFocus) accountBtn.focus();
  }

  function paintPhoneState(user) {
    var pending = needsPhoneVerification(user);
    accountPhone.hidden = !pending;
    accountPhoneBtn.hidden = !pending;
    accountPhone.textContent = pending
      ? "Telefon doğrulanmadı" + (maskPhone(user.pendingPhone) ? ": " + maskPhone(user.pendingPhone) : "")
      : "";
  }

  function newGeneration() {
    generation += 1;
    checking = null;
    refreshing = null;
  }

  function applySignedIn(user) {
    var wasSignedIn = authenticated;
    authenticated = true;
    currentUser = user;
    var name = displayName(user);
    accountName.textContent = name ? "Merhaba, " + name : "Oturum açık";
    paintPhoneState(user);
    loginBtn.hidden = true;
    if (regBtn) regBtn.hidden = true;
    account.hidden = false;
    // Hesabım menüsündeki müşteri modülleri yalnızca doğrulanmış oturumda gösterilir
    [ticketsMenuBtn, profileMenuBtn, settingsMenuBtn].forEach(function (btn) {
      if (btn) btn.hidden = false;
    });
    if (!wasSignedIn) showNotice("");
    announce();
  }

  /** Diğer modüller (Profilim) oturum değişimini bu olayla öğrenir; kişisel veri taşımaz. */
  function announce() {
    try {
      document.dispatchEvent(new CustomEvent("tg:web-auth-state", {
        detail: { authenticated: authenticated, userId: authenticated && currentUser ? String(currentUser.id || "") : "" },
      }));
    } catch (err) { /* olay isteğe bağlıdır */ }
  }

  var ENDED_NOTICE = {
    expired: "Oturumunuzun süresi doldu. Lütfen yeniden giriş yapın.",
    revoked: "Oturumunuz sonlandırıldı. Lütfen yeniden giriş yapın.",
    logout: "Çıkış yapıldı.",
    password_changed: "Şifreniz başarıyla değiştirildi. Lütfen yeni şifrenizle giriş yapın.",
    account_deleted: "Hesabınız kapatıldı, kişisel verileriniz anonimleştirildi ve tüm oturumlarınız sonlandırıldı. Yasal saklama kapsamındaki kayıtlar mevzuat gereği korunur.",
  };

  function applySignedOut(reason) {
    var wasSignedIn = authenticated;
    newGeneration();
    authenticated = false;
    currentUser = null;
    closeMenu(false);
    closePhoneDialog(false);
    account.hidden = true;
    [ticketsMenuBtn, profileMenuBtn, settingsMenuBtn].forEach(function (btn) {
      if (btn) btn.hidden = true;
    });
    accountName.textContent = "";
    paintPhoneState(null);
    loginBtn.hidden = false;
    if (regBtn) regBtn.hidden = false;
    if (wasSignedIn && ENDED_NOTICE[reason]) showNotice(ENDED_NOTICE[reason]);
    announce();
    return wasSignedIn;
  }

  function broadcast(kind, reason) {
    if (!channel) return;
    try { channel.postMessage({ type: kind, reason: reason || "" }); } catch (err) { /* sekmeler arası bildirim isteğe bağlıdır */ }
  }

  function endSession(reason, interactive) {
    var wasSignedIn = applySignedOut(reason);
    if (!wasSignedIn) return;
    broadcast("signed-out", reason);
    if (interactive) {
      openDialog();
      showAlert(ENDED_NOTICE[reason] || ENDED_NOTICE.expired);
      showNotice("");
    }
  }

  function withRefreshLock(task) {
    if (navigator.locks && typeof navigator.locks.request === "function") {
      return navigator.locks.request(REFRESH_LOCK, task);
    }
    return task();
  }

  function refreshSession() {
    if (refreshing) return refreshing;
    var startedAt = generation;
    var stale = { ok: false, network: false, status: 0, code: "STALE", details: null, data: null };
    var run = withRefreshLock(async function () {
      if (generation !== startedAt) return stale;
      var current = await request(PATH.session, { method: "GET" });
      if (isSignedIn(current) || isEnded(current) || isTransient(current)) return current;
      if (generation !== startedAt) return stale;
      var csrf = await loadCsrf();
      if (csrf !== true) return csrf;
      if (generation !== startedAt) return stale;
      var rotated = await request(PATH.refresh, { method: "POST" });
      if (rotated.ok) {
        takeCsrf(rotated.data);
        return request(PATH.session, { method: "GET" });
      }
      if (rotated.code === "TOKEN_REVOKED" && rotated.details && rotated.details.withinGrace === true) {
        await wait(700);
        if (generation !== startedAt) return stale;
        return request(PATH.session, { method: "GET" });
      }
      return rotated;
    });
    refreshing = run;
    run.finally(function () { if (refreshing === run) refreshing = null; });
    return run;
  }

  function endReason(result) {
    if (isEnded(result) || result.code === "TOKEN_REVOKED" || result.code === "REFRESH_TOKEN_INVALID") return "revoked";
    return "expired";
  }

  function verifySession(interactive) {
    if (checking) return checking;
    var startedAt = generation;
    var run = (async function () {
      var result = await request(PATH.session, { method: "GET" });
      if (generation !== startedAt) return authenticated;
      if (isSignedIn(result)) {
        applySignedIn(result.data.user);
        return true;
      }
      if (isRenewable(result)) {
        var renewed = await refreshSession();
        if (generation !== startedAt) return authenticated;
        if (isSignedIn(renewed)) {
          applySignedIn(renewed.data.user);
          return true;
        }
        if (isTransient(renewed)) return authenticated;
        endSession(endReason(renewed), interactive);
        return false;
      }
      if (isTransient(result)) return authenticated;
      endSession(endReason(result), interactive);
      return false;
    })();
    checking = run;
    run.finally(function () { if (checking === run) checking = null; });
    return run;
  }

  async function authedPost(path, body) {
    return authedCall("POST", path, body);
  }

  /**
   * Oturum gerektiren çağrılar için tek kapı (Profilim gibi modüller de bunu kullanır).
   * Durum değiştiren yöntemlerde X-CSRF-Token eklenir; süresi dolmuş erişim jetonu bir kez yenilenir;
   * kesin biten oturumlarda mevcut oturum sonlandırma akışı çalışır.
   */
  async function authedCall(method, path, body, opts) {
    if (method !== "GET") {
      var csrf = await ensureCsrf();
      if (csrf !== true) return csrf;
    }
    var options = { method: method };
    if (body !== undefined) options.body = body;
    if (opts && opts.idempotencyKey) options.idempotencyKey = opts.idempotencyKey;
    var result = await request(path, options);
    if (isRenewable(result)) {
      var renewed = await refreshSession();
      if (isSignedIn(renewed)) {
        applySignedIn(renewed.data.user);
        result = await request(path, options);
      } else if (!isTransient(renewed)) {
        endSession(endReason(renewed), true);
        return Object.assign({}, renewed, { authLost: true });
      } else {
        return renewed;
      }
    }
    if (isEnded(result)) {
      endSession("revoked", true);
      return Object.assign({}, result, { authLost: true });
    }
    return result;
  }

  async function requestBinary(path) {
    var response;
    try {
      response = await fetch(path, {
        method: "GET",
        credentials: "same-origin",
        headers: { Accept: "application/pdf, application/json" },
      });
    } catch (err) {
      return { ok: false, network: true, status: 0, code: "NETWORK", message: "", details: null, data: null, blob: null, contentType: "", disposition: "", retryAfterSec: 0 };
    }
    var contentType = String(response.headers.get("Content-Type") || "");
    var disposition = String(response.headers.get("Content-Disposition") || "");
    var retryAfterSec = parseRetryAfter(response.headers.get("Retry-After"));
    if (response.status === 200 && contentType.toLowerCase().indexOf("application/pdf") !== -1) {
      var blob = await response.blob();
      return { ok: true, network: false, status: 200, code: "", message: "", details: null, data: null, blob: blob, contentType: contentType, disposition: disposition, retryAfterSec: 0 };
    }
    var payload = null;
    try { payload = await response.json(); } catch (err) { payload = null; }
    var error = payload && payload.error ? payload.error : {};
    var data = payload && payload.data ? payload.data : null;
    return {
      ok: false,
      network: false,
      status: response.status,
      pending: response.status === 202,
      code: error.code || (data && data.code) || (response.status === 202 ? "PDF_PENDING" : (payload ? "" : "BAD_RESPONSE")),
      message: error.message || (payload && payload.message) || "",
      details: error.details || null,
      data: data,
      blob: null,
      contentType: contentType,
      disposition: disposition,
      retryAfterSec: retryAfterSec,
    };
  }

  async function authedBinary(path) {
    var result = await requestBinary(path);
    if (isRenewable(result)) {
      var renewed = await refreshSession();
      if (isSignedIn(renewed)) {
        applySignedIn(renewed.data.user);
        result = await requestBinary(path);
      } else if (!isTransient(renewed)) {
        endSession(endReason(renewed), true);
        return Object.assign({}, renewed, { authLost: true, blob: null });
      } else {
        return Object.assign({}, renewed, { blob: null });
      }
    }
    if (isEnded(result)) {
      endSession("revoked", true);
      return Object.assign({}, result, { authLost: true, blob: null });
    }
    return result;
  }

  function showAlert(message) {
    alertEl.hidden = !message;
    alertEl.textContent = message || "";
  }

  function setBusy(on) {
    loginBusy = on;
    submitBtn.disabled = on;
    submitBtn.classList.toggle("is-loading", on);
    submitBtn.setAttribute("aria-busy", on ? "true" : "false");
    idInput.readOnly = on;
    pwInput.readOnly = on;
    modeSmsBtn.disabled = on;
  }

  function setSmsBusy(on, button) {
    sms.busy = on;
    sms.sendBtn.disabled = on;
    sms.verifyBtn.disabled = on;
    sms.changeBtn.disabled = on;
    sms.resendBtn.disabled = on || Boolean(sms.resendTimer);
    sms.phoneInput.readOnly = on;
    sms.codeInput.readOnly = on;
    modePasswordBtn.disabled = on;
    [sms.sendBtn, sms.verifyBtn].forEach(function (btn) {
      var loading = on && btn === button;
      btn.classList.toggle("is-loading", loading);
      btn.setAttribute("aria-busy", loading ? "true" : "false");
    });
  }

  function focusables(container) {
    var nodes = container.querySelectorAll("button:not([disabled]), input:not([disabled])");
    var list = [];
    for (var i = 0; i < nodes.length; i += 1) {
      if (!nodes[i].closest("[hidden]")) list.push(nodes[i]);
    }
    return list;
  }

  function trapTab(event, container) {
    if (event.key !== "Tab") return;
    var list = focusables(container);
    if (!list.length) return;
    var first = list[0];
    var last = list[list.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function setPasswordVisible(show) {
    pwInput.type = show ? "text" : "password";
    toggleBtn.setAttribute("aria-pressed", show ? "true" : "false");
    toggleBtn.textContent = show ? "Gizle" : "Göster";
    toggleBtn.setAttribute("aria-label", show ? "Şifreyi gizle" : "Şifreyi göster");
  }

  function resetSms() {
    clearOtpTimers(sms);
    sms.challengeId = "";
    sms.phone = "";
    sms.codeInput.value = "";
    sms.dest.textContent = "";
    sms.otpBox.hidden = true;
    sms.form.hidden = false;
    setSmsBusy(false, null);
  }

  function setMode(next, focus) {
    if (loginBusy || sms.busy) return;
    mode = next === "sms" ? "sms" : "password";
    var isSms = mode === "sms";
    modePasswordBtn.classList.toggle("is-active", !isSms);
    modeSmsBtn.classList.toggle("is-active", isSms);
    modePasswordBtn.setAttribute("aria-pressed", isSms ? "false" : "true");
    modeSmsBtn.setAttribute("aria-pressed", isSms ? "true" : "false");
    form.hidden = isSms;
    sms.section.hidden = !isSms;
    leadEl.textContent = isSms ? LEAD.sms : LEAD.password;
    statusEl.textContent = "";
    showAlert("");
    if (focus === false) return;
    if (isSms) (sms.otpBox.hidden ? sms.phoneInput : sms.codeInput).focus();
    else idInput.focus();
  }

  function openDialog() {
    if (shell.hidden) lastFocus = document.activeElement;
    shell.hidden = false;
    document.body.classList.add("tg-modal-open");
    showAlert("");
    statusEl.textContent = "";
    leadEl.hidden = false;
    resetSms();
    setPasswordVisible(false);
    setMode("password");
  }

  function closeDialog(restoreFocus) {
    if (shell.hidden) return;
    shell.hidden = true;
    if (!anyModalOpen()) document.body.classList.remove("tg-modal-open");
    pwInput.value = "";
    setPasswordVisible(false);
    resetSms();
    showAlert("");
    if (restoreFocus !== false && lastFocus && lastFocus.focus && !lastFocus.hidden) lastFocus.focus();
  }

  async function completeSignIn(data) {
    takeCsrf(data);
    newGeneration();
    var session = await request(PATH.session, { method: "GET" });
    if (!isSignedIn(session)) {
      return session.network ? loginMessage(session) : "Oturum doğrulanamadı. Lütfen tekrar deneyin.";
    }
    applySignedIn(session.data.user);
    broadcast("signed-in");
    idInput.value = "";
    closeDialog(false);
    accountBtn.focus();
    showNotice("Giriş yapıldı.");
    return "";
  }

  async function submitLogin(event) {
    event.preventDefault();
    if (loginBusy) return;
    var identifier = idInput.value.trim();
    var password = pwInput.value;
    if (!identifier) {
      showAlert("E-posta adresinizi, cep telefonunuzu veya kullanıcı adınızı girin.");
      idInput.focus();
      return;
    }
    if (!password) {
      showAlert("Şifrenizi girin.");
      pwInput.focus();
      return;
    }
    showAlert("");
    setBusy(true);
    statusEl.textContent = "Giriş yapılıyor…";
    var csrf = await ensureCsrf();
    if (csrf !== true) {
      setBusy(false);
      statusEl.textContent = "";
      showAlert(loginMessage(csrf));
      return;
    }
    var result = await request(PATH.login, { method: "POST", body: { identifier: identifier, password: password } });
    if (!result.ok || !result.data || result.data.authenticated !== true) {
      setBusy(false);
      statusEl.textContent = "";
      showAlert(loginMessage(result));
      pwInput.focus();
      return;
    }
    var problem = await completeSignIn(result.data);
    setBusy(false);
    statusEl.textContent = "";
    if (problem) showAlert(problem);
  }

  async function sendSmsCode(isResend) {
    if (sms.busy) return;
    var phoneValue = isResend ? sms.phone : sms.phoneInput.value.trim();
    if (!validPhone(phoneValue)) {
      showAlert("Geçerli bir cep telefonu numarası girin (05xx xxx xx xx).");
      sms.phoneInput.focus();
      return;
    }
    showAlert("");
    setSmsBusy(true, isResend ? null : sms.sendBtn);
    statusEl.textContent = "Kod isteği gönderiliyor…";
    var csrf = await ensureCsrf();
    var result = csrf === true ? await request(PATH.otpSend, { method: "POST", body: { phone: phoneValue } }) : csrf;
    setSmsBusy(false, null);
    statusEl.textContent = "";
    if (!result.ok || !result.data || !result.data.challengeId) {
      if (result.code === "OTP_RESEND_WAIT") armResend(sms, resendSeconds(result));
      showAlert(smsMessage(result));
      (isResend ? sms.codeInput : sms.phoneInput).focus();
      return;
    }
    var data = result.data;
    sms.challengeId = String(data.challengeId);
    sms.phone = phoneValue;
    sms.codeInput.value = "";
    var masked = String(data.maskedPhone || data.maskedDestination || maskPhone(phoneValue)).replace(/ /g, "\u00a0");
    sms.dest.textContent =
      "Bu numara doğrulanmış bir Ticket-Go hesabına bağlıysa doğrulama kodu SMS ile gönderilir" +
      (masked ? ": " + masked : ".");
    sms.form.hidden = true;
    sms.otpBox.hidden = false;
    armExpiry(sms, Number(data.expiresIn));
    armResend(sms, Number(data.resendAvailableIn));
    sms.codeInput.focus();
  }

  async function verifySmsCode() {
    if (sms.busy || !sms.challengeId) return;
    var code = sms.codeInput.value.trim();
    if (!/^\d{6}$/.test(code)) {
      showAlert("6 haneli doğrulama kodunu girin.");
      sms.codeInput.focus();
      return;
    }
    showAlert("");
    setSmsBusy(true, sms.verifyBtn);
    statusEl.textContent = "Kod doğrulanıyor…";
    var csrf = await ensureCsrf();
    var result = csrf === true
      ? await request(PATH.otpVerify, { method: "POST", body: { phone: sms.phone, code: code, challengeId: sms.challengeId } })
      : csrf;
    if (!result.ok || !result.data || result.data.authenticated !== true) {
      setSmsBusy(false, null);
      statusEl.textContent = "";
      if (result.code === "OTP_EXPIRED") {
        if (sms.expiryTimer) window.clearInterval(sms.expiryTimer);
        sms.expiryTimer = 0;
        sms.timer.textContent = "Kodun süresi doldu. Yeni kod isteyebilirsiniz.";
      }
      showAlert(smsMessage(result));
      sms.codeInput.focus();
      return;
    }
    clearOtpTimers(sms);
    var problem = await completeSignIn(result.data);
    setSmsBusy(false, null);
    statusEl.textContent = "";
    if (problem) showAlert(problem);
  }

  function changeSmsNumber() {
    if (sms.busy) return;
    clearOtpTimers(sms);
    sms.challengeId = "";
    sms.codeInput.value = "";
    sms.otpBox.hidden = true;
    sms.form.hidden = false;
    setSmsBusy(false, null);
    showAlert("");
    sms.phoneInput.focus();
  }

  async function logout() {
    if (logoutBusy) return;
    logoutBusy = true;
    logoutBtn.disabled = true;
    accountError.hidden = true;
    newGeneration();
    var csrf = await loadCsrf();
    var result = csrf === true ? await request(PATH.logout, { method: "POST", body: {} }) : csrf;
    logoutBusy = false;
    logoutBtn.disabled = false;
    if (!result.ok) {
      accountError.textContent = result.network
        ? "Sunucuya bağlanılamadı. Çıkış yapılamadı, lütfen tekrar deneyin."
        : "Çıkış yapılamadı. Lütfen tekrar deneyin.";
      accountError.hidden = false;
      return;
    }
    takeCsrf(result.data);
    applySignedOut("logout");
    broadcast("signed-out", "logout");
    loginBtn.focus();
  }

  function phoneShowAlert(message) {
    phone.alert.hidden = !message;
    phone.alert.textContent = message || "";
  }

  function phoneShow(which) {
    phone.startBox.hidden = which !== "start";
    phone.otpBox.hidden = which !== "otp";
    phone.doneBox.hidden = which !== "done";
  }

  function phoneDone(message) {
    clearOtpTimers(phone);
    phone.challengeId = "";
    phone.status.textContent = "";
    phone.doneText.textContent = message;
    phoneShow("done");
    $("phone-done-close").focus();
  }

  function setPhoneBusy(on, button) {
    phone.busy = on;
    phone.sendBtn.disabled = on;
    phone.skipBtn.disabled = on;
    phone.verifyBtn.disabled = on;
    phone.resendBtn.disabled = on || Boolean(phone.resendTimer);
    phone.codeInput.readOnly = on;
    [phone.sendBtn, phone.verifyBtn].forEach(function (btn) {
      var loading = on && btn === button;
      btn.classList.toggle("is-loading", loading);
      btn.setAttribute("aria-busy", loading ? "true" : "false");
    });
  }

  function paintPhoneDialog(user) {
    if (user && user.phoneVerified === true) {
      phone.state.hidden = true;
      phoneDone("Telefon numaranız doğrulanmış. Telefon numaranızla ve SMS ile giriş yapabilirsiniz.");
      return;
    }
    if (!needsPhoneVerification(user)) {
      phone.state.hidden = true;
      phoneDone("Hesabınızda doğrulama bekleyen bir telefon numarası bulunmuyor.");
      return;
    }
    var masked = maskPhone(user.pendingPhone);
    phone.state.textContent = "Doğrulama bekleyen telefon" + (masked ? ": " + masked : "") + " — henüz doğrulanmadı.";
    phone.state.hidden = false;
    phone.status.textContent = "";
    phoneShow("start");
    phone.sendBtn.focus();
  }

  async function openPhoneDialog() {
    if (!phone.shell) return;
    closeMenu(false);
    if (phone.shell.hidden) phone.lastFocus = document.activeElement;
    phone.shell.hidden = false;
    document.body.classList.add("tg-modal-open");
    phoneShowAlert("");
    clearOtpTimers(phone);
    phone.challengeId = "";
    phone.codeInput.value = "";
    phone.state.hidden = true;
    phoneShow("none");
    phone.status.textContent = "Hesap durumu kontrol ediliyor…";
    phone.dialog.focus();
    var ok = await verifySession(true);
    if (phone.shell.hidden) return;
    if (!ok) {
      closePhoneDialog(false);
      return;
    }
    paintPhoneDialog(currentUser);
  }

  function closePhoneDialog(restoreFocus) {
    if (!phone.shell || phone.shell.hidden) return;
    phone.shell.hidden = true;
    if (!anyModalOpen()) document.body.classList.remove("tg-modal-open");
    clearOtpTimers(phone);
    phone.challengeId = "";
    phone.codeInput.value = "";
    setPhoneBusy(false, null);
    phoneShowAlert("");
    if (restoreFocus !== false && phone.lastFocus && phone.lastFocus.focus && !phone.lastFocus.hidden) phone.lastFocus.focus();
    else if (restoreFocus !== false && authenticated) accountBtn.focus();
  }

  async function sendPhoneCode(isResend) {
    if (phone.busy) return;
    phoneShowAlert("");
    setPhoneBusy(true, isResend ? null : phone.sendBtn);
    phone.status.textContent = "Doğrulama kodu gönderiliyor…";
    var result = await authedPost(PATH.phoneStart, {});
    if (result.authLost) return;
    setPhoneBusy(false, null);
    phone.status.textContent = "";
    if (!result.ok || !result.data || !result.data.challengeId) {
      if (result.code === "OTP_RESEND_WAIT") {
        var waitLeft = resendSeconds(result) || 60;
        if (phone.challengeId || !phone.otpBox.hidden) {
          if (phone.otpBox.hidden) phoneShow("otp");
          armResend(phone, waitLeft);
        }
      }
      phoneShowAlert(phoneMessage(result));
      return;
    }
    var data = result.data;
    phone.challengeId = String(data.challengeId);
    phone.codeInput.value = "";
    // Sunucu başka müşteriye ait numarada hesap varlığını ifşa etmeden genel yanıt (silent-decoy) döndürebilir;
    // arayüz her durumda aynı nötr mesajı gösterir ve geçerli OTP onayı olmadan numarayı doğrulanmış saymaz.
    phone.dest.textContent = "Eğer telefon numarası uygunsa doğrulama kodu gönderildi.";
    phoneShow("otp");
    var ttl = Number(data.expiresIn);
    var wait = Number(data.resendAvailableIn);
    armExpiry(phone, Number.isFinite(ttl) && ttl > 0 ? ttl : 180);
    armResend(phone, Number.isFinite(wait) && wait >= 0 ? wait : 60);
    phone.codeInput.focus();
  }

  async function confirmPhoneCode() {
    if (phone.busy || !phone.challengeId) return;
    var code = phone.codeInput.value.trim();
    if (!/^\d{6}$/.test(code)) {
      phoneShowAlert("6 haneli doğrulama kodunu girin.");
      phone.codeInput.focus();
      return;
    }
    phoneShowAlert("");
    setPhoneBusy(true, phone.verifyBtn);
    phone.status.textContent = "Telefon numarası doğrulanıyor…";
    var result = await authedPost(PATH.phoneConfirm, { challengeId: phone.challengeId, code: code });
    if (result.authLost) return;
    if (!result.ok) {
      setPhoneBusy(false, null);
      phone.status.textContent = "";
      if (result.code === "OTP_EXPIRED") {
        if (phone.expiryTimer) window.clearInterval(phone.expiryTimer);
        phone.expiryTimer = 0;
        phone.timer.textContent = "Kodun süresi doldu. Yeni kod isteyebilirsiniz.";
      }
      phoneShowAlert(phoneMessage(result));
      phone.codeInput.focus();
      return;
    }
    var ok = await verifySession(true);
    setPhoneBusy(false, null);
    if (!ok || phone.shell.hidden) return;
    if (currentUser && currentUser.phoneVerified === true) {
      phone.state.hidden = true;
      phoneDone("Telefon numaranız doğrulandı. Artık telefon numaranızla ve SMS ile giriş yapabilirsiniz.");
      broadcast("signed-in");
      return;
    }
    phone.status.textContent = "";
    phoneShowAlert("Telefon doğrulaması tamamlanamadı. Lütfen tekrar deneyin.");
  }

  function skipPhoneVerification() {
    phone.state.hidden = false;
    phoneDone(
      "Telefon doğrulaması atlandı. Telefon numaranız doğrulanana kadar telefon numaranızla veya SMS ile giriş yapılamaz; " +
      "e-posta adresiniz ya da kullanıcı adınızla giriş yapabilirsiniz. Doğrulamayı daha sonra Hesabım menüsünden tamamlayabilirsiniz."
    );
  }

  loginBtn.addEventListener("click", openDialog);
  $("login-close").addEventListener("click", function () { closeDialog(); });
  shell.addEventListener("click", function (event) {
    if (event.target && event.target.hasAttribute("data-login-close")) closeDialog();
  });
  form.addEventListener("submit", submitLogin);
  toggleBtn.addEventListener("click", function () { setPasswordVisible(pwInput.type === "password"); });
  modePasswordBtn.addEventListener("click", function () { setMode("password"); });
  modeSmsBtn.addEventListener("click", function () { setMode("sms"); });
  sms.form.addEventListener("submit", function (event) {
    event.preventDefault();
    sendSmsCode(false);
  });
  sms.verifyBtn.addEventListener("click", verifySmsCode);
  sms.resendBtn.addEventListener("click", function () { sendSmsCode(true); });
  sms.changeBtn.addEventListener("click", changeSmsNumber);
  sms.codeInput.addEventListener("keydown", function (event) {
    if (event.key === "Enter") {
      event.preventDefault();
      verifySmsCode();
    }
  });

  function toRegister() {
    closeDialog(false);
    if (regBtn) regBtn.click();
  }
  function toPasswordReset() {
    if (loginBusy) return;
    var typed = idInput.value.trim();
    closeDialog(false);
    document.dispatchEvent(new CustomEvent("tg:password-reset-open", { detail: { email: typed.indexOf("@") > 0 ? typed : "" } }));
  }
  var forgotBtn = $("login-forgot");
  if (forgotBtn) forgotBtn.addEventListener("click", toPasswordReset);
  $("login-to-register").addEventListener("click", toRegister);
  $("login-sms-to-register").addEventListener("click", toRegister);

  if (phone.shell) {
    $("phone-close").addEventListener("click", function () { closePhoneDialog(); });
    $("phone-done-close").addEventListener("click", function () { closePhoneDialog(); });
    phone.shell.addEventListener("click", function (event) {
      if (event.target && event.target.hasAttribute("data-phone-close")) closePhoneDialog();
    });
    phone.sendBtn.addEventListener("click", function () { sendPhoneCode(false); });
    phone.resendBtn.addEventListener("click", function () { sendPhoneCode(true); });
    phone.verifyBtn.addEventListener("click", confirmPhoneCode);
    phone.skipBtn.addEventListener("click", skipPhoneVerification);
    phone.codeInput.addEventListener("keydown", function (event) {
      if (event.key === "Enter") {
        event.preventDefault();
        confirmPhoneCode();
      }
    });
    accountPhoneBtn.addEventListener("click", openPhoneDialog);
    document.addEventListener("tg:phone-verify-open", openPhoneDialog);
  }

  document.addEventListener("keydown", function (event) {
    if (!shell.hidden) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeDialog();
        return;
      }
      trapTab(event, dialog);
      return;
    }
    if (phone.shell && !phone.shell.hidden) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closePhoneDialog();
        return;
      }
      trapTab(event, phone.dialog);
      return;
    }
    if (!accountMenu.hidden && event.key === "Escape") {
      event.preventDefault();
      closeMenu(true);
    }
  }, true);

  accountBtn.addEventListener("click", function () {
    if (!accountMenu.hidden) {
      closeMenu(false);
      return;
    }
    accountMenu.hidden = false;
    accountBtn.setAttribute("aria-expanded", "true");
    verifySession(true);
  });
  document.addEventListener("click", function (event) {
    if (!accountMenu.hidden && !account.contains(event.target)) closeMenu(false);
  });
  logoutBtn.addEventListener("click", logout);

  if (ticketsMenuBtn) {
    ticketsMenuBtn.addEventListener("click", function () {
      closeMenu(false);
      if (!authenticated) {
        // Biletlerim yalnızca doğrulanmış oturumla açılır
        openDialog();
        showAlert("Biletlerinizi görüntülemek için hesabınıza giriş yapın.");
        return;
      }
      document.dispatchEvent(new CustomEvent("tg:tickets-open"));
    });
  }

  if (profileMenuBtn) {
    profileMenuBtn.addEventListener("click", function () {
      closeMenu(false);
      if (!authenticated) {
        openDialog();
        showAlert("Profilinizi görüntülemek için hesabınıza giriş yapın.");
        return;
      }
      document.dispatchEvent(new CustomEvent("tg:profile-open"));
    });
  }

  if (settingsMenuBtn) {
    settingsMenuBtn.addEventListener("click", function () {
      closeMenu(false);
      if (!authenticated) {
        openDialog();
        showAlert("Hesap ayarlarınızı görüntülemek için hesabınıza giriş yapın.");
        return;
      }
      document.dispatchEvent(new CustomEvent("tg:settings-open"));
    });
  }

  /** Biletlerim, Profilim ve Hesap Ayarları modülleri için dar, salt işlevsel arayüz — token, çerez veya CSRF değeri dışarı verilmez. */
  window.TG_WebSession = Object.freeze({
    call: authedCall,
    fetchBinary: authedBinary,
    isAuthenticated: function () { return authenticated; },
    /** Sürmekte olan oturum doğrulaması bitince güncel oturum durumunu (true/false) döndürür; ek ağ isteği yapmaz. */
    whenChecked: function () {
      return Promise.resolve(checking).then(
        function () { return authenticated; },
        function () { return authenticated; }
      );
    },
    user: function () { return currentUser ? Object.assign({}, currentUser) : null; },
    openLogin: function (msg) {
      openDialog();
      if (msg) showAlert(msg);
    },
    refresh: function () {
      checking = null;
      return verifySession(false);
    },
    clearSession: function (reason, opts) {
      var code = ENDED_NOTICE[reason] ? reason : "logout";
      csrfToken = "";
      var was = applySignedOut(code);
      if (was) broadcast("signed-out", code);
      if (opts && opts.openLogin) {
        openDialog();
        if (opts.notice) showAlert(opts.notice);
        showNotice("");
      } else if (opts && opts.notice) {
        showNotice(opts.notice);
      }
    },
  });

  document.addEventListener("tg:web-session-changed", function () {
    csrfToken = "";
    newGeneration();
    verifySession(false).then(function (ok) { if (ok) broadcast("signed-in"); });
  });
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "visible") verifySession(false);
  });
  if (channel) {
    channel.addEventListener("message", function (event) {
      var data = event && event.data ? event.data : {};
      csrfToken = "";
      if (data.type === "signed-out") {
        applySignedOut(ENDED_NOTICE[data.reason] ? data.reason : "logout");
        return;
      }
      if (data.type === "signed-in") {
        newGeneration();
        verifySession(false);
      }
    });
  }

  verifySession(false);
})();
