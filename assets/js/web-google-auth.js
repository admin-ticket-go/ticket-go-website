/**
 * TicketGo web Google giriş / üyelik / hesap bağlama
 * — Resmi GIS SDK + same-origin /api/v1/web/auth/google*
 * — idToken, nonce, registrationProof, reauthToken yalnızca bellek; depolama/URL/console yok
 * — GIS veya backend Google kapalıysa normal giriş/üyelik etkilenmez
 */
(function () {
  "use strict";

  var PATH = {
    csrf: "/api/v1/web/auth/csrf",
    documents: "/api/v1/web/auth/legal/documents?locale=tr",
    status: "/api/v1/web/auth/google/status",
    challenge: "/api/v1/web/auth/google/challenge",
    google: "/api/v1/web/auth/google",
    linkReauth: "/api/v1/web/auth/google/link/reauth",
    link: "/api/v1/web/auth/google/link",
    otpSend: "/api/v1/web/auth/otp/send",
  };

  var GIS_SRC = "https://accounts.google.com/gsi/client";
  var DISABLED = {
    WEB_GOOGLE_AUTH_DISABLED: true,
    WEB_AUTH_DISABLED: true,
    WEB_GOOGLE_AUTH_NOT_CONFIGURED: true,
  };

  function $(id) {
    return document.getElementById(id);
  }

  var meta = document.querySelector('meta[name="tg-google-web-client-id"]');
  var clientId = meta && meta.getAttribute("content") ? String(meta.getAttribute("content")).trim() : "";

  var loginBox = $("login-google");
  var loginBtnHost = $("login-google-btn");
  var loginHint = $("login-google-hint");
  var regBox = $("reg-google");
  var regBtnHost = $("reg-google-btn");
  var regHint = $("reg-google-hint");
  var loginMain = $("login-main");
  var legalPanel = $("login-google-legal");
  var legalStatus = $("login-google-legal-status");
  var legalAlert = $("login-google-legal-alert");
  var legalDocs = $("login-google-docs");
  var legalSubmit = $("login-google-legal-submit");
  var legalCancel = $("login-google-legal-cancel");
  var settingsBox = $("settings-google-box");
  var settingsChip = $("sg-status-chip");
  var settingsDesc = $("sg-desc");
  var settingsActions = $("sg-actions");
  var settingsAlert = $("sg-alert");
  var settingsSuccess = $("sg-success");
  var settingsOpen = $("sg-link-open");
  var settingsOpenText = settingsOpen ? settingsOpen.querySelector("span") : null;
  var settingsPanel = $("sg-link-panel");
  var settingsPassword = $("sg-password");
  var settingsPasswordBox = $("sg-password-box");
  var settingsOtpBox = $("sg-otp-box");
  var settingsOtpSend = $("sg-otp-send");
  var settingsOtpCode = $("sg-otp-code");
  var settingsModePassword = $("sg-mode-password");
  var settingsModeOtp = $("sg-mode-otp");
  var settingsReauth = $("sg-reauth");
  var settingsCancel = $("sg-cancel");
  var settingsGoogle = $("sg-google");
  var settingsGoogleBtn = $("sg-google-btn");
  var settingsReauthMode = "password";
  var loginShell = $("login-shell");
  var regShell = $("reg-shell");
  var loginAlert = $("login-alert");
  var regAlert = $("reg-alert");

  if (!clientId || (!loginBox && !regBox && !settingsBox)) return;

  var csrfToken = "";
  var feature = { known: false, enabled: false };
  var linkedState = { known: false, linked: false };
  var gis = { loading: null, ready: false, failed: false };
  var secrets = {
    nonce: "",
    nonceExpiresAt: 0,
    registrationProof: "",
    reauthToken: "",
  };
  var busy = false;
  var purpose = "login";
  var legal = { ready: false, terms: null, kvkk: null, marketing: null };
  var linkOtp = { challengeId: "", phone: "" };

  function clearSecrets() {
    secrets.nonce = "";
    secrets.nonceExpiresAt = 0;
    secrets.registrationProof = "";
    secrets.reauthToken = "";
    linkOtp.challengeId = "";
    linkOtp.phone = "";
  }

  function clearNonce() {
    secrets.nonce = "";
    secrets.nonceExpiresAt = 0;
  }

  function clearProof() {
    secrets.registrationProof = "";
  }

  function clearReauth() {
    secrets.reauthToken = "";
  }

  function sessionApi() {
    return window.TG_WebSession && typeof window.TG_WebSession.call === "function"
      ? window.TG_WebSession
      : null;
  }

  function showElAlert(el, message) {
    if (!el) return;
    if (!message) {
      el.hidden = true;
      el.textContent = "";
      return;
    }
    el.hidden = false;
    el.textContent = message;
  }

  function setHint(el, message) {
    if (!el) return;
    if (!message) {
      el.hidden = true;
      el.textContent = "";
      return;
    }
    el.hidden = false;
    el.textContent = message;
  }

  function setChip(text, kind) {
    if (!settingsChip) return;
    settingsChip.textContent = text || "";
    settingsChip.className = "profile-chip" + (kind ? " profile-chip--" + kind : " profile-chip--wait");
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
      return { ok: false, network: true, status: 0, code: "NETWORK", message: "", details: null, data: null };
    }
    var payload = null;
    try {
      payload = await response.json();
    } catch (err) {
      payload = null;
    }
    var error = payload && payload.error ? payload.error : {};
    var result = {
      ok: response.ok && payload !== null && payload.success === true,
      network: false,
      status: response.status,
      code: error.code || (payload ? "" : "BAD_RESPONSE"),
      message: error.message || "",
      details: error.details || null,
      data: payload && payload.data ? payload.data : null,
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
    if (data && data.data && data.data.csrfToken) csrfToken = String(data.data.csrfToken);
    else if (data && data.csrfToken) csrfToken = String(data.csrfToken);
  }

  function markDisabled() {
    feature.known = true;
    feature.enabled = false;
    if (loginBox) loginBox.hidden = true;
    if (regBox) regBox.hidden = true;
    if (settingsBox) settingsBox.hidden = true;
    clearSecrets();
  }

  function markEnabled() {
    feature.known = true;
    feature.enabled = true;
  }

  function clearLinkedState() {
    linkedState.known = false;
    linkedState.linked = false;
  }

  function isFeatureOff(result) {
    return Boolean(result && (DISABLED[result.code] || result.status === 404));
  }

  function nonceFresh() {
    return Boolean(secrets.nonce) && secrets.nonceExpiresAt > Date.now() + 5000;
  }

  /** Özellik keşfi — nonce/challenge üretmez. */
  async function fetchGoogleStatus() {
    var result = await request(PATH.status, { method: "GET" });
    if (result.network || isFeatureOff(result) || !result.ok) {
      markDisabled();
      return result;
    }
    if (result.data && result.data.enabled === true) markEnabled();
    else markDisabled();
    return result;
  }

  async function ensureFeature() {
    if (feature.known) return feature.enabled;
    await fetchGoogleStatus();
    return feature.enabled;
  }

  /** Yalnızca kullanıcı Google işlemini başlatırken nonce ister. */
  async function fetchChallenge() {
    var result = await request(PATH.challenge, { method: "GET" });
    if (isFeatureOff(result)) {
      markDisabled();
      return result;
    }
    if (!result.ok || !result.data || !result.data.nonce) {
      return result;
    }
    secrets.nonce = String(result.data.nonce);
    var expiresIn = Number(result.data.expiresIn);
    if (Number.isFinite(expiresIn) && expiresIn > 0) {
      secrets.nonceExpiresAt = Date.now() + expiresIn * 1000;
    } else if (result.data.expiresAt) {
      var at = Date.parse(String(result.data.expiresAt));
      secrets.nonceExpiresAt = Number.isFinite(at) ? at : Date.now() + 300000;
    } else {
      secrets.nonceExpiresAt = Date.now() + 300000;
    }
    return result;
  }

  async function ensureChallenge(forceNew) {
    if (!forceNew && nonceFresh()) return true;
    clearNonce();
    var result = await fetchChallenge();
    if (isFeatureOff(result)) return result;
    if (!result.ok) return result;
    return true;
  }

  function loadGis() {
    if (gis.ready && window.google && window.google.accounts && window.google.accounts.id) {
      return Promise.resolve(true);
    }
    if (gis.failed) return Promise.resolve(false);
    if (gis.loading) return gis.loading;
    gis.loading = new Promise(function (resolve) {
      var existing = document.querySelector('script[data-tg-gis="1"]');
      if (existing) {
        var wait = window.setInterval(function () {
          if (window.google && window.google.accounts && window.google.accounts.id) {
            window.clearInterval(wait);
            gis.ready = true;
            resolve(true);
          }
        }, 50);
        window.setTimeout(function () {
          window.clearInterval(wait);
          if (!gis.ready) {
            gis.failed = true;
            resolve(false);
          }
        }, 8000);
        return;
      }
      var script = document.createElement("script");
      script.src = GIS_SRC;
      script.async = true;
      script.defer = true;
      script.setAttribute("data-tg-gis", "1");
      script.onload = function () {
        if (window.google && window.google.accounts && window.google.accounts.id) {
          gis.ready = true;
          resolve(true);
        } else {
          gis.failed = true;
          resolve(false);
        }
      };
      script.onerror = function () {
        gis.failed = true;
        gis.loading = null;
        resolve(false);
      };
      document.head.appendChild(script);
    });
    return gis.loading;
  }

  function clearButtonHost(host) {
    if (!host) return;
    while (host.firstChild) host.removeChild(host.firstChild);
  }

  function renderGisButton(host, text) {
    clearButtonHost(host);
    if (!host || !gis.ready || !secrets.nonce) return false;
    try {
      window.google.accounts.id.initialize({
        client_id: clientId,
        callback: onCredential,
        nonce: secrets.nonce,
        auto_select: false,
        cancel_on_tap_outside: true,
        itp_support: true,
        use_fedcm_for_prompt: false,
      });
      var width = Math.max(240, Math.min(host.clientWidth || 360, 400));
      window.google.accounts.id.renderButton(host, {
        type: "standard",
        theme: "outline",
        size: "large",
        text: text,
        shape: "rectangular",
        logo_alignment: "left",
        width: width,
        locale: "tr",
      });
      return true;
    } catch (err) {
      clearButtonHost(host);
      return false;
    }
  }

  async function prepareSurface(kind) {
    var box = kind === "register" ? regBox : kind === "link" ? settingsGoogle : loginBox;
    var host = kind === "register" ? regBtnHost : kind === "link" ? settingsGoogleBtn : loginBtnHost;
    var hint = kind === "register" ? regHint : kind === "link" ? null : loginHint;
    if (!box || !host) return false;

    var enabled = await ensureFeature();
    if (!enabled) {
      box.hidden = true;
      return false;
    }

    var csrf = await ensureCsrf();
    if (csrf !== true) {
      if (isFeatureOff(csrf)) {
        markDisabled();
        return false;
      }
      setHint(hint, "Google girişi şu anda hazır değil. E-posta/şifre veya SMS ile devam edebilirsiniz.");
      box.hidden = true;
      return false;
    }

    var challenge = await ensureChallenge(kind === "link");
    if (challenge !== true) {
      if (isFeatureOff(challenge)) return false;
      setHint(hint, (challenge && challenge.message) || "Google güvenlik doğrulaması alınamadı. Diğer giriş seçeneklerini kullanabilirsiniz.");
      if (kind === "link") {
        showElAlert(settingsAlert, (challenge && challenge.message) || "Google bağlama için güvenlik kodu alınamadı.");
      }
      if (kind !== "link") box.hidden = true;
      return false;
    }

    var loaded = await loadGis();
    if (!loaded) {
      setHint(hint, "Google oturum bileşeni yüklenemedi. E-posta/şifre veya SMS ile giriş yapabilirsiniz.");
      if (kind === "link") {
        showElAlert(settingsAlert, "Google oturum bileşeni yüklenemedi. Daha sonra yeniden deneyin.");
      }
      if (kind !== "link") box.hidden = true;
      return false;
    }

    purpose = kind === "register" ? "register" : kind === "link" ? "link" : "login";
    var text = kind === "register" ? "continue_with" : kind === "link" ? "continue_with" : "signin_with";
    var painted = renderGisButton(host, text);
    if (!painted) {
      setHint(hint, "Google butonu gösterilemedi. Diğer giriş seçeneklerini kullanabilirsiniz.");
      if (kind !== "link") box.hidden = true;
      return false;
    }

    box.hidden = false;
    setHint(hint, "");
    if (kind === "login" && loginBox) loginBox.hidden = false;
    if (kind === "register" && regBox) regBox.hidden = false;
    return true;
  }

  function paintGoogleLinkedFromSession() {
    var api = sessionApi();
    var user = api && typeof api.user === "function" ? api.user() : null;
    if (!user || typeof user.googleLinked !== "boolean") {
      clearLinkedState();
      setChip("Durum doğrulanamadı", "muted");
      if (settingsDesc) {
        settingsDesc.textContent = "Google bağlantı durumu oturum yanıtında doğrulanamadı. Bağlama işlemi sunucu durumunu doğrulamadan başlatılmaz.";
      }
      if (settingsActions) settingsActions.hidden = true;
      if (settingsPanel) settingsPanel.hidden = true;
      if (settingsOpen) settingsOpen.setAttribute("aria-expanded", "false");
      return;
    }

    linkedState.known = true;
    linkedState.linked = user.googleLinked === true;

    if (linkedState.linked) {
      setChip("Google hesabınız bağlı", "ok");
      if (settingsDesc) {
        settingsDesc.textContent = "Google hesabınız bağlı. Bu Ticket-Go hesabıyla Google üzerinden giriş yapabilirsiniz.";
      }
      if (settingsActions) settingsActions.hidden = true;
      if (settingsPanel) settingsPanel.hidden = true;
      if (settingsGoogle) settingsGoogle.hidden = true;
      if (settingsOpen) settingsOpen.setAttribute("aria-expanded", "false");
      clearButtonHost(settingsGoogleBtn);
      clearReauth();
      return;
    }

    setChip("Bağlı değil", "wait");
    if (settingsDesc) {
      settingsDesc.textContent = "Mevcut Ticket-Go hesabınıza Google ile giriş bağlamak için önce şifreniz veya SMS kodu ile yeniden doğrulama yapılır; ardından Google onayı istenir. Otomatik birleştirme yapılmaz.";
    }
    if (settingsOpenText) settingsOpenText.textContent = "Google hesabını bağla";
    if (settingsActions) settingsActions.hidden = false;
    if (settingsOpen) settingsOpen.hidden = false;
  }

  function hideLegalPanel() {
    if (legalPanel) legalPanel.hidden = true;
    if (loginMain) loginMain.hidden = false;
    var modes = document.querySelector(".login-modes");
    if (modes) modes.hidden = false;
    showElAlert(legalAlert, "");
    if (legalStatus) legalStatus.textContent = "";
    var terms = $("login-google-terms");
    var kvkk = $("login-google-kvkk");
    var marketing = $("login-google-marketing");
    if (terms) terms.checked = false;
    if (kvkk) kvkk.checked = false;
    if (marketing) marketing.checked = false;
  }

  function showLegalPanel() {
    if (!legalPanel) return;
    if (loginMain) loginMain.hidden = true;
    if (loginBox) loginBox.hidden = true;
    var modes = document.querySelector(".login-modes");
    if (modes) modes.hidden = true;
    legalPanel.hidden = false;
    if (regShell && !regShell.hidden) {
      regShell.hidden = true;
    }
    if (loginShell && loginShell.hidden) {
      loginShell.hidden = false;
      document.body.classList.add("tg-modal-open");
    }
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

  function fillGoogleDoc(doc, titleKey) {
    var title = document.querySelector('[data-google-doc-title="' + titleKey + '"]');
    if (title && doc && doc.title) title.textContent = doc.title;
    if (!doc || !legalDocs) return;
    var block = document.createElement("details");
    block.className = "reg-doc";
    var summary = document.createElement("summary");
    summary.textContent = (doc.title || "Belge") + " (" + (doc.version || "") + ")";
    var body = document.createElement("pre");
    body.className = "reg-doc__text";
    body.textContent = doc.contentText || "";
    block.appendChild(summary);
    block.appendChild(body);
    legalDocs.appendChild(block);
  }

  function applyLegalDocuments(data) {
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
    if (legalDocs) legalDocs.textContent = "";
    fillGoogleDoc(legal.terms, "terms");
    fillGoogleDoc(legal.kvkk, "kvkk");
    var marketingLabel = $("login-google-marketing-label");
    var marketing = $("login-google-marketing");
    if (marketing) marketing.checked = false;
    if (legal.marketing && iysReady && marketingLabel) {
      marketingLabel.hidden = false;
      fillGoogleDoc(legal.marketing, "marketing");
    } else if (marketingLabel) {
      marketingLabel.hidden = true;
    }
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
    var marketing = $("login-google-marketing");
    if (marketing && marketing.checked && legal.marketing) {
      body.marketingConsent = {
        accepted: true,
        documentVersion: legal.marketing.version,
        contentHash: legal.marketing.contentHash,
      };
    }
    return body;
  }

  async function openLegalContinuation() {
    showLegalPanel();
    if (legalStatus) legalStatus.textContent = "Hukuki belgeler yükleniyor…";
    showElAlert(legalAlert, "");
    var csrf = await ensureCsrf();
    if (csrf !== true) {
      if (legalStatus) legalStatus.textContent = "";
      showElAlert(legalAlert, "Üyelik devamı için güvenlik doğrulaması alınamadı.");
      return;
    }
    var docs = await request(PATH.documents, { method: "GET" });
    if (!docs.ok) {
      if (legalStatus) legalStatus.textContent = "";
      showElAlert(legalAlert, docs.message || "Hukuki belgeler yüklenemedi.");
      return;
    }
    applyLegalDocuments(docs.data);
    if (!legal.ready || !legal.terms || !legal.kvkk) {
      if (legalStatus) legalStatus.textContent = "";
      showElAlert(legalAlert, "Onaylı hukuki belgeler yayınlanmadığı için Google üyeliği tamamlanamıyor.");
      return;
    }
    if (legalStatus) legalStatus.textContent = "";
  }

  async function afterAuthenticated(notice) {
    hideLegalPanel();
    clearSecrets();
    busy = false;
    if (loginShell && !loginShell.hidden) {
      loginShell.hidden = true;
      if (!document.getElementById("reg-shell") || document.getElementById("reg-shell").hidden) {
        document.body.classList.remove("tg-modal-open");
      }
    }
    if (regShell && !regShell.hidden) {
      regShell.hidden = true;
      document.body.classList.remove("tg-modal-open");
    }
    try {
      document.dispatchEvent(new CustomEvent("tg:web-session-changed"));
    } catch (err) { /* isteğe bağlı */ }
    var api = sessionApi();
    if (api && typeof api.refresh === "function") {
      await api.refresh();
    }
    var noticeEl = $("auth-notice");
    if (noticeEl && notice) {
      noticeEl.hidden = false;
      noticeEl.textContent = notice;
    }
    var accountBtn = $("account-btn");
    if (accountBtn && accountBtn.focus) accountBtn.focus();
  }

  function friendlyGoogleError(result) {
    if (!result) return "Google girişi tamamlanamadı.";
    if (result.network) return "Bağlantı kurulamadı. İnternet bağlantınızı kontrol edin.";
    switch (result.code) {
      case "ACCOUNT_LINK_REQUIRED":
        return result.message || "Bu e-posta ile mevcut bir Ticket-Go hesabı bulunuyor. Önce mevcut hesabınızla giriş yapın; ardından Hesap Ayarları üzerinden Google bağlama işlemini tamamlayın.";
      case "GOOGLE_NONCE_EXPIRED":
      case "GOOGLE_NONCE_INVALID":
        return "Google güvenlik doğrulamasının süresi doldu. Lütfen Google ile yeniden deneyin.";
      case "GOOGLE_TOKEN_REPLAY":
        return "Bu Google oturumu yeniden kullanılamaz. Lütfen tekrar deneyin.";
      case "GOOGLE_REGISTRATION_PROOF_EXPIRED":
      case "GOOGLE_REGISTRATION_PROOF_INVALID":
        return "Üyelik devam süreniz doldu. Google ile yeniden başlayın.";
      case "LEGAL_CONSENTS_REQUIRED":
        return "Yeni Google üyeliği için hukuki onaylar gereklidir.";
      case "SOCIAL_PROVIDER_ALREADY_LINKED":
        return "Bu Ticket-Go hesabına zaten bir Google kimliği bağlı.";
      case "SOCIAL_SUBJECT_IN_USE":
        return "Bu Google hesabı başka bir Ticket-Go müşterisine bağlı.";
      default:
        return result.message || "Google girişi tamamlanamadı.";
    }
  }

  async function postGoogle(body) {
    var csrf = await ensureCsrf();
    if (csrf !== true) return csrf;
    return request(PATH.google, { method: "POST", body: body });
  }

  async function handleCredentialResponse(response) {
    if (busy) return;
    var idToken = response && response.credential ? String(response.credential) : "";
    if (!idToken) {
      showElAlert(purpose === "register" ? regAlert : loginAlert, "Google kimlik bilgisi alınamadı.");
      return;
    }

    if (purpose === "link") {
      await completeLink(idToken);
      idToken = "";
      return;
    }

    busy = true;
    showElAlert(loginAlert, "");
    showElAlert(regAlert, "");
    var usedNonce = secrets.nonce;
    clearNonce();
    var result = await postGoogle({ idToken: idToken });
    idToken = "";

    if (result && result.ok && result.data && result.data.authenticated === true) {
      takeCsrf(result);
      await afterAuthenticated("Google ile giriş yapıldı.");
      return;
    }

    busy = false;

    if (result && result.code === "LEGAL_CONSENTS_REQUIRED") {
      var proof =
        result.details && result.details.registrationProof
          ? String(result.details.registrationProof)
          : "";
      if (!proof) {
        showElAlert(loginAlert, "Üyelik devam kanıtı alınamadı. Lütfen yeniden deneyin.");
        return;
      }
      secrets.registrationProof = proof;
      proof = "";
      await openLegalContinuation();
      return;
    }

    if (result && result.code === "ACCOUNT_LINK_REQUIRED") {
      var msg = friendlyGoogleError(result);
      if (purpose === "register") {
        showElAlert(regAlert, msg);
      } else {
        showElAlert(loginAlert, msg);
        if (loginBox) loginBox.hidden = false;
        if (loginMain) loginMain.hidden = false;
      }
      usedNonce = "";
      await prepareSurface(purpose === "register" ? "register" : "login");
      return;
    }

    if (result && (result.code === "GOOGLE_NONCE_EXPIRED" || result.code === "GOOGLE_NONCE_INVALID")) {
      showElAlert(purpose === "register" ? regAlert : loginAlert, friendlyGoogleError(result));
      await prepareSurface(purpose === "register" ? "register" : "login");
      return;
    }

    if (isFeatureOff(result)) {
      markDisabled();
      showElAlert(purpose === "register" ? regAlert : loginAlert, "Google ile giriş şu anda kapalı. Diğer seçeneklerle devam edebilirsiniz.");
      return;
    }

    showElAlert(purpose === "register" ? regAlert : loginAlert, friendlyGoogleError(result));
    usedNonce = "";
    await prepareSurface(purpose === "register" ? "register" : "login");
  }

  async function onCredential(response) {
    try {
      await handleCredentialResponse(response);
    } catch (err) {
      busy = false;
      showElAlert(loginAlert, "Google girişi sırasında beklenmeyen bir hata oluştu.");
    }
  }

  async function submitLegal() {
    if (busy) return;
    if (!secrets.registrationProof) {
      showElAlert(legalAlert, "Üyelik devamı geçersiz. Google ile yeniden başlayın.");
      return;
    }
    var terms = $("login-google-terms");
    var kvkk = $("login-google-kvkk");
    if (!legal.ready || !legal.terms || !legal.kvkk) {
      showElAlert(legalAlert, "Onaylı hukuki belgeler yayınlanmadığı için üyelik tamamlanamıyor.");
      return;
    }
    if (!terms || !terms.checked) {
      showElAlert(legalAlert, "Üyelik için Kullanım Koşulları kabul edilmelidir.");
      return;
    }
    if (!kvkk || !kvkk.checked) {
      showElAlert(legalAlert, "KVKK Aydınlatma Metni bilgilendirmesi onaylanmalıdır.");
      return;
    }
    busy = true;
    showElAlert(legalAlert, "");
    if (legalStatus) legalStatus.textContent = "Üyelik tamamlanıyor…";
    var proof = secrets.registrationProof;
    var result = await postGoogle({
      registrationProof: proof,
      legalConsents: legalBody(),
    });
    proof = "";
    if (result && result.ok && result.data && result.data.authenticated === true) {
      takeCsrf(result);
      clearProof();
      await afterAuthenticated("Google ile üyeliğiniz oluşturuldu.");
      return;
    }
    busy = false;
    if (legalStatus) legalStatus.textContent = "";
    if (result && (result.code === "GOOGLE_REGISTRATION_PROOF_EXPIRED" || result.code === "GOOGLE_REGISTRATION_PROOF_INVALID")) {
      clearProof();
      showElAlert(legalAlert, friendlyGoogleError(result));
      hideLegalPanel();
      await prepareSurface("login");
      return;
    }
    if (result && result.code === "ACCOUNT_LINK_REQUIRED") {
      clearProof();
      hideLegalPanel();
      showElAlert(loginAlert, friendlyGoogleError(result));
      await prepareSurface("login");
      return;
    }
    showElAlert(legalAlert, friendlyGoogleError(result));
  }

  function cancelLegal() {
    clearProof();
    busy = false;
    hideLegalPanel();
    prepareSurface("login");
  }

  function setSettingsReauthMode(mode) {
    settingsReauthMode = mode === "otp" ? "otp" : "password";
    if (settingsModePassword) {
      settingsModePassword.classList.toggle("is-active", settingsReauthMode === "password");
      settingsModePassword.setAttribute("aria-pressed", settingsReauthMode === "password" ? "true" : "false");
    }
    if (settingsModeOtp) {
      settingsModeOtp.classList.toggle("is-active", settingsReauthMode === "otp");
      settingsModeOtp.setAttribute("aria-pressed", settingsReauthMode === "otp" ? "true" : "false");
    }
    if (settingsPasswordBox) settingsPasswordBox.hidden = settingsReauthMode !== "password";
    if (settingsOtpBox) settingsOtpBox.hidden = settingsReauthMode !== "otp";
  }

  function resetSettingsLinkUi() {
    clearReauth();
    linkOtp.challengeId = "";
    linkOtp.phone = "";
    if (settingsPanel) settingsPanel.hidden = true;
    if (settingsGoogle) settingsGoogle.hidden = true;
    if (settingsOpen) settingsOpen.setAttribute("aria-expanded", "false");
    if (settingsPassword) {
      settingsPassword.value = "";
      settingsPassword.type = "password";
    }
    if (settingsOtpCode) settingsOtpCode.value = "";
    setSettingsReauthMode("password");
    clearButtonHost(settingsGoogleBtn);
    showElAlert(settingsAlert, "");
    showElAlert(settingsSuccess, "");
  }

  async function beginSettingsLink() {
    if (!feature.enabled && feature.known) return;
    if (!linkedState.known || linkedState.linked) return;
    showElAlert(settingsAlert, "");
    showElAlert(settingsSuccess, "");
    if (settingsPanel) settingsPanel.hidden = false;
    if (settingsOpen) settingsOpen.setAttribute("aria-expanded", "true");
    if (settingsGoogle) settingsGoogle.hidden = true;
    if (settingsPassword) settingsPassword.focus();
  }

  async function sendLinkOtp() {
    if (busy) return;
    var api = sessionApi();
    if (!api || !api.isAuthenticated()) {
      showElAlert(settingsAlert, "Google bağlamak için oturum açık olmalıdır.");
      return;
    }
    var user = typeof api.user === "function" ? api.user() : null;
    var phone = user && user.phoneVerified && user.phone ? String(user.phone) : "";
    if (!phone) {
      showElAlert(settingsAlert, "SMS ile yeniden doğrulama için doğrulanmış telefon numarası gerekli. Şifre yöntemini kullanın.");
      return;
    }
    busy = true;
    showElAlert(settingsAlert, "");
    var result = await api.call("POST", PATH.otpSend, { phone: phone });
    busy = false;
    if (result && result.authLost) {
      resetSettingsLinkUi();
      return;
    }
    if (!result || !result.ok || !result.data || !result.data.challengeId) {
      showElAlert(settingsAlert, (result && result.message) || "Doğrulama kodu gönderilemedi.");
      return;
    }
    linkOtp.challengeId = String(result.data.challengeId);
    linkOtp.phone = phone;
    showElAlert(settingsSuccess, "Doğrulama kodu gönderildi.");
    if (settingsOtpCode) settingsOtpCode.focus();
  }

  async function runLinkReauth() {
    if (busy) return;
    var api = sessionApi();
    if (!api || !api.isAuthenticated()) {
      showElAlert(settingsAlert, "Google bağlamak için oturum açık olmalıdır.");
      return;
    }
    var payload = null;
    if (settingsReauthMode === "otp") {
      var code = settingsOtpCode ? String(settingsOtpCode.value || "").trim() : "";
      if (!linkOtp.challengeId || !linkOtp.phone || !/^\d{6}$/.test(code)) {
        showElAlert(settingsAlert, "Önce SMS kodu isteyin ve 6 haneli kodu girin.");
        return;
      }
      payload = {
        otp: {
          phone: linkOtp.phone,
          code: code,
          challengeId: linkOtp.challengeId,
        },
      };
    } else {
      var password = settingsPassword ? String(settingsPassword.value || "") : "";
      if (!password) {
        showElAlert(settingsAlert, "Hesap sahipliğini doğrulamak için mevcut şifrenizi girin.");
        return;
      }
      payload = { password: password };
      password = "";
    }
    busy = true;
    showElAlert(settingsAlert, "");
    showElAlert(settingsSuccess, "");
    if (settingsReauth) settingsReauth.classList.add("is-loading");
    var result = await api.call("POST", PATH.linkReauth, payload);
    payload = null;
    if (settingsPassword) settingsPassword.value = "";
    if (settingsOtpCode) settingsOtpCode.value = "";
    if (settingsReauth) settingsReauth.classList.remove("is-loading");
    busy = false;

    if (result && result.authLost) {
      resetSettingsLinkUi();
      return;
    }
    if (!result || !result.ok || !result.data || !result.data.reauthToken) {
      showElAlert(settingsAlert, (result && result.message) || "Yeniden doğrulama başarısız.");
      return;
    }
    secrets.reauthToken = String(result.data.reauthToken);
    linkOtp.challengeId = "";
    if (settingsGoogle) settingsGoogle.hidden = false;
    purpose = "link";
    var ready = await prepareSurface("link");
    if (!ready) {
      clearReauth();
      showElAlert(settingsAlert, "Google bağlama adımı hazırlanamadı. Daha sonra yeniden deneyin.");
    }
  }

  async function completeLink(idToken) {
    if (busy) return;
    var api = sessionApi();
    if (!api || !api.isAuthenticated()) {
      showElAlert(settingsAlert, "Oturum bulunamadı. Lütfen yeniden giriş yapın.");
      clearSecrets();
      return;
    }
    if (!secrets.reauthToken) {
      showElAlert(settingsAlert, "Önce hesap sahipliğini yeniden doğrulayın.");
      return;
    }
    busy = true;
    showElAlert(settingsAlert, "");
    var token = idToken;
    var reauth = secrets.reauthToken;
    clearNonce();
    var result = await api.call("POST", PATH.link, { idToken: token, reauthToken: reauth });
    token = "";
    reauth = "";
    clearReauth();
    busy = false;

    if (result && result.authLost) {
      resetSettingsLinkUi();
      return;
    }
    if (result && result.ok && result.data && result.data.authenticated === true) {
      takeCsrf(result);
      resetSettingsLinkUi();
      showElAlert(settingsSuccess, "Google hesabınız bağlandı. Bundan sonra Google ile giriş yapabilirsiniz.");
      if (typeof api.refresh === "function") await api.refresh();
      await refreshSettingsAvailability();
      return;
    }
    if (result && (result.code === "GOOGLE_NONCE_EXPIRED" || result.code === "GOOGLE_NONCE_INVALID" || result.code === "GOOGLE_LINK_REAUTH_EXPIRED" || result.code === "GOOGLE_LINK_REAUTH_INVALID" || result.code === "GOOGLE_LINK_REAUTH_REQUIRED")) {
      showElAlert(settingsAlert, friendlyGoogleError(result) || result.message || "Bağlama oturumu geçersiz. Yeniden doğrulayın.");
      resetSettingsLinkUi();
      return;
    }
    showElAlert(settingsAlert, friendlyGoogleError(result));
    await prepareSurface("link");
  }

  async function refreshSettingsAvailability() {
    if (!settingsBox) return;
    var api = sessionApi();
    if (!api || !api.isAuthenticated()) {
      settingsBox.hidden = true;
      clearLinkedState();
      resetSettingsLinkUi();
      return;
    }
    var enabled = await ensureFeature();
    if (!enabled) {
      settingsBox.hidden = true;
      clearLinkedState();
      return;
    }
    settingsBox.hidden = false;
    paintGoogleLinkedFromSession();
  }

  function onLoginOpened() {
    if (legalPanel && !legalPanel.hidden && secrets.registrationProof) return;
    hideLegalPanel();
    prepareSurface("login");
  }

  function onRegOpened() {
    prepareSurface("register");
  }

  function onModalClosed() {
    if ((!loginShell || loginShell.hidden) && (!regShell || regShell.hidden)) {
      if (!secrets.reauthToken) clearSecrets();
      else {
        clearNonce();
        clearProof();
      }
      busy = false;
      hideLegalPanel();
    }
  }

  if (legalSubmit) legalSubmit.addEventListener("click", function () { submitLegal(); });
  if (legalCancel) legalCancel.addEventListener("click", cancelLegal);

  if (settingsOpen) {
    settingsOpen.addEventListener("click", function () {
      if (settingsPanel && !settingsPanel.hidden) {
        resetSettingsLinkUi();
        return;
      }
      beginSettingsLink();
    });
  }
  if (settingsCancel) settingsCancel.addEventListener("click", resetSettingsLinkUi);
  if (settingsReauth) settingsReauth.addEventListener("click", runLinkReauth);
  if (settingsOtpSend) settingsOtpSend.addEventListener("click", sendLinkOtp);
  if (settingsModePassword) {
    settingsModePassword.addEventListener("click", function () {
      setSettingsReauthMode("password");
    });
  }
  if (settingsModeOtp) {
    settingsModeOtp.addEventListener("click", function () {
      setSettingsReauthMode("otp");
    });
  }
  var pwToggle = $("sg-password-toggle");
  if (pwToggle && settingsPassword) {
    pwToggle.addEventListener("click", function () {
      var show = settingsPassword.type === "password";
      settingsPassword.type = show ? "text" : "password";
      pwToggle.setAttribute("aria-pressed", show ? "true" : "false");
      pwToggle.setAttribute("aria-label", show ? "Şifreyi gizle" : "Şifreyi göster");
    });
  }

  var loginOpen = $("login-open");
  if (loginOpen) loginOpen.addEventListener("click", function () {
    window.setTimeout(onLoginOpened, 0);
  });
  var regOpen = $("reg-open");
  if (regOpen) regOpen.addEventListener("click", function () {
    window.setTimeout(onRegOpened, 0);
  });
  var loginToReg = $("login-to-register");
  if (loginToReg) loginToReg.addEventListener("click", function () {
    window.setTimeout(onRegOpened, 0);
  });
  var smsToReg = $("login-sms-to-register");
  if (smsToReg) smsToReg.addEventListener("click", function () {
    window.setTimeout(onRegOpened, 0);
  });

  if (loginShell) {
    var loginObserver = new MutationObserver(function () {
      if (loginShell.hidden) onModalClosed();
      else onLoginOpened();
    });
    loginObserver.observe(loginShell, { attributes: true, attributeFilter: ["hidden"] });
  }
  if (regShell) {
    var regObserver = new MutationObserver(function () {
      if (regShell.hidden) onModalClosed();
      else if (!regShell.hidden) onRegOpened();
    });
    regObserver.observe(regShell, { attributes: true, attributeFilter: ["hidden"] });
  }

  document.addEventListener("tg:web-auth-state", function (event) {
    var detail = event && event.detail ? event.detail : {};
    if (!detail.authenticated) {
      clearSecrets();
      clearLinkedState();
      resetSettingsLinkUi();
      if (settingsBox) settingsBox.hidden = true;
      hideLegalPanel();
      busy = false;
      return;
    }
    refreshSettingsAvailability();
  });

  document.addEventListener("tg:settings-open", function () {
    window.setTimeout(refreshSettingsAvailability, 0);
  });

  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "visible" && secrets.nonce && !nonceFresh()) {
      clearNonce();
    }
  });

  window.TG_WebGoogleAuth = Object.freeze({
    isEnabled: function () {
      return feature.enabled;
    },
    clearEphemeral: function () {
      clearSecrets();
    },
  });
})();
