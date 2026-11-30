/**
 * TicketGo web Hesap Ayarları — aynı origin /api/v1/web/auth
 * Oturum yalnızca TG_WebSession (HttpOnly çerez + X-CSRF-Token) üzerinden yürür.
 * Şifre, token veya kişisel veri tarayıcı deposuna, URL'ye veya loglara yazılmaz.
 */
(function () {
  "use strict";

  var PATH = {
    changePassword: "/api/v1/web/auth/password/change",
    deleteAccount: "/api/v1/web/auth/account",
    legalDocuments: "/api/v1/web/auth/legal/documents?locale=tr",
    legalConsents: "/api/v1/web/auth/legal/consents?locale=tr",
    marketingConsent: "/api/v1/web/auth/legal/consents/marketing",
    consentHistory: "/api/v1/web/auth/legal/consents/history",
  };

  var STATUS_LABEL = {
    NOT_RECORDED: "Henüz izin verilmedi",
    GRANTED: "İzin verildi",
    REVOKED: "İzin geri çekildi",
    GRANTED_PREVIOUS_VERSION: "Önceki belge sürümü onaylandı",
  };

  var ACTION_LABEL = {
    ACCEPTED: "Kabul edildi",
    ACKNOWLEDGED: "Bilgilendirildi",
    GRANTED: "İzin verildi",
    REVOKED: "İzin geri çekildi",
  };

  var DOC_TYPE_LABEL = {
    TERMS_OF_USE: "Kullanım Koşulları",
    KVKK_DISCLOSURE: "KVKK Aydınlatma Metni",
    MARKETING_CONSENT: "Ticari Elektronik İleti İzni",
    DISTANCE_SALES_CONTRACT: "Mesafeli Satış Sözleşmesi",
    PRE_INFORMATION_FORM: "Ön Bilgilendirme Formu",
  };

  var CHANNEL_LABEL = {
    web: "Web",
    mobile: "Mobil",
    ios: "Mobil (iOS)",
    android: "Mobil (Android)",
    admin: "Yönetim",
  };

  function $(id) { return document.getElementById(id); }

  var shell = $("settings-shell");
  var dialog = $("settings-dialog");
  if (!shell || !dialog) return;

  var closeBtn = $("settings-close");
  var statusEl = $("settings-status");
  var alertEl = $("settings-alert");
  var successEl = $("settings-success");

  var pwOpenBtn = $("settings-pw-open");
  var pwForm = $("settings-pw-form");
  var pwAlert = $("sp-alert");
  var pwCurrent = $("sp-current");
  var pwNew = $("sp-new");
  var pwConfirm = $("sp-confirm");
  var pwCurrentErr = $("sp-current-err");
  var pwNewErr = $("sp-new-err");
  var pwConfirmErr = $("sp-confirm-err");
  var pwSubmitBtn = $("sp-submit");
  var pwCancelBtn = $("sp-cancel");

  var smStatusChip = $("sm-status-chip");
  var smChannels = $("sm-channels");
  var smReconsentNote = $("sm-reconsent-note");
  var smAlert = $("sm-alert");
  var smSuccess = $("sm-success");
  var smGrantOpenBtn = $("sm-grant-open");
  var smGrantOpenText = $("sm-grant-open-text");
  var smRevokeBtn = $("sm-revoke-btn");
  var smGrantPanel = $("sm-grant-panel");
  var smDocTitle = $("sm-doc-title");
  var smDocMeta = $("sm-doc-meta");
  var smDocBody = $("sm-doc-body");
  var smGrantCheck = $("sm-grant-check");
  var smGrantSubmit = $("sm-grant-submit");
  var smGrantCancel = $("sm-grant-cancel");
  var smTxChip = $("sm-tx-chip");

  var legalStatusEl = $("settings-legal-status");
  var legalDocsEl = $("settings-legal-docs");
  var kvkkLink = $("settings-kvkk-link");

  var shMeta = $("sh-meta");
  var shStatus = $("sh-status");
  var shAlert = $("sh-alert");
  var shEmpty = $("sh-empty");
  var shList = $("sh-list");
  var shMoreBtn = $("sh-more");

  var delOpenBtn = $("settings-delete-open");
  var delForm = $("settings-delete-confirm");
  var delAlert = $("sd-alert");
  var delPasswordWrap = $("sd-password-wrap");
  var delPassword = $("sd-password");
  var delPasswordErr = $("sd-password-err");
  var delOtpBox = $("sd-otp-box");
  var delOtpLead = $("sd-otp-lead");
  var delOtpSendBtn = $("sd-otp-send");
  var delOtpCodeWrap = $("sd-otp-code-wrap");
  var delOtpCode = $("sd-otp-code");
  var delCheck = $("sd-confirm-check");
  var delSubmitBtn = $("sd-submit");
  var delCancelBtn = $("sd-cancel");

  var lastFocus = null;
  var pwBusy = false;
  var delBusy = false;
  var consentBusy = false;
  var legalLoading = false;
  var historyLoading = false;
  var approvedDocs = [];
  var consentState = null;
  var historyState = { page: 0, total: 0, hasNext: false };
  var deleteOtpState = { required: false, channel: "sms", challengeId: "" };

  function sessionApi() {
    return window.TG_WebSession && typeof window.TG_WebSession.call === "function"
      ? window.TG_WebSession
      : null;
  }

  function isAuthenticated() {
    var api = sessionApi();
    return Boolean(api && typeof api.isAuthenticated === "function" && api.isAuthenticated());
  }

  function setStatus(msg) {
    if (statusEl) statusEl.textContent = msg || "";
  }

  function showAlert(el, msg) {
    if (!el) return;
    el.hidden = !msg;
    el.textContent = msg || "";
  }

  function showSuccess(el, msg) {
    if (!el) return;
    el.hidden = !msg;
    el.textContent = msg || "";
  }

  function setFieldError(input, errEl, msg) {
    if (input) {
      if (msg) input.setAttribute("aria-invalid", "true");
      else input.removeAttribute("aria-invalid");
    }
    if (errEl) {
      errEl.hidden = !msg;
      errEl.textContent = msg || "";
    }
  }

  function bindPasswordToggle(btnId, inputEl, showLabel, hideLabel) {
    var btn = $(btnId);
    if (!btn || !inputEl) return;
    btn.addEventListener("click", function () {
      var show = inputEl.type === "password";
      inputEl.type = show ? "text" : "password";
      btn.setAttribute("aria-pressed", show ? "true" : "false");
      btn.setAttribute("aria-label", show ? hideLabel : showLabel);
    });
  }

  function resetPasswordToggle(btnId, inputEl, showLabel) {
    var btn = $(btnId);
    if (inputEl) inputEl.type = "password";
    if (btn) {
      btn.setAttribute("aria-pressed", "false");
      btn.setAttribute("aria-label", showLabel);
    }
  }

  bindPasswordToggle("sp-current-toggle", pwCurrent, "Mevcut şifreyi göster", "Mevcut şifreyi gizle");
  bindPasswordToggle("sp-new-toggle", pwNew, "Yeni şifreyi göster", "Yeni şifreyi gizle");
  bindPasswordToggle("sp-confirm-toggle", pwConfirm, "Yeni şifre tekrarını göster", "Yeni şifre tekrarını gizle");
  bindPasswordToggle("sd-password-toggle", delPassword, "Şifreyi göster", "Şifreyi gizle");

  function passwordIssues(value) {
    var text = String(value || "");
    var issues = [];
    if (text.length < 10) issues.push("Yeni şifre en az 10 karakter olmalıdır.");
    if (!/[A-ZÇĞİÖŞÜ]/.test(text)) issues.push("Yeni şifre en az 1 büyük harf içermelidir.");
    if (!/[a-zçğıöşü]/.test(text)) issues.push("Yeni şifre en az 1 küçük harf içermelidir.");
    if (!/\d/.test(text)) issues.push("Yeni şifre en az 1 rakam içermelidir.");
    if (!/[^A-Za-z0-9ÇĞİÖŞÜçğıöşü]/.test(text)) issues.push("Yeni şifre en az 1 özel karakter içermelidir.");
    return issues;
  }

  function paintPasswordRules() {
    var value = pwNew ? pwNew.value : "";
    var flags = {
      len: value.length >= 10,
      upper: /[A-ZÇĞİÖŞÜ]/.test(value),
      lower: /[a-zçğıöşü]/.test(value),
      digit: /\d/.test(value),
      special: /[^A-Za-z0-9ÇĞİÖŞÜçğıöşü]/.test(value),
    };
    var items = document.querySelectorAll("#sp-rules li");
    for (var i = 0; i < items.length; i += 1) {
      var key = items[i].getAttribute("data-rule");
      items[i].classList.toggle("is-met", Boolean(flags[key]) && value.length > 0);
    }
  }

  function minutesText(seconds) {
    var n = Number(seconds);
    if (!Number.isFinite(n) || n <= 0) return "";
    if (n < 60) return Math.ceil(n) + " saniye";
    return Math.ceil(n / 60) + " dakika";
  }

  function retrySeconds(result) {
    var details = result && result.details ? result.details : {};
    var sec = Number(details.retryAfterSec || (details.retryAfterMs ? details.retryAfterMs / 1000 : 0) || (result ? result.retryAfterSec : 0));
    return Number.isFinite(sec) && sec > 0 ? Math.ceil(sec) : 0;
  }

  function formatDateTr(iso) {
    if (!iso) return "-";
    var dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return String(iso);
    try {
      return new Intl.DateTimeFormat("tr-TR", {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "Europe/Istanbul",
      }).format(dt);
    } catch (err) {
      return String(iso).slice(0, 16).replace("T", " ");
    }
  }

  function setPwBusy(on) {
    pwBusy = on;
    if (pwSubmitBtn) {
      pwSubmitBtn.disabled = on;
      pwSubmitBtn.classList.toggle("is-loading", on);
      pwSubmitBtn.setAttribute("aria-busy", on ? "true" : "false");
    }
    if (pwCancelBtn) pwCancelBtn.disabled = on;
    if (pwCurrent) pwCurrent.readOnly = on;
    if (pwNew) pwNew.readOnly = on;
    if (pwConfirm) pwConfirm.readOnly = on;
  }

  function setConsentBusy(on, targetBtn) {
    consentBusy = on;
    if (smGrantOpenBtn) smGrantOpenBtn.disabled = on || !hasActiveMarketingDoc();
    if (smGrantSubmit) {
      smGrantSubmit.disabled = on;
      smGrantSubmit.classList.toggle("is-loading", on && targetBtn === smGrantSubmit);
      smGrantSubmit.setAttribute("aria-busy", on && targetBtn === smGrantSubmit ? "true" : "false");
    }
    if (smRevokeBtn) {
      smRevokeBtn.disabled = on;
      smRevokeBtn.classList.toggle("is-loading", on && targetBtn === smRevokeBtn);
      smRevokeBtn.setAttribute("aria-busy", on && targetBtn === smRevokeBtn ? "true" : "false");
    }
    if (smGrantCancel) smGrantCancel.disabled = on;
    if (smGrantCheck) smGrantCheck.disabled = on;
  }

  function setDelBusy(on) {
    delBusy = on;
    if (delSubmitBtn) {
      delSubmitBtn.disabled = on;
      delSubmitBtn.classList.toggle("is-loading", on);
      delSubmitBtn.setAttribute("aria-busy", on ? "true" : "false");
    }
    if (delCancelBtn) delCancelBtn.disabled = on;
    if (delOtpSendBtn) delOtpSendBtn.disabled = on;
    if (delPassword) delPassword.readOnly = on;
    if (delOtpCode) delOtpCode.readOnly = on;
    if (delCheck) delCheck.disabled = on;
  }

  function resetPasswordForm(hide) {
    setPwBusy(false);
    if (pwCurrent) pwCurrent.value = "";
    if (pwNew) pwNew.value = "";
    if (pwConfirm) pwConfirm.value = "";
    resetPasswordToggle("sp-current-toggle", pwCurrent, "Mevcut şifreyi göster");
    resetPasswordToggle("sp-new-toggle", pwNew, "Yeni şifreyi göster");
    resetPasswordToggle("sp-confirm-toggle", pwConfirm, "Yeni şifre tekrarını göster");
    setFieldError(pwCurrent, pwCurrentErr, "");
    setFieldError(pwNew, pwNewErr, "");
    setFieldError(pwConfirm, pwConfirmErr, "");
    showAlert(pwAlert, "");
    paintPasswordRules();
    if (hide && pwForm) {
      pwForm.hidden = true;
      if (pwOpenBtn) pwOpenBtn.setAttribute("aria-expanded", "false");
    }
  }

  function resetGrantPanel(hide) {
    if (smGrantCheck) smGrantCheck.checked = false;
    if (hide && smGrantPanel) {
      smGrantPanel.hidden = true;
      if (smGrantOpenBtn) smGrantOpenBtn.setAttribute("aria-expanded", "false");
    }
  }

  function resetConsentUi() {
    consentState = null;
    consentBusy = false;
    resetGrantPanel(true);
    showAlert(smAlert, "");
    showSuccess(smSuccess, "");
    if (smStatusChip) {
      smStatusChip.className = "profile-chip profile-chip--wait";
      smStatusChip.textContent = "Yükleniyor…";
    }
    if (smChannels) { smChannels.hidden = true; smChannels.textContent = ""; }
    if (smReconsentNote) { smReconsentNote.hidden = true; smReconsentNote.textContent = ""; }
    if (smGrantOpenBtn) { smGrantOpenBtn.hidden = true; smGrantOpenBtn.disabled = true; }
    if (smRevokeBtn) { smRevokeBtn.hidden = true; smRevokeBtn.disabled = false; }
    if (smDocBody) smDocBody.textContent = "";
    if (smDocMeta) smDocMeta.textContent = "";
  }

  function resetHistoryUi() {
    historyState = { page: 0, total: 0, hasNext: false };
    historyLoading = false;
    showAlert(shAlert, "");
    if (shMeta) shMeta.textContent = "";
    if (shStatus) { shStatus.hidden = false; shStatus.textContent = "Hukuki onay geçmişi yükleniyor…"; }
    if (shEmpty) shEmpty.hidden = true;
    if (shList) {
      while (shList.firstChild) shList.removeChild(shList.firstChild);
      shList.hidden = true;
    }
    if (shMoreBtn) { shMoreBtn.hidden = true; shMoreBtn.disabled = false; }
  }

  function resetDeleteForm(hide) {
    setDelBusy(false);
    if (delPassword) delPassword.value = "";
    if (delOtpCode) delOtpCode.value = "";
    if (delCheck) delCheck.checked = false;
    resetPasswordToggle("sd-password-toggle", delPassword, "Şifreyi göster");
    setFieldError(delPassword, delPasswordErr, "");
    showAlert(delAlert, "");
    deleteOtpState = { required: false, channel: "sms", challengeId: "" };
    if (delPasswordWrap) delPasswordWrap.hidden = false;
    if (delOtpBox) delOtpBox.hidden = true;
    if (delOtpCodeWrap) delOtpCodeWrap.hidden = true;
    if (hide && delForm) {
      delForm.hidden = true;
      if (delOpenBtn) delOpenBtn.setAttribute("aria-expanded", "false");
    }
  }

  function wipeSensitiveState() {
    resetPasswordForm(true);
    resetConsentUi();
    resetHistoryUi();
    resetDeleteForm(true);
    setStatus("");
    showAlert(alertEl, "");
    showSuccess(successEl, "");
  }

  function apiErrorMessage(result, context) {
    if (!result) return "İşlem tamamlanamadı. Lütfen tekrar deneyin.";
    if (result.network) return "Bağlantı kurulamadı. Lütfen internet bağlantınızı kontrol edip tekrar deneyin.";
    var code = String(result.code || "");
    if (code === "RATE_LIMIT" || code === "OTP_RATE_LIMIT" || result.status === 429) {
      var waitSec = retrySeconds(result);
      return waitSec
        ? "Çok fazla deneme yapıldı. Lütfen " + minutesText(waitSec) + " sonra tekrar deneyin."
        : "Çok fazla deneme yapıldı. Lütfen bir süre sonra tekrar deneyin.";
    }
    if (code === "OTP_RESEND_WAIT") {
      var resendSec = Number(result.details && result.details.resendAvailableIn);
      return Number.isFinite(resendSec) && resendSec > 0
        ? "Yeni doğrulama kodu istemek için " + Math.ceil(resendSec) + " saniye bekleyin."
        : "Yeni doğrulama kodu istemeden önce kısa bir süre bekleyin.";
    }
    if (code === "SESSION_REVOKED" || code === "TOKEN_REVOKED") {
      return "Oturumunuz sonlandırıldı. Lütfen yeniden giriş yapın.";
    }
    if (code === "CSRF_TOKEN_INVALID" || code === "CSRF_TOKEN_MISSING") {
      return "Güvenlik doğrulaması yenilenemedi. Lütfen tekrar deneyin.";
    }
    if (code === "EXPLICIT_CONSENT_REQUIRED") {
      return "İzin vermek için güncel metni okuyup açık onay kutusunu işaretlemelisiniz.";
    }
    if (code === "LEGAL_DOCUMENT_VERSION_MISMATCH" || code === "LEGAL_DOCUMENT_HASH_MISMATCH") {
      return "Pazarlama izni belgesi güncellendi. Güncel belge yeniden yüklendi; lütfen metni inceleyip yeniden onaylayın.";
    }
    if (code === "LEGAL_DOCUMENT_NOT_APPROVED") {
      return "Onaylı pazarlama izni belgesi şu anda yayınlanmadığı için yeni izin verilemiyor.";
    }
    if (code === "INVALID_CREDENTIALS") {
      return context === "delete"
        ? "Mevcut şifreniz doğrulanamadı. Hesabınız silinmedi."
        : "Mevcut şifreniz hatalı. Lütfen kontrol edip tekrar deneyin.";
    }
    if (code === "PASSWORD_POLICY_VIOLATION" || code === "VALIDATION_ERROR") {
      return result.message || "Girilen bilgiler geçersiz. Lütfen alanları kontrol edin.";
    }
    if (code === "ACCOUNT_DELETE_PASSWORD_REQUIRED") {
      return "Hesap silme işlemi için mevcut şifrenizi girmeniz gerekir.";
    }
    if (code === "OTP_INVALID" || code === "OTP_EXPIRED") {
      return "Doğrulama kodu geçersiz veya süresi dolmuş. Lütfen yeni kod isteyin.";
    }
    if (result.status >= 500) {
      return "Sunucu kaynaklı geçici bir sorun oluştu. İşleminiz gerçekleştirilmedi.";
    }
    return result.message || "İşlem tamamlanamadı. Lütfen tekrar deneyin.";
  }

  function isConsentIysReady(data) {
    if (!data) return false;
    if (data.iysReady === true) return true;
    var s = typeof data.iysSyncStatus === "string" ? data.iysSyncStatus.trim().toUpperCase() : "";
    return s === "READY" || s === "CONFIGURED" || s === "ACTIVE" || s === "SYNCED";
  }

  function hasActiveMarketingDoc() {
    return Boolean(
      isConsentIysReady(consentState) &&
      consentState &&
      consentState.marketing &&
      consentState.marketing.activeDocument &&
      consentState.marketing.activeDocument.version &&
      consentState.marketing.activeDocument.contentHash
    );
  }

  function findApprovedMarketingDocument(activeDoc) {
    if (!activeDoc) return null;
    for (var i = 0; i < approvedDocs.length; i += 1) {
      var doc = approvedDocs[i];
      if (
        doc &&
        doc.documentType === "MARKETING_CONSENT" &&
        doc.approvalStatus === "APPROVED" &&
        doc.version === activeDoc.version &&
        doc.contentHash === activeDoc.contentHash
      ) {
        return doc;
      }
    }
    return null;
  }

  function renderConsentState(data) {
    consentState = data;
    var m = data && data.marketing ? data.marketing : null;
    if (!m) return;

    var statusCode = String(m.status || "NOT_RECORDED");
    var label = STATUS_LABEL[statusCode] || "Durum bilinmiyor";
    if (smStatusChip) {
      smStatusChip.textContent = label;
      if (statusCode === "GRANTED" && m.effective) {
        smStatusChip.className = "profile-chip profile-chip--ok";
      } else if (statusCode === "GRANTED_PREVIOUS_VERSION" || (m.granted && !m.effective)) {
        smStatusChip.className = "profile-chip profile-chip--wait";
      } else {
        smStatusChip.className = "profile-chip profile-chip--muted";
      }
    }

    var channels = m.channels || { sms: false, email: false };
    var scopeText = "";
    if (m.effective && channels.sms && channels.email) {
      scopeText = "Birleşik izin kapsamı (SMS ve E-posta): Pazarlama gönderimi aktif.";
    } else if (m.granted && !m.effective) {
      scopeText = "Kayıtlı pazarlama izni bulunsa da gönderim kanalları şu anda etkin değil (SMS: " +
        (channels.sms ? "Açık" : "Kapalı") + ", E-posta: " + (channels.email ? "Açık" : "Kapalı") + ").";
    } else {
      scopeText = "Birleşik izin kapsamı (SMS ve E-posta): Pazarlama gönderimi kapalı.";
    }
    if (m.latestDocumentVersion && m.latestActedAt) {
      scopeText += " Son işlem: v" + String(m.latestDocumentVersion) + " · " + formatDateTr(m.latestActedAt) + ".";
    }
    if (smChannels) {
      smChannels.textContent = scopeText;
      smChannels.hidden = false;
    }

    var iysReady = isConsentIysReady(data);
    var iysStatusLabel = data && data.iysSyncStatus ? String(data.iysSyncStatus) : "NOT_CONFIGURED";
    if (smReconsentNote) {
      if (!iysReady) {
        smReconsentNote.textContent = "İleti Yönetim Sistemi (İYS) hazır olmadığı için (" + iysStatusLabel +
          ") yeni ticari elektronik ileti izni aktif edilemez; mevcut izninizi dilediğiniz zaman geri çekebilirsiniz.";
        smReconsentNote.hidden = false;
      } else if (m.reconsentRequired) {
        smReconsentNote.textContent = "Önceki belge sürümü (v" + String(m.latestDocumentVersion || "-") +
          ") onaylanmıştır. Güncel belgeyi inceleyip yeniden onaylamanız gerekir; önceki onay güncel belge onayı sayılmaz.";
        smReconsentNote.hidden = false;
      } else if (!m.activeDocument) {
        smReconsentNote.textContent = "Onaylı güncel pazarlama izni belgesi yayınlanmadığı için şu anda yeni izin verilemez; mevcut izninizi dilediğiniz zaman geri çekebilirsiniz.";
        smReconsentNote.hidden = false;
      } else {
        smReconsentNote.textContent = "";
        smReconsentNote.hidden = true;
      }
    }

    if (smTxChip) {
      smTxChip.textContent = data.transactionalNotificationsAlwaysActive === false
        ? "Sistem Tarafından Yönetilir"
        : "Her Zaman Aktif";
    }

    var canGrant = Boolean(iysReady && m.activeDocument && m.activeDocument.version && m.activeDocument.contentHash);
    var showGrant = canGrant && (statusCode !== "GRANTED" || !m.effective || Boolean(m.reconsentRequired));
    if (smGrantOpenBtn) {
      smGrantOpenBtn.hidden = !showGrant;
      smGrantOpenBtn.disabled = consentBusy || !canGrant;
    }
    if (!iysReady) resetGrantPanel(true);
    if (smGrantOpenText) {
      smGrantOpenText.textContent = m.reconsentRequired ? "Güncel Belgeyi İncele ve Onayla" : "İzin Ver";
    }
    if (smRevokeBtn) {
      smRevokeBtn.hidden = statusCode === "REVOKED" && !m.effective && !m.granted;
      smRevokeBtn.disabled = consentBusy;
    }
  }

  async function loadConsents() {
    if (!isAuthenticated()) return;
    var api = sessionApi();
    if (!api) return;
    showAlert(smAlert, "");
    var result = await api.call("GET", PATH.legalConsents);
    if (result && result.authLost) {
      closeDialog(false);
      return;
    }
    if (result && result.ok && result.data && result.data.marketing) {
      renderConsentState(result.data);
      return;
    }
    if (smStatusChip) {
      smStatusChip.className = "profile-chip profile-chip--wait";
      smStatusChip.textContent = "Durum alınamadı";
    }
    if (smRevokeBtn) {
      smRevokeBtn.hidden = false;
      smRevokeBtn.disabled = false;
    }
    showAlert(smAlert, apiErrorMessage(result, "consent"));
  }

  function renderLegalDocuments(docs) {
    if (!legalDocsEl || !legalStatusEl) return;
    while (legalDocsEl.firstChild) legalDocsEl.removeChild(legalDocsEl.firstChild);

    approvedDocs = [];
    for (var i = 0; i < docs.length; i += 1) {
      var doc = docs[i];
      if (!doc || doc.approvalStatus !== "APPROVED" || !doc.contentHash) continue;
      approvedDocs.push(doc);
    }

    if (!approvedDocs.length) {
      legalStatusEl.textContent = "Şu anda görüntülenebilir onaylı hukuki belge bulunamadı.";
      legalDocsEl.hidden = true;
      return;
    }

    legalStatusEl.textContent = "Yalnızca onaylı (APPROVED) hukuki belge sürümleri gösterilmektedir.";
    legalDocsEl.hidden = false;

    for (var j = 0; j < approvedDocs.length; j += 1) {
      var item = approvedDocs[j];

      var details = document.createElement("details");
      details.className = "settings-doc-item";
      details.setAttribute("data-doc-type", String(item.documentType || ""));

      var summary = document.createElement("summary");
      var titleSpan = document.createElement("span");
      titleSpan.textContent = String(item.title || item.documentType || "Hukuki Belge");
      var badge = document.createElement("span");
      badge.className = "settings-doc-item__badge";
      badge.textContent = "v" + String(item.version || "-") + " · Onaylı";
      summary.appendChild(titleSpan);
      summary.appendChild(badge);
      details.appendChild(summary);

      var meta = document.createElement("p");
      meta.className = "settings-doc-item__meta";
      var issuer = item.issuerEntity ? "Yayımlayan: " + String(item.issuerEntity) : "";
      var published = item.publishedAt ? " · Yürürlük: " + String(item.publishedAt).slice(0, 10) : "";
      meta.textContent = (issuer + published) || "Onaylı yürürlükteki belge";
      details.appendChild(meta);

      var body = document.createElement("pre");
      body.className = "settings-doc-item__body";
      body.textContent = String(item.contentText || "");
      details.appendChild(body);

      legalDocsEl.appendChild(details);
    }
  }

  async function loadLegalDocuments(force) {
    if (legalLoading) return;
    if (!force && approvedDocs.length) return;
    legalLoading = true;
    if (legalStatusEl) legalStatusEl.textContent = "Onaylı hukuki belgeler yükleniyor…";
    try {
      var response = await window.fetch(PATH.legalDocuments, {
        method: "GET",
        credentials: "same-origin",
        headers: { Accept: "application/json" },
      });
      var payload = await response.json().catch(function () { return null; });
      if (response.ok && payload && payload.success && payload.data && Array.isArray(payload.data.documents)) {
        renderLegalDocuments(payload.data.documents);
      } else if (legalStatusEl) {
        approvedDocs = [];
        legalStatusEl.textContent = "Onaylı hukuki belgeler şu anda yüklenemedi.";
      }
    } catch (err) {
      approvedDocs = [];
      if (legalStatusEl) legalStatusEl.textContent = "Onaylı hukuki belgeler şu anda yüklenemedi.";
    } finally {
      legalLoading = false;
    }
  }

  function populateGrantDocument() {
    var activeDoc = consentState && consentState.marketing ? consentState.marketing.activeDocument : null;
    if (!activeDoc) return false;
    var fullDoc = findApprovedMarketingDocument(activeDoc);
    if (!fullDoc) return false;
    if (smDocTitle) smDocTitle.textContent = String(fullDoc.title || activeDoc.title || "Ticari Elektronik İleti İzni");
    if (smDocMeta) {
      var issuer = fullDoc.issuerEntity ? " · " + String(fullDoc.issuerEntity) : "";
      smDocMeta.textContent = "Belge sürümü: v" + String(fullDoc.version) + " · Onaylı" + issuer;
    }
    if (smDocBody) smDocBody.textContent = String(fullDoc.contentText || "");
    return true;
  }

  function appendHistoryItems(items) {
    if (!shList) return;
    for (var i = 0; i < items.length; i += 1) {
      var item = items[i];
      if (!item) continue;
      var li = document.createElement("li");
      li.className = "settings-history-item";
      li.setAttribute("data-doc-type", String(item.documentType || ""));
      li.setAttribute("data-action-type", String(item.actionType || ""));

      var top = document.createElement("div");
      top.className = "settings-history-item__top";

      var title = document.createElement("span");
      title.className = "settings-history-item__title";
      title.textContent = String(item.documentTitle || DOC_TYPE_LABEL[item.documentType] || item.documentType || "Hukuki Belge");

      var actionChip = document.createElement("span");
      var actionCode = String(item.actionType || "");
      var actionText = ACTION_LABEL[actionCode] || String(item.actionLabel || actionCode || "-");
      actionChip.className = actionCode === "GRANTED" || actionCode === "ACCEPTED"
        ? "profile-chip profile-chip--ok"
        : (actionCode === "ACKNOWLEDGED" ? "profile-chip profile-chip--muted" : "profile-chip profile-chip--wait");
      actionChip.textContent = actionText;

      top.appendChild(title);
      top.appendChild(actionChip);
      li.appendChild(top);

      var docTypeName = DOC_TYPE_LABEL[item.documentType] || String(item.documentType || "-");
      var chKey = String(item.sourceChannel || "").toLowerCase();
      var chLabel = CHANNEL_LABEL[chKey] || (item.sourceChannel ? String(item.sourceChannel) : "-");

      var meta = document.createElement("p");
      meta.className = "settings-history-item__meta";
      meta.textContent = "Tür: " + docTypeName +
        " · Sürüm: v" + String(item.documentVersion || "-") +
        " · Tarih: " + formatDateTr(item.actedAt) +
        " · Kaynak: " + chLabel;
      li.appendChild(meta);

      var ref = item.documentReference || null;
      if (ref && ref.availableInActiveDocuments === false) {
        var arch = document.createElement("p");
        arch.className = "settings-history-item__archive";
        arch.textContent = "Arşivlenmiş veya önceki sürüm kaydı — bu sürüm güncel aktif belgeler arasında yer almıyor.";
        li.appendChild(arch);
      }

      shList.appendChild(li);
    }
  }

  async function loadConsentHistory(page) {
    if (historyLoading || !isAuthenticated()) return;
    var api = sessionApi();
    if (!api) return;
    var targetPage = page && page > 1 ? page : 1;
    historyLoading = true;
    showAlert(shAlert, "");
    if (targetPage === 1 && shStatus) {
      shStatus.hidden = false;
      shStatus.textContent = "Hukuki onay geçmişi yükleniyor…";
    }
    if (shMoreBtn) shMoreBtn.disabled = true;

    try {
      var res = await api.call("GET", PATH.consentHistory + "?page=" + targetPage + "&limit=20");
      if (res && res.authLost) {
        closeDialog(false);
        return;
      }
      if (!res || !res.ok || !res.data || !Array.isArray(res.data.items)) {
        if (shStatus) shStatus.hidden = true;
        showAlert(shAlert, apiErrorMessage(res, "history"));
        return;
      }

      var items = res.data.items;
      var pag = res.data.pagination || { page: targetPage, limit: 20, total: items.length, totalPages: 1, hasNext: false, hasPrev: false };
      historyState = { page: Number(pag.page) || targetPage, total: Number(pag.total) || 0, hasNext: Boolean(pag.hasNext) };

      if (targetPage === 1 && shList) {
        while (shList.firstChild) shList.removeChild(shList.firstChild);
      }
      if (shStatus) shStatus.hidden = true;

      if (!items.length && targetPage === 1) {
        if (shEmpty) shEmpty.hidden = false;
        if (shList) shList.hidden = true;
        if (shMeta) shMeta.textContent = "";
        if (shMoreBtn) shMoreBtn.hidden = true;
        return;
      }

      if (shEmpty) shEmpty.hidden = true;
      if (shList) shList.hidden = false;
      appendHistoryItems(items);

      if (shMeta) {
        var shownCount = shList ? shList.children.length : items.length;
        shMeta.textContent = shownCount + " / " + historyState.total + " kayıt";
      }
      if (shMoreBtn) {
        shMoreBtn.hidden = !historyState.hasNext;
        shMoreBtn.disabled = false;
      }
    } finally {
      historyLoading = false;
      if (shMoreBtn && !shMoreBtn.hidden) shMoreBtn.disabled = false;
    }
  }

  function focusables() {
    return Array.prototype.slice.call(
      dialog.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), summary, [tabindex]:not([tabindex="-1"])')
    ).filter(function (el) {
      return !el.hidden && el.offsetParent !== null;
    });
  }

  function openDialog() {
    if (!isAuthenticated()) return;
    lastFocus = document.activeElement;
    wipeSensitiveState();
    shell.hidden = false;
    document.body.classList.add("tg-modal-open");
    loadLegalDocuments(false);
    loadConsents();
    loadConsentHistory(1);
    window.setTimeout(function () {
      if (!shell.hidden && closeBtn) closeBtn.focus();
    }, 0);
  }

  function closeDialog(restoreFocus) {
    if (shell.hidden) return;
    wipeSensitiveState();
    shell.hidden = true;
    var otherOpen = document.querySelector(".reg-shell:not([hidden])");
    if (!otherOpen) document.body.classList.remove("tg-modal-open");
    if (restoreFocus !== false) {
      var target = lastFocus && typeof lastFocus.focus === "function" && lastFocus.offsetParent !== null
        ? lastFocus
        : ($("account-btn") && !$("account").hidden ? $("account-btn") : $("login-open"));
      if (target && typeof target.focus === "function") target.focus();
    }
    lastFocus = null;
  }

  if (closeBtn) closeBtn.addEventListener("click", function () { closeDialog(true); });
  var backdrop = shell.querySelector("[data-settings-close]");
  if (backdrop) backdrop.addEventListener("click", function () { closeDialog(true); });

  if (kvkkLink) {
    kvkkLink.addEventListener("click", function () {
      closeDialog(false);
    });
  }

  document.addEventListener("keydown", function (event) {
    if (shell.hidden) return;
    if (event.key === "Escape") {
      event.preventDefault();
      closeDialog(true);
      return;
    }
    if (event.key === "Tab") {
      var list = focusables();
      if (!list.length) return;
      var first = list[0];
      var last = list[list.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  });

  if (smGrantOpenBtn && smGrantPanel) {
    smGrantOpenBtn.addEventListener("click", async function () {
      if (consentBusy || !isAuthenticated()) return;
      showAlert(smAlert, "");
      showSuccess(smSuccess, "");
      var opening = smGrantPanel.hidden;
      if (!opening) {
        resetGrantPanel(true);
        return;
      }
      await loadLegalDocuments(true);
      if (!populateGrantDocument()) {
        showAlert(smAlert, "Onaylı güncel pazarlama izni belgesi doğrulanamadı. Lütfen daha sonra tekrar deneyin.");
        return;
      }
      if (smGrantCheck) smGrantCheck.checked = false;
      smGrantPanel.hidden = false;
      smGrantOpenBtn.setAttribute("aria-expanded", "true");
      if (smGrantCheck) smGrantCheck.focus();
    });
  }

  if (smGrantCancel) {
    smGrantCancel.addEventListener("click", function () {
      resetGrantPanel(true);
      showAlert(smAlert, "");
      if (smGrantOpenBtn && !smGrantOpenBtn.hidden) smGrantOpenBtn.focus();
    });
  }

  if (smGrantPanel) {
    smGrantPanel.addEventListener("submit", async function (event) {
      event.preventDefault();
      if (consentBusy || !isAuthenticated()) return;
      showAlert(smAlert, "");
      showSuccess(smSuccess, "");

      if (!smGrantCheck || !smGrantCheck.checked) {
        showAlert(smAlert, "İzin vermek için güncel metni okuyup açık onay kutusunu işaretlemelisiniz.");
        if (smGrantCheck) smGrantCheck.focus();
        return;
      }

      if (!isConsentIysReady(consentState)) {
        showAlert(smAlert, "İleti Yönetim Sistemi (İYS) hazır olmadığı için ticari elektronik ileti izni aktif edilemez.");
        resetGrantPanel(true);
        return;
      }

      var activeDoc = consentState && consentState.marketing ? consentState.marketing.activeDocument : null;
      var matchedDoc = findApprovedMarketingDocument(activeDoc);
      if (!activeDoc || !matchedDoc) {
        showAlert(smAlert, "Onaylı pazarlama izni belgesi doğrulanamadı. Güncel belge yeniden yükleniyor.");
        resetGrantPanel(false);
        await loadConsents();
        await loadLegalDocuments(true);
        populateGrantDocument();
        return;
      }

      var api = sessionApi();
      if (!api) return;

      setConsentBusy(true, smGrantSubmit);
      setStatus("Pazarlama izni kaydediliyor…");
      try {
        var result = await api.call("POST", PATH.marketingConsent, {
          action: "GRANT",
          explicitConsent: true,
          documentVersion: activeDoc.version,
          contentHash: activeDoc.contentHash,
          locale: "tr",
        });

        if (result && result.authLost) {
          closeDialog(false);
          return;
        }

        if (result && result.ok && result.data && result.data.marketing) {
          resetGrantPanel(true);
          await loadConsents();
          await loadConsentHistory(1);
          showSuccess(smSuccess, "Ticari elektronik ileti izniniz kaydedildi.");
          return;
        }

        if (result && (result.code === "LEGAL_DOCUMENT_VERSION_MISMATCH" || result.code === "LEGAL_DOCUMENT_HASH_MISMATCH")) {
          if (smGrantCheck) smGrantCheck.checked = false;
          await loadConsents();
          await loadLegalDocuments(true);
          populateGrantDocument();
          showAlert(smAlert, apiErrorMessage(result, "consent"));
          return;
        }

        showAlert(smAlert, apiErrorMessage(result, "consent"));
      } finally {
        setConsentBusy(false, null);
        setStatus("");
      }
    });
  }

  if (smRevokeBtn) {
    smRevokeBtn.addEventListener("click", async function () {
      if (consentBusy || !isAuthenticated()) return;
      var api = sessionApi();
      if (!api) return;
      showAlert(smAlert, "");
      showSuccess(smSuccess, "");

      setConsentBusy(true, smRevokeBtn);
      setStatus("Pazarlama izni geri çekiliyor…");
      try {
        var result = await api.call("POST", PATH.marketingConsent, {
          action: "REVOKE",
          locale: "tr",
        });

        if (result && result.authLost) {
          closeDialog(false);
          return;
        }

        if (result && result.ok && result.data && result.data.marketing) {
          resetGrantPanel(true);
          await loadConsents();
          await loadConsentHistory(1);
          showSuccess(smSuccess, "Ticari elektronik ileti izniniz geri çekildi.");
          return;
        }

        showAlert(smAlert, apiErrorMessage(result, "consent"));
      } finally {
        setConsentBusy(false, null);
        setStatus("");
      }
    });
  }

  if (shMoreBtn) {
    shMoreBtn.addEventListener("click", function () {
      if (historyLoading || !historyState.hasNext) return;
      loadConsentHistory(historyState.page + 1);
    });
  }

  if (pwOpenBtn && pwForm) {
    pwOpenBtn.addEventListener("click", function () {
      var opening = pwForm.hidden;
      resetPasswordForm(!opening);
      if (opening) {
        pwForm.hidden = false;
        pwOpenBtn.setAttribute("aria-expanded", "true");
        if (pwCurrent) pwCurrent.focus();
      }
    });
  }

  if (pwCancelBtn) {
    pwCancelBtn.addEventListener("click", function () {
      resetPasswordForm(true);
      if (pwOpenBtn) pwOpenBtn.focus();
    });
  }

  if (pwNew) {
    pwNew.addEventListener("input", function () {
      paintPasswordRules();
      setFieldError(pwNew, pwNewErr, "");
    });
  }
  if (pwCurrent) {
    pwCurrent.addEventListener("input", function () {
      setFieldError(pwCurrent, pwCurrentErr, "");
    });
  }
  if (pwConfirm) {
    pwConfirm.addEventListener("input", function () {
      setFieldError(pwConfirm, pwConfirmErr, "");
    });
  }

  if (pwForm) {
    pwForm.addEventListener("submit", async function (event) {
      event.preventDefault();
      if (pwBusy || !isAuthenticated()) return;

      showAlert(pwAlert, "");
      showAlert(alertEl, "");
      showSuccess(successEl, "");
      setFieldError(pwCurrent, pwCurrentErr, "");
      setFieldError(pwNew, pwNewErr, "");
      setFieldError(pwConfirm, pwConfirmErr, "");

      var currentVal = pwCurrent ? pwCurrent.value : "";
      var newVal = pwNew ? pwNew.value : "";
      var confirmVal = pwConfirm ? pwConfirm.value : "";

      if (!currentVal) {
        setFieldError(pwCurrent, pwCurrentErr, "Mevcut şifrenizi girin.");
        if (pwCurrent) pwCurrent.focus();
        return;
      }

      var issues = passwordIssues(newVal);
      if (issues.length) {
        setFieldError(pwNew, pwNewErr, issues[0]);
        if (pwNew) pwNew.focus();
        return;
      }

      if (newVal !== confirmVal) {
        setFieldError(pwConfirm, pwConfirmErr, "Yeni şifre ve yeni şifre tekrarı eşleşmiyor.");
        if (pwConfirm) pwConfirm.focus();
        return;
      }

      var api = sessionApi();
      if (!api) return;

      setPwBusy(true);
      setStatus("Şifreniz güncelleniyor…");
      try {
        var result = await api.call("POST", PATH.changePassword, {
          currentPassword: currentVal,
          newPassword: newVal,
        });
        currentVal = "";
        newVal = "";
        confirmVal = "";

        if (result && result.authLost) {
          closeDialog(false);
          return;
        }
        if (result && result.ok && result.data && result.data.changed === true) {
          var successMsg = "Şifreniz başarıyla değiştirildi. Lütfen yeni şifrenizle giriş yapın.";
          closeDialog(false);
          if (typeof api.clearSession === "function") {
            api.clearSession("password_changed", { openLogin: true, notice: successMsg });
          }
          return;
        }
        showAlert(pwAlert, apiErrorMessage(result, "password"));
      } finally {
        setPwBusy(false);
        setStatus("");
      }
    });
  }

  if (delOpenBtn && delForm) {
    delOpenBtn.addEventListener("click", function () {
      var opening = delForm.hidden;
      resetDeleteForm(!opening);
      if (opening) {
        delForm.hidden = false;
        delOpenBtn.setAttribute("aria-expanded", "true");
        if (delPassword) delPassword.focus();
      }
    });
  }

  if (delCancelBtn) {
    delCancelBtn.addEventListener("click", function () {
      resetDeleteForm(true);
      if (delOpenBtn) delOpenBtn.focus();
    });
  }

  if (delPassword) {
    delPassword.addEventListener("input", function () {
      setFieldError(delPassword, delPasswordErr, "");
    });
  }

  if (delOtpSendBtn) {
    delOtpSendBtn.addEventListener("click", async function () {
      if (delBusy || !isAuthenticated()) return;
      var api = sessionApi();
      if (!api) return;
      showAlert(delAlert, "");
      setDelBusy(true);
      setStatus("Doğrulama kodu gönderiliyor…");
      try {
        var res = await api.call("DELETE", PATH.deleteAccount, {
          otpReauth: { action: "issue", channel: deleteOtpState.channel },
        });
        if (res && res.authLost) {
          closeDialog(false);
          return;
        }
        if (res && res.ok && res.data && res.data.challengeId) {
          deleteOtpState.challengeId = String(res.data.challengeId);
          if (delOtpCodeWrap) delOtpCodeWrap.hidden = false;
          if (delOtpLead) delOtpLead.textContent = "6 haneli doğrulama kodu gönderildi. Kodu girerek onaylayın.";
          if (delOtpCode) delOtpCode.focus();
          return;
        }
        showAlert(delAlert, apiErrorMessage(res, "delete"));
      } finally {
        setDelBusy(false);
        setStatus("");
      }
    });
  }

  if (delForm) {
    delForm.addEventListener("submit", async function (event) {
      event.preventDefault();
      if (delBusy || !isAuthenticated()) return;

      showAlert(delAlert, "");
      showAlert(alertEl, "");
      setFieldError(delPassword, delPasswordErr, "");

      if (!delCheck || !delCheck.checked) {
        showAlert(delAlert, "Devam etmek için hesap silme onay kutusunu işaretlemelisiniz.");
        if (delCheck) delCheck.focus();
        return;
      }

      var api = sessionApi();
      if (!api) return;

      var payload = null;
      if (deleteOtpState.required) {
        var otpCode = delOtpCode ? String(delOtpCode.value || "").trim() : "";
        if (!deleteOtpState.challengeId || !/^\d{6}$/.test(otpCode)) {
          showAlert(delAlert, "Önce doğrulama kodu isteyin ve 6 haneli kodu girin.");
          if (delOtpCode && !delOtpCodeWrap.hidden) delOtpCode.focus();
          return;
        }
        payload = {
          otpReauth: {
            action: "confirm",
            channel: deleteOtpState.channel,
            challengeId: deleteOtpState.challengeId,
            code: otpCode,
          },
        };
      } else {
        var pwd = delPassword ? delPassword.value : "";
        if (!pwd) {
          setFieldError(delPassword, delPasswordErr, "Hesabınızı silmek için mevcut şifrenizi girin.");
          if (delPassword) delPassword.focus();
          return;
        }
        payload = { password: pwd };
        pwd = "";
      }

      setDelBusy(true);
      setStatus("Hesap silme işlemi doğrulanıyor…");
      try {
        var result = await api.call("DELETE", PATH.deleteAccount, payload);
        payload = null;

        if (result && result.authLost) {
          closeDialog(false);
          return;
        }

        if (result && result.ok && result.data && result.data.deleted === true) {
          var deletedMsg = "Hesabınız kapatıldı, kişisel verileriniz anonimleştirildi ve tüm oturumlarınız sonlandırıldı. Yasal saklama kapsamındaki kayıtlar mevzuat gereği korunur.";
          closeDialog(false);
          if (typeof api.clearSession === "function") {
            api.clearSession("account_deleted", { notice: deletedMsg });
          }
          return;
        }

        if (result && result.code === "REAUTHENTICATION_REQUIRED") {
          var user = typeof api.user === "function" ? api.user() : null;
          deleteOtpState.required = true;
          deleteOtpState.channel = user && user.phoneVerified ? "sms" : "email";
          deleteOtpState.challengeId = "";
          if (delPasswordWrap) delPasswordWrap.hidden = true;
          if (delOtpBox) delOtpBox.hidden = false;
          showAlert(delAlert, "Bu hesap şifresiz oluşturulduğu için hesap silme işlemi tek kullanımlık doğrulama kodu gerektirir.");
          return;
        }

        showAlert(delAlert, apiErrorMessage(result, "delete"));
      } finally {
        setDelBusy(false);
        setStatus("");
      }
    });
  }

  document.addEventListener("tg:settings-open", function () {
    openDialog();
  });

  document.addEventListener("tg:web-auth-state", function (event) {
    var authed = Boolean(event && event.detail && event.detail.authenticated);
    if (!authed && !shell.hidden) {
      closeDialog(false);
    } else if (!authed) {
      wipeSensitiveState();
    }
  });
})();
