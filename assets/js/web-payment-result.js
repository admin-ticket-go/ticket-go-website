/**
 * TicketGo Web — Sunucu Doğrulamalı Ödeme Sonuç Sayfası (/payment/result?ref=...)
 * - URL'deki outcome parametresine asla güvenmez; yalnızca GET /api/v1/web/tickets/checkout/:ref/status kullanır.
 * - HttpOnly web oturumu (same-origin) + iptalde X-CSRF-Token kullanır.
 * - Tarayıcı depolaması, ham HTML enjeksiyonu ve günlük çıktısı kullanmaz.
 */
(function () {
  "use strict";

  var REF_RE = /^[A-Za-z0-9_-]{3,120}$/;
  var UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  var POLL_DELAYS_MS = [2000, 3000, 5000, 8000, 10000, 10000, 10000, 10000, 10000, 10000, 10000, 10000];
  var CURRENCY_SYMBOLS = { EUR: "€", TRY: "₺", USD: "$" };

  var pollTimer = null;
  var pollAttempt = 0;
  var activeRef = "";
  var verifiedTicketId = "";
  var verifiedTicketNo = "";
  var inFlight = false;
  var terminal = false;

  var ui = null;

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

  function formatMoney(amount, currency) {
    var n = Number(amount);
    if (!isFinite(n)) return "";
    var curr = String(currency || "EUR").toUpperCase();
    var sym = CURRENCY_SYMBOLS[curr] || curr + " ";
    var formatted = n.toFixed(2).replace(".", ",");
    return curr === "TRY" ? formatted + " " + sym : sym + formatted;
  }

  function appendRow(dl, label, value) {
    var row = el("div", "bk-info-row");
    row.appendChild(el("dt", null, label));
    row.appendChild(el("dd", null, value || "—"));
    dl.appendChild(row);
  }

  function stopPolling() {
    if (pollTimer) {
      window.clearTimeout(pollTimer);
      pollTimer = null;
    }
  }

  function scheduleNextPoll() {
    stopPolling();
    if (terminal || document.hidden || pollAttempt >= POLL_DELAYS_MS.length) return;
    var delay = POLL_DELAYS_MS[pollAttempt] || 10000;
    pollAttempt += 1;
    pollTimer = window.setTimeout(function () {
      fetchStatus(false);
    }, delay);
  }

  function normalizeLifecycle(d) {
    if (!d) return "UNKNOWN";
    var raw = String(d.lifecycleStatus || d.outcome || "").toUpperCase();
    var code = String(d.code || "").toUpperCase();
    var payStatus = String(d.paymentStatus || "").toUpperCase();
    var tState = String(d.ticketState || "").toUpperCase();
    var provRes = String(d.providerResult || "").toUpperCase();

    var isManualReview =
      d.manualReview === true ||
      raw === "MANUAL_REVIEW" ||
      raw === "REQUIRES_REVIEW" ||
      code === "PAYMENT_REVIEW_REQUIRED" ||
      code.indexOf("LATE_CAPTURE") !== -1 ||
      payStatus === "REQUIRES_REVIEW" ||
      tState === "MANUAL_REVIEW" ||
      tState === "MANUAL_REVIEW_REQUIRED" ||
      tState === "ISSUE_FAILED";
    if (isManualReview) return "MANUAL_REVIEW";

    var isUnknown =
      raw === "UNKNOWN" ||
      d.reconciliation === true ||
      code === "PAYMENT_RESULT_UNKNOWN" ||
      provRes === "UNKNOWN";
    if (isUnknown) return "UNKNOWN";

    if (
      d.paymentConfirmed === true &&
      (raw === "FAILED" ||
        raw === "CANCELLED" ||
        payStatus === "FAILED" ||
        payStatus === "EXPIRED" ||
        payStatus === "CANCELLED" ||
        provRes === "FAILED")
    ) {
      return "UNKNOWN";
    }

    if (d.paymentConfirmed === true && d.ticketIssued === true && d.ticketReady === true) {
      return "ISSUED";
    }

    if (raw === "ISSUED") {
      return d.paymentConfirmed === true && d.ticketIssued === true && d.ticketReady === true
        ? "ISSUED"
        : "PAYMENT_CONFIRMED_TICKET_PENDING";
    }
    if (raw === "VERIFIED" || raw === "PAYMENT_CONFIRMED_TICKET_PENDING" || d.paymentConfirmed === true) {
      return "PAYMENT_CONFIRMED_TICKET_PENDING";
    }
    if (raw === "FAILED") return "FAILED";
    if (raw === "CANCELLED") return "CANCELLED";
    if (raw === "PENDING") return "PENDING";
    return "UNKNOWN";
  }

  function isConfirmedRetryableFailure(d) {
    if (!d || d.paymentConfirmed === true || d.manualReview === true || d.reconciliation === true) return false;
    if (normalizeLifecycle(d) !== "FAILED") return false;
    var raw = String(d.lifecycleStatus || d.outcome || "").toUpperCase();
    var payStatus = String(d.paymentStatus || "").toUpperCase();
    var provRes = String(d.providerResult || "").toUpperCase();
    if (raw !== "FAILED" || provRes === "UNKNOWN") return false;
    return provRes === "FAILED" || payStatus === "FAILED" || payStatus === "EXPIRED" || payStatus === "CANCELLED";
  }

  function renderStatus(d) {
    var state = normalizeLifecycle(d);
    clear(ui.details);
    clear(ui.total);
    ui.total.hidden = true;
    setAlert(ui.alert, "");
    setAlert(ui.ok, "");
    ui.cancelBtn.hidden = true;
    if (ui.ticketActions) ui.ticketActions.hidden = true;

    appendRow(ui.details, "Sipariş / Ödeme Referansı", d.checkoutId || d.paymentNo || activeRef);
    if (d.orderNo) appendRow(ui.details, "Sipariş No", d.orderNo);
    if (d.ticketNo) appendRow(ui.details, "Bilet No", d.ticketNo);

    var ticketReadyStrict =
      state === "ISSUED" && d.paymentConfirmed === true && d.ticketIssued === true && d.ticketReady === true;
    if (ticketReadyStrict && d.pnr) {
      appendRow(ui.details, "PNR", d.pnr);
    }

    if (d.amount !== undefined && d.amount !== null && isFinite(Number(d.amount))) {
      var curr = String(d.currency || "EUR").toUpperCase();
      ui.total.appendChild(el("span", null, "Ödeme Tutarı (" + curr + ")"));
      ui.total.appendChild(el("span", null, formatMoney(d.amount, curr)));
      ui.total.hidden = false;
    }

    if (state === "ISSUED") {
      terminal = true;
      stopPolling();
      ui.badge.textContent = "Biletiniz hazır";
      ui.badge.className = "bk-quote-badge is-verified";
      ui.statusMsg.textContent = "Biletiniz hazır";
      setAlert(ui.ok, d.pnr ? "Ödemeniz doğrulandı ve biletiniz oluşturuldu (PNR: " + d.pnr + ")." : "Ödemeniz doğrulandı ve biletiniz oluşturuldu.");
      if (ticketReadyStrict && d.ticketId && UUID_RE.test(String(d.ticketId))) {
        verifiedTicketId = String(d.ticketId);
        verifiedTicketNo = String(d.ticketNo || "");
        if (ui.ticketActions) ui.ticketActions.hidden = false;
        if (ui.viewTicketBtn) {
          ui.viewTicketBtn.href = "/?ticket=" + encodeURIComponent(verifiedTicketId) + "#biletlerim";
        }
      }
    } else if (state === "PAYMENT_CONFIRMED_TICKET_PENDING") {
      terminal = false;
      ui.badge.textContent = "Biletiniz hazırlanıyor";
      ui.badge.className = "bk-quote-badge is-verified";
      ui.statusMsg.textContent = "Biletiniz hazırlanıyor";
      setAlert(ui.ok, "Ödemeniz alındı. Biletiniz düzenleniyor. Lütfen tekrar ödeme yapmayınız.");
      scheduleNextPoll();
    } else if (state === "MANUAL_REVIEW" || state === "UNKNOWN") {
      terminal = false;
      ui.badge.textContent = "Ödemeniz inceleniyor";
      ui.badge.className = "bk-quote-badge";
      ui.statusMsg.textContent = "Ödemeniz inceleniyor";
      setAlert(ui.alert, "Ödeme durumunuz doğrulanıyor. Lütfen yeni ödeme başlatmayınız.");
      scheduleNextPoll();
    } else if (state === "PENDING") {
      terminal = false;
      ui.badge.textContent = "Ödeme Bekleniyor";
      ui.badge.className = "bk-quote-badge";
      ui.statusMsg.textContent = "Ödeme sonucunuz bekleniyor.";
      ui.cancelBtn.hidden = false;
      scheduleNextPoll();
    } else if (state === "FAILED") {
      terminal = true;
      stopPolling();
      ui.badge.textContent = "Ödeme tamamlanamadı";
      ui.badge.className = "bk-quote-badge is-blocked";
      ui.statusMsg.textContent = "Ödeme tamamlanamadı";
      setAlert(
        ui.alert,
        isConfirmedRetryableFailure(d)
          ? "Ödeme işlemi reddedildi ve bu deneme kapatıldı. İsterseniz Seferler ekranından yeni bir işlem başlatabilirsiniz."
          : "Ödeme işlemi tamamlanamadı. Yeni ödeme başlatmadan önce hesap ve işlem durumunuzu kontrol ediniz."
      );
    } else if (state === "CANCELLED") {
      terminal = true;
      stopPolling();
      ui.badge.textContent = "İptal Edildi";
      ui.badge.className = "bk-quote-badge is-blocked";
      ui.statusMsg.textContent = "İşlem iptal edildi.";
    } else {
      terminal = false;
      ui.badge.textContent = "Ödemeniz inceleniyor";
      ui.badge.className = "bk-quote-badge";
      ui.statusMsg.textContent = "Ödemeniz inceleniyor";
      setAlert(ui.alert, "Ödeme durumunuz doğrulanıyor. Lütfen yeni ödeme başlatmayınız.");
      scheduleNextPoll();
    }
  }

  async function fetchStatus(manual) {
    if (!activeRef || inFlight) return;
    inFlight = true;
    ui.refreshBtn.disabled = true;
    if (manual) {
      ui.statusMsg.textContent = "Ödeme sonucunuz kontrol ediliyor.";
    }
    try {
      var res = await fetch("/api/v1/web/tickets/checkout/" + encodeURIComponent(activeRef) + "/status", {
        method: "GET",
        credentials: "same-origin",
        headers: { Accept: "application/json" },
      });
      var payload = null;
      try { payload = await res.json(); } catch (_e) { payload = null; }
      inFlight = false;
      ui.refreshBtn.disabled = false;

      if (res.ok && payload && payload.success === true && payload.data) {
        renderStatus(payload.data);
        return;
      }

      if (res.status === 401) {
        terminal = true;
        stopPolling();
        clear(ui.details);
        clear(ui.total);
        ui.total.hidden = true;
        ui.cancelBtn.hidden = true;
        if (ui.ticketActions) ui.ticketActions.hidden = true;
        ui.badge.textContent = "Oturum Gerekli";
        ui.badge.className = "bk-quote-badge is-blocked";
        ui.statusMsg.textContent = "Ödeme sonucunu görüntülemek için hesabınıza giriş yapmanız gerekir.";
        setAlert(ui.alert, "Oturumunuz sona erdi veya giriş yapılmadı. Ana sayfadan giriş yaptıktan sonra bu sayfayı yenileyerek mevcut referansın durumunu sorgulayabilirsiniz.");
        return;
      }

      if (res.status === 403 || res.status === 404) {
        terminal = true;
        stopPolling();
        clear(ui.details);
        clear(ui.total);
        ui.total.hidden = true;
        ui.cancelBtn.hidden = true;
        if (ui.ticketActions) ui.ticketActions.hidden = true;
        ui.badge.textContent = "Kayıt Bulunamadı";
        ui.badge.className = "bk-quote-badge is-blocked";
        ui.statusMsg.textContent = "Bu ödeme referansına erişilemiyor.";
        setAlert(ui.alert, "Ödeme kaydı bulunamadı veya bu hesaba ait değil.");
        return;
      }

      ui.cancelBtn.hidden = true;
      if (ui.ticketActions) ui.ticketActions.hidden = true;
      ui.badge.textContent = "Doğrulanamıyor";
      ui.badge.className = "bk-quote-badge";
      ui.statusMsg.textContent = "Ödeme durumunuz şu anda doğrulanamıyor.";
      setAlert(ui.alert, "Geçici bir sunucu yanıtı alındı. Ağ hatası ödeme reddi değildir; lütfen yeni ödeme başlatmadan durumu tekrar kontrol edin.");
      scheduleNextPoll();
    } catch (_err) {
      inFlight = false;
      ui.refreshBtn.disabled = false;
      ui.cancelBtn.hidden = true;
      if (ui.ticketActions) ui.ticketActions.hidden = true;
      ui.badge.textContent = "Bağlantı Bekleniyor";
      ui.badge.className = "bk-quote-badge";
      ui.statusMsg.textContent = "Ödeme durumunuz şu anda doğrulanamıyor.";
      setAlert(ui.alert, "Bağlantı kurulamadı. Ağ hatası ödeme reddi değildir; lütfen yeni ödeme başlatmadan durumu tekrar kontrol edin.");
      scheduleNextPoll();
    }
  }

  async function cancelCheckout() {
    if (!activeRef || inFlight) return;
    inFlight = true;
    ui.cancelBtn.disabled = true;
    setAlert(ui.alert, "");
    try {
      var csrfRes = await fetch("/api/v1/web/auth/csrf", {
        method: "GET",
        credentials: "same-origin",
        headers: { Accept: "application/json" },
      });
      var csrfJson = await csrfRes.json();
      var csrfToken = (csrfJson && csrfJson.data && csrfJson.data.csrfToken) || "";
      var res = await fetch("/api/v1/web/tickets/checkout/" + encodeURIComponent(activeRef) + "/cancel", {
        method: "POST",
        credentials: "same-origin",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-CSRF-Token": csrfToken,
        },
        body: JSON.stringify({ reason: "Kullanıcı ödeme sonuç ekranından iptal etti" }),
      });
      var payload = null;
      try { payload = await res.json(); } catch (_e) { payload = null; }
      inFlight = false;
      ui.cancelBtn.disabled = false;

      if (res.ok && payload && payload.success === true) {
        fetchStatus(true);
        return;
      }
      var code = (payload && payload.error && payload.error.code) || "";
      if (code === "PAYMENT_RESULT_UNKNOWN") {
        setAlert(ui.alert, "Ödeme sonucu henüz netleşmediği için iptal edilemez. Lütfen durumu kontrol edin.");
      } else if (code === "PAYMENT_ALREADY_CONFIRMED" || code === "CHECKOUT_CANCEL_NOT_ALLOWED") {
        setAlert(ui.alert, "Ödeme doğrulandığı için bu işlem iptal edilemez.");
      } else {
        setAlert(ui.alert, (payload && payload.error && payload.error.message) || "İşlem iptal edilemedi; güncel durumu kontrol edin.");
      }
      fetchStatus(true);
    } catch (_err) {
      inFlight = false;
      ui.cancelBtn.disabled = false;
      setAlert(ui.alert, "İptal isteği sırasında bağlantı kurulamadı. Lütfen durumu kontrol edin.");
    }
  }

  async function downloadVerifiedPdf() {
    if (!verifiedTicketId || !UUID_RE.test(verifiedTicketId) || !ui.downloadPdfBtn) return;
    ui.downloadPdfBtn.disabled = true;
    setAlert(ui.alert, "");
    try {
      var res = await fetch("/api/v1/web/tickets/" + encodeURIComponent(verifiedTicketId) + "/pdf?disposition=attachment", {
        method: "GET",
        credentials: "same-origin",
        headers: { Accept: "application/pdf, application/json" },
      });
      var ct = String(res.headers.get("Content-Type") || "").toLowerCase();
      if (res.status === 200 && ct.indexOf("application/pdf") !== -1) {
        var blob = await res.blob();
        var blobUrl = URL.createObjectURL(blob);
        var cleanNo = verifiedTicketNo.replace(/[^A-Za-z0-9._-]/g, "").slice(0, 48);
        var a = document.createElement("a");
        a.href = blobUrl;
        a.download = "ticketgo-" + (cleanNo || "bilet") + ".pdf";
        a.rel = "noopener noreferrer";
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        window.setTimeout(function () {
          try { URL.revokeObjectURL(blobUrl); } catch (_e) { /* yoksay */ }
        }, 15000);
        setAlert(ui.ok, "PDF biletiniz indirildi.");
        ui.downloadPdfBtn.disabled = false;
        return;
      }
      if (res.status === 202) {
        setAlert(ui.alert, "PDF biletiniz hazırlanıyor. Kısa süre sonra tekrar deneyin.");
      } else if (res.status === 401) {
        setAlert(ui.alert, "PDF biletini indirmek için oturum açmanız gerekir.");
      } else if (res.status === 403 || res.status === 404) {
        setAlert(ui.alert, "Bilet bulunamadı veya erişim yetkiniz yok.");
      } else {
        setAlert(ui.alert, "PDF bileti şu anda indirilemedi. Lütfen tekrar deneyin.");
      }
    } catch (_err) {
      setAlert(ui.alert, "PDF indirilirken bağlantı kurulamadı. Lütfen tekrar deneyin.");
    }
    ui.downloadPdfBtn.disabled = false;
  }

  function init() {
    ui = {
      badge: document.getElementById("pr-badge"),
      alert: document.getElementById("pr-alert"),
      ok: document.getElementById("pr-ok"),
      statusMsg: document.getElementById("pr-status-msg"),
      details: document.getElementById("pr-details"),
      total: document.getElementById("pr-total"),
      ticketActions: document.getElementById("pr-ticket-actions"),
      viewTicketBtn: document.getElementById("pr-view-ticket-btn"),
      downloadPdfBtn: document.getElementById("pr-download-pdf-btn"),
      refreshBtn: document.getElementById("pr-refresh-btn"),
      cancelBtn: document.getElementById("pr-cancel-btn"),
    };

    if (ui.downloadPdfBtn) {
      ui.downloadPdfBtn.addEventListener("click", downloadVerifiedPdf);
    }

    var params = new URLSearchParams(window.location.search);
    var rawRef = String(params.get("ref") || "").trim();
    if (!REF_RE.test(rawRef)) {
      terminal = true;
      ui.badge.textContent = "Referans Eksik";
      ui.badge.className = "bk-quote-badge";
      ui.statusMsg.textContent = "Geçerli bir ödeme referansı bulunamadı.";
      setAlert(ui.alert, "Ödeme referansı eksik veya geçersiz. İşlem durumunuzu Hesabım > Biletlerim ekranından kontrol edebilirsiniz.");
      ui.refreshBtn.hidden = true;
      ui.cancelBtn.hidden = true;
      if (ui.ticketActions) ui.ticketActions.hidden = true;
      return;
    }
    activeRef = rawRef;

    ui.refreshBtn.addEventListener("click", function () {
      pollAttempt = 0;
      fetchStatus(true);
    });
    ui.cancelBtn.addEventListener("click", cancelCheckout);
    document.addEventListener("visibilitychange", function () {
      if (document.hidden) {
        stopPolling();
      } else if (!terminal && activeRef) {
        fetchStatus(false);
      }
    });

    fetchStatus(true);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
