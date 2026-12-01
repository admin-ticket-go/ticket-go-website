/**
 * TicketGo Web — Biletlerim Modülü (/api/v1/web/tickets*)
 * - Yalnızca mevcut TG_WebSession (HttpOnly çerez, same-origin) üzerinden çalışır.
 * - Yeni biletleme, QR veya PDF motoru yoktur; yalnızca mevcut backend yanıtları sunulur.
 * - localStorage, sessionStorage, indexedDB, console, innerHTML kullanılmaz.
 * - Çıkış veya hesap değişikliğinde tüm liste, detay, QR ve PDF blob URL'leri temizlenir.
 */
(function () {
  "use strict";

  var BASE_API = "/api/v1/web/tickets";
  var PAGE_SIZE = 10;
  var UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  var SAFE_QR_DATA_URL_RE = /^data:image\/(png|svg\+xml);base64,[A-Za-z0-9+/=\s]+$/;
  var CURRENCY_SYMBOLS = { EUR: "€", TRY: "₺", USD: "$" };

  var TICKET_STATUS_LABELS = {
    PAYMENT_PENDING: "Ödeme bekleniyor",
    PAYMENT_VERIFIED: "Ödeme doğrulandı",
    PREPARING: "Bilet hazırlanıyor",
    ISSUED: "Bilet hazır",
    CANCELLED: "İptal edildi",
    REFUND_PENDING: "İade bekleniyor",
    REFUNDED: "İade edildi",
    FAILED: "Başarısız",
    REVIEW_REQUIRED: "İnceleme gerekiyor",
  };

  var PAYMENT_STATUS_LABELS = {
    NONE: "Ödeme kaydı yok",
    PENDING: "Ödeme bekleniyor",
    VERIFIED: "Ödeme doğrulandı",
    FAILED: "Ödeme başarısız",
    CANCELLED: "Ödeme iptal edildi",
    REFUNDED: "Ödeme iade edildi",
    UNKNOWN: "Ödeme sonucu inceleniyor",
  };

  var TRIP_TYPE_LABELS = {
    one_way: "Tek Yön",
    round_trip: "Gidiş-Dönüş",
    open_return: "Açık Dönüş",
    same_day: "Aynı Gün Gidiş-Dönüş",
    different_day: "Farklı Gün Gidiş-Dönüş",
  };

  var CHANNEL_LABELS = {
    WEBSITE: "Web sitesi",
    MOBILE_APP: "Mobil uygulama",
  };

  var PAX_TYPE_LABELS = {
    ADULT: "Yetişkin",
    CHILD: "Çocuk",
    INFANT: "Bebek",
  };

  var SCOPE_EMPTY_TEXT = {
    all: "Henüz bir biletiniz bulunmuyor.",
    upcoming: "Yaklaşan bir biletiniz bulunmuyor.",
    past: "Geçmiş bir yolculuğunuz bulunmuyor.",
    cancelled: "İptal veya iade edilmiş biletiniz bulunmuyor.",
    pending: "Bekleyen bir bilet işleminiz bulunmuyor.",
  };

  var state = {
    sessionGen: 0,
    lastUserId: "",
    scope: "all",
    page: 1,
    totalPages: 0,
    total: 0,
    listReqId: 0,
    detailReqId: 0,
    activeTicketId: "",
    activeTicketNo: "",
    activeDetail: null,
    pendingOpenTicketId: "",
    panelOpen: false,
    blobUrls: [],
  };

  var ui = null;

  function sessionApi() {
    return window.TG_WebSession || null;
  }

  function isAuthed() {
    var s = sessionApi();
    return Boolean(s && typeof s.isAuthenticated === "function" && s.isAuthenticated());
  }

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function clear(node) {
    if (!node) return;
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function setAlert(node, msg) {
    if (!node) return;
    node.textContent = msg || "";
    node.hidden = !msg;
  }

  function appendRow(dl, label, value) {
    if (!dl) return;
    var row = el("div", "bk-info-row");
    row.appendChild(el("dt", null, label));
    row.appendChild(el("dd", null, value || "—"));
    dl.appendChild(row);
  }

  function revokeAllBlobUrls() {
    while (state.blobUrls.length) {
      var u = state.blobUrls.pop();
      try { URL.revokeObjectURL(u); } catch (_e) { /* yoksay */ }
    }
  }

  function trackBlobUrl(blob, autoRevokeMs) {
    var url = URL.createObjectURL(blob);
    state.blobUrls.push(url);
    if (autoRevokeMs && autoRevokeMs > 0) {
      window.setTimeout(function () {
        var idx = state.blobUrls.indexOf(url);
        if (idx >= 0) state.blobUrls.splice(idx, 1);
        try { URL.revokeObjectURL(url); } catch (_e) { /* yoksay */ }
      }, autoRevokeMs);
    }
    return url;
  }

  function formatMoney(amount, currency) {
    var n = Number(amount);
    if (amount === null || amount === undefined || !isFinite(n)) return "—";
    var curr = String(currency || "").toUpperCase();
    var sym = CURRENCY_SYMBOLS[curr] || (curr ? curr + " " : "");
    var formatted = n.toFixed(2).replace(".", ",");
    if (!curr) return formatted;
    return curr === "TRY" ? formatted + " " + sym : sym + formatted;
  }

  function formatDateTr(isoStr) {
    if (!isoStr) return "";
    var d = new Date(isoStr);
    if (isNaN(d.getTime())) return "";
    try {
      return d.toLocaleDateString("tr-TR", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        timeZone: "Europe/Istanbul",
      });
    } catch (_e) {
      return String(isoStr).slice(0, 10);
    }
  }

  function formatTimeTr(isoStr) {
    if (!isoStr) return "";
    var d = new Date(isoStr);
    if (isNaN(d.getTime())) return "";
    try {
      return d.toLocaleTimeString("tr-TR", {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        timeZone: "Europe/Istanbul",
      });
    } catch (_e) {
      return String(isoStr).slice(11, 16);
    }
  }

  function formatDateTimeTr(isoStr) {
    var d = formatDateTr(isoStr);
    var t = formatTimeTr(isoStr);
    if (d && t) return d + " · " + t;
    return d || t || "";
  }

  function ticketStatusLabel(item) {
    if (!item) return "—";
    var code = String(item.ticketStatus || "").toUpperCase();
    if (code === "ISSUED" && item.ticketReady === true) return "Bilet hazır";
    if (code === "ISSUED" && item.ticketReady !== true) return "Bilet hazırlanıyor";
    return TICKET_STATUS_LABELS[code] || String(item.ticketStatusLabel || code || "—");
  }

  function paymentStatusLabel(item) {
    if (!item) return "—";
    var code = String(item.paymentStatus || "").toUpperCase();
    return PAYMENT_STATUS_LABELS[code] || String(item.paymentStatusLabel || code || "—");
  }

  function ticketBadgeClass(item) {
    var code = String((item && item.ticketStatus) || "").toUpperCase();
    if (code === "ISSUED" && item && item.ticketReady === true) return "tk-badge is-ready";
    if (code === "CANCELLED" || code === "REFUNDED" || code === "FAILED") return "tk-badge is-danger";
    if (code === "PREPARING" || code === "PAYMENT_VERIFIED" || code === "REFUND_PENDING") return "tk-badge is-info";
    return "tk-badge is-pending";
  }

  function paymentBadgeClass(item) {
    var code = String((item && item.paymentStatus) || "").toUpperCase();
    if (code === "VERIFIED") return "tk-badge is-pay-ok";
    if (code === "FAILED" || code === "CANCELLED" || code === "REFUNDED") return "tk-badge is-danger";
    return "tk-badge is-pending";
  }

  function isActiveTravelDoc(item) {
    if (!item) return false;
    var st = String(item.ticketStatus || "").toUpperCase();
    return item.ticketReady === true && st === "ISSUED";
  }

  function safePdfFilename(ticketNo) {
    var clean = String(ticketNo || "").replace(/[^A-Za-z0-9._-]/g, "").slice(0, 48);
    return "ticketgo-" + (clean || "bilet") + ".pdf";
  }

  function sanitizeQrDataUrl(raw) {
    var s = String(raw || "").trim();
    if (!SAFE_QR_DATA_URL_RE.test(s)) return "";
    return s;
  }

  function formatTripType(raw, leg) {
    var key = String(raw || "").toLowerCase();
    var base = TRIP_TYPE_LABELS[key] || (raw ? String(raw) : "");
    var legText = leg === "RETURN" ? "Dönüş" : leg === "OUTBOUND" ? "Gidiş" : "";
    if (base && legText && key === "round_trip") return base + " (" + legText + ")";
    return base || legText || "";
  }

  function channelLabel(raw) {
    var code = String(raw || "").toUpperCase();
    return CHANNEL_LABELS[code] || "";
  }

  /* ------------------------------------------------------------------ */
  /* Ortak QR ve PDF yardımcıları (Biletlerim + Adım 5)                 */
  /* ------------------------------------------------------------------ */

  async function fetchQrInto(ticketId, imgEl, msgEl, reqCheck) {
    if (!imgEl || !msgEl) return;
    imgEl.hidden = true;
    imgEl.removeAttribute("src");
    msgEl.hidden = false;
    msgEl.textContent = "QR kodunuz yükleniyor…";

    var s = sessionApi();
    if (!s || !s.call || !UUID_RE.test(String(ticketId || ""))) {
      msgEl.textContent = "QR kodu şu anda görüntülenemiyor.";
      return;
    }

    var res = await s.call("GET", BASE_API + "/" + encodeURIComponent(ticketId) + "/qr?format=json");
    if (reqCheck && !reqCheck()) return;

    if (res && res.ok && res.data && res.data.dataUrl) {
      var safeUrl = sanitizeQrDataUrl(res.data.dataUrl);
      if (safeUrl) {
        imgEl.src = safeUrl;
        imgEl.hidden = false;
        msgEl.hidden = true;
        msgEl.textContent = "";
        return;
      }
      msgEl.textContent = "QR görseli doğrulanamadı.";
      return;
    }

    if (res && res.status === 409) {
      var code = String(res.code || "").toUpperCase();
      msgEl.textContent = code === "TICKET_NOT_READY" ? "Biletiniz hazırlanıyor." : "QR kodunuz hazırlanıyor.";
      return;
    }
    if (res && res.status === 404) {
      msgEl.textContent = "Bilet bulunamadı veya erişim yetkiniz yok.";
      return;
    }
    if (res && res.status === 401) {
      msgEl.textContent = "QR kodunu görüntülemek için giriş yapmanız gerekir.";
      return;
    }
    msgEl.textContent = "QR kodu şu anda alınamadı. Lütfen tekrar deneyin.";
  }

  async function fetchPdfAction(ticketId, ticketNo, disposition, statusEl, alertEl) {
    var s = sessionApi();
    if (!s || !s.fetchBinary || !UUID_RE.test(String(ticketId || ""))) {
      setAlert(alertEl, "PDF bileti için geçerli bilet bilgisi bulunamadı.");
      return { ok: false };
    }
    setAlert(alertEl, "");
    if (statusEl) statusEl.textContent = "PDF bileti kontrol ediliyor…";

    var disp = disposition === "inline" ? "inline" : "attachment";
    var gen = state.sessionGen;
    var res = await s.fetchBinary(BASE_API + "/" + encodeURIComponent(ticketId) + "/pdf?disposition=" + disp);
    if (gen !== state.sessionGen) return { ok: false, stale: true };

    if (res && res.ok && res.blob && res.status === 200) {
      var blobUrl = trackBlobUrl(res.blob, disp === "attachment" ? 15000 : 120000);
      if (disp === "inline") {
        var win = window.open(blobUrl, "_blank", "noopener,noreferrer");
        if (!win) {
          var aInline = document.createElement("a");
          aInline.href = blobUrl;
          aInline.target = "_blank";
          aInline.rel = "noopener noreferrer";
          document.body.appendChild(aInline);
          aInline.click();
          document.body.removeChild(aInline);
        }
        if (statusEl) statusEl.textContent = "PDF bileti yeni sekmede açıldı.";
      } else {
        var a = document.createElement("a");
        a.href = blobUrl;
        a.download = safePdfFilename(ticketNo);
        a.rel = "noopener noreferrer";
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        if (statusEl) statusEl.textContent = "PDF bileti indirildi.";
      }
      return { ok: true };
    }

    if (res && (res.status === 202 || res.pending || res.code === "PDF_PENDING" || res.code === "PDF_NOT_READY")) {
      if (statusEl) statusEl.textContent = "PDF biletiniz hazırlanıyor.";
      return { ok: false, pending: true };
    }
    if (res && res.status === 409) {
      if (statusEl) statusEl.textContent = "Biletiniz hazırlanıyor.";
      return { ok: false, pending: true };
    }
    if (res && res.status === 401) {
      if (statusEl) statusEl.textContent = "";
      setAlert(alertEl, "PDF biletini görüntülemek için oturum açmanız gerekir.");
      return { ok: false, authLost: true };
    }
    if (res && res.status === 403) {
      if (statusEl) statusEl.textContent = "";
      setAlert(alertEl, "Bu işlem için yetkiniz bulunmuyor.");
      return { ok: false };
    }
    if (res && res.status === 404) {
      if (statusEl) statusEl.textContent = "";
      setAlert(alertEl, "Bilet bulunamadı veya erişim yetkiniz yok.");
      return { ok: false };
    }
    if (statusEl) statusEl.textContent = "";
    setAlert(alertEl, "PDF bileti alınırken bağlantı hatası oluştu. Lütfen tekrar deneyin.");
    return { ok: false };
  }

  /* ------------------------------------------------------------------ */
  /* Veri Temizleme (Çıkış / Hesap Değişikliği)                         */
  /* ------------------------------------------------------------------ */

  /** QR ve PDF alanı (yan sütun) yalnızca geçerli, düzenlenmiş bilet verisi varken gösterilir. */
  function setDetailAside(show) {
    if (!ui) return;
    if (ui.detAside) ui.detAside.hidden = !show;
    if (ui.detGrid) ui.detGrid.classList.toggle("is-no-aside", !show);
  }

  function clearAllTicketData() {
    state.sessionGen += 1;
    state.listReqId += 1;
    state.detailReqId += 1;
    state.activeTicketId = "";
    state.activeTicketNo = "";
    state.activeDetail = null;
    state.pendingOpenTicketId = "";
    state.page = 1;
    state.total = 0;
    state.totalPages = 0;
    revokeAllBlobUrls();

    if (!ui) return;
    clear(ui.list);
    clear(ui.detBadges);
    clear(ui.detRoute);
    clear(ui.detVoyage);
    clear(ui.detReturn);
    clear(ui.detPassengers);
    clear(ui.detVehicle);
    clear(ui.detEticket);
    if (ui.detLegalList) clear(ui.detLegalList);
    if (ui.detQrImg) {
      ui.detQrImg.hidden = true;
      ui.detQrImg.removeAttribute("src");
    }
    if (ui.detQrMsg) ui.detQrMsg.textContent = "";
    if (ui.detPdfMsg) ui.detPdfMsg.textContent = "";
    if (ui.detPdfViewBtn) ui.detPdfViewBtn.disabled = true;
    if (ui.detPdfDownloadBtn) ui.detPdfDownloadBtn.disabled = true;
    setDetailAside(false);
    state.scope = "all";
    syncScopeTabs();
    setAlert(ui.listAlert, "");
    setAlert(ui.detAlert, "");
    setAlert(ui.detOk, "");
    ui.authGate.hidden = true;
    ui.detailView.hidden = true;
    ui.detailContent.hidden = true;
    ui.detReturnSec.hidden = true;
    ui.detVehicleSec.hidden = true;
    ui.detEticketSec.hidden = true;
    if (ui.detLegalSec) ui.detLegalSec.hidden = true;
    ui.listView.hidden = true;
    ui.pagination.hidden = true;
    ui.emptyBox.hidden = true;
    ui.errorBox.hidden = true;
    ui.loadingBox.hidden = true;
  }

  /* ------------------------------------------------------------------ */
  /* Liste Görünümü                                                     */
  /* ------------------------------------------------------------------ */

  function syncScopeTabs() {
    if (!ui || !ui.tabs) return;
    ui.tabs.forEach(function (btn) {
      var active = btn.getAttribute("data-scope") === state.scope;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
    });
  }

  function showAuthGate() {
    if (!ui) return;
    ui.authGate.hidden = false;
    ui.listView.hidden = true;
    ui.detailView.hidden = true;
  }

  function buildTicketCard(item) {
    var card = el("article", "tk-card");
    if (item.ticketId) card.setAttribute("data-ticket-id", String(item.ticketId));

    // Üst şerit: Taşıyıcı + Kaynak etiketi + Durum rozetleri
    var head = el("div", "tk-card__head");
    var carrierWrap = el("div", "tk-card__carrier-wrap");
    if (item.carrierName) {
      carrierWrap.appendChild(el("span", "tk-card__carrier", item.carrierName));
    }
    var ch = channelLabel(item.salesChannel);
    if (ch) {
      carrierWrap.appendChild(el("span", "tk-channel-chip", ch));
    }
    var tt = formatTripType(item.tripType, item.leg);
    if (tt) {
      carrierWrap.appendChild(el("span", "tk-type-chip", tt));
    }
    head.appendChild(carrierWrap);

    var badges = el("div", "tk-card__badges");
    badges.appendChild(el("span", ticketBadgeClass(item), ticketStatusLabel(item)));
    badges.appendChild(el("span", paymentBadgeClass(item), paymentStatusLabel(item)));
    head.appendChild(badges);
    card.appendChild(head);

    // Güzergah yön bloğu: Kalkış → Varış + Tarih/Saat
    var route = el("div", "tk-card__route");
    var depCol = el("div", "tk-route-end");
    depCol.appendChild(el("span", "tk-route-label", "Kalkış"));
    depCol.appendChild(el("strong", "tk-route-port", item.departurePort || item.routeName || "—"));
    var depDate = formatDateTr(item.departureAt || item.serviceDate);
    var depTime = formatTimeTr(item.departureAt);
    if (depDate || depTime) {
      depCol.appendChild(el("span", "tk-route-time", [depDate, depTime].filter(Boolean).join(" · ")));
    }
    route.appendChild(depCol);

    var arrow = el("div", "tk-route-arrow", "→");
    arrow.setAttribute("aria-hidden", "true");
    route.appendChild(arrow);

    var arrCol = el("div", "tk-route-end is-arrival");
    arrCol.appendChild(el("span", "tk-route-label", "Varış"));
    arrCol.appendChild(el("strong", "tk-route-port", item.arrivalPort || "—"));
    var arrTime = formatTimeTr(item.arrivalAt);
    if (arrTime) {
      arrCol.appendChild(el("span", "tk-route-time", arrTime));
    }
    route.appendChild(arrCol);
    card.appendChild(route);

    // Bilgi satırı: PNR, Bilet No, Yolcu sayısı, Satın alma tarihi, Tutar
    var meta = el("dl", "tk-card__meta");
    if (isActiveTravelDoc(item) && item.pnr) {
      var pnrItem = el("div", "tk-meta-cell");
      pnrItem.appendChild(el("dt", null, "PNR"));
      pnrItem.appendChild(el("dd", "tk-pnr-val", item.pnr));
      meta.appendChild(pnrItem);
    }
    if (item.ticketNo) {
      var noItem = el("div", "tk-meta-cell");
      noItem.appendChild(el("dt", null, "Bilet No"));
      noItem.appendChild(el("dd", null, item.ticketNo));
      meta.appendChild(noItem);
    }
    if (typeof item.passengerCount === "number" && item.passengerCount > 0) {
      var paxItem = el("div", "tk-meta-cell");
      paxItem.appendChild(el("dt", null, "Yolcu"));
      paxItem.appendChild(el("dd", null, item.passengerCount + " Yolcu"));
      meta.appendChild(paxItem);
    }
    if (item.purchasedAt) {
      var buyItem = el("div", "tk-meta-cell");
      buyItem.appendChild(el("dt", null, "Satın Alma"));
      buyItem.appendChild(el("dd", null, formatDateTr(item.purchasedAt)));
      meta.appendChild(buyItem);
    }
    if (item.totalAmount !== null && item.totalAmount !== undefined) {
      var amtItem = el("div", "tk-meta-cell");
      amtItem.appendChild(el("dt", null, "Toplam"));
      amtItem.appendChild(el("dd", "tk-amount-val", formatMoney(item.totalAmount, item.currency)));
      meta.appendChild(amtItem);
    }
    card.appendChild(meta);

    // Alt aksiyon satırı
    var foot = el("div", "tk-card__foot");
    if (item.userMessage) {
      foot.appendChild(el("p", "tk-card__msg", item.userMessage));
    }
    var actions = el("div", "tk-card__actions");
    var detailBtn = el("button", "btn btn-primary tk-card__detail-btn", "Bilet Detayı");
    detailBtn.type = "button";
    detailBtn.addEventListener("click", function () {
      openDetailView(item.ticketId);
    });
    actions.appendChild(detailBtn);
    foot.appendChild(actions);
    card.appendChild(foot);

    return card;
  }

  async function loadList() {
    if (!ui) return;
    if (!isAuthed()) {
      showAuthGate();
      return;
    }

    ui.authGate.hidden = true;
    ui.detailView.hidden = true;
    ui.listView.hidden = false;
    setAlert(ui.listAlert, "");
    ui.emptyBox.hidden = true;
    ui.errorBox.hidden = true;
    ui.pagination.hidden = true;
    clear(ui.list);
    ui.loadingBox.hidden = false;
    syncScopeTabs();

    var s = sessionApi();
    if (!s || !s.call) return;

    var reqId = (state.listReqId += 1);
    var gen = state.sessionGen;
    var query = "?page=" + encodeURIComponent(String(state.page)) +
      "&pageSize=" + encodeURIComponent(String(PAGE_SIZE)) +
      "&scope=" + encodeURIComponent(state.scope);

    var res = await s.call("GET", BASE_API + query);
    if (reqId !== state.listReqId || gen !== state.sessionGen) return;

    ui.loadingBox.hidden = true;

    if (!res || !res.ok) {
      if (res && (res.status === 401 || res.authLost)) {
        showAuthGate();
        return;
      }
      if (res && res.status === 403) {
        ui.errorText.textContent = "Bu işlem için yetkiniz bulunmuyor.";
        ui.errorBox.hidden = false;
        return;
      }
      if (res && res.status === 422) {
        state.scope = "all";
        state.page = 1;
        ui.errorText.textContent = "Geçersiz filtre parametresi algılandı. Lütfen yeniden deneyin.";
        ui.errorBox.hidden = false;
        return;
      }
      ui.errorText.textContent = "Biletler yüklenirken bağlantı hatası oluştu. Lütfen tekrar deneyin.";
      ui.errorBox.hidden = false;
      return;
    }

    var items = Array.isArray(res.data) ? res.data : [];
    var meta = res.meta || {};
    state.total = typeof meta.total === "number" ? meta.total : items.length;
    state.totalPages = typeof meta.totalPages === "number" ? meta.totalPages : (items.length ? 1 : 0);

    if (!items.length) {
      ui.emptyTitle.textContent = SCOPE_EMPTY_TEXT[state.scope] || SCOPE_EMPTY_TEXT.all;
      ui.emptyBox.hidden = false;
      return;
    }

    var frag = document.createDocumentFragment();
    items.forEach(function (item) {
      frag.appendChild(buildTicketCard(item));
    });
    ui.list.appendChild(frag);

    if (state.totalPages > 1) {
      ui.pageMeta.textContent = "Sayfa " + state.page + " / " + state.totalPages + " · Toplam " + state.total + " bilet";
      ui.pagePrev.disabled = state.page <= 1;
      ui.pageNext.disabled = state.page >= state.totalPages;
      ui.pagination.hidden = false;
    }
  }

  /* ------------------------------------------------------------------ */
  /* Bilet Detayı Görünümü                                              */
  /* ------------------------------------------------------------------ */

  function renderDetail(detail) {
    state.activeDetail = detail;
    state.activeTicketId = detail.ticketId || "";
    state.activeTicketNo = detail.ticketNo || "";

    clear(ui.detBadges);
    clear(ui.detRoute);
    clear(ui.detVoyage);
    clear(ui.detReturn);
    clear(ui.detPassengers);
    clear(ui.detVehicle);
    clear(ui.detEticket);
    setAlert(ui.detAlert, "");
    setAlert(ui.detOk, "");

    ui.detBadges.appendChild(el("span", ticketBadgeClass(detail), ticketStatusLabel(detail)));
    ui.detBadges.appendChild(el("span", paymentBadgeClass(detail), paymentStatusLabel(detail)));
    var ch = channelLabel(detail.salesChannel);
    if (ch) ui.detBadges.appendChild(el("span", "tk-channel-chip", ch));

    // Üst güzergah kartı
    var routeRow = el("div", "tk-card__route");
    var depCol = el("div", "tk-route-end");
    depCol.appendChild(el("span", "tk-route-label", "Kalkış Limanı"));
    depCol.appendChild(el("strong", "tk-route-port", detail.departurePort || detail.routeName || "—"));
    var depDt = formatDateTimeTr(detail.departureAt || detail.serviceDate);
    if (depDt) depCol.appendChild(el("span", "tk-route-time", depDt));
    routeRow.appendChild(depCol);

    var arrow = el("div", "tk-route-arrow", "→");
    arrow.setAttribute("aria-hidden", "true");
    routeRow.appendChild(arrow);

    var arrCol = el("div", "tk-route-end is-arrival");
    arrCol.appendChild(el("span", "tk-route-label", "Varış Limanı"));
    arrCol.appendChild(el("strong", "tk-route-port", detail.arrivalPort || "—"));
    var arrDt = formatDateTimeTr(detail.arrivalAt);
    if (arrDt) arrCol.appendChild(el("span", "tk-route-time", arrDt));
    routeRow.appendChild(arrCol);
    ui.detRoute.appendChild(routeRow);

    if (detail.userMessage) {
      ui.detRoute.appendChild(el("p", "tk-detail-msg", detail.userMessage));
    }

    // Sefer ve Bilet Bilgileri
    if (detail.carrierName) appendRow(ui.detVoyage, "Taşıyıcı Firma", detail.carrierName);
    var tt = formatTripType(detail.tripType, detail.leg);
    if (tt) appendRow(ui.detVoyage, "Bilet Türü", tt);
    if (isActiveTravelDoc(detail) && detail.pnr) {
      appendRow(ui.detVoyage, "PNR Numarası", detail.pnr);
    }
    if (detail.ticketNo) appendRow(ui.detVoyage, "Bilet Numarası", detail.ticketNo);
    if (detail.orderNo) appendRow(ui.detVoyage, "Sipariş Numarası", detail.orderNo);
    if (detail.seatInfo) appendRow(ui.detVoyage, "Koltuk Bilgisi", detail.seatInfo);
    if (detail.purchasedAt) appendRow(ui.detVoyage, "Satın Alma Tarihi", formatDateTimeTr(detail.purchasedAt));
    if (isActiveTravelDoc(detail) && detail.issuedAt) {
      appendRow(ui.detVoyage, "Düzenlenme Tarihi", formatDateTimeTr(detail.issuedAt));
    }
    appendRow(ui.detVoyage, "Bilet Durumu", ticketStatusLabel(detail));
    appendRow(ui.detVoyage, "Ödeme Durumu", paymentStatusLabel(detail));
    if (detail.totalAmount !== null && detail.totalAmount !== undefined) {
      appendRow(ui.detVoyage, "Toplam Tutar", formatMoney(detail.totalAmount, detail.currency));
    }

    // Bağlı dönüş / gidiş bileti
    if (detail.returnTicket && detail.returnTicket.ticketId) {
      var rt = detail.returnTicket;
      appendRow(ui.detReturn, "Güzergâh", (rt.departurePort || "—") + " → " + (rt.arrivalPort || "—"));
      if (rt.departureAt) appendRow(ui.detReturn, "Kalkış", formatDateTimeTr(rt.departureAt));
      if (rt.ticketNo) appendRow(ui.detReturn, "Bilet No", rt.ticketNo);
      if (rt.ticketReady && rt.pnr) appendRow(ui.detReturn, "PNR", rt.pnr);
      appendRow(ui.detReturn, "Durum", ticketStatusLabel(rt));
      ui.detReturnSec.hidden = false;
    } else {
      ui.detReturnSec.hidden = true;
    }

    // Yolcular (backend tarafından maskelenmiş haliyle)
    var pax = Array.isArray(detail.passengers) ? detail.passengers : [];
    if (!pax.length) {
      ui.detPassengers.appendChild(el("li", "bk-cart-pax-row", "Yolcu bilgisi bulunmuyor."));
    } else {
      pax.forEach(function (p) {
        var li = el("li", "bk-cart-pax-row");
        li.appendChild(el("span", "bk-cart-pax-row__name", p.fullName || "—"));
        var meta = el("div", "bk-cart-pax-row__meta");
        if (p.type) {
          meta.appendChild(el("span", "bk-pax-card__badge", PAX_TYPE_LABELS[String(p.type).toUpperCase()] || p.type));
        }
        if (p.nationality) meta.appendChild(el("span", null, p.nationality));
        if (p.documentNumberMasked) {
          var docLbl = String(p.documentType || "").toUpperCase() === "NATIONAL_ID" ? "Kimlik: " : "Belge: ";
          meta.appendChild(el("span", "bk-cart-doc-chip", docLbl + p.documentNumberMasked));
        }
        if (p.seatInfo) meta.appendChild(el("span", null, "Koltuk: " + p.seatInfo));
        li.appendChild(meta);
        ui.detPassengers.appendChild(li);
      });
    }

    // Araç bilgisi
    if (detail.vehicle && (detail.vehicle.plate || detail.vehicle.type)) {
      if (detail.vehicle.plate) appendRow(ui.detVehicle, "Plaka", detail.vehicle.plate);
      if (detail.vehicle.type) appendRow(ui.detVehicle, "Araç Türü", detail.vehicle.type);
      ui.detVehicleSec.hidden = false;
    } else {
      ui.detVehicleSec.hidden = true;
    }

    // QR ve PDF paneli: yalnızca aktif düzenlenmiş bilette sunulur (iptal/iade/bekleyen bilet aktif seyahat belgesi değildir)
    var activeDoc = isActiveTravelDoc(detail);
    ui.detEticketSec.hidden = true;
    if (ui.detLegalSec) ui.detLegalSec.hidden = true;
    if (ui.detLegalList) clear(ui.detLegalList);
    ui.detQrImg.hidden = true;
    ui.detQrImg.removeAttribute("src");

    var reqId = state.detailReqId;
    var gen = state.sessionGen;
    var isCurrent = function () { return reqId === state.detailReqId && gen === state.sessionGen; };

    if (!activeDoc) {
      // Geçerli (düzenlenmiş) bilet yok: QR ve PDF alanı hiç gösterilmez; yalnızca durum bilgisi verilir.
      setDetailAside(false);
      ui.detQrMsg.textContent = "";
      ui.detPdfMsg.textContent = "";
      ui.detPdfViewBtn.disabled = true;
      ui.detPdfDownloadBtn.disabled = true;
      var inactiveSt = String(detail.ticketStatus || "").toUpperCase();
      if (!detail.userMessage) {
        ui.detRoute.appendChild(el("p", "tk-detail-msg",
          inactiveSt === "CANCELLED" || inactiveSt === "REFUNDED" || inactiveSt === "REFUND_PENDING"
            ? "İptal veya iade edilmiş biletler aktif seyahat belgesi olarak kullanılamaz."
            : "Biletiniz düzenlendiğinde QR kodu ve PDF belgeniz burada görüntülenecektir."));
      }
      ui.detailContent.hidden = false;
      loadAcceptedLegalArchive(detail.ticketId, isCurrent);
      return;
    }

    setDetailAside(true);
    ui.detQrMsg.hidden = false;
    ui.detPdfViewBtn.disabled = false;
    ui.detPdfDownloadBtn.disabled = false;
    ui.detPdfMsg.textContent = detail.pdfReady
      ? "PDF biletiniz görüntülemeye ve indirmeye hazır."
      : "PDF biletiniz hazırlanıyor.";

    ui.detailContent.hidden = false;

    // QR, E-bilet ve onaylanan sözleşme arşivini yükle
    fetchQrInto(detail.ticketId, ui.detQrImg, ui.detQrMsg, isCurrent);
    loadEticketSummary(detail.ticketId, isCurrent);
    loadAcceptedLegalArchive(detail.ticketId, isCurrent);
  }

  async function loadAcceptedLegalArchive(ticketId, isCurrent) {
    if (!ui || !ui.detLegalSec || !ui.detLegalList) return;
    var s = sessionApi();
    if (!s || !s.call || !UUID_RE.test(String(ticketId || ""))) return;
    var res = await s.call("GET", BASE_API + "/" + encodeURIComponent(ticketId) + "/legal-documents");
    if (!isCurrent()) return;
    if (!res || !res.ok || !res.data || !Array.isArray(res.data.documents) || !res.data.documents.length) {
      clear(ui.detLegalList);
      ui.detLegalSec.hidden = true;
      return;
    }
    clear(ui.detLegalList);
    res.data.documents.forEach(function (doc) {
      var box = el("details", "bk-legal-doc-box");
      var summaryTitle =
        (doc.documentTitle || doc.documentType || "Sözleşme") +
        " (Sürüm: " +
        (doc.documentVersion || "—") +
        (doc.actedAt ? " · Onay: " + formatDateTimeTr(doc.actedAt) : "") +
        ")";
      box.appendChild(el("summary", null, summaryTitle));
      if (doc.transactionDocumentHash) {
        var shortHash = String(doc.transactionDocumentHash).slice(0, 16) + "…";
        box.appendChild(
          el(
            "p",
            "bk-cart-note-muted",
            "İşlem Belge Özeti: " +
              shortHash +
              (doc.renderedAt ? " · Oluşturulma: " + formatDateTimeTr(doc.renderedAt) : "")
          )
        );
      }
      if (doc.renderedContentText) {
        box.appendChild(el("pre", null, doc.renderedContentText));
      } else {
        box.appendChild(el("p", "bk-cart-note-muted", "Bu kayıt için işlem anı sözleşme metni arşivlenmemiştir."));
      }
      ui.detLegalList.appendChild(box);
    });
    ui.detLegalSec.hidden = false;
  }

  async function loadEticketSummary(ticketId, isCurrent) {
    var s = sessionApi();
    if (!s || !s.call) return;
    var res = await s.call("GET", BASE_API + "/" + encodeURIComponent(ticketId) + "/eticket");
    if (!isCurrent()) return;
    if (!res || !res.ok || !res.data) return;
    var d = res.data;
    clear(ui.detEticket);
    if (d.ticketNo) appendRow(ui.detEticket, "E-Bilet No", d.ticketNo);
    if (d.templateVersion) appendRow(ui.detEticket, "Belge Sürümü", d.templateVersion);
    appendRow(ui.detEticket, "QR Durumu", d.qrReady ? "Hazır" : "Hazırlanıyor");
    ui.detEticketSec.hidden = false;
  }

  async function openDetailView(ticketId) {
    if (!ui) return;
    if (!isAuthed()) {
      showAuthGate();
      return;
    }
    if (!UUID_RE.test(String(ticketId || ""))) {
      ui.listView.hidden = true;
      ui.detailView.hidden = false;
      ui.detailContent.hidden = true;
      setAlert(ui.detAlert, "Bilet bulunamadı veya erişim yetkiniz yok.");
      return;
    }

    ui.authGate.hidden = true;
    ui.listView.hidden = true;
    ui.detailView.hidden = false;
    ui.detailContent.hidden = true;
    ui.detLoading.hidden = false;
    setAlert(ui.detAlert, "");
    setAlert(ui.detOk, "");
    // Önceki biletin detay, QR ve PDF izleri yeni isteğe taşınmaz
    state.activeTicketId = "";
    state.activeTicketNo = "";
    state.activeDetail = null;
    setDetailAside(false);
    clear(ui.detBadges);
    clear(ui.detRoute);
    clear(ui.detVoyage);
    clear(ui.detReturn);
    clear(ui.detPassengers);
    clear(ui.detVehicle);
    clear(ui.detEticket);
    if (ui.detLegalList) clear(ui.detLegalList);
    if (ui.detLegalSec) ui.detLegalSec.hidden = true;
    if (ui.detQrImg) {
      ui.detQrImg.hidden = true;
      ui.detQrImg.removeAttribute("src");
    }
    if (ui.detQrMsg) ui.detQrMsg.textContent = "";
    if (ui.detPdfMsg) ui.detPdfMsg.textContent = "";

    var s = sessionApi();
    if (!s || !s.call) return;

    var reqId = (state.detailReqId += 1);
    var gen = state.sessionGen;
    var res = await s.call("GET", BASE_API + "/" + encodeURIComponent(ticketId));
    if (reqId !== state.detailReqId || gen !== state.sessionGen) return;

    ui.detLoading.hidden = true;

    if (!res || !res.ok || !res.data) {
      if (res && (res.status === 401 || res.authLost)) {
        showAuthGate();
        return;
      }
      if (res && res.status === 403) {
        setAlert(ui.detAlert, "Bu bileti görüntüleme yetkiniz bulunmuyor.");
        return;
      }
      if (res && res.status === 404) {
        setAlert(ui.detAlert, "Bilet bulunamadı veya erişim yetkiniz yok.");
        return;
      }
      setAlert(ui.detAlert, "Bilet detayı alınırken bağlantı hatası oluştu. Lütfen tekrar deneyin.");
      return;
    }

    // Yanıt istenen bilete ait değilse (kimlik uyuşmazlığı) detay gösterilmez
    if (!res.data.ticketId || String(res.data.ticketId).toLowerCase() !== String(ticketId).toLowerCase()) {
      setAlert(ui.detAlert, "Bilet bulunamadı veya erişim yetkiniz yok.");
      return;
    }

    renderDetail(res.data);
  }

  /* ------------------------------------------------------------------ */
  /* Panel Açma ve Oturum Yaşam Döngüsü                                 */
  /* ------------------------------------------------------------------ */

  function openTicketsPanel(targetTicketId) {
    // Panel yalnızca app.js içindeki oturum kapısından geçerse açılır; burada yalnızca istek iletilir.
    if (targetTicketId && UUID_RE.test(String(targetTicketId))) {
      state.pendingOpenTicketId = String(targetTicketId);
    }
    document.dispatchEvent(new CustomEvent("tg:open-panel", { detail: { panelId: "biletlerim" } }));
  }

  function onPanelOpen() {
    if (!isAuthed()) {
      // Savunma: oturum kapısı atlanmış olsa bile bilet verisi gösterilmez
      state.panelOpen = false;
      clearAllTicketData();
      document.dispatchEvent(new CustomEvent("tg:close-panel", { detail: { panelId: "biletlerim" } }));
      var sess = sessionApi();
      if (sess && typeof sess.openLogin === "function") {
        sess.openLogin("Biletlerinizi görüntülemek için hesabınıza giriş yapın.");
      }
      return;
    }
    state.panelOpen = true;
    var pendingId = state.pendingOpenTicketId;
    state.pendingOpenTicketId = "";
    if (pendingId && UUID_RE.test(pendingId)) {
      openDetailView(pendingId);
      return;
    }
    state.page = 1;
    loadList();
  }

  /** Panel kapanır veya başka modüle geçilir: liste, detay, QR ve PDF nesne URL'leri temizlenir. */
  function onPanelClose() {
    state.panelOpen = false;
    clearAllTicketData();
  }

  function onAuthStateChange(event) {
    var detail = event && event.detail ? event.detail : {};
    var authed = Boolean(detail.authenticated);
    var uid = String(detail.userId || "");

    if (!authed) {
      state.lastUserId = "";
      clearAllTicketData();
      if (state.panelOpen) {
        showAuthGate();
      }
      return;
    }

    if (state.lastUserId && state.lastUserId !== uid) {
      // Hesap değişti — eski kullanıcının tüm bilet/QR/PDF verilerini temizle
      clearAllTicketData();
    }
    state.lastUserId = uid;

    // Panel açık veya bekleyen bilet linki varsa yükle
    var panel = document.getElementById("biletlerim");
    if (panel && !panel.hidden) {
      if (state.pendingOpenTicketId && UUID_RE.test(state.pendingOpenTicketId)) {
        var tid = state.pendingOpenTicketId;
        state.pendingOpenTicketId = "";
        openDetailView(tid);
      } else if (ui && ui.listView.hidden && ui.detailView.hidden) {
        state.page = 1;
        loadList();
      }
    }
  }

  function checkInitialDeepLink() {
    var params = new URLSearchParams(window.location.search);
    var rawTicket = String(params.get("ticket") || "").trim();
    if (rawTicket && UUID_RE.test(rawTicket)) {
      state.pendingOpenTicketId = rawTicket;
      // Hassas bilet referansını adres çubuğundan temizle
      if (window.history && typeof window.history.replaceState === "function") {
        window.history.replaceState(null, "", window.location.pathname + "#biletlerim");
      }
      openTicketsPanel(rawTicket);
    }
  }

  function init() {
    var panel = document.getElementById("biletlerim");
    if (!panel) return;

    ui = {
      panel: panel,
      authGate: document.getElementById("tk-auth-gate"),
      loginBtn: document.getElementById("tk-login-btn"),
      listView: document.getElementById("tk-list-view"),
      tabs: Array.prototype.slice.call(document.querySelectorAll("#tk-tabs .tk-tab")),
      listAlert: document.getElementById("tk-list-alert"),
      loadingBox: document.getElementById("tk-loading"),
      errorBox: document.getElementById("tk-error"),
      errorText: document.getElementById("tk-error-text"),
      retryBtn: document.getElementById("tk-retry-btn"),
      emptyBox: document.getElementById("tk-empty"),
      emptyTitle: document.getElementById("tk-empty-title"),
      emptyBuyBtn: document.getElementById("tk-empty-buy-btn"),
      emptyBrowseBtn: document.getElementById("tk-empty-browse-btn"),
      list: document.getElementById("tk-list"),
      pagination: document.getElementById("tk-pagination"),
      pageMeta: document.getElementById("tk-page-meta"),
      pagePrev: document.getElementById("tk-page-prev"),
      pageNext: document.getElementById("tk-page-next"),
      detailView: document.getElementById("tk-detail-view"),
      detBackBtn: document.getElementById("tk-detail-back"),
      detBadges: document.getElementById("tk-detail-badges"),
      detAlert: document.getElementById("tk-detail-alert"),
      detOk: document.getElementById("tk-detail-ok"),
      detLoading: document.getElementById("tk-detail-loading"),
      detailContent: document.getElementById("tk-detail-content"),
      detRoute: document.getElementById("tk-detail-route"),
      detGrid: document.querySelector("#tk-detail-content .tk-detail-grid"),
      detAside: document.querySelector("#tk-detail-content .tk-detail-aside"),
      detVoyage: document.getElementById("tk-det-voyage"),
      detReturnSec: document.getElementById("tk-det-return-sec"),
      detReturn: document.getElementById("tk-det-return"),
      detPassengers: document.getElementById("tk-det-passengers"),
      detVehicleSec: document.getElementById("tk-det-vehicle-sec"),
      detVehicle: document.getElementById("tk-det-vehicle"),
      detEticketSec: document.getElementById("tk-det-eticket-sec"),
      detEticket: document.getElementById("tk-det-eticket"),
      detLegalSec: document.getElementById("tk-det-legal-sec"),
      detLegalList: document.getElementById("tk-det-legal-list"),
      detQrImg: document.getElementById("tk-det-qr-img"),
      detQrMsg: document.getElementById("tk-det-qr-msg"),
      detPdfMsg: document.getElementById("tk-det-pdf-msg"),
      detPdfViewBtn: document.getElementById("tk-det-pdf-view"),
      detPdfDownloadBtn: document.getElementById("tk-det-pdf-download"),
    };

    ui.tabs.forEach(function (tab) {
      tab.addEventListener("click", function () {
        var nextScope = tab.getAttribute("data-scope") || "all";
        if (nextScope === state.scope && state.page === 1) {
          loadList();
          return;
        }
        state.scope = nextScope;
        state.page = 1;
        loadList();
      });
    });

    if (ui.retryBtn) ui.retryBtn.addEventListener("click", loadList);
    if (ui.pagePrev) {
      ui.pagePrev.addEventListener("click", function () {
        if (state.page > 1) {
          state.page -= 1;
          loadList();
        }
      });
    }
    if (ui.pageNext) {
      ui.pageNext.addEventListener("click", function () {
        if (state.page < state.totalPages) {
          state.page += 1;
          loadList();
        }
      });
    }
    if (ui.detBackBtn) {
      ui.detBackBtn.addEventListener("click", function () {
        state.activeTicketId = "";
        state.activeDetail = null;
        if (ui.detQrImg) {
          ui.detQrImg.hidden = true;
          ui.detQrImg.removeAttribute("src");
        }
        loadList();
      });
    }
    if (ui.detPdfViewBtn) {
      ui.detPdfViewBtn.addEventListener("click", function () {
        if (!state.activeTicketId) return;
        ui.detPdfViewBtn.disabled = true;
        fetchPdfAction(state.activeTicketId, state.activeTicketNo, "inline", ui.detPdfMsg, ui.detAlert).finally(function () {
          if (state.activeDetail && isActiveTravelDoc(state.activeDetail)) ui.detPdfViewBtn.disabled = false;
        });
      });
    }
    if (ui.detPdfDownloadBtn) {
      ui.detPdfDownloadBtn.addEventListener("click", function () {
        if (!state.activeTicketId) return;
        ui.detPdfDownloadBtn.disabled = true;
        fetchPdfAction(state.activeTicketId, state.activeTicketNo, "attachment", ui.detPdfMsg, ui.detAlert).finally(function () {
          if (state.activeDetail && isActiveTravelDoc(state.activeDetail)) ui.detPdfDownloadBtn.disabled = false;
        });
      });
    }
    if (ui.loginBtn) {
      ui.loginBtn.addEventListener("click", function () {
        var s = sessionApi();
        if (s && typeof s.openLogin === "function") {
          s.openLogin("Biletlerinizi görüntülemek için hesabınıza giriş yapın.");
        }
      });
    }
    if (ui.emptyBuyBtn) {
      ui.emptyBuyBtn.addEventListener("click", function () {
        document.dispatchEvent(new CustomEvent("tg:open-panel", { detail: { panelId: "seferler" } }));
        if (window.TG_WebBooking && typeof window.TG_WebBooking.setMode === "function") {
          window.TG_WebBooking.setMode("buy");
        }
      });
    }
    if (ui.emptyBrowseBtn) {
      ui.emptyBrowseBtn.addEventListener("click", function () {
        document.dispatchEvent(new CustomEvent("tg:open-panel", { detail: { panelId: "seferler" } }));
        if (window.TG_WebBooking && typeof window.TG_WebBooking.setMode === "function") {
          window.TG_WebBooking.setMode("browse");
        }
      });
    }

    document.addEventListener("tg:tickets-open", function (event) {
      var detail = event && event.detail ? event.detail : {};
      openTicketsPanel(detail.ticketId || "");
    });
    document.addEventListener("tg:web-auth-state", onAuthStateChange);

    window.TG_WebTickets = Object.freeze({
      onPanelOpen: onPanelOpen,
      onPanelClose: onPanelClose,
      openList: function () { openTicketsPanel(""); },
      openDetail: function (ticketId) { openTicketsPanel(ticketId); },
      loadQrInto: fetchQrInto,
      fetchPdf: fetchPdfAction,
      clearData: clearAllTicketData,
      ticketStatusLabel: ticketStatusLabel,
      paymentStatusLabel: paymentStatusLabel,
      formatMoney: formatMoney,
      formatDateTime: formatDateTimeTr,
    });

    checkInitialDeepLink();
    if (!panel.hidden) {
      onPanelOpen();
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
