/**
 * TicketGo web üyelik — aynı origin /api/v1/web/auth
 * Oturum çerezi sunucudadır. Access/refresh token tarayıcı deposuna yazılmaz.
 * OTP süreleri yalnızca API yanıtındaki expiresIn ve resendAvailableIn değerleridir.
 */
(function () {
  "use strict";

  var PATH = {
    csrf: "/api/v1/web/auth/csrf",
    documents: "/api/v1/web/auth/legal/documents?locale=tr",
    start: "/api/v1/web/auth/register/start",
    verify: "/api/v1/web/auth/register/verify-otp",
    complete: "/api/v1/web/auth/register/complete",
    session: "/api/v1/web/auth/session",
  };

  var shell = document.getElementById("reg-shell");
  var dialog = document.getElementById("reg-dialog");
  var openBtn = document.getElementById("reg-open");
  if (!shell || !dialog || !openBtn) return;

  var form = document.getElementById("reg-form");
  var otpBox = document.getElementById("reg-otp");
  var doneBox = document.getElementById("reg-done");
  var statusEl = document.getElementById("reg-status");
  var alertEl = document.getElementById("reg-alert");
  var leadEl = document.getElementById("reg-lead");
  var docsEl = document.getElementById("reg-docs");
  var submitBtn = document.getElementById("reg-submit");
  var verifyBtn = document.getElementById("reg-verify");
  var resendBtn = document.getElementById("reg-resend");
  var timerEl = document.getElementById("reg-otp-timer");
  var waitEl = document.getElementById("reg-otp-wait");
  var destEl = document.getElementById("reg-otp-dest");
  var codeInput = document.getElementById("reg-code");
  var doneTitle = document.getElementById("reg-done-title");

  var csrfToken = "";
  var legal = { ready: false, terms: null, kvkk: null, marketing: null };
  var flow = null;
  var busy = false;
  var expiryTimer = 0;
  var resendTimer = 0;
  var lastFocus = null;

  function $(id) { return document.getElementById(id); }

  function showAlert(message) {
    if (!message) {
      alertEl.hidden = true;
      alertEl.textContent = "";
      return;
    }
    alertEl.hidden = false;
    alertEl.textContent = message;
  }

  function setStatus(message) {
    statusEl.textContent = message || "";
  }

  function setBusy(on) {
    busy = on;
    submitBtn.disabled = on;
    verifyBtn.disabled = on;
    if (on) resendBtn.disabled = true;
    else if (!resendTimer) resendBtn.disabled = false;
  }

  function channel() {
    var picked = form.querySelector('input[name="reg-channel"]:checked');
    return picked ? picked.value : "";
  }

  function passwordIssues(value) {
    var issues = [];
    if (value.length < 10) issues.push("Şifre en az 10 karakter olmalı");
    if (!/[A-ZÇĞİÖŞÜ]/.test(value)) issues.push("Şifre en az bir büyük harf içermelidir");
    if (!/[a-zçğıöşü]/.test(value)) issues.push("Şifre en az bir küçük harf içermelidir");
    if (!/\d/.test(value)) issues.push("Şifre en az bir rakam içermelidir");
    if (!/[^A-Za-z0-9ÇĞİÖŞÜçğıöşü]/.test(value)) issues.push("Şifre en az bir özel karakter içermelidir");
    return issues;
  }

  function paintPasswordRules() {
    var value = $("reg-password").value;
    var flags = {
      len: value.length >= 10,
      upper: /[A-ZÇĞİÖŞÜ]/.test(value),
      lower: /[a-zçğıöşü]/.test(value),
      digit: /\d/.test(value),
      special: /[^A-Za-z0-9ÇĞİÖŞÜçğıöşü]/.test(value),
    };
    var items = document.querySelectorAll("#reg-password-rules li");
    for (var i = 0; i < items.length; i += 1) {
      var key = items[i].getAttribute("data-rule");
      items[i].classList.toggle("is-met", Boolean(flags[key]) && value.length > 0);
    }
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

  function validUsername(raw) {
    return /^[a-z0-9][a-z0-9_]{2,31}$/.test(String(raw || "").trim().toLowerCase());
  }

  function validEmail(raw) {
    var value = String(raw || "").trim();
    return value.length <= 320 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
  }

  function clearTimers() {
    if (expiryTimer) window.clearInterval(expiryTimer);
    if (resendTimer) window.clearInterval(resendTimer);
    expiryTimer = 0;
    resendTimer = 0;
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

  function armExpiry(seconds) {
    if (expiryTimer) window.clearInterval(expiryTimer);
    if (!Number.isFinite(seconds)) {
      timerEl.textContent = "";
      return;
    }
    expiryTimer = startCountdown(
      seconds,
      function (left) { timerEl.textContent = "Kodun geçerlilik süresi: " + left + " sn"; },
      function () {
        expiryTimer = 0;
        timerEl.textContent = "Kodun süresi doldu. Yeni kod isteyebilirsiniz.";
      }
    );
  }

  function armResend(seconds) {
    if (resendTimer) window.clearInterval(resendTimer);
    if (!Number.isFinite(seconds) || seconds <= 0) {
      waitEl.textContent = "";
      if (!busy) resendBtn.disabled = false;
      return;
    }
    resendBtn.disabled = true;
    resendTimer = startCountdown(
      seconds,
      function (left) { waitEl.textContent = "Yeni kod için " + left + " sn bekleyin"; },
      function () {
        resendTimer = 0;
        waitEl.textContent = "";
        if (!busy) resendBtn.disabled = false;
      }
    );
  }

  function resendWaitFrom(result) {
    var details = result.details;
    if (!details || typeof details !== "object") return null;
    var raw = details.resendAvailableIn;
    var n = Number(raw);
    return Number.isFinite(n) ? n : null;
  }

  function showOnly(which) {
    form.hidden = which !== "form";
    otpBox.hidden = which !== "otp";
    doneBox.hidden = which !== "done";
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
      return {
        ok: false,
        network: true,
        status: 0,
        code: "NETWORK",
        message: "Üyelik servisine şu anda ulaşılamıyor. Lütfen daha sonra yeniden deneyin.",
      };
    }
    var payload = null;
    try { payload = await response.json(); } catch (err) { payload = null; }
    var error = payload && payload.error ? payload.error : {};
    var result = {
      ok: response.ok && payload && payload.success === true,
      status: response.status,
      code: error.code || "",
      message: error.message || "",
      details: error.details,
      data: payload && payload.data ? payload.data : null,
    };
    if (
      !options.retry &&
      method !== "GET" &&
      result.code === "CSRF_TOKEN_INVALID"
    ) {
      var refreshed = await loadCsrf();
      if (refreshed === true) return request(path, Object.assign({}, options, { retry: true }));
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

  function firstByType(documents, type) {
    for (var i = 0; i < documents.length; i += 1) {
      if (
        documents[i] &&
        documents[i].documentType === type &&
        documents[i].approvalStatus === "APPROVED" &&
        documents[i].version &&
        documents[i].contentHash
      ) {
        return documents[i];
      }
    }
    return null;
  }

  function fillDoc(doc, titleKey) {
    var title = document.querySelector('[data-doc-title="' + titleKey + '"]');
    if (title && doc && doc.title) title.textContent = doc.title;
    if (!doc) return;
    var block = document.createElement("details");
    block.className = "reg-doc";
    var summary = document.createElement("summary");
    summary.textContent = (doc.title || "Belge") + " (" + (doc.version || "") + ")";
    var body = document.createElement("pre");
    body.className = "reg-doc__text";
    body.textContent = doc.contentText || "";
    block.appendChild(summary);
    block.appendChild(body);
    docsEl.appendChild(block);
  }

  function applyDocuments(data) {
    var documents = data && Array.isArray(data.documents) ? data.documents : [];
    var iysStatus = data && typeof data.iysSyncStatus === "string" ? data.iysSyncStatus.trim().toUpperCase() : "";
    var iysReady = Boolean(
      data &&
        (data.iysReady === true ||
          iysStatus === "READY" ||
          iysStatus === "CONFIGURED" ||
          iysStatus === "ACTIVE" ||
          iysStatus === "SYNCED")
    );
    var approvedMarketing = firstByType(documents, "MARKETING_CONSENT");
    legal.ready = Boolean(data && data.webRegistrationReady === true);
    legal.terms = firstByType(documents, "TERMS_OF_USE");
    legal.kvkk = firstByType(documents, "KVKK_DISCLOSURE");
    legal.marketing = iysReady ? approvedMarketing : null;
    docsEl.textContent = "";
    fillDoc(legal.terms, "terms");
    fillDoc(legal.kvkk, "kvkk");
    var marketingLabel = $("reg-marketing-label");
    $("reg-marketing").checked = false;
    if (legal.marketing && iysReady) {
      marketingLabel.hidden = false;
      fillDoc(legal.marketing, "marketing");
    } else {
      marketingLabel.hidden = true;
      if (approvedMarketing && !iysReady) {
        var iysNote = document.createElement("p");
        iysNote.className = "login-hint";
        iysNote.textContent = "İleti Yönetim Sistemi (İYS) hazır olmadığı için ticari elektronik ileti izni aktif edilmemiştir.";
        docsEl.appendChild(iysNote);
      }
    }
  }

  function resetFormChecks() {
    $("reg-terms").checked = false;
    $("reg-kvkk").checked = false;
    $("reg-marketing").checked = false;
  }

  async function openDialog() {
    lastFocus = document.activeElement;
    shell.hidden = false;
    document.body.classList.add("tg-modal-open");
    showAlert("");
    showOnly("none");
    doneTitle.textContent = "";
    resetPhoneStep();
    setStatus("Üyelik servisi kontrol ediliyor…");
    leadEl.hidden = false;
    dialog.focus();
    var csrf = await loadCsrf();
    if (csrf !== true) {
      leadEl.hidden = true;
      if (csrf && csrf.code === "WEB_AUTH_DISABLED") {
        setStatus("Üyelik oluşturma şu anda kapalı.");
      } else {
        setStatus((csrf && csrf.message) || "Üyelik servisine şu anda ulaşılamıyor. Lütfen daha sonra yeniden deneyin.");
      }
      return;
    }
    var docs = await request(PATH.documents, { method: "GET" });
    if (!docs.ok) {
      leadEl.hidden = true;
      if (docs.code === "WEB_AUTH_DISABLED") setStatus("Üyelik oluşturma şu anda kapalı.");
      else if (docs.code === "LEGAL_DOCUMENTS_NOT_APPROVED") setStatus("Onaylı hukuki belgeler yayınlanmadığı için üyelik oluşturulamıyor.");
      else setStatus(docs.message || "Üyelik servisine şu anda ulaşılamıyor. Lütfen daha sonra yeniden deneyin.");
      return;
    }
    applyDocuments(docs.data);
    if (!legal.ready || !legal.terms || !legal.kvkk) {
      leadEl.hidden = true;
      showOnly("none");
      setStatus("Onaylı hukuki belgeler yayınlanmadığı için üyelik oluşturulamıyor.");
      return;
    }
    resetFormChecks();
    setStatus("");
    showOnly("form");
    $("reg-first").focus();
  }

  function closeDialog() {
    clearTimers();
    shell.hidden = true;
    document.body.classList.remove("tg-modal-open");
    flow = null;
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }

  function formError() {
    var mode = channel();
    if (mode !== "email" && mode !== "sms") return "Doğrulama yöntemini seçin.";
    if (mode === "email" && !validEmail($("reg-email").value)) return "Geçerli bir e-posta adresi girin.";
    if (mode === "sms" && !validPhone($("reg-phone").value)) return "Telefon numarasını kontrol edin.";
    if (mode === "email" && $("reg-phone").value.trim() && !validPhone($("reg-phone").value)) return "Telefon numarasını kontrol edin.";
    if (mode === "sms" && $("reg-email").value.trim() && !validEmail($("reg-email").value)) return "Geçerli bir e-posta adresi girin.";
    var username = $("reg-username").value.trim();
    if (username && !validUsername(username)) return "Kullanıcı adı 3-32 karakter; küçük harf, rakam ve alt çizgi olabilir.";
    var password = $("reg-password").value;
    var issues = passwordIssues(password);
    if (issues.length) return issues[0];
    if (password !== $("reg-password2").value) return "Şifre tekrarı eşleşmiyor.";
    if (!legal.ready || !legal.terms || !legal.kvkk) return "Onaylı hukuki belgeler yayınlanmadığı için üyelik oluşturulamıyor.";
    if (!$("reg-terms").checked) return "Üyelik için Kullanım Koşulları kabul edilmelidir.";
    if (!$("reg-kvkk").checked) return "KVKK Aydınlatma Metni bilgilendirmesi onaylanmalıdır.";
    return "";
  }

  function legalBody() {
    var body = {
      termsOfUse: {
        accepted: true,
        documentVersion: legal.terms.version,
        contentHash: legal.terms.contentHash,
      },
      kvkkDisclosure: {
        acknowledged: true,
        documentVersion: legal.kvkk.version,
        contentHash: legal.kvkk.contentHash,
      },
    };
    if ($("reg-marketing").checked && legal.marketing) {
      body.marketingConsent = {
        accepted: true,
        documentVersion: legal.marketing.version,
        contentHash: legal.marketing.contentHash,
      };
    }
    return body;
  }

  function profileBody() {
    var body = {
      password: $("reg-password").value,
      firstName: $("reg-first").value.trim() || undefined,
      lastName: $("reg-last").value.trim() || undefined,
      legalConsents: legalBody(),
    };
    var username = $("reg-username").value.trim().toLowerCase();
    if (username) body.username = username;
    return body;
  }

  async function beginOtp(isResend) {
    if (busy) return;
    if (!isResend) {
      var problem = formError();
      if (problem) {
        showAlert(problem);
        return;
      }
    }
    if (!legal.ready) {
      showAlert("Onaylı hukuki belgeler yayınlanmadığı için üyelik oluşturulamıyor.");
      return;
    }
    setBusy(true);
    showAlert("");
    var mode = channel();
    var payload = { channel: mode };
    if (mode === "sms") payload.phone = $("reg-phone").value.trim();
    else payload.email = $("reg-email").value.trim();
    var result = await request(PATH.start, { method: "POST", body: payload });
    setBusy(false);
    if (!result.ok) {
      if (result.code === "OTP_RESEND_WAIT") armResend(resendWaitFrom(result));
      if (result.code === "LEGAL_DOCUMENTS_NOT_APPROVED" || result.code === "WEB_AUTH_DISABLED") {
        showOnly("none");
        leadEl.hidden = true;
        setStatus(result.message || "Üyelik oluşturulamıyor.");
        return;
      }
      showAlert(result.message || "Doğrulama kodu gönderilemedi.");
      return;
    }
    var data = result.data || {};
    flow = {
      channel: mode,
      challengeId: data.challengeId,
      destination: mode === "sms" ? $("reg-phone").value.trim() : $("reg-email").value.trim(),
      pendingPhone: mode === "email" ? $("reg-phone").value.trim() : "",
      registrationToken: "",
      codeAccepted: false,
    };
    destEl.textContent = data.maskedDestination
      ? "Doğrulama kodu " + data.maskedDestination + " adresine gönderildi."
      : "Doğrulama kodu gönderildi.";
    codeInput.value = "";
    showOnly("otp");
    armExpiry(Number(data.expiresIn));
    var resendIn = Number(data.resendAvailableIn);
    if (Number.isFinite(resendIn)) armResend(resendIn);
    else armResend(NaN);
    codeInput.focus();
  }

  async function verifyOtp() {
    if (busy || !flow || flow.codeAccepted) return;
    var code = codeInput.value.trim();
    if (!/^\d{6}$/.test(code)) {
      showAlert("6 haneli doğrulama kodu gerekli.");
      return;
    }
    setBusy(true);
    showAlert("");
    var payload = {
      channel: flow.channel,
      code: code,
      challengeId: flow.challengeId,
    };
    if (flow.channel === "sms") payload.phone = flow.destination;
    else payload.email = flow.destination;
    var result = await request(PATH.verify, { method: "POST", body: payload });
    if (!result.ok) {
      setBusy(false);
      if (result.code === "OTP_EXPIRED") timerEl.textContent = result.message || "Kodun süresi doldu.";
      showAlert(result.message || "Doğrulama kodu hatalı.");
      return;
    }
    flow.codeAccepted = true;
    flow.registrationToken = result.data && result.data.registrationToken ? String(result.data.registrationToken) : "";
    if (!flow.registrationToken) {
      setBusy(false);
      showAlert("Doğrulama tamamlanamadı.");
      return;
    }
    await finishRegistration();
  }

  async function finishRegistration() {
    var payload = profileBody();
    payload.channel = flow.channel;
    payload.registrationToken = flow.registrationToken;
    if (flow.channel === "sms") payload.phone = flow.destination;
    else payload.email = flow.destination;
    if (flow.channel === "email" && flow.pendingPhone) payload.phone = flow.pendingPhone;
    var created = await request(PATH.complete, { method: "POST", body: payload });
    if (created.data && created.data.csrfToken) csrfToken = String(created.data.csrfToken);
    if (!created.ok || !created.data || created.data.authenticated !== true) {
      setBusy(false);
      flow = null;
      showOnly("form");
      showAlert(created.message || "Üyelik tamamlanamadı.");
      return;
    }
    var session = await request(PATH.session, { method: "GET" });
    setBusy(false);
    if (!session.ok || !session.data || session.data.authenticated !== true) {
      showOnly("form");
      showAlert("Oturum doğrulanamadı. Üyelik tamamlanmış olarak gösterilmiyor.");
      return;
    }
    clearTimers();
    flow = null;
    $("reg-password").value = "";
    $("reg-password2").value = "";
    showAlert("");
    setStatus("");
    leadEl.hidden = true;
    doneTitle.textContent = "Üyeliğiniz başarıyla oluşturuldu.";
    showOnly("done");
    var needsPhone = showPhoneStep(session.data.user);
    (needsPhone ? $("reg-phone-verify") : $("reg-done-close")).focus();
    document.dispatchEvent(new CustomEvent("tg:web-session-changed"));
  }

  function resetPhoneStep() {
    $("reg-phone-step").hidden = true;
    $("reg-phone-state").textContent = "";
    $("reg-phone-actions").hidden = false;
    $("reg-phone-skipped").hidden = true;
    $("reg-phone-skipped").textContent = "";
  }

  function showPhoneStep(user) {
    resetPhoneStep();
    if (!user || user.phoneVerified === true || user.phoneVerificationRequired !== true || !user.pendingPhone) return false;
    var masked = maskPhone(user.pendingPhone);
    $("reg-phone-state").textContent = "Doğrulama bekleyen telefon" + (masked ? ": " + masked : "") + " — henüz doğrulanmadı.";
    $("reg-phone-step").hidden = false;
    return true;
  }

  function skipPhoneStep() {
    $("reg-phone-actions").hidden = true;
    $("reg-phone-skipped").textContent =
      "Telefon doğrulaması atlandı. Telefon numaranız doğrulanana kadar telefon numaranızla veya SMS ile giriş yapılamaz; " +
      "e-posta adresiniz ya da kullanıcı adınızla giriş yapabilirsiniz. Doğrulamayı daha sonra Hesabım menüsünden tamamlayabilirsiniz.";
    $("reg-phone-skipped").hidden = false;
    $("reg-done-close").focus();
  }

  function trapTab(event) {
    if (event.key !== "Tab" || shell.hidden) return;
    var nodes = dialog.querySelectorAll('button:not([disabled]), input:not([disabled]), select, textarea, summary, [href]');
    var list = [];
    for (var i = 0; i < nodes.length; i += 1) {
      if (!nodes[i].closest("[hidden]")) list.push(nodes[i]);
    }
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

  openBtn.addEventListener("click", function () { openDialog(); });
  shell.addEventListener("click", function (event) {
    if (event.target && event.target.hasAttribute("data-reg-close")) closeDialog();
  });
  $("reg-close").addEventListener("click", closeDialog);
  $("reg-done-close").addEventListener("click", closeDialog);
  $("reg-phone-skip").addEventListener("click", skipPhoneStep);
  $("reg-phone-verify").addEventListener("click", function () {
    closeDialog();
    document.dispatchEvent(new CustomEvent("tg:phone-verify-open"));
  });
  document.addEventListener("keydown", function (event) {
    if (shell.hidden) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeDialog();
      return;
    }
    trapTab(event);
  }, true);

  form.addEventListener("submit", function (event) {
    event.preventDefault();
    beginOtp(false);
  });
  verifyBtn.addEventListener("click", verifyOtp);
  resendBtn.addEventListener("click", function () { beginOtp(true); });
  $("reg-password").addEventListener("input", paintPasswordRules);

  var toggles = document.querySelectorAll(".reg-secret__toggle");
  for (var t = 0; t < toggles.length; t += 1) {
    toggles[t].addEventListener("click", function () {
      var input = $(this.getAttribute("data-toggle-for"));
      if (!input) return;
      var show = input.type === "password";
      input.type = show ? "text" : "password";
      this.setAttribute("aria-pressed", show ? "true" : "false");
      this.textContent = show ? "Gizle" : "Göster";
      this.setAttribute("aria-label", show ? "Şifreyi gizle" : "Şifreyi göster");
    });
  }
})();
