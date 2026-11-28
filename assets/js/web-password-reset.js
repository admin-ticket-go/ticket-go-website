/**
 * TicketGo web şifre sıfırlama — aynı origin /api/v1/web/auth/password/*
 * Backend sözleşmesi: yalnızca doğrulanmış e-posta + 6 haneli e-posta kodu.
 * Kod, verify-code ile (tüketmeden) doğrulanır ve reset isteğinde tek seferlik tüketilir.
 * E-posta, kod ve şifre yalnızca bu dosyanın bellek içi değişkenlerinde tutulur;
 * tarayıcı deposuna, URL'ye veya günlüğe yazılmaz.
 *
 * Backend, forgot yanıtında süre döndürmez (hesap varlığı sızdırılmaz). Süreler backend
 * sabitleridir (mobile-password-reset-otp.service: TTL 600 sn, yeniden gönderim 60 sn).
 */
(function () {
  "use strict";

  var PATH = {
    csrf: "/api/v1/web/auth/csrf",
    forgot: "/api/v1/web/auth/password/forgot",
    verify: "/api/v1/web/auth/password/verify-code",
    reset: "/api/v1/web/auth/password/reset",
  };
  var CODE_TTL_SEC = 600;
  var RESEND_SEC = 60;

  function $(id) { return document.getElementById(id); }

  var shell = $("reset-shell");
  var dialog = $("reset-dialog");
  var loginBtn = $("login-open");
  if (!shell || !dialog || !loginBtn) return;

  var el = {
    steps: $("reset-steps"),
    lead: $("reset-lead"),
    status: $("reset-status"),
    alert: $("reset-alert"),
    requestForm: $("reset-request-form"),
    email: $("reset-email"),
    sendBtn: $("reset-send"),
    toLogin: $("reset-to-login"),
    otpBox: $("reset-otp"),
    dest: $("reset-dest"),
    timer: $("reset-timer"),
    wait: $("reset-wait"),
    code: $("reset-code"),
    verifyBtn: $("reset-verify"),
    resendBtn: $("reset-resend"),
    backBtn: $("reset-back"),
    newForm: $("reset-new-form"),
    pw: $("reset-password"),
    pw2: $("reset-password2"),
    submitBtn: $("reset-submit"),
    done: $("reset-done"),
    doneLogin: $("reset-done-login"),
  };

  var LEAD = {
    request: "Hesabınıza bağlı doğrulanmış iletişim bilginiz üzerinden şifrenizi yenileyin.",
    code: "E-posta adresinize gönderilen 6 haneli doğrulama kodunu girin.",
    password: "Kod doğrulandı. Hesabınız için yeni bir şifre belirleyin.",
    done: "",
  };
  var SENT_NOTICE = "Bilgileriniz uygun ise doğrulama kodunuz gönderilecektir.";

  var csrfToken = "";
  var busy = false;
  var stage = "request";
  var flow = null; // { email, code, sentAt }  — yalnızca bellekte
  var expiryTimer = 0;
  var resendTimer = 0;
  var expiryLocal = false;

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
    var response;
    try {
      response = await fetch(path, {
        method: method,
        credentials: "same-origin",
        headers: headers,
        body: options && options.body !== undefined ? JSON.stringify(options.body) : undefined,
      });
    } catch (err) {
      return { ok: false, network: true, status: 0, code: "NETWORK", details: null, data: null, retryAfterSec: 0 };
    }
    var payload = null;
    try { payload = await response.json(); } catch (err) { payload = null; }
    var error = payload && payload.error ? payload.error : {};
    var result = {
      ok: response.ok && payload !== null && payload.success === true,
      network: false,
      status: response.status,
      code: error.code || (payload ? "" : "BAD_RESPONSE"),
      details: error.details || null,
      data: payload && payload.data ? payload.data : null,
      retryAfterSec: parseRetryAfter(response.headers.get("Retry-After")),
    };
    if (!(options && options.retry) && method !== "GET" && result.code === "CSRF_TOKEN_INVALID") {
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

  function retryText(result) {
    var d = result.details || {};
    var sec = Number(d.retryAfterSec || (d.retryAfterMs ? d.retryAfterMs / 1000 : 0) || (result ? result.retryAfterSec : 0));
    if (!Number.isFinite(sec) || sec <= 0) return "";
    return sec < 60 ? Math.ceil(sec) + " saniye" : Math.ceil(sec / 60) + " dakika";
  }

  function failMessage(result) {
    switch (result.code) {
      case "NETWORK":
        return "Sunucuya bağlanılamadı. İnternet bağlantınızı kontrol edip tekrar deneyin.";
      case "WEB_AUTH_DISABLED":
        return "Şifre yenileme şu anda kullanılamıyor.";
      case "RATE_LIMIT": {
        var left = retryText(result);
        return "Çok fazla deneme yapıldı." + (left ? " Lütfen " + left + " sonra tekrar deneyin." : " Lütfen biraz bekleyip tekrar deneyin.");
      }
      case "OTP_RATE_LIMIT":
        return "Çok fazla deneme yapıldı. Lütfen daha sonra tekrar deneyin.";
      case "OTP_RESEND_WAIT": {
        var waitSec = Number(result.details ? result.details.resendAvailableIn : NaN);
        return Number.isFinite(waitSec) && waitSec > 0
          ? "Yeni kod için " + Math.ceil(waitSec) + " sn bekleyin."
          : "Yeni kod istemeden önce biraz bekleyin.";
      }
      case "CSRF_TOKEN_INVALID":
      case "ORIGIN_REQUIRED":
      case "ORIGIN_NOT_ALLOWED":
        return "Güvenlik doğrulaması tamamlanamadı. Sayfayı yenileyip tekrar deneyin.";
      case "OTP_AUTH_NOT_CONFIGURED":
        return "Şifre yenileme şu anda kullanılamıyor. Lütfen daha sonra tekrar deneyin.";
      default:
        return "İşlem şu anda tamamlanamadı. Lütfen daha sonra tekrar deneyin.";
    }
  }

  // Hesap varlığı ve kodun durumu ayırt edilmesin diye hatalı/süresi dolmuş/kullanılmış kod tek mesajla sunulur.
  var CODE_REJECTED = "Doğrulama kodu hatalı, süresi dolmuş veya daha önce kullanılmış. Kodu kontrol edin ya da yeni kod isteyin.";

  function showAlert(message) {
    el.alert.hidden = !message;
    el.alert.textContent = message || "";
  }

  function setStatus(message) {
    el.status.textContent = message || "";
  }

  function validEmail(raw) {
    var value = String(raw || "").trim();
    return value.length <= 320 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
  }

  function maskEmail(raw) {
    var value = String(raw || "").trim();
    var at = value.lastIndexOf("@");
    if (at < 1) return "";
    var local = value.slice(0, at);
    var domain = value.slice(at + 1);
    var shown = local.slice(0, Math.min(2, Math.max(1, local.length - 1)));
    return shown + "***@" + domain;
  }

  function passwordFlags(value) {
    return {
      len: value.length >= 10,
      upper: /[A-ZÇĞİÖŞÜ]/.test(value),
      lower: /[a-zçğıöşü]/.test(value),
      digit: /\d/.test(value),
      special: /[^A-Za-z0-9ÇĞİÖŞÜçğıöşü]/.test(value),
    };
  }

  function passwordIssues(value) {
    var f = passwordFlags(value);
    var issues = [];
    if (!f.len) issues.push("Şifre en az 10 karakter olmalı");
    if (!f.upper) issues.push("Şifre en az bir büyük harf içermelidir");
    if (!f.lower) issues.push("Şifre en az bir küçük harf içermelidir");
    if (!f.digit) issues.push("Şifre en az bir rakam içermelidir");
    if (!f.special) issues.push("Şifre en az bir özel karakter içermelidir");
    return issues;
  }

  function paintRules() {
    var value = el.pw.value;
    var f = passwordFlags(value);
    var items = $("reset-password-rules").querySelectorAll("li");
    for (var i = 0; i < items.length; i += 1) {
      items[i].classList.toggle("is-met", Boolean(f[items[i].getAttribute("data-rule")]) && value.length > 0);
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

  function clearTimers() {
    if (expiryTimer) window.clearInterval(expiryTimer);
    if (resendTimer) window.clearInterval(resendTimer);
    expiryTimer = 0;
    resendTimer = 0;
  }

  function setBusy(on, button) {
    busy = on;
    el.sendBtn.disabled = on;
    el.verifyBtn.disabled = on;
    el.submitBtn.disabled = on;
    el.backBtn.disabled = on;
    el.toLogin.disabled = on;
    el.resendBtn.disabled = on || Boolean(resendTimer);
    el.email.readOnly = on;
    el.code.readOnly = on;
    [el.sendBtn, el.verifyBtn, el.submitBtn].forEach(function (btn) {
      var loading = on && btn === button;
      btn.classList.toggle("is-loading", loading);
      btn.setAttribute("aria-busy", loading ? "true" : "false");
    });
  }

  function armExpiry() {
    if (expiryTimer) window.clearInterval(expiryTimer);
    expiryLocal = false;
    var left = flow ? CODE_TTL_SEC - Math.floor((Date.now() - flow.sentAt) / 1000) : 0;
    expiryTimer = startCountdown(
      left,
      function (n) { el.timer.textContent = "Kodun geçerlilik süresi: " + n + " sn"; },
      function () {
        expiryTimer = 0;
        expiryLocal = true;
        el.timer.textContent = "Kodun süresi doldu. Yeni kod isteyebilirsiniz.";
      }
    );
  }

  function armResend() {
    if (resendTimer) window.clearInterval(resendTimer);
    var left = flow ? RESEND_SEC - Math.floor((Date.now() - flow.sentAt) / 1000) : 0;
    if (left <= 0) {
      resendTimer = 0;
      el.wait.textContent = "";
      if (!busy) el.resendBtn.disabled = false;
      return;
    }
    el.resendBtn.disabled = true;
    resendTimer = startCountdown(
      left,
      function (n) { el.wait.textContent = "Yeni kod için " + n + " sn bekleyin"; },
      function () {
        resendTimer = 0;
        el.wait.textContent = "";
        if (!busy) el.resendBtn.disabled = false;
      }
    );
  }

  function paintSteps() {
    var order = ["request", "code", "password"];
    var idx = order.indexOf(stage);
    var items = el.steps.querySelectorAll("li");
    for (var i = 0; i < items.length; i += 1) {
      var done = stage === "done" || i < idx;
      items[i].classList.toggle("is-active", i === idx && stage !== "done");
      items[i].classList.toggle("is-done", done);
      if (i === idx && stage !== "done") items[i].setAttribute("aria-current", "step");
      else items[i].removeAttribute("aria-current");
    }
    el.steps.hidden = false;
  }

  function show(next, focus) {
    stage = next;
    el.requestForm.hidden = next !== "request";
    el.otpBox.hidden = next !== "code";
    el.newForm.hidden = next !== "password";
    el.done.hidden = next !== "done";
    el.lead.textContent = LEAD[next];
    el.lead.hidden = next === "done";
    paintSteps();
    showAlert("");
    if (focus === false) return;
    if (next === "request") el.email.focus();
    else if (next === "code") el.code.focus();
    else if (next === "password") el.pw.focus();
    else el.doneLogin.focus();
  }

  function setVisible(input, button, on) {
    input.type = on ? "text" : "password";
    button.setAttribute("aria-pressed", on ? "true" : "false");
    button.textContent = on ? "Gizle" : "Göster";
    var label = input === el.pw ? "Yeni şifreyi" : "Yeni şifre tekrarını";
    button.setAttribute("aria-label", label + (on ? " gizle" : " göster"));
  }

  function hidePasswords() {
    var buttons = el.newForm.querySelectorAll("[data-reset-toggle]");
    for (var i = 0; i < buttons.length; i += 1) {
      setVisible($(buttons[i].getAttribute("data-reset-toggle")), buttons[i], false);
    }
  }

  function wipe() {
    clearTimers();
    flow = null;
    expiryLocal = false;
    el.code.value = "";
    el.pw.value = "";
    el.pw2.value = "";
    el.dest.textContent = "";
    el.timer.textContent = "";
    el.wait.textContent = "";
    hidePasswords();
    paintRules();
    setBusy(false, null);
  }

  function openDialog(prefillEmail) {
    var wasHidden = shell.hidden;
    shell.hidden = false;
    document.body.classList.add("tg-modal-open");
    if (wasHidden) {
      wipe();
      csrfToken = "";
      el.email.value = validEmail(prefillEmail) ? String(prefillEmail).trim() : "";
      setStatus("");
      show("request");
      loadCsrf();
    }
  }

  function closeDialog(focusTarget) {
    if (shell.hidden) return;
    shell.hidden = true;
    document.body.classList.remove("tg-modal-open");
    wipe();
    el.email.value = "";
    setStatus("");
    showAlert("");
    if (focusTarget !== false) loginBtn.focus();
  }

  function backToLogin() {
    closeDialog(true);
    loginBtn.click();
  }

  async function sendCode(isResend) {
    if (busy) return;
    var email = flow && isResend ? flow.email : el.email.value.trim();
    if (!validEmail(email)) {
      showAlert("Geçerli bir e-posta adresi girin.");
      el.email.focus();
      return;
    }
    // Aynı adres için bekleme süresi dolmadan yeniden istek gönderilmez (backend de yeni kod üretmez).
    if (!isResend && flow && flow.email === email.toLowerCase() && Date.now() - flow.sentAt < RESEND_SEC * 1000) {
      resumeCodeStep();
      return;
    }
    showAlert("");
    setBusy(true, isResend ? null : el.sendBtn);
    var ready = await ensureCsrf();
    if (ready !== true) {
      setBusy(false, null);
      showAlert(failMessage(ready));
      return;
    }
    var result = await request(PATH.forgot, { method: "POST", body: { email: email } });
    setBusy(false, null);
    if (!result.ok) {
      showAlert(failMessage(result));
      return;
    }
    // Yanıt hesap varlığına göre değişmez: her zaman aynı güvenli mesaj gösterilir.
    flow = { email: email.toLowerCase(), code: "", sentAt: Date.now() };
    resumeCodeStep();
  }

  function resumeCodeStep() {
    el.code.value = "";
    el.dest.textContent = "Kod gönderilecek e-posta adresi: " + maskEmail(flow.email);
    setStatus(SENT_NOTICE);
    show("code");
    armExpiry();
    armResend();
  }

  async function verifyCode() {
    if (busy || !flow) return;
    var code = el.code.value.trim();
    if (!/^\d{6}$/.test(code)) {
      showAlert("6 haneli doğrulama kodunu girin.");
      el.code.focus();
      return;
    }
    if (expiryLocal) {
      showAlert("Kodun süresi doldu. Lütfen yeni kod isteyin.");
      return;
    }
    showAlert("");
    setBusy(true, el.verifyBtn);
    var ready = await ensureCsrf();
    if (ready !== true) {
      setBusy(false, null);
      showAlert(failMessage(ready));
      return;
    }
    var result = await request(PATH.verify, { method: "POST", body: { email: flow.email, code: code } });
    setBusy(false, null);
    if (!result.ok || !result.data || result.data.verified !== true) {
      if (result.code === "OTP_INVALID" || result.code === "OTP_EXPIRED") {
        el.code.value = "";
        showAlert(CODE_REJECTED);
        el.code.focus();
      } else {
        showAlert(failMessage(result));
      }
      return;
    }
    flow.code = code;
    el.code.value = "";
    setStatus("");
    show("password");
  }

  function backToRequest() {
    if (busy) return;
    // Kod bellekten silinir; e-posta alanı korunur, bekleme süresi dolmadan aynı adrese yeni istek atılmaz.
    el.code.value = "";
    if (flow) flow.code = "";
    clearTimers();
    setStatus("");
    show("request");
  }

  async function submitReset(event) {
    event.preventDefault();
    if (busy || !flow || !flow.code) return;
    var password = el.pw.value;
    var issues = passwordIssues(password);
    if (issues.length) {
      showAlert(issues[0] + ".");
      el.pw.focus();
      return;
    }
    if (password !== el.pw2.value) {
      showAlert("Şifre tekrarı eşleşmiyor.");
      el.pw2.focus();
      return;
    }
    showAlert("");
    setBusy(true, el.submitBtn);
    var ready = await ensureCsrf();
    if (ready !== true) {
      setBusy(false, null);
      showAlert(failMessage(ready));
      return;
    }
    var result = await request(PATH.reset, { method: "POST", body: { email: flow.email, code: flow.code, password: password } });
    setBusy(false, null);
    if (!result.ok || !result.data || result.data.accepted !== true) {
      if (result.code === "PASSWORD_POLICY_VIOLATION") {
        showAlert("Şifre güvenlik kriterlerini karşılamıyor. Lütfen aşağıdaki kuralları kontrol edin.");
        el.pw.focus();
        return;
      }
      if (result.code === "OTP_INVALID" || result.code === "OTP_EXPIRED") {
        var keepEmail = flow.email;
        wipe();
        el.email.value = keepEmail;
        setStatus("");
        show("request");
        showAlert("Doğrulama kodunun süresi dolmuş veya kod geçersiz. Güvenliğiniz için yeni kod isteyin.");
        return;
      }
      showAlert(failMessage(result));
      return;
    }
    // Gerçek başarı yanıtı alındı; bellekteki tüm gizli değerler silinir.
    wipe();
    el.email.value = "";
    csrfToken = "";
    setStatus("");
    show("done");
    document.dispatchEvent(new CustomEvent("tg:web-session-changed"));
  }

  function focusables() {
    var nodes = dialog.querySelectorAll("button:not([disabled]), input:not([disabled])");
    var list = [];
    for (var i = 0; i < nodes.length; i += 1) {
      if (!nodes[i].closest("[hidden]")) list.push(nodes[i]);
    }
    return list;
  }

  function trapTab(event) {
    if (event.key !== "Tab") return;
    var list = focusables();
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

  el.requestForm.addEventListener("submit", function (event) {
    event.preventDefault();
    sendCode(false);
  });
  el.verifyBtn.addEventListener("click", verifyCode);
  el.resendBtn.addEventListener("click", function () { sendCode(true); });
  el.backBtn.addEventListener("click", backToRequest);
  el.toLogin.addEventListener("click", backToLogin);
  el.doneLogin.addEventListener("click", backToLogin);
  el.newForm.addEventListener("submit", submitReset);
  el.pw.addEventListener("input", paintRules);
  el.code.addEventListener("keydown", function (event) {
    if (event.key === "Enter") {
      event.preventDefault();
      verifyCode();
    }
  });
  var toggles = el.newForm.querySelectorAll("[data-reset-toggle]");
  for (var t = 0; t < toggles.length; t += 1) {
    toggles[t].addEventListener("click", function (event) {
      var btn = event.currentTarget;
      var input = $(btn.getAttribute("data-reset-toggle"));
      setVisible(input, btn, input.type === "password");
    });
  }
  $("reset-close").addEventListener("click", function () { closeDialog(true); });
  shell.addEventListener("click", function (event) {
    if (event.target && event.target.hasAttribute("data-reset-close")) closeDialog(true);
  });
  document.addEventListener("keydown", function (event) {
    if (shell.hidden) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeDialog(true);
      return;
    }
    trapTab(event);
  }, true);
  document.addEventListener("tg:password-reset-open", function (event) {
    openDialog(event && event.detail ? event.detail.email : "");
  });
})();
