/**
 * TicketGo web — Profilim
 *
 * Yalnızca giriş yapmış müşterinin kendi bilgilerini gösterir/düzenler. Müşteri kimliği hiçbir istekte
 * gönderilmez; sahiplik sunucudaki HttpOnly oturum çerezinden belirlenir.
 *
 * Oturum, CSRF ve yenileme altyapısı web-auth.js içindedir (window.TG_WebSession); burada ikinci bir
 * oturum sistemi YOKTUR. Profil verisi yalnızca bellekte tutulur: tarayıcı depolaması, çerez,
 * URL veya konsol kullanılmaz. Modül kapanınca ve oturum bittiğinde/değiştiğinde bellek ve DOM temizlenir.
 *
 * API sözleşmesi (backend kaynak kodundan doğrulandı; web-profile.routes.ts / web-profile.service.ts):
 *   GET   /api/v1/web/profile                       → WebProfileDto (salt okunur username dahil; pasaport/kimlik/onay alanı yok)
 *   PATCH /api/v1/web/profile                       → firstName, lastName, gender, birthDate (null = temizle), address, city, postalCode
 *                                                     (.strict(): kullanıcı adı, onay, rol, durum gibi alanlar reddedilir;
 *                                                      smsConsent/emailConsent Hesap Ayarları'nda yönetilecek, burada GÖNDERİLMEZ)
 *   POST  /api/v1/web/profile/email/change-start    → { newEmail, currentPassword } → { challengeId, expiresIn: 180, resendAvailableIn: 60 }
 *                                                     (çakışan adreste sessiz sahte (decoy) yanıt: ayrım yapılmaz)
 *   POST  /api/v1/web/profile/email/change-confirm  → { newEmail, challengeId, code }
 *   POST  /api/v1/web/profile/phone/change-start    → { newPhone, currentPassword? } → { challengeId, expiresIn: 180, resendAvailableIn: 60, maskedDestination }
 *                                                     (çakışan numarada sessiz sahte (decoy) yanıt: ayrım yapılmaz)
 *   POST  /api/v1/web/profile/phone/change-confirm  → { newPhone, challengeId, code }
 *   POST  /api/v1/web/auth/email/send | /email/verify → mevcut (doğrulanmamış) e-postayı doğrulama
 * Bekleyen telefon doğrulaması mevcut telefon doğrulama penceresini (web-auth.js) yeniden kullanır.
 */
(function () {
  "use strict";

  var PATH = {
    profile: "/api/v1/web/profile",
    session: "/api/v1/web/auth/session",
    emailSend: "/api/v1/web/auth/email/send",
    emailVerify: "/api/v1/web/auth/email/verify",
    emailStart: "/api/v1/web/profile/email/change-start",
    emailConfirm: "/api/v1/web/profile/email/change-confirm",
    phoneStart: "/api/v1/web/profile/phone/change-start",
    phoneConfirm: "/api/v1/web/profile/phone/change-confirm",
  };

  function $(id) { return document.getElementById(id); }

  var shell = $("profile-shell");
  var dialog = $("profile-dialog");
  if (!shell || !dialog) return;

  var el = {
    close: $("profile-close"),
    avatarIco: $("profile-avatar-ico"),
    avatarTxt: $("profile-avatar-txt"),
    name: $("profile-name"),
    username: $("profile-username"),
    status: $("profile-status"),
    alert: $("profile-alert"),
    success: $("profile-success"),
    loadfail: $("profile-loadfail"),
    loadfailText: $("profile-loadfail-text"),
    retry: $("profile-retry"),
    content: $("profile-content"),
    edit: $("profile-edit"),
    view: $("profile-view"),
    form: $("profile-form"),
    save: $("profile-save"),
    cancel: $("profile-cancel"),
    first: $("pf-first"),
    last: $("pf-last"),
    userField: $("pf-user"),
    gender: $("pf-gender"),
    birth: $("pf-birth"),
    birthClear: $("pf-birth-clear"),
    city: $("pf-city"),
    address: $("pf-address"),
    postal: $("pf-postal"),
    emailValue: $("pc-email"),
    emailChip: $("pc-email-chip"),
    emailVerifyBtn: $("pc-email-verify"),
    emailChangeBtn: $("pc-email-change"),
    phoneValue: $("pc-phone"),
    phoneChip: $("pc-phone-chip"),
    phoneVerifyBtn: $("pc-phone-verify"),
    phoneChangeBtn: $("pc-phone-change"),
    flow: $("profile-flow"),
    flowTitle: $("pf-flow-title"),
    flowLead: $("pf-flow-lead"),
    flowStatus: $("pf-flow-status"),
    flowAlert: $("pf-flow-alert"),
    flowForm: $("pf-flow-form"),
    flowValueWrap: $("pf-flow-value-wrap"),
    flowValueLabel: $("pf-flow-value-label"),
    flowValue: $("pf-flow-value"),
    flowPwWrap: $("pf-flow-pw-wrap"),
    flowPw: $("pf-flow-pw"),
    flowPwToggle: $("pf-flow-pw-toggle"),
    flowSend: $("pf-flow-send"),
    flowCancel: $("pf-flow-cancel"),
    flowOtp: $("pf-flow-otp"),
    flowDest: $("pf-flow-dest"),
    flowTimer: $("pf-flow-timer"),
    flowCode: $("pf-flow-code"),
    flowWait: $("pf-flow-wait"),
    flowVerify: $("pf-flow-verify"),
    flowResend: $("pf-flow-resend"),
    flowOtpCancel: $("pf-flow-otp-cancel"),
  };

  // Yalnızca sunucu yanıtında süre yoksa kullanılan yedek değerler (güncel sözleşme: 180 sn geçerlilik, 60 sn bekleme).
  var OTP_EXPIRY_DEFAULT = 180;
  var OTP_RESEND_DEFAULT = 60;
  var FIELDS = ["first", "last", "birth", "city", "address", "postal"];
  var GENDER_LABEL = { unspecified: "Belirtilmedi", female: "Kadın", male: "Erkek" };
  var MONTHS = ["Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran", "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık"];

  var S = {
    open: false,
    gen: 0,
    userId: "",
    profile: null,
    editing: false,
    busy: false,
    flow: null,
    lastFocus: null,
    notice: 0,
  };

  function session() { return window.TG_WebSession || null; }

  /* ------------------------------------------------------------------ */
  /* Yardımcılar                                                        */
  /* ------------------------------------------------------------------ */

  function str(v) { return typeof v === "string" ? v.trim() : ""; }

  function validPhone(raw) {
    var digits = String(raw || "").replace(/\D/g, "");
    return /^05\d{9}$/.test(digits) || /^5\d{9}$/.test(digits) || /^905\d{9}$/.test(digits);
  }

  function validEmail(raw) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(raw || "")) && String(raw).length <= 320;
  }

  function formatPhone(raw) {
    var digits = String(raw || "").replace(/\D/g, "");
    if (digits.length === 12 && digits.indexOf("90") === 0) digits = "0" + digits.slice(2);
    if (digits.length === 10 && digits.charAt(0) === "5") digits = "0" + digits;
    if (digits.length === 11 && digits.charAt(0) === "0") {
      return digits.slice(0, 4) + " " + digits.slice(4, 7) + " " + digits.slice(7, 9) + " " + digits.slice(9);
    }
    return String(raw || "");
  }

  function formatBirth(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || "");
    if (!m) return "";
    var month = MONTHS[Number(m[2]) - 1];
    return month ? Number(m[3]) + " " + month + " " + m[1] : "";
  }

  // Gün sınırı sunucu sözleşmesiyle aynıdır: Europe/Istanbul takvim günü (YYYY-MM-DD).
  function todayIso() {
    try {
      var parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Istanbul", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
      if (/^\d{4}-\d{2}-\d{2}$/.test(parts)) return parts;
    } catch (e) { /* yedek hesap aşağıda */ }
    var d = new Date(Date.now() + 3 * 3600 * 1000);
    return d.toISOString().slice(0, 10);
  }

  function validIsoDate(v) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v || "");
    if (!m) return false;
    var y = Number(m[1]);
    var mo = Number(m[2]);
    var d = Number(m[3]);
    var date = new Date(Date.UTC(y, mo - 1, d));
    return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
  }

  function startCountdown(seconds, onTick, onDone) {
    if (!Number.isFinite(seconds) || seconds <= 0) {
      onDone();
      return 0;
    }
    // Arka plan sekmeleri zamanlayıcıları kısar; kalan süre gerçek saatten hesaplanır.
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

  /* ------------------------------------------------------------------ */
  /* Mesajlar                                                           */
  /* ------------------------------------------------------------------ */

  function resendSeconds(result) {
    var n = Number(result && result.details ? result.details.resendAvailableIn : NaN);
    return Number.isFinite(n) && n > 0 ? Math.ceil(n) : 0;
  }

  function retrySeconds(result) {
    var d = result && result.details ? result.details : {};
    var n = Number(d.retryAfterSec || (d.retryAfterMs ? d.retryAfterMs / 1000 : 0) || (result ? result.retryAfterSec : 0));
    return Number.isFinite(n) && n > 0 ? Math.ceil(n) : 0;
  }

  function waitDurationText(seconds) {
    var n = Number(seconds);
    if (!Number.isFinite(n) || n <= 0) return "";
    if (n < 60) return Math.ceil(n) + " saniye";
    return Math.ceil(n / 60) + " dakika";
  }

  function errorMessage(result) {
    var detailCode = result.details && typeof result.details.code === "string" ? result.details.code : "";
    switch (detailCode || result.code) {
      case "NETWORK":
        return "Sunucuya bağlanılamadı. İnternet bağlantınızı kontrol edip tekrar deneyin.";
      case "RATE_LIMIT": {
        var retryLeft = waitDurationText(retrySeconds(result));
        return "Çok fazla deneme yapıldı." +
          (retryLeft ? " Lütfen " + retryLeft + " sonra tekrar deneyin." : " Lütfen biraz bekleyip tekrar deneyin.");
      }
      case "OTP_RATE_LIMIT":
        return "Çok fazla deneme yapıldı. Lütfen daha sonra tekrar deneyin.";
      case "VALIDATION_ERROR":
        return "Bilgilerinizi kontrol edip tekrar deneyin.";
      case "CURRENT_PASSWORD_REQUIRED":
        return "Bu değişiklik için mevcut şifrenizi girmeniz gerekir.";
      case "INVALID_CREDENTIALS":
        return "Mevcut şifre doğrulanamadı. Lütfen tekrar deneyin.";
      case "USERNAME_UPDATE_NOT_ALLOWED":
        return "Kullanıcı adı değiştirilemez.";
      case "CONSENT_UPDATE_NOT_ALLOWED":
        return "Bu işlem profil ekranından yapılamaz.";
      case "INVALID_BIRTH_DATE":
        return "Geçerli bir doğum tarihi girin.";
      case "FUTURE_BIRTH_DATE":
        return "Doğum tarihi bugünden sonra olamaz.";
      case "EMAIL_UNCHANGED":
        return "Yeni e-posta adresi mevcut adresinizle aynı.";
      case "EMAIL_INVALID":
        return "Geçerli bir e-posta adresi girin.";
      case "EMAIL_MISSING":
        return "Hesabınızda doğrulanacak bir e-posta adresi bulunmuyor.";
      case "PHONE_UNCHANGED":
        return "Girdiğiniz telefon numarası zaten hesabınızda kayıtlı.";
      case "PHONE_INVALID":
        return "Telefon numarasını kontrol edin.";
      case "PROFILE_OWNERSHIP_DENIED":
      case "FORBIDDEN":
        return "Bu işlem için yetkiniz bulunmuyor.";
      case "OTP_INVALID":
        return "Doğrulama kodu hatalı. Kodu kontrol edip tekrar deneyin.";
      case "OTP_EXPIRED":
        return "Kodun süresi doldu veya kod daha önce kullanıldı. Lütfen yeni kod isteyin.";
      case "OTP_CHALLENGE_REQUIRED":
        return "Doğrulama oturumu bulunamadı. Lütfen yeni kod isteyin.";
      case "OTP_RESEND_WAIT": {
        var left = resendSeconds(result);
        return left ? "Yeni kod için " + left + " sn bekleyin." : "Yeni kod istemeden önce biraz bekleyin.";
      }
      case "OTP_SEND_FAILED":
      case "OTP_SERVICE_UNAVAILABLE":
      case "OTP_AUTH_NOT_CONFIGURED":
        return "Doğrulama kodu şu anda gönderilemiyor. Lütfen daha sonra tekrar deneyin.";
      case "WEB_AUTH_DISABLED":
        return "Bu işlem şu anda kullanılamıyor.";
      case "CSRF_TOKEN_INVALID":
      case "ORIGIN_REQUIRED":
      case "ORIGIN_NOT_ALLOWED":
        return "Güvenlik doğrulaması tamamlanamadı. Sayfayı yenileyip tekrar deneyin.";
      default:
        return result.status === 429
          ? "Çok fazla deneme yapıldı. Lütfen biraz bekleyip tekrar deneyin."
          : "İşlem şu anda tamamlanamıyor. Lütfen daha sonra tekrar deneyin.";
    }
  }

  /* ------------------------------------------------------------------ */
  /* Görünüm durumu                                                     */
  /* ------------------------------------------------------------------ */

  function showAlert(message) {
    el.alert.hidden = !message;
    el.alert.textContent = message || "";
  }

  function showSuccess(message) {
    if (S.notice) window.clearTimeout(S.notice);
    S.notice = 0;
    el.success.hidden = !message;
    el.success.textContent = message || "";
    if (message) {
      S.notice = window.setTimeout(function () {
        el.success.hidden = true;
        el.success.textContent = "";
        S.notice = 0;
      }, 8000);
    }
  }

  function setBusy(on, button) {
    S.busy = on;
    [el.edit, el.save, el.cancel, el.emailVerifyBtn, el.emailChangeBtn, el.phoneVerifyBtn, el.phoneChangeBtn,
      el.flowSend, el.flowCancel, el.flowVerify, el.flowOtpCancel].forEach(function (b) { b.disabled = on; });
    el.flowResend.disabled = on || Boolean(S.flow && S.flow.resendTimer);
    [el.save, el.flowSend, el.flowVerify].forEach(function (b) {
      var loading = on && b === button;
      b.classList.toggle("is-loading", loading);
      b.setAttribute("aria-busy", loading ? "true" : "false");
    });
    if (!on) updateSaveState();
  }

  function initials(p) {
    var a = Array.from(str(p.firstName))[0] || "";
    var b = Array.from(str(p.lastName))[0] || "";
    return (a + b).toLocaleUpperCase("tr");
  }

  function fullName(p) {
    return [p.firstName, p.lastName].filter(Boolean).join(" ").trim();
  }

  function paintHero(p) {
    var ini = initials(p);
    el.avatarTxt.textContent = ini;
    el.avatarTxt.hidden = !ini;
    el.avatarIco.hidden = Boolean(ini);
    el.name.textContent = fullName(p) || p.username || "TicketGo Üyesi";
    el.username.textContent = p.username ? "@" + p.username : "";
  }

  function chip(node, ok, label) {
    node.hidden = !label;
    node.textContent = "";
    node.className = "profile-chip " + (ok ? "profile-chip--ok" : "profile-chip--wait");
    if (!label) return;
    var svgNs = "http://www.w3.org/2000/svg";
    var svg = document.createElementNS(svgNs, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    var path = document.createElementNS(svgNs, "path");
    path.setAttribute("d", ok ? "m6.5 12.6 3.6 3.6 7.4-7.8" : "M12 7.2v5.4l3.2 1.9");
    svg.appendChild(path);
    if (!ok) {
      var circle = document.createElementNS(svgNs, "circle");
      circle.setAttribute("cx", "12");
      circle.setAttribute("cy", "12");
      circle.setAttribute("r", "8.6");
      svg.insertBefore(circle, path);
    }
    node.appendChild(svg);
    node.appendChild(document.createTextNode(label));
  }

  function paintView(p) {
    function put(id, value) {
      var node = $(id);
      node.textContent = value || "—";
      node.classList.toggle("is-empty", !value);
    }
    put("pv-first", p.firstName);
    put("pv-last", p.lastName);
    put("pv-user", p.username ? "@" + p.username : "");
    put("pv-gender", p.gender === "female" || p.gender === "male" ? GENDER_LABEL[p.gender] : "");
    put("pv-birth", formatBirth(p.birthDate));
    put("pv-city", p.city);
    put("pv-address", p.address);
    put("pv-postal", p.postalCode);
  }

  function paintContacts(p) {
    el.emailValue.textContent = p.email || "Eklenmedi";
    if (!p.email) {
      chip(el.emailChip, false, "");
    } else if (p.emailVerified) {
      chip(el.emailChip, true, "Doğrulandı");
    } else {
      chip(el.emailChip, false, "Doğrulama Bekliyor");
    }
    el.emailVerifyBtn.hidden = !p.email || p.emailVerified;
    el.emailChangeBtn.textContent = p.email ? "E-postayı Değiştir" : "E-posta Ekle";

    var shown = p.phoneVerified ? p.phone : (p.pendingPhone || p.phone);
    el.phoneValue.textContent = shown ? formatPhone(shown) : "Eklenmedi";
    if (!shown) {
      chip(el.phoneChip, false, "");
    } else if (p.phoneVerified) {
      chip(el.phoneChip, true, "Doğrulandı");
    } else {
      chip(el.phoneChip, false, "Doğrulama Bekliyor");
    }
    el.phoneVerifyBtn.hidden = p.phoneVerified || !p.pendingPhone;
    el.phoneChangeBtn.textContent = !shown ? "Telefon Ekle" : (p.phoneVerified ? "Telefonu Değiştir" : "Numarayı Değiştir");
  }

  function render() {
    var p = S.profile;
    if (!p) return;
    paintHero(p);
    paintView(p);
    paintContacts(p);
    el.content.hidden = false;
    el.loadfail.hidden = true;
  }

  function wipe() {
    S.gen += 1;
    S.profile = null;
    S.userId = "";
    S.editing = false;
    setBusy(false, null);
    clearFlow(true);
    if (S.notice) window.clearTimeout(S.notice);
    S.notice = 0;
    [el.name, el.username, el.avatarTxt, el.emailValue, el.phoneValue, el.status, el.success, el.alert, el.loadfailText].forEach(function (n) {
      n.textContent = "";
    });
    el.success.hidden = true;
    el.alert.hidden = true;
    el.avatarTxt.hidden = true;
    el.avatarIco.hidden = false;
    ["pv-first", "pv-last", "pv-user", "pv-gender", "pv-birth", "pv-city", "pv-address", "pv-postal"].forEach(function (id) {
      $(id).textContent = "";
    });
    el.emailChip.textContent = "";
    el.phoneChip.textContent = "";
    el.form.reset();
    el.birthClear.hidden = true;
    el.userField.value = "";
    FIELDS.forEach(function (key) { fieldError(key, ""); });
    el.form.hidden = true;
    el.view.hidden = false;
    el.edit.hidden = false;
    el.content.hidden = true;
    el.loadfail.hidden = true;
  }

  /* ------------------------------------------------------------------ */
  /* Veri alma                                                          */
  /* ------------------------------------------------------------------ */

  function sanitize(data, user) {
    var d = data && typeof data === "object" ? data : {};
    // Faz 1: şehir/adres/posta kodu tek müşteri adres kaydıdır; contact ve individualBilling aynı kayıttan
    // beslenir. Ekranda tek adres gösterilir ve yalnızca düz alanlarla (bir kez) güncellenir.
    var b = d.contact && typeof d.contact === "object" ? d.contact : (d.individualBilling && typeof d.individualBilling === "object" ? d.individualBilling : {});
    var birth = typeof d.birthDate === "string" && /^\d{4}-\d{2}-\d{2}/.test(d.birthDate) ? d.birthDate.slice(0, 10) : "";
    return {
      firstName: str(d.firstName),
      lastName: str(d.lastName),
      gender: d.gender === "female" || d.gender === "male" ? d.gender : "unspecified",
      birthDate: birth,
      email: str(d.email),
      phone: str(d.phone),
      pendingPhone: str(d.pendingPhone),
      emailVerified: d.emailVerified === true,
      phoneVerified: d.phoneVerified === true,
      address: str(b.address),
      city: str(b.city),
      postalCode: str(b.postalCode),
      // Kullanıcı adı profil yanıtında salt okunur gelir; yoksa oturum bilgisi kullanılır.
      username: str(d.username) || str(user && user.username) || (S.profile ? S.profile.username : ""),
    };
  }

  async function fetchProfile() {
    var api = session();
    var pair = await Promise.all([api.call("GET", PATH.profile), api.call("GET", PATH.session)]);
    var profile = pair[0];
    var sess = pair[1];
    var user = sess && sess.ok && sess.data && sess.data.user ? sess.data.user : api.user();
    return { result: profile, user: user, lost: Boolean(profile.authLost || (sess && sess.authLost)) };
  }

  async function load() {
    var api = session();
    if (!api) return;
    var gen = ++S.gen;
    el.loadfail.hidden = true;
    el.content.hidden = true;
    showAlert("");
    el.status.textContent = "Profil bilgileriniz yükleniyor…";
    el.retry.disabled = true;
    var out = await fetchProfile();
    if (gen !== S.gen || !S.open) return;
    el.retry.disabled = false;
    if (out.lost) return;
    el.status.textContent = "";
    if (!out.result.ok || !out.result.data) {
      el.loadfailText.textContent = out.result.network
        ? "Sunucuya bağlanılamadı. Profil bilgileriniz alınamadı."
        : "Profil bilgileriniz şu anda alınamadı. Lütfen tekrar deneyin.";
      el.loadfail.hidden = false;
      el.retry.focus();
      return;
    }
    S.profile = sanitize(out.result.data, out.user);
    S.userId = out.user && out.user.id ? String(out.user.id) : S.userId;
    render();
    if (!anyOtherModalOpen() && !dialog.contains(document.activeElement) || document.activeElement === dialog) el.edit.focus();
  }

  /* ------------------------------------------------------------------ */
  /* Açma / kapama                                                      */
  /* ------------------------------------------------------------------ */

  function anyOtherModalOpen() {
    return Boolean(document.querySelector(".reg-shell:not([hidden]):not(#profile-shell)"));
  }

  function openProfile() {
    var api = session();
    if (!api || !api.isAuthenticated()) return;
    if (!S.open) S.lastFocus = document.activeElement;
    wipe();
    S.open = true;
    var user = api.user();
    S.userId = user && user.id ? String(user.id) : "";
    shell.hidden = false;
    document.body.classList.add("tg-modal-open");
    dialog.focus();
    load();
  }

  function closeProfile(restoreFocus) {
    if (shell.hidden) return;
    shell.hidden = true;
    S.open = false;
    wipe();
    if (!document.querySelector(".reg-shell:not([hidden])")) document.body.classList.remove("tg-modal-open");
    if (restoreFocus !== false) {
      var back = S.lastFocus && S.lastFocus.focus && !S.lastFocus.hidden && document.contains(S.lastFocus) && S.lastFocus.offsetParent !== null
        ? S.lastFocus
        : $("account-btn");
      if (back && back.focus) back.focus();
    }
  }

  /* ------------------------------------------------------------------ */
  /* Kişisel bilgileri düzenleme                                        */
  /* ------------------------------------------------------------------ */

  function fieldError(key, message) {
    var node = $("pf-" + key + "-err");
    var input = el[key];
    if (!node) return;
    node.hidden = !message;
    node.textContent = message || "";
    if (input) {
      if (message) input.setAttribute("aria-invalid", "true");
      else input.removeAttribute("aria-invalid");
    }
  }

  function readForm() {
    return {
      firstName: el.first.value.trim(),
      lastName: el.last.value.trim(),
      gender: el.gender.value,
      birthDate: el.birth.value.trim(),
      city: el.city.value.trim(),
      address: el.address.value.trim(),
      postalCode: el.postal.value.trim(),
    };
  }

  function diff(values) {
    var base = S.profile || {};
    var patch = {};
    ["firstName", "lastName", "gender", "birthDate", "city", "address", "postalCode"].forEach(function (key) {
      if (values[key] !== (base[key] || (key === "gender" ? "unspecified" : ""))) {
        // Kayıtlı doğum tarihi temizlenirse sözleşme gereği birthDate: null gönderilir.
        patch[key] = key === "birthDate" && values[key] === "" ? null : values[key];
      }
    });
    return patch;
  }

  function validate(values) {
    var errors = {};
    if (!values.firstName) errors.first = "Adınızı girin.";
    else if (values.firstName.length > 80) errors.first = "Ad en fazla 80 karakter olabilir.";
    if (!values.lastName) errors.last = "Soyadınızı girin.";
    else if (values.lastName.length > 80) errors.last = "Soyad en fazla 80 karakter olabilir.";
    if (values.birthDate) {
      if (!validIsoDate(values.birthDate) || values.birthDate < "1900-01-01") errors.birth = "Geçerli bir doğum tarihi girin.";
      else if (values.birthDate > todayIso()) errors.birth = "Doğum tarihi bugünden sonra olamaz.";
    }
    if (values.city.length > 120) errors.city = "Şehir en fazla 120 karakter olabilir.";
    if (values.address.length > 500) errors.address = "Adres en fazla 500 karakter olabilir.";
    if (values.postalCode.length > 32) errors.postal = "Posta kodu en fazla 32 karakter olabilir.";
    return errors;
  }

  function syncBirthClear() {
    el.birthClear.hidden = !el.birth.value;
  }

  function updateSaveState() {
    if (!S.editing) return;
    var changed = Object.keys(diff(readForm())).length > 0;
    el.save.disabled = S.busy || !changed;
  }

  function enterEdit() {
    if (S.busy || !S.profile || S.editing) return;
    clearFlow(true);
    var p = S.profile;
    el.first.value = p.firstName;
    el.last.value = p.lastName;
    el.userField.value = p.username ? "@" + p.username : "Belirlenmemiş";
    el.gender.value = p.gender;
    el.birth.value = p.birthDate;
    el.birth.max = todayIso();
    syncBirthClear();
    el.city.value = p.city;
    el.address.value = p.address;
    el.postal.value = p.postalCode;
    FIELDS.forEach(function (key) { fieldError(key, ""); });
    showAlert("");
    showSuccess("");
    S.editing = true;
    el.view.hidden = true;
    el.form.hidden = false;
    el.edit.hidden = true;
    updateSaveState();
    el.first.focus();
  }

  function leaveEdit(focusEdit) {
    S.editing = false;
    el.form.hidden = true;
    el.view.hidden = false;
    el.edit.hidden = false;
    FIELDS.forEach(function (key) { fieldError(key, ""); });
    showAlert("");
    if (focusEdit) el.edit.focus();
  }

  function applyFieldErrors(details) {
    var fe = details && details.fieldErrors && typeof details.fieldErrors === "object" ? details.fieldErrors : null;
    if (!fe) return false;
    var map = { firstName: "first", lastName: "last", birthDate: "birth", city: "city", address: "address", postalCode: "postal" };
    var first = "";
    Object.keys(fe).forEach(function (name) {
      var key = map[name];
      if (!key) return;
      // Doğum tarihi için sunucunun anlaşılır Türkçe doğrulama mesajı gösterilir.
      var serverMsg = key === "birth" && Array.isArray(fe[name]) && typeof fe[name][0] === "string" && fe[name][0].length <= 120 ? fe[name][0] : "";
      fieldError(key, serverMsg || "Bu alanı kontrol edin.");
      if (!first) first = key;
    });
    if (first) el[first].focus();
    return Boolean(first);
  }

  async function save(event) {
    if (event) event.preventDefault();
    if (S.busy || !S.editing || !S.profile) return;
    var values = readForm();
    var errors = validate(values);
    var firstBad = "";
    FIELDS.forEach(function (key) {
      fieldError(key, errors[key] || "");
      if (errors[key] && !firstBad) firstBad = key;
    });
    if (firstBad) {
      showAlert("Lütfen işaretli alanları kontrol edin.");
      el[firstBad].focus();
      return;
    }
    var patch = diff(values);
    if (!Object.keys(patch).length) {
      showAlert("Kaydedilecek bir değişiklik yok.");
      return;
    }
    showAlert("");
    showSuccess("");
    setBusy(true, el.save);
    el.status.textContent = "Bilgileriniz kaydediliyor…";
    var api = session();
    var gen = S.gen;
    var result = await api.call("PATCH", PATH.profile, patch);
    if (gen !== S.gen || !S.open) return;
    if (result.authLost) return;
    el.status.textContent = "";
    if (!result.ok) {
      setBusy(false, null);
      if (!applyFieldErrors(result.details)) el.save.focus();
      showAlert(errorMessage(result));
      return;
    }
    // Backend başarıyı onayladı → güncel profili API'den yeniden al.
    el.status.textContent = "Güncel bilgileriniz alınıyor…";
    var fresh = await fetchProfile();
    if (gen !== S.gen || !S.open) return;
    if (fresh.lost) return;
    el.status.textContent = "";
    setBusy(false, null);
    leaveEdit(true);
    showSuccess("Bilgileriniz güncellendi.");
    if (fresh.result.ok && fresh.result.data) {
      S.profile = sanitize(fresh.result.data, fresh.user);
      render();
    } else {
      load();
    }
    if (api.refresh) api.refresh();
  }

  /* ------------------------------------------------------------------ */
  /* E-posta / telefon doğrulama ve değiştirme akışları                  */
  /* ------------------------------------------------------------------ */

  function flowAlert(message) {
    el.flowAlert.hidden = !message;
    el.flowAlert.textContent = message || "";
  }

  function stopFlowTimers() {
    if (!S.flow) return;
    if (S.flow.expiryTimer) window.clearInterval(S.flow.expiryTimer);
    if (S.flow.resendTimer) window.clearInterval(S.flow.resendTimer);
    S.flow.expiryTimer = 0;
    S.flow.resendTimer = 0;
  }

  function clearFlow(silent) {
    stopFlowTimers();
    S.flow = null;
    el.flow.hidden = true;
    el.flowForm.hidden = false;
    el.flowOtp.hidden = true;
    el.flowValue.value = "";
    el.flowPw.value = "";
    el.flowCode.value = "";
    el.flowDest.textContent = "";
    el.flowTimer.textContent = "";
    el.flowWait.textContent = "";
    el.flowStatus.textContent = "";
    flowAlert("");
    setPasswordVisible(false);
    if (!silent && S.open) setBusy(false, null);
  }

  function setPasswordVisible(show) {
    el.flowPw.type = show ? "text" : "password";
    el.flowPwToggle.setAttribute("aria-pressed", show ? "true" : "false");
    el.flowPwToggle.textContent = show ? "Gizle" : "Göster";
    el.flowPwToggle.setAttribute("aria-label", show ? "Şifreyi gizle" : "Şifreyi göster");
  }

  function armExpiry(seconds) {
    if (!S.flow) return;
    if (S.flow.expiryTimer) window.clearInterval(S.flow.expiryTimer);
    S.flow.expiryTimer = 0;
    if (!Number.isFinite(seconds)) {
      el.flowTimer.textContent = "";
      return;
    }
    S.flow.expiryTimer = startCountdown(
      seconds,
      function (left) { el.flowTimer.textContent = "Kodun geçerlilik süresi: " + left + " sn"; },
      function () {
        if (S.flow) S.flow.expiryTimer = 0;
        el.flowTimer.textContent = "Kodun süresi doldu. Yeni kod isteyebilirsiniz.";
      }
    );
  }

  function armResend(seconds) {
    if (!S.flow) return;
    if (S.flow.resendTimer) window.clearInterval(S.flow.resendTimer);
    S.flow.resendTimer = 0;
    if (!Number.isFinite(seconds) || seconds <= 0) {
      el.flowWait.textContent = "";
      el.flowResend.disabled = S.busy;
      return;
    }
    el.flowResend.disabled = true;
    S.flow.resendTimer = startCountdown(
      seconds,
      function (left) { el.flowWait.textContent = "Yeni kod için " + left + " sn bekleyin"; },
      function () {
        if (S.flow) S.flow.resendTimer = 0;
        el.flowWait.textContent = "";
        el.flowResend.disabled = S.busy;
      }
    );
  }

  function showFlowStep(step) {
    el.flowForm.hidden = step !== "form";
    el.flowOtp.hidden = step !== "otp";
  }

  var FLOW_TEXT = {
    "email-verify": { title: "E-posta adresinizi doğrulayın", lead: "Hesabınızdaki e-posta adresine doğrulama kodu göndereceğiz." },
    "email-change": { title: "E-posta adresini değiştir", lead: "Yeni e-posta adresinize gönderilen kodu doğrulamadan mevcut adresiniz değişmez. Güvenliğiniz için mevcut şifrenizi girmeniz gerekir." },
    "phone-change": { title: "Telefon numarası", lead: "Yeni numaranıza SMS ile gönderilen kodu doğrulamadan telefonunuz değişmez." },
  };

  function startFlow(type) {
    if (S.busy || !S.profile) return;
    if (S.editing) leaveEdit(false);
    clearFlow(true);
    showAlert("");
    showSuccess("");
    var text = FLOW_TEXT[type];
    S.flow = { type: type, challengeId: "", target: "", expiryTimer: 0, resendTimer: 0 };
    el.flow.hidden = false;
    el.flowTitle.textContent = text.title;
    el.flowLead.textContent = text.lead;
    el.flowStatus.textContent = "";
    flowAlert("");
    showFlowStep("form");
    el.flowValue.value = "";
    el.flowPw.value = "";
    setPasswordVisible(false);

    if (type === "email-verify") {
      el.flowValueWrap.hidden = true;
      el.flowPwWrap.hidden = true;
      el.flowSend.querySelector(".login-submit__text").textContent = "Doğrulama Kodu Gönder";
    } else if (type === "email-change") {
      el.flowValueWrap.hidden = false;
      el.flowPwWrap.hidden = false;
      el.flowValueLabel.textContent = "Yeni e-posta adresi";
      el.flowValue.type = "email";
      el.flowValue.setAttribute("autocomplete", "email");
      el.flowValue.setAttribute("maxlength", "320");
      el.flowValue.removeAttribute("inputmode");
      el.flowSend.querySelector(".login-submit__text").textContent = "Doğrulama Kodu Gönder";
    } else {
      var needsPassword = S.profile.phoneVerified === true;
      el.flowValueWrap.hidden = false;
      el.flowPwWrap.hidden = !needsPassword;
      el.flowValueLabel.textContent = "Yeni cep telefonu numarası";
      el.flowValue.type = "tel";
      el.flowValue.setAttribute("autocomplete", "tel");
      el.flowValue.setAttribute("maxlength", "32");
      el.flowValue.setAttribute("inputmode", "tel");
      el.flowLead.textContent = needsPassword
        ? "Doğrulanmış telefonunuzu değiştirmek için mevcut şifrenizi girmeniz gerekir. Yeni numaranıza SMS ile gönderilen kodu doğrulamadan telefonunuz değişmez."
        : FLOW_TEXT["phone-change"].lead;
      el.flowSend.querySelector(".login-submit__text").textContent = "Doğrulama Kodu Gönder";
    }
    (el.flowValueWrap.hidden ? el.flowSend : el.flowValue).focus();
    el.flow.scrollIntoView({ block: "nearest" });
  }

  function endFlow(focusTarget) {
    clearFlow(false);
    if (focusTarget && focusTarget.focus && !focusTarget.hidden) focusTarget.focus();
  }

  function flowButtonFor(type) {
    return type === "email-verify" ? el.emailVerifyBtn : (type === "email-change" ? el.emailChangeBtn : el.phoneChangeBtn);
  }

  async function sendFlowCode(event) {
    if (event) event.preventDefault();
    var flow = S.flow;
    if (S.busy || !flow) return;
    var api = session();
    var gen = S.gen;
    flowAlert("");
    var path = "";
    var body = {};
    if (flow.type === "email-verify") {
      path = PATH.emailSend;
      body = undefined;
    } else if (flow.type === "email-change") {
      var email = el.flowValue.value.trim();
      if (!validEmail(email)) {
        flowAlert("Geçerli bir e-posta adresi girin.");
        el.flowValue.focus();
        return;
      }
      if (S.profile && email.toLowerCase() === S.profile.email.toLowerCase()) {
        flowAlert("Yeni e-posta adresi mevcut adresinizle aynı.");
        el.flowValue.focus();
        return;
      }
      path = PATH.emailStart;
      body = { newEmail: email };
      if (el.flowPw.value) body.currentPassword = el.flowPw.value;
      flow.target = email;
    } else {
      var phone = el.flowValue.value.trim();
      if (!validPhone(phone)) {
        flowAlert("Geçerli bir cep telefonu numarası girin (05xx xxx xx xx).");
        el.flowValue.focus();
        return;
      }
      path = PATH.phoneStart;
      body = { newPhone: phone };
      if (!el.flowPwWrap.hidden && el.flowPw.value) body.currentPassword = el.flowPw.value;
      flow.target = phone;
    }
    setBusy(true, el.flowSend);
    el.flowStatus.textContent = "Doğrulama kodu gönderiliyor…";
    var result = await api.call("POST", path, body);
    el.flowPw.value = "";
    if (gen !== S.gen || !S.open || S.flow !== flow) return;
    if (result.authLost) return;
    el.flowStatus.textContent = "";
    setBusy(false, null);
    if (!result.ok || !result.data) {
      if (result.code === "OTP_RESEND_WAIT") {
        // Sunucudaki gerçek bekleme süresine (details.resendAvailableIn) göre sayaç yeniden eşitlenir.
        var waitLeft = resendSeconds(result) || OTP_RESEND_DEFAULT;
        var hasPrevious = Boolean(flow.challengeId) || !el.flowOtp.hidden;
        if (hasPrevious) {
          // Önceki kod hâlâ geçerli: kod giriş adımına dönülür, yeniden gönderme sayacı eşitlenir.
          if (el.flowOtp.hidden) showFlowStep("otp");
          armResend(waitLeft);
          flowAlert(errorMessage(result));
          el.flowCode.focus();
          return;
        }
      }
      flowAlert(errorMessage(result));
      var focusPw = (result.details && result.details.code === "CURRENT_PASSWORD_REQUIRED") || result.code === "INVALID_CREDENTIALS";
      (focusPw && !el.flowPwWrap.hidden ? el.flowPw : (el.flowValueWrap.hidden ? el.flowSend : el.flowValue)).focus();
      return;
    }
    var data = result.data;
    if (flow.type === "email-verify" && data.alreadyVerified === true) {
      endFlow(null);
      showSuccess("E-posta adresiniz zaten doğrulanmış.");
      load();
      if (api.refresh) api.refresh();
      return;
    }
    if (flow.type !== "email-verify" && !data.challengeId) {
      flowAlert("Doğrulama kodu şu anda gönderilemiyor. Lütfen daha sonra tekrar deneyin.");
      return;
    }
    flow.challengeId = data.challengeId ? String(data.challengeId) : "";
    // E-posta ve telefon değişiminde sunucu hedefin başka bir müşteriye ait olup olmadığını belirtmeden
    // aynı yanıtı verir (silent-decoy); arayüz de her iki durumda aynı sabit metni gösterir.
    el.flowDest.textContent = flow.type === "email-verify"
      ? "Doğrulama kodu e-posta adresinize gönderildi."
      : (flow.type === "email-change"
        ? "Eğer adres uygunsa doğrulama kodu gönderildi."
        : "Eğer telefon numarası uygunsa doğrulama kodu gönderildi.");
    el.flowCode.value = "";
    showFlowStep("otp");
    var ttl = Number(data.expiresIn);
    var wait = Number(data.resendAvailableIn);
    armExpiry(Number.isFinite(ttl) && ttl > 0 ? ttl : OTP_EXPIRY_DEFAULT);
    armResend(Number.isFinite(wait) && wait >= 0 ? wait : OTP_RESEND_DEFAULT);
    el.flowResend.textContent = flow.type === "email-verify" ? "Kodu tekrar gönder" : "Yeni kod iste";
    el.flowCode.focus();
  }

  async function verifyFlowCode() {
    var flow = S.flow;
    if (S.busy || !flow || !flow.challengeId && flow.type !== "email-verify") return;
    var code = el.flowCode.value.trim();
    if (!/^\d{6}$/.test(code)) {
      flowAlert("6 haneli doğrulama kodunu girin.");
      el.flowCode.focus();
      return;
    }
    flowAlert("");
    var api = session();
    var gen = S.gen;
    var path = "";
    var body = {};
    if (flow.type === "email-verify") {
      path = PATH.emailVerify;
      body = { code: code };
    } else if (flow.type === "email-change") {
      path = PATH.emailConfirm;
      body = { newEmail: flow.target, challengeId: flow.challengeId, code: code };
    } else {
      path = PATH.phoneConfirm;
      body = { newPhone: flow.target, challengeId: flow.challengeId, code: code };
    }
    setBusy(true, el.flowVerify);
    el.flowStatus.textContent = "Kod doğrulanıyor…";
    var result = await api.call("POST", path, body);
    if (gen !== S.gen || !S.open || S.flow !== flow) return;
    if (result.authLost) return;
    el.flowStatus.textContent = "";
    setBusy(false, null);
    if (!result.ok) {
      if (result.code === "OTP_EXPIRED" || (result.details && result.details.code === "OTP_EXPIRED")) {
        if (flow.expiryTimer) window.clearInterval(flow.expiryTimer);
        flow.expiryTimer = 0;
        el.flowTimer.textContent = "Kodun süresi doldu. Yeni kod isteyebilirsiniz.";
      }
      flowAlert(errorMessage(result));
      el.flowCode.focus();
      return;
    }
    var type = flow.type;
    var done = type === "phone-change" ? "Telefon numaranız doğrulandı ve güncellendi."
      : (type === "email-change" ? "E-posta adresiniz güncellendi ve doğrulandı." : "E-posta adresiniz doğrulandı.");
    var button = flowButtonFor(type);
    endFlow(null);
    showSuccess(done);
    var fresh = await fetchProfile();
    if (gen !== S.gen || !S.open) return;
    if (!fresh.lost) {
      if (fresh.result.ok && fresh.result.data) {
        S.profile = sanitize(fresh.result.data, fresh.user);
        render();
      } else {
        load();
      }
    }
    if (api.refresh) api.refresh();
    if (button && !button.hidden) button.focus(); else el.edit.focus();
  }

  function resendFlow() {
    var flow = S.flow;
    if (S.busy || !flow) return;
    if (flow.type === "email-verify") {
      sendFlowCode(null);
      return;
    }
    // Şifre bellekte tutulmaz: yeni kod için bilgiler yeniden doğrulanır. Önceki kod yenisi istenene kadar
    // geçerli olduğundan geçerlilik sayacı çalışmaya devam eder; yalnızca bekleme sayacı durdurulur.
    if (flow.resendTimer) window.clearInterval(flow.resendTimer);
    flow.resendTimer = 0;
    el.flowCode.value = "";
    el.flowWait.textContent = "";
    flowAlert("");
    showFlowStep("form");
    var target = flow.target;
    el.flowValue.value = target;
    (el.flowPwWrap.hidden ? el.flowSend : el.flowPw).focus();
  }

  /* ------------------------------------------------------------------ */
  /* Olaylar                                                            */
  /* ------------------------------------------------------------------ */

  function focusables() {
    var nodes = dialog.querySelectorAll("button:not([disabled]), input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled])");
    var list = [];
    for (var i = 0; i < nodes.length; i += 1) {
      if (!nodes[i].closest("[hidden]")) list.push(nodes[i]);
    }
    return list;
  }

  document.addEventListener("tg:profile-open", openProfile);

  el.close.addEventListener("click", function () { closeProfile(); });
  shell.addEventListener("click", function (event) {
    if (event.target && event.target.hasAttribute("data-profile-close")) closeProfile();
  });
  el.retry.addEventListener("click", load);
  el.edit.addEventListener("click", enterEdit);
  el.cancel.addEventListener("click", function () {
    if (S.busy) return;
    leaveEdit(true);
  });
  el.form.addEventListener("submit", save);
  el.form.addEventListener("input", updateSaveState);
  el.form.addEventListener("change", updateSaveState);
  el.birth.addEventListener("input", syncBirthClear);
  el.birth.addEventListener("change", syncBirthClear);
  el.birthClear.addEventListener("click", function () {
    if (S.busy) return;
    el.birth.value = "";
    fieldError("birth", "");
    syncBirthClear();
    updateSaveState();
    el.birth.focus();
  });

  el.emailVerifyBtn.addEventListener("click", function () {
    startFlow("email-verify");
  });
  el.emailChangeBtn.addEventListener("click", function () { startFlow("email-change"); });
  el.phoneChangeBtn.addEventListener("click", function () { startFlow("phone-change"); });
  el.phoneVerifyBtn.addEventListener("click", function () {
    if (S.busy) return;
    document.dispatchEvent(new CustomEvent("tg:phone-verify-open"));
  });

  el.flowForm.addEventListener("submit", sendFlowCode);
  el.flowCancel.addEventListener("click", function () {
    if (S.busy || !S.flow) return;
    endFlow(flowButtonFor(S.flow.type));
  });
  el.flowOtpCancel.addEventListener("click", function () {
    if (S.busy || !S.flow) return;
    endFlow(flowButtonFor(S.flow.type));
  });
  el.flowVerify.addEventListener("click", verifyFlowCode);
  el.flowResend.addEventListener("click", resendFlow);
  el.flowCode.addEventListener("keydown", function (event) {
    if (event.key === "Enter") {
      event.preventDefault();
      verifyFlowCode();
    }
  });
  el.flowPwToggle.addEventListener("click", function () { setPasswordVisible(el.flowPw.type === "password"); });

  document.addEventListener("keydown", function (event) {
    if (shell.hidden) return;
    // Telefon doğrulama penceresi üstte açıkken klavye yönetimi web-auth.js'tedir.
    if (document.querySelector(".reg-shell:not([hidden]):not(#profile-shell)")) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (S.busy) return;
      if (S.flow) endFlow(flowButtonFor(S.flow.type));
      else if (S.editing) leaveEdit(true);
      else closeProfile();
      return;
    }
    if (event.key !== "Tab") return;
    var list = focusables();
    if (!list.length) return;
    var first = list[0];
    var last = list[list.length - 1];
    if (!dialog.contains(document.activeElement)) {
      event.preventDefault();
      first.focus();
    } else if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }, true);

  // Oturum bitti/başka müşteri girdi → profil bilgileri hemen silinir ve pencere kapanır.
  document.addEventListener("tg:web-auth-state", function (event) {
    var detail = event && event.detail ? event.detail : {};
    if (!S.open) return;
    if (!detail.authenticated || (S.userId && detail.userId && detail.userId !== S.userId)) {
      closeProfile(false);
      return;
    }
    // Telefon doğrulama penceresi gibi başka modüller oturum bilgisini değiştirdiyse profil yenilenir.
    var api = session();
    var user = api ? api.user() : null;
    var p = S.profile;
    if (!user || !p || S.busy || S.editing || S.flow) return;
    var pending = typeof user.pendingPhone === "string" ? user.pendingPhone.trim() : "";
    if ((user.phoneVerified === true) !== p.phoneVerified || (user.emailVerified === true) !== p.emailVerified || pending !== p.pendingPhone) {
      load();
    }
  });
})();
