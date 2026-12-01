/**
 * TicketGo Web — Feribot Bileti Satın Alma (Adım 1: Sefer Seçimi + Web Quote, Adım 2: Yolcu ve Belge Bilgileri)
 * Mevcut TG_Voyages, TG_WebSession (HttpOnly çerez + CSRF), POST /api/v1/web/tickets/quote
 * ve GET /api/v1/web/profile altyapısını kullanır.
 * Gerçek rezervasyon, ödeme veya bilet oluşturma çağrısı yapmaz; kişisel verileri tarayıcı depolamasına yazmaz.
 */
(function () {
  "use strict";

  var QUOTE_ENDPOINT = "/api/v1/web/tickets/quote";
  var LEGAL_PREVIEW_ENDPOINT = "/api/v1/web/tickets/legal/preview";
  var CHECKOUT_ENDPOINT = "/api/v1/web/tickets/checkout";
  var PROFILE_ENDPOINT = "/api/v1/web/profile";
  var LEGAL_DOCS_ENDPOINT = "/api/v1/web/auth/legal/documents?locale=tr";
  var LEGAL_PREVIEW_TTL_MS = 15 * 60 * 1000;
  var PAY_POLL_DELAYS_MS = [2000, 3000, 5000, 8000, 10000, 10000, 10000, 10000, 10000, 10000];
  var PLACEHOLDER_BILLING = { "-": 1, "--": 1, ".": 1, "n/a": 1, "na": 1, "none": 1, "null": 1, "undefined": 1, "yok": 1, "bilinmiyor": 1, "unknown": 1, "test": 1, "test address": 1, "ticket-go": 1, "ticketgo": 1 };
  var MAX_PASSENGERS = 20;
  var DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  var TIME_RE = /^(\d{2}):(\d{2})$/;
  var PASSPORT_RE = /^[A-Z0-9]{5,20}$/;
  var NO_PRICE = "Fiyat bilgisi yok";

  var CATEGORY_LABELS = {
    ADULT: "Yetişkin",
    CHILD: "Çocuk",
    INFANT: "Bebek",
    SENIOR: "65+ Yaş",
  };

  var COUNTRIES = [
    { code: "TR", label: "Türkiye (TR)" },
    { code: "GR", label: "Yunanistan (GR)" },
    { code: "DE", label: "Almanya (DE)" },
    { code: "GB", label: "Birleşik Krallık (GB)" },
    { code: "NL", label: "Hollanda (NL)" },
    { code: "FR", label: "Fransa (FR)" },
    { code: "IT", label: "İtalya (IT)" },
    { code: "US", label: "ABD (US)" },
    { code: "OTHER", label: "Diğer Ülke (ISO-2)" },
  ];

  var INTL_PORT_RE = /(kos|samos|vathi|patmos|rodos|rhodes|midilli|lesvos|sakız|sakiz|chios|leros|kalymnos|symi|simi|meis|kastellorizo|mykonos|santorini|athens|piraeus)/i;

  var ERROR_MESSAGES = {
    UNAUTHENTICATED: "Sunucu fiyat doğrulaması için lütfen giriş yapın.",
    SESSION_REVOKED: "Oturumunuz sonlandırıldı. Devam etmek için yeniden giriş yapın.",
    FARE_NOT_AVAILABLE: "Seçilen sefer veya yolcu kategorisi için güncel fiyat bulunamadı.",
    CURRENCY_MISMATCH: "Seçilen seferlerin para birimleri uyuşmuyor.",
    PRICE_CHANGED: "Sefer fiyatı güncellendi. Lütfen yeni tutarı kontrol edin.",
    QUOTE_EXPIRED: "Fiyat teklifinin geçerlilik süresi doldu. Lütfen fiyatı yeniden doğrulayın.",
    RETURN_TRIP_UNAVAILABLE: "Seçilen dönüş seferi artık müsait değil.",
    RETURN_TRIP_NOT_AVAILABLE: "Seçilen dönüş seferi artık satışa açık değil.",
    RETURN_TRIP_ROUTE_MISMATCH: "Dönüş seferi gidiş güzergâhının ters yönünde olmalıdır.",
    RETURN_TRIP_INVALID_TIMING: "Dönüş seferinin tarih veya saati gidiş seferi ile uyumlu değil.",
    RETURN_TRIP_TIMING_MISMATCH: "Dönüş seferinin tarih veya saati seçilen ürün türü ile uyumlu değil.",
    RETURN_TRIP_BEFORE_OUTBOUND: "Dönüş seferi gidiş seferinden önce olamaz.",
    VEHICLE_FARE_NOT_AVAILABLE: "Seçilen araç kategorisi için bu seferde fiyat bulunamadı.",
    CAMPAIGN_CHANNEL: "Bu kampanya kodu web satış kanalında geçerli değil.",
    CAMPAIGN_NOT_ELIGIBLE: "Girilen kampanya veya kupon kodu bu seçim için uygun değil.",
    RATE_LIMIT_EXCEEDED: "Çok fazla fiyat doğrulama isteği gönderildi. Lütfen biraz bekleyip tekrar deneyin.",
    VALIDATION_ERROR: "Sefer veya yolcu bilgileri doğrulanamadı. Lütfen seçimlerinizi kontrol edin.",
    LEGAL_TRANSACTION_DOCUMENT_REQUIRED: "İşleme özel Ön Bilgilendirme Formu ve Mesafeli Satış Sözleşmesi özeti oluşturulmadan ödeme başlatılamaz. Lütfen güncel sözleşmeleri inceleyip onaylayın.",
    LEGAL_TRANSACTION_DOCUMENT_HASH_MISMATCH: "Sipariş, fiyat, yolcu veya fatura bilgileri değiştiği için işleme özel sözleşme özeti uyuşmadı. Güncel sözleşmeler yeniden oluşturuldu; lütfen inceleyip yeniden onaylayın.",
    LEGAL_TRANSACTION_DOCUMENT_EXPIRED: "İşleme özel sözleşme önizlemesinin 15 dakikalık geçerlilik süresi doldu. Lütfen güncel sözleşmeleri yenileyip yeniden onaylayın.",
    LEGAL_PURCHASE_DOCUMENTS_NOT_READY: "Satın alma hukuki belgeleri (Ön Bilgilendirme Formu ve Mesafeli Satış Sözleşmesi) henüz onaylanmadığı için ödeme başlatılamaz.",
    PURCHASE_LEGAL_DOCUMENTS_NOT_APPROVED: "Satın alma hukuki belgeleri (Ön Bilgilendirme Formu ve Mesafeli Satış Sözleşmesi) henüz onaylanmadığı için ödeme başlatılamaz.",
    LEGAL_DOCUMENT_VERSION_MISMATCH: "Hukuki sözleşme sürümü güncellendi. Lütfen güncel belgeleri inceleyip yeniden onaylayın.",
    LEGAL_DOCUMENT_HASH_MISMATCH: "Hukuki sözleşme içeriği güncellendi. Lütfen güncel belgeleri inceleyip yeniden onaylayın.",
    LEGAL_CONTRACT_DYNAMIC_DATA_MISSING: "Sözleşmede yer alacak sefer, iptal/iade veya fatura bilgileri eksik olduğu için satın alma başlatılamaz.",
    LEGAL_UNRESOLVED_PLACEHOLDER: "İşleme özel sözleşme metninde tamamlanmamış dinamik alan kaldığı için satın alma başlatılamaz.",
  };

  var ui = null;
  var expiryTimer = null;
  var expiryDeadlineTimer = null;
  var legalPreviewExpiryTimer = null;
  var billingPreviewTimer = null;

  var state = {
    mode: "browse",
    step: 1,
    voyages: [],
    loaded: false,
    loading: false,
    loadError: "",
    ports: [],
    routesByFrom: {},
    tripType: "one_way",
    fromKey: "",
    toKey: "",
    date: "",
    returnDate: "",
    pax: { ADULT: 1, CHILD: 0, INFANT: 0 },
    campaignCode: "",
    searchActive: false,
    outboundMatches: [],
    returnMatches: [],
    selectedOutbound: null,
    selectedReturn: null,
    prelimPricing: null,
    serverQuote: null,
    quoteSeq: 0,
    quoteInFlight: false,
    quoteExpired: false,
    quoteExpiresAtMs: 0,
    priceJustChanged: false,
    pendingAfterLogin: false,
    // Adım 2, 3 & 4: Geçici bellek içi yolcu formları, sepet ve ödeme durumu (depolamaya asla yazılmaz)
    passengerForms: [],
    paxSessionGen: 0,
    lastAuthUserKey: "",
    cartContact: null,
    cartLegalDocs: null,
    webPurchaseReady: false,
    approvedPreInfoDoc: null,
    approvedDistanceDoc: null,
    renderedLegalPreview: null,
    legalPreviewSeq: 0,
    legalPreviewInFlight: false,
    legalPreviewExpired: false,
    legalPreviewExpiresAtMs: 0,
    legalPreviewContextKey: "",
    billing: { address: "", city: "", country: "" },
    cartActionBusy: false,
    checkoutIdempotencyKey: "",
    activeCheckout: null,
    payPollTimer: null,
    payPollAttempt: 0,
    payInFlight: false,
  };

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

  function voyagesApi() {
    return window.TG_Voyages || null;
  }

  function sessionApi() {
    return window.TG_WebSession || null;
  }

  function isAuthed() {
    var s = sessionApi();
    return Boolean(s && s.isAuthenticated && s.isAuthenticated());
  }

  function currentUserKey() {
    var s = sessionApi();
    var u = s && s.user ? s.user() : null;
    if (!u) return "";
    return String(u.id || u.username || u.email || "");
  }

  function todayStr() {
    var api = voyagesApi();
    return api && api.istanbulToday ? api.istanbulToday() : new Date().toISOString().slice(0, 10);
  }

  function numVal(v) {
    if (v === null || v === undefined || v === "") return null;
    var n = Number(v);
    return isFinite(n) ? n : null;
  }

  function formatMoney(amount, currency) {
    var n = numVal(amount);
    if (n === null) return null;
    var api = voyagesApi();
    if (api && api.formatMoney) return api.formatMoney(n, currency);
    return n.toFixed(2).replace(".", ",") + (currency ? " " + currency : "");
  }

  function formatFareDisplay(amount, currency, forceFree) {
    var n = numVal(amount);
    if (n === null) {
      return { text: NO_PRICE, missing: true, free: false };
    }
    var formatted = formatMoney(n, currency);
    if (forceFree === true || n === 0) {
      return { text: "Ücretsiz (" + formatted + ")", missing: false, free: true };
    }
    return { text: formatted, missing: false, free: false };
  }

  function formatDate(dateStr) {
    var api = voyagesApi();
    return api && api.formatDate ? api.formatDate(dateStr) : dateStr;
  }

  function formatDuration(min) {
    var api = voyagesApi();
    if (api && api.formatDuration) return api.formatDuration(min);
    return min ? min + " dk" : "";
  }

  function parseMinutes(hhmm) {
    if (typeof hhmm !== "string") return null;
    var m = TIME_RE.exec(hhmm.trim());
    if (!m) return null;
    return Number(m[1]) * 60 + Number(m[2]);
  }

  function outboundArrivalMinutes(v) {
    if (!v) return null;
    var arrMin = parseMinutes(v.arrTime);
    if (arrMin !== null) return arrMin;
    var depMin = parseMinutes(v.time);
    if (depMin !== null && typeof v.duration === "number" && isFinite(v.duration)) {
      return depMin + v.duration;
    }
    return depMin;
  }

  function portKey(port) {
    if (!port) return "";
    return (port.code || port.port || "").toLowerCase();
  }

  function portLabel(port) {
    if (!port) return "";
    return port.port || port.code || "";
  }

  function setAlert(node, msg) {
    if (!node) return;
    if (!msg) {
      node.textContent = "";
      node.hidden = true;
    } else {
      node.textContent = msg;
      node.hidden = false;
    }
  }

  function setStatus(msg) {
    if (ui && ui.status) ui.status.textContent = msg || "";
  }

  function safeIssuanceMessage(block) {
    if (block && typeof block.message === "string" && block.message.trim().length > 0 && block.message.trim().length <= 220) {
      var clean = block.message.trim();
      if (!/stack|error:|exception|sql|prisma|http/i.test(clean)) {
        return clean;
      }
    }
    return "Bu sefer veya seçilen ürün türü şu anda web üzerinden biletlemeye uygun değil. Farklı bir sefer veya seyahat türü seçebilirsiniz.";
  }

  function isPassportRequiredRoute(outbound) {
    if (!outbound) return false;
    var providerId = String(outbound.providerId || "").trim().toLowerCase();
    var providerName = String(outbound.providerName || "");
    var company = String(outbound.company || "");
    var fromName = String((outbound.from && outbound.from.port) || "");
    var toName = String((outbound.to && outbound.to.port) || "");
    if (providerId === "dentur" || providerId.indexOf("dentur") === 0) return true;
    if (/dentur/i.test(providerName) || /dentur/i.test(company)) return true;
    if (INTL_PORT_RE.test(fromName) || INTL_PORT_RE.test(toName)) return true;
    return false;
  }

  function isValidTurkishId(raw) {
    var s = String(raw || "").trim();
    if (!/^[1-9]\d{10}$/.test(s)) return false;
    var d = s.split("").map(Number);
    var odd = d[0] + d[2] + d[4] + d[6] + d[8];
    var even = d[1] + d[3] + d[5] + d[7];
    var c10 = ((odd * 7 - even) % 10 + 10) % 10;
    if (c10 !== d[9]) return false;
    var sum10 = d.slice(0, 10).reduce(function (a, b) { return a + b; }, 0);
    return sum10 % 10 === d[10];
  }

  function ageYearsOnDate(birthIso, refIso) {
    if (!DATE_RE.test(birthIso) || !DATE_RE.test(refIso)) return null;
    var b = birthIso.split("-").map(Number);
    var r = refIso.split("-").map(Number);
    var age = r[0] - b[0];
    if (r[1] < b[1] || (r[1] === b[1] && r[2] < b[2])) age -= 1;
    return age;
  }

  /* ------------------------------------------------------------------ */
  /* Adım Çubuğu (1: Sefer, 2: Yolcu, 3: Sepet, 4: Ödeme, 5: Bilet)     */
  /* ------------------------------------------------------------------ */

  function setBookingStep(step) {
    state.step = step === 5 ? 5 : step === 4 ? 4 : step === 3 ? 3 : step === 2 ? 2 : 1;
    if (!ui) return;
    var isStep1 = state.step === 1;
    var isStep2 = state.step === 2;
    var isStep3 = state.step === 3;
    var isStep4 = state.step === 4;
    var isStep5 = state.step === 5;
    ui.searchForm.hidden = !isStep1;
    ui.results.hidden = !isStep1 || !state.searchActive || !state.outboundMatches.length;
    ui.summary.hidden = !isStep1 || !state.selectedOutbound;
    ui.paxView.hidden = !isStep2;
    if (ui.cartView) ui.cartView.hidden = !isStep3;
    if (ui.payView) ui.payView.hidden = !isStep4;
    if (ui.ticketView) ui.ticketView.hidden = !isStep5;
    if (!isStep4) stopPayPolling();

    var ticketDone = Boolean(
      state.activeCheckout &&
        normalizeCheckoutOutcome(state.activeCheckout) === "ISSUED" &&
        state.activeCheckout.paymentConfirmed === true &&
        state.activeCheckout.ticketIssued === true &&
        state.activeCheckout.ticketReady === true
    );

    if (ui.stepperItems) {
      ui.stepperItems.forEach(function (li) {
        var n = Number(li.getAttribute("data-step"));
        li.classList.remove("is-active", "is-done");
        li.removeAttribute("aria-current");
        if (n === 5) {
          li.classList.toggle("is-locked", !ticketDone && !isStep5);
          if (isStep5 || ticketDone) {
            li.removeAttribute("aria-disabled");
            li.classList.add("is-active");
            li.setAttribute("aria-current", "step");
          } else {
            li.setAttribute("aria-disabled", "true");
          }
          return;
        }
        if (n === state.step && !isStep5 && !ticketDone) {
          li.classList.add("is-active");
          li.setAttribute("aria-current", "step");
        } else if (n < state.step || isStep5 || (ticketDone && n <= 4)) {
          li.classList.add("is-done");
        }
      });
    }

    if (isStep2) {
      syncPassengerForms();
      renderPassengerCards();
      renderPaxSummary();
      setAlert(ui.paxAlert, "");
      setAlert(ui.paxOk, "");
      setAlert(ui.cartNote, "");
    } else if (isStep3) {
      invalidateLegalPreview(true);
      if (ui.legalPreinfo) ui.legalPreinfo.checked = false;
      if (ui.legalCarrier) ui.legalCarrier.checked = false;
      setAlert(ui.cartAlert, "");
      setAlert(ui.cartOk, "");
      setAlert(ui.paymentNote, "");
      renderCartView();
      Promise.all([loadCartContact(), loadCartLegalDocs()]).then(function () {
        if (state.step === 3 && state.webPurchaseReady && state.serverQuote && !isQuoteBlocked(state.serverQuote) && !state.quoteExpired) {
          requestLegalPreview({ reason: "enter_cart" });
        }
      });
    } else if (isStep4) {
      renderPaymentView();
    }
  }

  /* ------------------------------------------------------------------ */
  /* Canlı sefer verilerini mevcut TG_Voyages üzerinden yükle           */
  /* ------------------------------------------------------------------ */

  function loadAllVoyages(force) {
    var api = voyagesApi();
    if (!api || !api.loadPage || !api.normalize) {
      state.loadError = "Sefer servisi başlatılamadı.";
      return Promise.reject(new Error(state.loadError));
    }
    if (state.loaded && !force && state.voyages.length) {
      return Promise.resolve(state.voyages);
    }
    state.loading = true;
    state.loadError = "";
    setStatus("Güncel liman ve sefer bilgileri yükleniyor…");

    return api
      .loadPage(1, !!force)
      .then(function (res) {
        var pag = (res && (res.pagination || res.meta)) || { totalPages: 1 };
        var totalPages = Math.min(Number(pag.totalPages) || 1, 5);
        var pages = [Promise.resolve(res)];
        for (var p = 2; p <= totalPages; p += 1) {
          pages.push(api.loadPage(p, !!force));
        }
        return Promise.all(pages);
      })
      .then(function (results) {
        var seen = {};
        var normalized = [];
        results.forEach(function (r) {
          var raw = r && Array.isArray(r.outbound) ? r.outbound : r && Array.isArray(r.items) ? r.items : [];
          raw.forEach(function (item) {
            var n = api.normalize(item);
            if (!n || seen[n.id]) return;
            seen[n.id] = true;
            normalized.push(n);
          });
        });
        normalized.sort(function (a, b) {
          return a.sortTs - b.sortTs;
        });
        state.voyages = normalized;
        state.loaded = true;
        state.loading = false;
        rebuildPortGraph();
        renderPortSelects();
        if (normalized.length) {
          setStatus(normalized.length + " aktif sefer ve " + state.ports.length + " liman yüklendi.");
        } else {
          setStatus("Aktif sefer bulunamadı.");
        }
        return normalized;
      })
      .catch(function (err) {
        state.loading = false;
        state.loadError =
          (err && err.message) || "Sefer servisine şu anda ulaşılamıyor. Lütfen tekrar deneyin.";
        setStatus("");
        throw err;
      });
  }

  function rebuildPortGraph() {
    var portMap = {};
    var routes = {};
    state.voyages.forEach(function (v) {
      var fk = portKey(v.from);
      var tk = portKey(v.to);
      if (!fk || !tk) return;
      if (!portMap[fk]) portMap[fk] = { key: fk, label: portLabel(v.from) };
      if (!portMap[tk]) portMap[tk] = { key: tk, label: portLabel(v.to) };
      if (!routes[fk]) routes[fk] = {};
      routes[fk][tk] = portMap[tk];
    });
    state.ports = Object.keys(routes)
      .map(function (k) {
        return portMap[k];
      })
      .sort(function (a, b) {
        return a.label.localeCompare(b.label, "tr");
      });
    state.routesByFrom = routes;
  }

  function renderPortSelects() {
    if (!ui) return;
    var prevFrom = state.fromKey;
    var prevTo = state.toKey;

    clear(ui.from);
    if (!state.ports.length) {
      var emptyOpt = el("option", null, "Aktif kalkış limanı bulunamadı");
      emptyOpt.value = "";
      ui.from.appendChild(emptyOpt);
      ui.from.disabled = true;
    } else {
      var defOpt = el("option", null, "Kalkış limanı seçin");
      defOpt.value = "";
      ui.from.appendChild(defOpt);
      state.ports.forEach(function (p) {
        var opt = el("option", null, p.label);
        opt.value = p.key;
        ui.from.appendChild(opt);
      });
      ui.from.disabled = false;
    }

    if (prevFrom && state.routesByFrom[prevFrom]) {
      ui.from.value = prevFrom;
      state.fromKey = prevFrom;
    } else {
      ui.from.value = "";
      state.fromKey = "";
    }
    renderToSelect(prevTo);
  }

  function renderToSelect(preferredTo) {
    if (!ui) return;
    clear(ui.to);
    var destMap = state.fromKey ? state.routesByFrom[state.fromKey] : null;
    var dests = destMap
      ? Object.keys(destMap)
          .map(function (k) {
            return destMap[k];
          })
          .sort(function (a, b) {
            return a.label.localeCompare(b.label, "tr");
          })
      : [];

    if (!state.fromKey || !dests.length) {
      var ph = el("option", null, state.fromKey ? "Bu limandan geçerli varış bulunamadı" : "Önce kalkış limanı seçin");
      ph.value = "";
      ui.to.appendChild(ph);
      ui.to.disabled = true;
      state.toKey = "";
      return;
    }

    var def = el("option", null, "Varış limanı seçin");
    def.value = "";
    ui.to.appendChild(def);
    dests.forEach(function (p) {
      var opt = el("option", null, p.label);
      opt.value = p.key;
      ui.to.appendChild(opt);
    });
    ui.to.disabled = false;

    if (preferredTo && destMap[preferredTo]) {
      ui.to.value = preferredTo;
      state.toKey = preferredTo;
    } else if (dests.length === 1) {
      ui.to.value = dests[0].key;
      state.toKey = dests[0].key;
    } else {
      ui.to.value = "";
      state.toKey = "";
    }
  }

  /* ------------------------------------------------------------------ */
  /* Ön Fiyat Hesabı                                                    */
  /* ------------------------------------------------------------------ */

  function effectiveTripMode() {
    if (state.tripType === "open_return") return "open_return";
    if (state.tripType === "round_trip") {
      if (state.returnDate && state.date && state.returnDate === state.date) {
        return "round_trip_same_day";
      }
      return "round_trip_different_day";
    }
    return "one_way";
  }

  function tripTypeLabel(mode) {
    if (mode === "round_trip_same_day") return "Gidiş-Dönüş (Aynı Gün)";
    if (mode === "round_trip_different_day") return "Gidiş-Dönüş (Farklı Gün)";
    if (mode === "open_return") return "Gidiş-Açık Dönüş";
    return "Tek Yön";
  }

  function fareByCategory(voyage, category) {
    if (!voyage || !Array.isArray(voyage.fares)) return null;
    for (var i = 0; i < voyage.fares.length; i += 1) {
      if (voyage.fares[i].category === category) return voyage.fares[i];
    }
    return null;
  }

  function unitAmountForMode(fareEntry, mode) {
    if (!fareEntry) return null;
    if (mode === "one_way") return fareEntry.oneWay;
    if (mode === "round_trip_same_day") return fareEntry.sameDay;
    if (mode === "round_trip_different_day") return fareEntry.diffDay;
    if (mode === "open_return") return fareEntry.openReturn;
    return null;
  }

  function productSupport(voyage, mode) {
    if (!voyage) return { supported: false, reason: "Sefer bilgisi eksik." };
    var totalPax = state.pax.ADULT + state.pax.CHILD + state.pax.INFANT;
    var avail = voyage.sellableSeats !== null ? voyage.sellableSeats : voyage.remainingSeats;
    if (avail !== null && avail < totalPax) {
      return {
        supported: false,
        reason: avail <= 0 ? "Bu seferde boş koltuk bulunmuyor." : "Yeterli kontenjan yok (kalan: " + avail + ").",
      };
    }
    if (mode === "open_return" && (!voyage.types || !voyage.types.openReturn)) {
      return {
        supported: false,
        reason: "Bu taşıyıcı bu seferde Gidiş-Açık Dönüş ürününü desteklemiyor.",
      };
    }
    if ((mode === "round_trip_same_day" || mode === "round_trip_different_day") && (!voyage.types || !voyage.types.roundTrip)) {
      return {
        supported: false,
        reason: "Bu seferde gidiş-dönüş tarifesi bulunmuyor.",
      };
    }
    return { supported: true, reason: "" };
  }

  function calculatePreliminaryPricing(outbound, mode) {
    var support = productSupport(outbound, mode);
    var currency = (outbound && outbound.currency) || "";
    var lines = [];
    var subtotal = 0;
    var missingCategory = "";

    ["ADULT", "CHILD", "INFANT"].forEach(function (cat) {
      var count = state.pax[cat] || 0;
      var entry = fareByCategory(outbound, cat);
      var unit = unitAmountForMode(entry, mode);
      var catCurrency = (entry && entry.currency) || currency;
      if (!currency && catCurrency) currency = catCurrency;
      var label = (entry && entry.label) || CATEGORY_LABELS[cat] || cat;
      var lineTotal = count > 0 && unit !== null ? unit * count : null;
      if (count > 0 && unit === null && !missingCategory) {
        missingCategory = label;
      }
      if (lineTotal !== null) subtotal += lineTotal;
      lines.push({
        category: cat,
        label: label,
        count: count,
        unit: unit,
        total: lineTotal,
        free: unit === 0,
        currency: catCurrency,
      });
    });

    var complete = support.supported && !missingCategory;
    return {
      mode: mode,
      supported: support.supported,
      unsupportedReason: support.reason,
      missingCategory: missingCategory,
      complete: complete,
      currency: currency,
      lines: lines,
      subtotal: complete ? subtotal : null,
      total: complete ? subtotal : null,
    };
  }

  /* ------------------------------------------------------------------ */
  /* Sunucu Web Quote API (POST /api/v1/web/tickets/quote)              */
  /* ------------------------------------------------------------------ */

  function stopExpiryTimer() {
    if (expiryTimer) {
      window.clearInterval(expiryTimer);
      expiryTimer = null;
    }
    if (expiryDeadlineTimer) {
      window.clearTimeout(expiryDeadlineTimer);
      expiryDeadlineTimer = null;
    }
  }

  function invalidateServerQuote(keepAlerts) {
    state.quoteSeq += 1;
    state.serverQuote = null;
    state.quoteInFlight = false;
    state.quoteExpired = false;
    state.quoteExpiresAtMs = 0;
    state.priceJustChanged = false;
    invalidateLegalPreview(true);
    stopExpiryTimer();
    if (!ui) return;
    ui.reverifyBtn.disabled = false;
    if (ui.paxReverifyBtn) ui.paxReverifyBtn.disabled = false;
    if (!keepAlerts) {
      setAlert(ui.priceAlert, "");
      setAlert(ui.priceOk, "");
      setAlert(ui.nextNote, "");
      setAlert(ui.paxAlert, "");
      setAlert(ui.paxOk, "");
      setAlert(ui.cartNote, "");
    }
  }

  function updateExpiryCountdown() {
    if (!ui || !state.serverQuote || !state.quoteExpiresAtMs) return;
    var remainingMs = state.quoteExpiresAtMs - Date.now();
    if (remainingMs <= 0) {
      stopExpiryTimer();
      state.quoteExpired = true;
      var expiredText = "Teklif süresi doldu";
      ui.quoteExpiry.textContent = expiredText;
      ui.quoteExpiry.hidden = false;
      ui.quoteBadge.textContent = "Teklif Süresi Doldu";
      ui.quoteBadge.className = "bk-quote-badge is-blocked";
      ui.continueBtn.disabled = true;
      if (ui.paxExpiry) {
        ui.paxExpiry.textContent = expiredText;
        ui.paxExpiry.hidden = false;
      }
      if (ui.paxBadge) {
        ui.paxBadge.textContent = "Teklif Süresi Doldu";
        ui.paxBadge.className = "bk-quote-badge is-blocked";
      }
      if (ui.toCartBtn) ui.toCartBtn.disabled = true;
      if (ui.cartExpiry) {
        ui.cartExpiry.textContent = expiredText;
        ui.cartExpiry.hidden = false;
      }
      if (ui.cartBadge) {
        ui.cartBadge.textContent = "Teklif Süresi Doldu";
        ui.cartBadge.className = "bk-quote-badge is-blocked";
      }
      if (ui.toPaymentBtn) ui.toPaymentBtn.disabled = true;
      var msg = "Fiyat teklifinin geçerlilik süresi doldu. Devam etmek için fiyatı yeniden doğrulayın.";
      setAlert(ui.priceOk, "");
      setAlert(ui.priceAlert, msg);
      if (state.step === 2) {
        setAlert(ui.paxOk, "");
        setAlert(ui.paxAlert, msg);
      } else if (state.step === 3) {
        setAlert(ui.cartOk, "");
        setAlert(ui.cartAlert, msg);
        setAlert(ui.paymentNote, "");
      }
      return;
    }
    var totalSec = Math.ceil(remainingMs / 1000);
    var mins = Math.floor(totalSec / 60);
    var secs = totalSec % 60;
    var label = "Teklif geçerliliği: " + (mins > 0 ? mins + " dk " : "") + (secs < 10 ? "0" : "") + secs + " sn";
    ui.quoteExpiry.textContent = label;
    ui.quoteExpiry.hidden = false;
    if (ui.paxExpiry) {
      ui.paxExpiry.textContent = label;
      ui.paxExpiry.hidden = false;
    }
    if (ui.cartExpiry) {
      ui.cartExpiry.textContent = label;
      ui.cartExpiry.hidden = false;
    }
  }

  function startExpiryTimer(expiresAtIso) {
    stopExpiryTimer();
    state.quoteExpired = false;
    state.quoteExpiresAtMs = 0;
    if (!expiresAtIso) {
      if (ui && ui.quoteExpiry) ui.quoteExpiry.hidden = true;
      if (ui && ui.paxExpiry) ui.paxExpiry.hidden = true;
      if (ui && ui.cartExpiry) ui.cartExpiry.hidden = true;
      return;
    }
    var ms = Date.parse(expiresAtIso);
    if (!isFinite(ms)) {
      if (ui && ui.quoteExpiry) ui.quoteExpiry.hidden = true;
      if (ui && ui.paxExpiry) ui.paxExpiry.hidden = true;
      if (ui && ui.cartExpiry) ui.cartExpiry.hidden = true;
      return;
    }
    state.quoteExpiresAtMs = ms;
    updateExpiryCountdown();
    if (!state.quoteExpired) {
      expiryTimer = window.setInterval(updateExpiryCountdown, 1000);
      var remain = Math.max(50, ms - Date.now() + 50);
      if (remain <= 2147483000) {
        expiryDeadlineTimer = window.setTimeout(updateExpiryCountdown, remain);
      }
    }
  }

  function buildQuotePayload(opts) {
    var out = state.selectedOutbound;
    var ret = state.selectedReturn;
    var mode = effectiveTripMode();
    var payload = {
      tripId: out.id,
      tripType: mode,
    };

    // Backend strict kuralı: passengerCounts ve passengers aynı anda gönderilemez.
    // Adım 2'de doğum tarihleri ile yeniden doğrulama yapılıyorsa YALNIZCA type + birthDate gönderilir (kimlik/pasaport/ad gönderilmez!).
    if (opts && opts.useBirthDates && state.passengerForms.length) {
      payload.passengers = state.passengerForms.map(function (slot) {
        var row = { type: slot.category.toLowerCase() };
        if (DATE_RE.test(slot.birthDate)) row.birthDate = slot.birthDate;
        return row;
      });
    } else {
      payload.passengerCounts = {
        adult: state.pax.ADULT,
        child: state.pax.CHILD,
        infant: state.pax.INFANT,
      };
    }

    if (ret && (mode === "round_trip_same_day" || mode === "round_trip_different_day")) {
      payload.returnTripId = ret.id;
      payload.returnTiming = mode === "round_trip_same_day" ? "same_day" : "different_day";
    }
    if (out.currency && /^[A-Z]{3}$/.test(out.currency)) {
      payload.currency = out.currency;
    }
    if (state.campaignCode && state.campaignCode.trim()) {
      payload.campaignCode = state.campaignCode.trim();
    }
    if (opts && opts.verifyPrevious && state.serverQuote) {
      if (state.serverQuote.priceVersion) payload.priceVersion = state.serverQuote.priceVersion;
      if (state.serverQuote.quoteExpiresAt) payload.quoteExpiresAt = state.serverQuote.quoteExpiresAt;
      var prevGrand = numVal(
        (state.serverQuote.pricing && (state.serverQuote.pricing.grandTotalStr || state.serverQuote.pricing.grandTotal)) ||
          state.serverQuote.grandTotal
      );
      if (prevGrand !== null) payload.expectedTotal = prevGrand;
    }
    return payload;
  }

  function isQuoteBlocked(q) {
    if (!q) return true;
    return q.saleable !== true || q.issuanceSupported !== true || Boolean(q.issuanceBlock);
  }

  function mapQuoteErrorMessage(res) {
    if (!res) return "Sunucu fiyat doğrulaması yapılamadı.";
    if (res.network) return "Sunucu ile bağlantı kurulamadı. Lütfen internet bağlantınızı kontrol edip tekrar deneyin.";
    var det = res.details || {};
    var code = det.code || res.code || "";
    if (code === "FARE_NOT_AVAILABLE" && Array.isArray(det.expected) && det.expected.length) {
      var expectedNames = det.expected
        .map(function (c) {
          return CATEGORY_LABELS[String(c).toUpperCase()] || String(c);
        })
        .join(" / ");
      return (
        "Yolcu doğum tarihi seçilen yolcu kategorisiyle uyuşmuyor (taşıyıcı kuralına göre beklenen kategori: " +
        expectedNames +
        "). Lütfen doğum tarihini veya yolcu kategorisini kontrol edin."
      );
    }
    if (ERROR_MESSAGES[code]) return ERROR_MESSAGES[code];
    if (res.status === 401) return ERROR_MESSAGES.UNAUTHENTICATED;
    if (res.status === 404) {
      var apiUrl = String((window.TG_DESTINATIONS && window.TG_DESTINATIONS.apiUrl) || "");
      if (apiUrl && apiUrl.indexOf("/api/v1/mobile/voyages/search") !== 0) {
        return "Bu önizleme ortamında canlı seferler yalnızca salt okunur olarak görüntülenir; canlı seferler yerel veritabanı üzerinden satın alınamaz.";
      }
      return "Bu sefer fiyat doğrulama servisinde bulunamadı. Sefer güncellenmiş veya satışa kapatılmış olabilir.";
    }
    if (res.status === 429) return ERROR_MESSAGES.RATE_LIMIT_EXCEEDED;
    if (res.status === 422) return ERROR_MESSAGES.VALIDATION_ERROR;
    return "Sunucu fiyat doğrulaması şu anda tamamlanamadı. Lütfen tekrar deneyin.";
  }

  function requestServerQuote(opts) {
    if (!state.selectedOutbound) return Promise.resolve(null);
    if (state.quoteInFlight && !(opts && opts.force)) {
      return Promise.resolve(null);
    }
    var session = sessionApi();
    if (!session || !session.call || !isAuthed()) {
      return Promise.resolve(null);
    }

    var reqSeq = ++state.quoteSeq;
    var activeAlert = state.step === 3 ? ui.cartAlert : state.step === 2 ? ui.paxAlert : ui.priceAlert;
    var activeOk = state.step === 3 ? ui.cartOk : state.step === 2 ? ui.paxOk : ui.priceOk;
    state.quoteInFlight = true;
    state.quoteExpired = false;
    if (ui) {
      ui.reverifyBtn.disabled = true;
      ui.continueBtn.disabled = true;
      if (ui.paxReverifyBtn) ui.paxReverifyBtn.disabled = true;
      if (ui.toCartBtn) ui.toCartBtn.disabled = true;
      if (ui.cartReverifyBtn) ui.cartReverifyBtn.disabled = true;
      if (ui.toPaymentBtn) ui.toPaymentBtn.disabled = true;
      ui.quoteMeta.hidden = false;
      ui.quoteBadge.textContent = "Fiyat doğrulanıyor…";
      ui.quoteBadge.className = "bk-quote-badge";
      if (ui.paxBadge) {
        ui.paxBadge.textContent = "Fiyat doğrulanıyor…";
        ui.paxBadge.className = "bk-quote-badge";
      }
      if (ui.cartBadge) {
        ui.cartBadge.textContent = "Fiyat doğrulanıyor…";
        ui.cartBadge.className = "bk-quote-badge";
      }
      if (!(opts && opts.preserveAlert)) setAlert(activeAlert, "");
      setAlert(activeOk, "");
      setAlert(ui.nextNote, "");
      setAlert(ui.cartNote, "");
      setAlert(ui.paymentNote, "");
    }

    var payload = buildQuotePayload(opts);

    return session
      .call("POST", QUOTE_ENDPOINT, payload)
      .then(function (res) {
        if (reqSeq !== state.quoteSeq) return null;
        state.quoteInFlight = false;
        if (ui) {
          ui.reverifyBtn.disabled = false;
          if (ui.paxReverifyBtn) ui.paxReverifyBtn.disabled = false;
          if (ui.cartReverifyBtn) ui.cartReverifyBtn.disabled = false;
        }

        if (res && res.ok && res.data) {
          var q = res.data;
          var prevPriceVer = state.serverQuote ? state.serverQuote.priceVersion : "";
          var prevGrand = state.serverQuote && state.serverQuote.pricing
            ? state.serverQuote.pricing.grandTotal
            : state.serverQuote ? state.serverQuote.grandTotal : "";
          var nextGrand = q && q.pricing ? q.pricing.grandTotal : q ? q.grandTotal : "";
          var quoteChangedForLegal = Boolean(
            state.renderedLegalPreview &&
              (prevPriceVer !== q.priceVersion || String(prevGrand) !== String(nextGrand) || (opts && opts.afterPriceChange))
          );
          state.serverQuote = q;
          state.quoteExpired = false;
          startExpiryTimer(q.quoteExpiresAt);
          renderSummary();
          if (state.step === 2) renderPaxSummary();
          if (state.step === 3) renderCartPricing();

          var blocked = isQuoteBlocked(q);
          if (blocked) {
            invalidateLegalPreview(true);
            setAlert(activeOk, "");
            setAlert(activeAlert, safeIssuanceMessage(q.issuanceBlock));
          } else if (opts && opts.afterPriceChange) {
            state.priceJustChanged = true;
            invalidateLegalPreview(true);
            setAlert(activeOk, "Güncel fiyat doğrulandı. Yeni tutarı ve güncellenen sözleşmeleri inceledikten sonra yeniden onaylayabilirsiniz.");
            if (state.step === 3 && state.webPurchaseReady) {
              requestLegalPreview({ reason: "price_changed" });
            }
          } else {
            state.priceJustChanged = false;
            if (quoteChangedForLegal) {
              invalidateLegalPreview(true);
              if (state.step === 3 && state.webPurchaseReady) {
                requestLegalPreview({ reason: "quote_updated" });
              }
            } else if (state.step === 3 && state.webPurchaseReady && (!state.renderedLegalPreview || state.legalPreviewExpired)) {
              requestLegalPreview({ reason: "quote_reverified" });
            }
            setAlert(
              activeOk,
              opts && opts.reason === "login"
                ? "Oturumunuz açıldı; fiyat doğrulandı."
                : opts && opts.useBirthDates
                ? "Doğum tarihleriyle fiyat ve yolcu kategorileri sunucuda doğrulandı."
                : "Fiyat doğrulandı."
            );
          }
          return q;
        }

        var errCode = (res && ((res.details && res.details.code) || res.code)) || "";

        if (res && res.status === 409 && errCode === "PRICE_CHANGED") {
          var det = res.details || {};
          var prevText = formatMoney(det.previousTotal, det.currency || state.selectedOutbound.currency);
          var newText = formatMoney(
            det.grandTotal !== undefined ? det.grandTotal : det.totalAmount,
            det.currency || state.selectedOutbound.currency
          );
          var diffNote =
            prevText && newText
              ? "Sefer fiyatı güncellendi. Lütfen yeni tutarı kontrol edin (" + prevText + " → " + newText + ")."
              : "Sefer fiyatı güncellendi. Lütfen yeni tutarı kontrol edin.";
          state.serverQuote = null;
          invalidateLegalPreview(true);
          stopExpiryTimer();
          setAlert(activeOk, "");
          setAlert(activeAlert, diffNote);
          renderSummary();
          if (state.step === 2) renderPaxSummary();
          if (state.step === 3) renderCartPricing();
          return requestServerQuote({
            force: true,
            preserveAlert: true,
            afterPriceChange: true,
            useBirthDates: Boolean(opts && opts.useBirthDates),
          });
        }

        if (res && res.status === 409 && errCode === "QUOTE_EXPIRED") {
          state.serverQuote = null;
          state.quoteExpired = true;
          invalidateLegalPreview(true);
          stopExpiryTimer();
          setAlert(activeOk, "");
          setAlert(activeAlert, ERROR_MESSAGES.QUOTE_EXPIRED);
          renderSummary();
          if (state.step === 2) renderPaxSummary();
          if (state.step === 3) renderCartPricing();
          return null;
        }

        if (res && res.status === 401) {
          state.serverQuote = null;
          stopExpiryTimer();
          clearAllPassengerForms();
          setBookingStep(1);
          setAlert(ui.priceOk, "");
          setAlert(ui.priceAlert, mapQuoteErrorMessage(res));
          renderSummary();
          return null;
        }

        state.serverQuote = null;
        stopExpiryTimer();
        setAlert(activeOk, "");
        setAlert(activeAlert, mapQuoteErrorMessage(res));
        renderSummary();
        if (state.step === 2) renderPaxSummary();
        if (state.step === 3) renderCartPricing();
        return null;
      })
      .catch(function () {
        if (reqSeq !== state.quoteSeq) return null;
        state.quoteInFlight = false;
        state.serverQuote = null;
        stopExpiryTimer();
        if (ui) {
          ui.reverifyBtn.disabled = false;
          if (ui.paxReverifyBtn) ui.paxReverifyBtn.disabled = false;
          if (ui.cartReverifyBtn) ui.cartReverifyBtn.disabled = false;
        }
        setAlert(activeOk, "");
        setAlert(activeAlert, "Sunucu ile bağlantı kurulamadı. Lütfen tekrar deneyin.");
        renderSummary();
        if (state.step === 2) renderPaxSummary();
        if (state.step === 3) renderCartPricing();
        return null;
      });
  }

  /* ------------------------------------------------------------------ */
  /* Adım 2: Dinamik Yolcu ve Belge Formları (Geçici Bellek)            */
  /* ------------------------------------------------------------------ */

  function createEmptyPassenger(category, ordinal, defaultDocType) {
    return {
      category: category,
      ordinal: ordinal,
      firstName: "",
      lastName: "",
      gender: "",
      birthDate: "",
      nationality: "TR",
      documentType: defaultDocType || "PASSPORT",
      nationalId: "",
      passportNo: "",
      expiryDate: "",
      issuingCountry: "TR",
      errors: {},
    };
  }

  function clearAllPassengerForms() {
    state.paxSessionGen += 1;
    state.passengerForms.forEach(function (p) {
      p.firstName = "";
      p.lastName = "";
      p.gender = "";
      p.birthDate = "";
      p.nationality = "";
      p.nationalId = "";
      p.passportNo = "";
      p.expiryDate = "";
      p.issuingCountry = "";
      p.errors = {};
    });
    state.passengerForms = [];
    state.cartContact = null;
    state.cartLegalDocs = null;
    state.webPurchaseReady = false;
    state.approvedPreInfoDoc = null;
    state.approvedDistanceDoc = null;
    invalidateLegalPreview(true);
    state.billing = { address: "", city: "", country: "" };
    state.cartActionBusy = false;
    state.checkoutIdempotencyKey = "";
    state.activeCheckout = null;
    state.payInFlight = false;
    stopPayPolling();
    clearStep5Ticket();
    if (ui && ui.paxCards) clear(ui.paxCards);
    if (ui && ui.cartVoyage) clear(ui.cartVoyage);
    if (ui && ui.cartPassengers) clear(ui.cartPassengers);
    if (ui && ui.cartContact) clear(ui.cartContact);
    if (ui && ui.cartFares) clear(ui.cartFares);
    if (ui && ui.cartTotal) clear(ui.cartTotal);
    if (ui && ui.legalDocsViewer) {
      clear(ui.legalDocsViewer);
      ui.legalDocsViewer.hidden = true;
    }
    if (ui && ui.billAddress) ui.billAddress.value = "";
    if (ui && ui.billCity) ui.billCity.value = "";
    if (ui && ui.billCountry) ui.billCountry.value = "";
    if (ui && ui.legalPreinfo) ui.legalPreinfo.checked = false;
    if (ui && ui.legalCarrier) ui.legalCarrier.checked = false;
    if (ui && ui.paymentNote) setAlert(ui.paymentNote, "");
    if (ui && ui.paySummary) clear(ui.paySummary);
    if (ui && ui.payTotal) clear(ui.payTotal);
    if (ui && ui.payView) ui.payView.hidden = true;
  }

  function syncPassengerForms() {
    var defaultDoc = isPassportRequiredRoute(state.selectedOutbound) ? "PASSPORT" : "NATIONAL_ID";
    var byCat = { ADULT: [], CHILD: [], INFANT: [] };
    state.passengerForms.forEach(function (slot) {
      if (byCat[slot.category]) byCat[slot.category].push(slot);
    });
    var next = [];
    ["ADULT", "CHILD", "INFANT"].forEach(function (cat) {
      var target = state.pax[cat] || 0;
      var existing = byCat[cat];
      for (var i = 0; i < target; i += 1) {
        if (existing[i]) {
          existing[i].ordinal = i + 1;
          if (defaultDoc === "PASSPORT" && existing[i].documentType === "NATIONAL_ID" && !existing[i].nationalId) {
            existing[i].documentType = "PASSPORT";
            if (!existing[i].issuingCountry) existing[i].issuingCountry = existing[i].nationality || "TR";
          }
          next.push(existing[i]);
        } else {
          next.push(createEmptyPassenger(cat, i + 1, defaultDoc));
        }
      }
      // Azaltılan yolcuların verilerini bellekten temizle
      for (var j = target; j < existing.length; j += 1) {
        existing[j].firstName = "";
        existing[j].lastName = "";
        existing[j].nationalId = "";
        existing[j].passportNo = "";
        existing[j].birthDate = "";
        existing[j].expiryDate = "";
      }
    });
    state.passengerForms = next;
  }

  function buildField(id, labelText, inputEl, errorMsg) {
    var wrap = el("div", "field");
    var lbl = el("label", null, labelText);
    lbl.setAttribute("for", id);
    inputEl.id = id;
    wrap.appendChild(lbl);
    wrap.appendChild(inputEl);
    if (errorMsg) {
      var errEl = el("p", "bk-field-err", errorMsg);
      errEl.setAttribute("role", "alert");
      wrap.appendChild(errEl);
    }
    return wrap;
  }

  function buildCountrySelect(value, onChange) {
    var sel = el("select");
    COUNTRIES.forEach(function (c) {
      var opt = el("option", null, c.label);
      opt.value = c.code;
      sel.appendChild(opt);
    });
    var known = COUNTRIES.some(function (c) { return c.code === value && c.code !== "OTHER"; });
    sel.value = known ? value : value ? "OTHER" : "TR";
    sel.addEventListener("change", function () {
      onChange(sel.value === "OTHER" ? "" : sel.value);
    });
    return sel;
  }

  function renderPassengerCards() {
    if (!ui || !ui.paxCards) return;
    clear(ui.paxCards);
    var passportReq = isPassportRequiredRoute(state.selectedOutbound);
    var today = todayStr();

    state.passengerForms.forEach(function (slot, idx) {
      var card = el("fieldset", "bk-pax-card");
      card.setAttribute("data-pax-index", String(idx));

      var head = el("div", "bk-pax-card__head");
      var titleWrap = el("div");
      var title = el("legend", "bk-pax-card__title", (CATEGORY_LABELS[slot.category] || slot.category) + " " + slot.ordinal);
      title.appendChild(el("span", "bk-pax-card__tag", CATEGORY_LABELS[slot.category] || slot.category));
      titleWrap.appendChild(title);
      head.appendChild(titleWrap);

      // Profil bilgilerimi kullan — YALNIZCA ilk yetişkin yolcu kartında ve açık kullanıcı seçimiyle
      if (idx === 0 && slot.category === "ADULT") {
        var fillBtn = el("button", "btn btn-ghost bk-pax-autofill-btn", "Profil bilgilerimi kullan");
        fillBtn.type = "button";
        fillBtn.id = "bk-pax-autofill-0";
        fillBtn.addEventListener("click", function () {
          autofillFirstAdultFromProfile(fillBtn);
        });
        head.appendChild(fillBtn);
      }
      card.appendChild(head);

      var grid = el("div", "bk-pax-grid");

      var firstIn = el("input");
      firstIn.type = "text";
      firstIn.maxLength = 80;
      firstIn.required = true;
      firstIn.autocomplete = "off";
      firstIn.value = slot.firstName;
      firstIn.addEventListener("input", function () {
        slot.firstName = firstIn.value;
        delete slot.errors.firstName;
      });
      grid.appendChild(buildField("bk-pax-first-" + idx, "Ad *", firstIn, slot.errors.firstName));

      var lastIn = el("input");
      lastIn.type = "text";
      lastIn.maxLength = 80;
      lastIn.required = true;
      lastIn.autocomplete = "off";
      lastIn.value = slot.lastName;
      lastIn.addEventListener("input", function () {
        slot.lastName = lastIn.value;
        delete slot.errors.lastName;
      });
      grid.appendChild(buildField("bk-pax-last-" + idx, "Soyad *", lastIn, slot.errors.lastName));

      var genderSel = el("select");
      genderSel.required = true;
      [
        { v: "", t: "Seçin" },
        { v: "female", t: "Kadın" },
        { v: "male", t: "Erkek" },
      ].forEach(function (g) {
        var o = el("option", null, g.t);
        o.value = g.v;
        genderSel.appendChild(o);
      });
      genderSel.value = slot.gender;
      genderSel.addEventListener("change", function () {
        slot.gender = genderSel.value;
        delete slot.errors.gender;
      });
      grid.appendChild(buildField("bk-pax-gender-" + idx, "Cinsiyet *", genderSel, slot.errors.gender));

      var birthIn = el("input");
      birthIn.type = "date";
      birthIn.required = true;
      birthIn.min = "1900-01-01";
      birthIn.max = state.selectedOutbound && state.selectedOutbound.date && state.selectedOutbound.date < today ? state.selectedOutbound.date : today;
      birthIn.value = slot.birthDate;
      birthIn.addEventListener("change", function () {
        slot.birthDate = birthIn.value;
        delete slot.errors.birthDate;
      });
      grid.appendChild(buildField("bk-pax-birth-" + idx, "Doğum Tarihi *", birthIn, slot.errors.birthDate));

      var natSel = buildCountrySelect(slot.nationality, function (val) {
        slot.nationality = val || "TR";
        delete slot.errors.nationality;
      });
      grid.appendChild(buildField("bk-pax-nat-" + idx, "Uyruk *", natSel, slot.errors.nationality));

      card.appendChild(grid);

      // Belge türü seçimi (T.C. Kimlik Kartı / Pasaport)
      var docBar = el("div", "bk-pax-doc-bar");
      docBar.setAttribute("role", "radiogroup");
      docBar.setAttribute("aria-label", "Belge türü");

      [
        { val: "NATIONAL_ID", label: "T.C. Kimlik Kartı" },
        { val: "PASSPORT", label: "Pasaport" },
      ].forEach(function (opt) {
        var pill = el("label", "bk-doc-pill" + (slot.documentType === opt.val ? " is-active" : ""));
        var radio = el("input");
        radio.type = "radio";
        radio.name = "bk-pax-doc-" + idx;
        radio.value = opt.val;
        radio.checked = slot.documentType === opt.val;
        radio.addEventListener("change", function () {
          if (!radio.checked) return;
          slot.documentType = opt.val;
          // Belge türü değişince diğer belgenin gereksiz alanlarını temizle
          if (opt.val === "NATIONAL_ID") {
            slot.passportNo = "";
            slot.expiryDate = "";
            slot.issuingCountry = "";
          } else {
            slot.nationalId = "";
            if (!slot.issuingCountry) slot.issuingCountry = slot.nationality || "TR";
          }
          delete slot.errors.nationalId;
          delete slot.errors.passportNo;
          delete slot.errors.expiryDate;
          delete slot.errors.issuingCountry;
          delete slot.errors.documentType;
          renderPassengerCards();
        });
        pill.appendChild(radio);
        pill.appendChild(el("span", null, opt.label));
        docBar.appendChild(pill);
      });
      card.appendChild(docBar);

      if (passportReq) {
        card.appendChild(
          el(
            "p",
            "bk-pax-doc-note",
            slot.documentType === "NATIONAL_ID"
              ? "Uyarı: Bu uluslararası / taşıyıcı (Dentur) güzergâhında T.C. Kimlik Kartı geçerli değildir; sınır geçişi için Pasaport bilgisi zorunludur."
              : "Uluslararası feribot geçişlerinde geçerli pasaport bilgisi zorunludur. Manuel giriş yapılır."
          )
        );
      } else if (slot.documentType === "NATIONAL_ID") {
        card.appendChild(
          el(
            "p",
            "bk-pax-doc-note",
            "T.C. Kimlik Kartı yalnızca taşıyıcı ve sınır kurallarının izin verdiği güzergâhlarda geçerlidir."
          )
        );
      }
      if (slot.errors.documentType) {
        var dtErr = el("p", "bk-field-err", slot.errors.documentType);
        dtErr.setAttribute("role", "alert");
        card.appendChild(dtErr);
      }

      // Belge alanları
      var docGrid = el("div", "bk-pax-grid");
      if (slot.documentType === "NATIONAL_ID") {
        var idIn = el("input");
        idIn.type = "text";
        idIn.inputMode = "numeric";
        idIn.maxLength = 11;
        idIn.autocomplete = "off";
        idIn.placeholder = "11 haneli T.C. Kimlik No";
        idIn.value = slot.nationalId;
        idIn.addEventListener("input", function () {
          slot.nationalId = idIn.value.replace(/\D/g, "").slice(0, 11);
          idIn.value = slot.nationalId;
          delete slot.errors.nationalId;
        });
        docGrid.appendChild(buildField("bk-pax-nid-" + idx, "T.C. Kimlik No *", idIn, slot.errors.nationalId));
      } else {
        var passIn = el("input");
        passIn.type = "text";
        passIn.maxLength = 20;
        passIn.autocomplete = "off";
        passIn.placeholder = "Örn. U12345678";
        passIn.value = slot.passportNo;
        passIn.addEventListener("input", function () {
          slot.passportNo = passIn.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 20);
          passIn.value = slot.passportNo;
          delete slot.errors.passportNo;
        });
        docGrid.appendChild(buildField("bk-pax-pass-" + idx, "Pasaport Numarası *", passIn, slot.errors.passportNo));

        var expIn = el("input");
        expIn.type = "date";
        expIn.required = true;
        expIn.min = (state.selectedReturn && state.selectedReturn.date) || (state.selectedOutbound && state.selectedOutbound.date) || today;
        expIn.value = slot.expiryDate;
        expIn.addEventListener("change", function () {
          slot.expiryDate = expIn.value;
          delete slot.errors.expiryDate;
        });
        docGrid.appendChild(buildField("bk-pax-exp-" + idx, "Belge Geçerlilik Tarihi *", expIn, slot.errors.expiryDate));

        var issSel = buildCountrySelect(slot.issuingCountry || "TR", function (val) {
          slot.issuingCountry = val || "TR";
          delete slot.errors.issuingCountry;
        });
        docGrid.appendChild(buildField("bk-pax-iss-" + idx, "Düzenleyen Ülke *", issSel, slot.errors.issuingCountry));
      }
      card.appendChild(docGrid);

      // Gidiş-dönüşte yaş değişimi notu (varsa)
      if (state.selectedOutbound && state.selectedReturn && DATE_RE.test(slot.birthDate)) {
        var ageOut = ageYearsOnDate(slot.birthDate, state.selectedOutbound.date);
        var ageRet = ageYearsOnDate(slot.birthDate, state.selectedReturn.date);
        if (ageOut !== null && ageRet !== null && ageRet > ageOut) {
          card.appendChild(
            el(
              "p",
              "bk-pax-doc-note",
              "Bilgi: Bu yolcu gidiş ve dönüş tarihleri arasında yaş gününü dolduruyor (" +
                ageOut +
                " → " +
                ageRet +
                " yaş). Taşıyıcı kategori kuralı sunucu fiyat doğrulamasında kontrol edilir."
            )
          );
        }
      }

      ui.paxCards.appendChild(card);
    });
  }

  function autofillFirstAdultFromProfile(btn) {
    var session = sessionApi();
    if (!session || !session.call || !isAuthed() || !state.passengerForms.length) return;
    var gen = state.paxSessionGen;
    btn.disabled = true;
    setAlert(ui.paxAlert, "");

    session
      .call("GET", PROFILE_ENDPOINT)
      .then(function (res) {
        if (gen !== state.paxSessionGen || !isAuthed() || !state.passengerForms.length) return;
        btn.disabled = false;
        if (!res || !res.ok || !res.data) {
          setAlert(ui.paxAlert, "Profil bilgileri şu anda alınamadı. Bilgileri manuel olarak girebilirsiniz.");
          return;
        }
        var d = res.data.profile || res.data;
        var slot = state.passengerForms[0];
        if (typeof d.firstName === "string" && d.firstName.trim()) slot.firstName = d.firstName.trim();
        if (typeof d.lastName === "string" && d.lastName.trim()) slot.lastName = d.lastName.trim();
        if (typeof d.birthDate === "string" && DATE_RE.test(d.birthDate.slice(0, 10))) {
          slot.birthDate = d.birthDate.slice(0, 10);
        }
        if (d.gender === "female" || d.gender === "male") {
          slot.gender = d.gender;
        }
        slot.errors = {};
        renderPassengerCards();
        setAlert(ui.paxOk, "Yetişkin 1 kartı profilinizde kayıtlı ad, soyad, doğum tarihi ve cinsiyet alanlarıyla dolduruldu. Belge alanlarını kontrol edin.");
      })
      .catch(function () {
        if (gen !== state.paxSessionGen) return;
        btn.disabled = false;
        setAlert(ui.paxAlert, "Profil bilgileri alınırken bağlantı hatası oluştu.");
      });
  }

  function validateAllPassengerForms() {
    var today = todayStr();
    var outDate = (state.selectedOutbound && state.selectedOutbound.date) || today;
    var refEndDate = (state.selectedReturn && state.selectedReturn.date) || outDate;
    var passportReq = isPassportRequiredRoute(state.selectedOutbound);
    var firstError = "";

    state.passengerForms.forEach(function (slot) {
      var errs = {};
      var label = (CATEGORY_LABELS[slot.category] || slot.category) + " " + slot.ordinal;

      if (!slot.firstName || !slot.firstName.trim()) {
        errs.firstName = "Ad zorunludur.";
      } else if (slot.firstName.trim().length > 80) {
        errs.firstName = "Ad en fazla 80 karakter olabilir.";
      }

      if (!slot.lastName || !slot.lastName.trim()) {
        errs.lastName = "Soyad zorunludur.";
      } else if (slot.lastName.trim().length > 80) {
        errs.lastName = "Soyad en fazla 80 karakter olabilir.";
      }

      if (slot.gender !== "female" && slot.gender !== "male") {
        errs.gender = "Cinsiyet seçiniz.";
      }

      if (!DATE_RE.test(slot.birthDate)) {
        errs.birthDate = "Geçerli bir doğum tarihi girin.";
      } else if (slot.birthDate > today) {
        errs.birthDate = "Doğum tarihi gelecek bir tarih olamaz.";
      } else if (slot.birthDate > outDate) {
        errs.birthDate = "Doğum tarihi seyahat tarihinden sonra olamaz.";
      } else if (slot.birthDate < "1900-01-01") {
        errs.birthDate = "Geçerli bir doğum tarihi girin.";
      }

      if (!slot.nationality || !/^[A-Z]{2}$/.test(slot.nationality)) {
        errs.nationality = "Uyruk seçiniz.";
      }

      if (passportReq && slot.documentType === "NATIONAL_ID") {
        errs.documentType = "Bu uluslararası seferde T.C. Kimlik Kartı kullanılamaz; lütfen Pasaport seçin.";
      }

      if (slot.documentType === "NATIONAL_ID") {
        if (!isValidTurkishId(slot.nationalId)) {
          errs.nationalId = "Geçerli 11 haneli T.C. Kimlik Numarası girin.";
        }
      } else {
        if (!PASSPORT_RE.test(slot.passportNo || "")) {
          errs.passportNo = "Geçerli bir pasaport numarası girin (5-20 harf/rakam).";
        }
        if (!DATE_RE.test(slot.expiryDate)) {
          errs.expiryDate = "Belge geçerlilik tarihini girin.";
        } else if (slot.expiryDate < refEndDate) {
          errs.expiryDate = "Pasaport geçerlilik tarihi seyahat tarihinden önce olamaz.";
        }
        if (!slot.issuingCountry || !/^[A-Z]{2}$/.test(slot.issuingCountry)) {
          errs.issuingCountry = "Düzenleyen ülkeyi seçin.";
        }
      }

      slot.errors = errs;
      var keys = Object.keys(errs);
      if (keys.length && !firstError) {
        firstError = label + ": " + errs[keys[0]];
      }
    });

    renderPassengerCards();
    return firstError;
  }

  function renderPaxSummary() {
    if (!ui || !ui.paxSummaryInfo || !state.selectedOutbound) return;
    clear(ui.paxSummaryInfo);
    clear(ui.paxSummaryTotal);

    var out = state.selectedOutbound;
    var ret = state.selectedReturn;
    var q = state.serverQuote;
    var mode = (q && q.tripType) || effectiveTripMode();

    addDlRow(ui.paxSummaryInfo, "Kalkış Limanı", out.from.port);
    addDlRow(ui.paxSummaryInfo, "Varış Limanı", out.to.port);
    addDlRow(ui.paxSummaryInfo, "Seyahat Türü", tripTypeLabel(mode));
    addDlRow(ui.paxSummaryInfo, "Gidiş", [formatDate(out.date), out.time].filter(Boolean).join(" · "));
    if (ret) {
      addDlRow(ui.paxSummaryInfo, "Dönüş", [formatDate(ret.date), ret.time].filter(Boolean).join(" · "));
    }
    var paxParts = [];
    if (state.pax.ADULT) paxParts.push(state.pax.ADULT + " Yetişkin");
    if (state.pax.CHILD) paxParts.push(state.pax.CHILD + " Çocuk");
    if (state.pax.INFANT) paxParts.push(state.pax.INFANT + " Bebek");
    addDlRow(ui.paxSummaryInfo, "Yolcular", paxParts.join(", "));

    var p = q && q.pricing ? q.pricing : null;
    var cur = (p && p.currency) || (q && q.currency) || out.currency || "";
    var grandStr = p ? p.grandTotalStr || p.grandTotal : q ? q.grandTotal : null;

    ui.paxSummaryTotal.appendChild(el("span", null, "Genel Toplam (" + (cur || "—") + ")"));
    ui.paxSummaryTotal.appendChild(el("strong", null, grandStr ? formatMoney(grandStr, cur) : NO_PRICE));

    var blocked = !q || isQuoteBlocked(q) || state.quoteExpired;
    if (ui.paxBadge) {
      if (state.quoteExpired) {
        ui.paxBadge.textContent = "Teklif Süresi Doldu";
        ui.paxBadge.className = "bk-quote-badge is-blocked";
      } else if (!q) {
        ui.paxBadge.textContent = "Doğrulama Gerekli";
        ui.paxBadge.className = "bk-quote-badge";
      } else if (isQuoteBlocked(q)) {
        ui.paxBadge.textContent = "Web Biletlemeye Kapalı";
        ui.paxBadge.className = "bk-quote-badge is-blocked";
      } else {
        ui.paxBadge.textContent = "Fiyat Doğrulandı";
        ui.paxBadge.className = "bk-quote-badge is-verified";
      }
    }
    if (ui.toCartBtn) {
      ui.toCartBtn.disabled = blocked || state.quoteInFlight;
    }
  }

  function onPaxSubmit(event) {
    if (event) event.preventDefault();
    setAlert(ui.cartNote, "");
    setAlert(ui.paxAlert, "");
    setAlert(ui.paxOk, "");

    if (!isAuthed()) {
      setAlert(ui.paxAlert, "Oturumunuz sona erdi. Devam etmek için lütfen giriş yapın.");
      return;
    }

    var err = validateAllPassengerForms();
    if (err) {
      setAlert(ui.paxAlert, err);
      return;
    }

    if (!state.serverQuote || state.quoteExpired || (state.quoteExpiresAtMs && Date.now() >= state.quoteExpiresAtMs)) {
      if (state.quoteExpiresAtMs && Date.now() >= state.quoteExpiresAtMs) updateExpiryCountdown();
      setAlert(ui.paxAlert, "Fiyat teklifinin süresi dolmuş veya geçersiz. Lütfen önce fiyatı yeniden doğrulayın.");
      return;
    }

    if (isQuoteBlocked(state.serverQuote)) {
      setAlert(ui.paxAlert, safeIssuanceMessage(state.serverQuote.issuanceBlock));
      return;
    }

    // Doğum tarihleri + priceVersion ile sunucu quote yeniden doğrulaması (yalnızca type + birthDate gönderilir, PII gönderilmez!)
    requestServerQuote({
      reason: "passengers",
      useBirthDates: true,
      verifyPrevious: true,
    }).then(function (q) {
      if (!q || isQuoteBlocked(q) || state.quoteExpired) return;
      if (state.priceJustChanged) {
        // Fiyat değişti — kullanıcı yeni tutarı görmeden otomatik ilerleme!
        return;
      }
      if (!isAuthed() || validateAllPassengerForms()) return;
      setBookingStep(3);
    });
  }

  /* ------------------------------------------------------------------ */
  /* Adım 3: Sepet ve Rezervasyon Özeti                                 */
  /* ------------------------------------------------------------------ */

  function maskDocumentNumber(docType, raw) {
    var clean = String(raw || "").trim();
    if (!clean) return "—";
    if (docType === "NATIONAL_ID") {
      if (clean.length === 11) {
        return clean.slice(0, 2) + "*******" + clean.slice(9);
      }
      return "***********";
    }
    if (clean.length <= 4) {
      return "****";
    }
    var stars = "";
    for (var i = 0; i < Math.max(3, clean.length - 4); i += 1) stars += "*";
    return clean.slice(0, 2) + stars + clean.slice(-2);
  }

  function appendDlRow(dl, label, value) {
    var row = el("div", "bk-info-row");
    row.appendChild(el("dt", null, label));
    row.appendChild(el("dd", null, value || "—"));
    dl.appendChild(row);
  }

  function renderCartVoyage() {
    if (!ui || !ui.cartVoyage || !state.selectedOutbound) return;
    clear(ui.cartVoyage);
    var out = state.selectedOutbound;
    var qOut = state.serverQuote && state.serverQuote.outboundTrip ? state.serverQuote.outboundTrip : null;
    var qRet = state.serverQuote && state.serverQuote.returnTrip ? state.serverQuote.returnTrip : null;
    appendDlRow(ui.cartVoyage, "Feribot Firması", (qOut && qOut.companyName) || out.company || "—");
    appendDlRow(
      ui.cartVoyage,
      "Güzergâh",
      ((qOut && qOut.departurePort) || (out.from && out.from.port) || "—") +
        " → " +
        ((qOut && qOut.arrivalPort) || (out.to && out.to.port) || "—")
    );
    appendDlRow(ui.cartVoyage, "Seyahat Türü", tripTypeLabel(effectiveTripMode()));
    appendDlRow(
      ui.cartVoyage,
      "Gidiş",
      [formatDate((qOut && qOut.departureDate) || out.date), (qOut && qOut.departureTime) || out.time].filter(Boolean).join(" · ")
    );
    if (state.selectedReturn) {
      appendDlRow(
        ui.cartVoyage,
        "Dönüş",
        [formatDate((qRet && qRet.departureDate) || state.selectedReturn.date), (qRet && qRet.departureTime) || state.selectedReturn.time]
          .filter(Boolean)
          .join(" · ")
      );
    } else if (state.tripType === "open_return") {
      appendDlRow(ui.cartVoyage, "Dönüş", "Açık Dönüş");
    }
  }

  function renderCartPassengers() {
    if (!ui || !ui.cartPassengers) return;
    clear(ui.cartPassengers);
    state.passengerForms.forEach(function (slot) {
      var li = el("li", "bk-cart-pax-row");
      var fullName = (slot.firstName + " " + slot.lastName).trim() || "—";
      li.appendChild(el("span", "bk-cart-pax-row__name", fullName));
      var meta = el("div", "bk-cart-pax-row__meta");
      meta.appendChild(el("span", "bk-pax-card__badge", CATEGORY_LABELS[slot.category] || slot.category));
      var docLabel = slot.documentType === "NATIONAL_ID" ? "T.C. Kimlik Kartı" : "Pasaport";
      var rawDoc = slot.documentType === "NATIONAL_ID" ? slot.nationalId : slot.passportNo;
      meta.appendChild(el("span", null, docLabel));
      meta.appendChild(el("span", "bk-cart-doc-chip", maskDocumentNumber(slot.documentType, rawDoc)));
      li.appendChild(meta);
      ui.cartPassengers.appendChild(li);
    });
  }

  function renderCartContact() {
    if (!ui || !ui.cartContact) return;
    clear(ui.cartContact);
    var c = state.cartContact;
    if (!c) {
      appendDlRow(ui.cartContact, "İletişim", "Profil bilgileri yükleniyor…");
      return;
    }
    var emailVal = c.email ? c.email + (c.emailVerified ? " (Doğrulandı)" : " (Doğrulanmadı)") : "Kayıtlı değil";
    var phoneVal = c.phone ? c.phone + (c.phoneVerified ? " (Doğrulandı)" : " (Doğrulanmadı)") : "Kayıtlı değil";
    appendDlRow(ui.cartContact, "E-posta", emailVal);
    appendDlRow(ui.cartContact, "Telefon", phoneVal);
    var addrParts = [c.address, c.city, c.country].filter(Boolean);
    appendDlRow(
      ui.cartContact,
      "Fatura Adresi (Profil)",
      addrParts.length ? addrParts.join(", ") : "Profilde kayıtlı fatura adresi bulunmuyor (ödeme aşamasında gereklidir)"
    );
  }

  function isCleanBillingVal(v) {
    var s = String(v || "").trim();
    if (!s) return false;
    if (PLACEHOLDER_BILLING[s.toLowerCase()]) return false;
    if (/^[\d\s-]+$/.test(s)) return false;
    return true;
  }

  function loadCartContact() {
    var session = sessionApi();
    if (!session || !session.call || !isAuthed()) return Promise.resolve(null);
    var gen = state.paxSessionGen;
    state.cartContact = null;
    renderCartContact();
    return session.call("GET", PROFILE_ENDPOINT).then(function (res) {
      if (gen !== state.paxSessionGen || !isAuthed()) return null;
      if (res && res.ok && res.data) {
        var prof = res.data.profile || res.data;
        var contact = prof.contact || {};
        state.cartContact = {
          email: prof.email || contact.email || "",
          emailVerified: Boolean(prof.emailVerified || contact.emailVerified),
          phone: prof.phone || contact.phone || "",
          phoneVerified: Boolean(prof.phoneVerified || contact.phoneVerified),
          address: contact.address || prof.address || "",
          city: contact.city || prof.city || "",
          country: contact.country || prof.country || "",
        };
        if (ui) {
          if (ui.billAddress && !ui.billAddress.value.trim() && isCleanBillingVal(state.cartContact.address)) {
            ui.billAddress.value = state.cartContact.address;
            state.billing.address = state.cartContact.address;
          }
          if (ui.billCity && !ui.billCity.value.trim() && isCleanBillingVal(state.cartContact.city)) {
            ui.billCity.value = state.cartContact.city;
            state.billing.city = state.cartContact.city;
          }
          if (ui.billCountry && !ui.billCountry.value.trim() && isCleanBillingVal(state.cartContact.country)) {
            ui.billCountry.value = state.cartContact.country;
            state.billing.country = state.cartContact.country;
          }
        }
      } else {
        state.cartContact = { email: "", emailVerified: false, phone: "", phoneVerified: false, address: "", city: "", country: "" };
      }
      renderCartContact();
      return state.cartContact;
    }).catch(function () {
      if (gen !== state.paxSessionGen) return null;
      state.cartContact = { email: "", emailVerified: false, phone: "", phoneVerified: false, address: "", city: "", country: "" };
      renderCartContact();
      return state.cartContact;
    });
  }

  function stopLegalPreviewTimer() {
    if (legalPreviewExpiryTimer) {
      window.clearTimeout(legalPreviewExpiryTimer);
      legalPreviewExpiryTimer = null;
    }
    if (billingPreviewTimer) {
      window.clearTimeout(billingPreviewTimer);
      billingPreviewTimer = null;
    }
  }

  function invalidateLegalPreview(clearCheckboxes) {
    stopLegalPreviewTimer();
    state.legalPreviewSeq += 1;
    state.legalPreviewInFlight = false;
    state.renderedLegalPreview = null;
    state.legalPreviewExpired = false;
    state.legalPreviewExpiresAtMs = 0;
    state.legalPreviewContextKey = "";
    state.checkoutIdempotencyKey = "";
    if (clearCheckboxes && ui) {
      if (ui.legalPreinfo) ui.legalPreinfo.checked = false;
      if (ui.legalCarrier) ui.legalCarrier.checked = false;
    }
  }

  function currentBillingDraft() {
    var addr = ui && ui.billAddress ? ui.billAddress.value.trim() : String(state.billing.address || "").trim();
    var city = ui && ui.billCity ? ui.billCity.value.trim() : String(state.billing.city || "").trim();
    var country = ui && ui.billCountry ? ui.billCountry.value.trim() : String(state.billing.country || "").trim();
    state.billing = { address: addr, city: city, country: country };
    return { address: addr, city: city, country: country };
  }

  function hasValidBillingForPreview(b) {
    return Boolean(
      b &&
        isCleanBillingVal(b.address) &&
        b.address.length >= 5 &&
        isCleanBillingVal(b.city) &&
        b.city.length >= 2 &&
        isCleanBillingVal(b.country) &&
        b.country.length >= 2
    );
  }

  function computeLegalContextKey() {
    var q = state.serverQuote || {};
    var out = state.selectedOutbound || {};
    var ret = state.selectedReturn || null;
    var mode = effectiveTripMode();
    var tripType = mode === "open_return" ? "open_return" : state.tripType === "round_trip" ? "round_trip" : "one_way";
    var pricing = q && q.pricing ? q.pricing : q || {};
    var grand = numVal(pricing.grandTotal !== undefined ? pricing.grandTotal : q.grandTotal);
    var curr = String((pricing && pricing.currency) || (q && q.currency) || out.currency || "TRY").toUpperCase();
    var b = currentBillingDraft();
    var billingKey = hasValidBillingForPreview(b) ? [b.address, b.city, b.country] : ["", "", ""];
    return JSON.stringify({
      tripId: out.id || "",
      returnTripId: ret && tripType === "round_trip" ? ret.id : "",
      tripType: tripType,
      returnTiming: ret && tripType === "round_trip" ? (mode === "round_trip_same_day" ? "same_day" : "different_day") : "",
      currency: curr,
      priceVersion: q.priceVersion || "",
      quoteExpiresAt: q.quoteExpiresAt || "",
      grandTotal: grand !== null ? String(grand) : "",
      campaignCode: state.campaignCode || "",
      passengers: mapCheckoutPassengers(),
      billing: billingKey,
    });
  }

  function buildLegalPreviewPayload() {
    var q = state.serverQuote;
    if (!q || !state.selectedOutbound || !state.passengerForms.length) return null;
    var mode = effectiveTripMode();
    var tripType = mode === "open_return" ? "open_return" : state.tripType === "round_trip" ? "round_trip" : "one_way";
    var pricing = q && q.pricing ? q.pricing : q || {};
    var grand = numVal(pricing.grandTotal !== undefined ? pricing.grandTotal : q.grandTotal);
    var curr = String((pricing && pricing.currency) || (q && q.currency) || (state.selectedOutbound && state.selectedOutbound.currency) || "TRY").toUpperCase();
    var b = currentBillingDraft();

    var payload = {
      tripId: state.selectedOutbound.id,
      tripType: tripType,
      passengers: mapCheckoutPassengers(),
      currency: curr,
      priceVersion: q.priceVersion,
      quoteExpiresAt: q.quoteExpiresAt,
      locale: "tr",
    };
    if (grand !== null && grand > 0) payload.expectedTotalAmount = grand;
    if (state.selectedReturn && tripType === "round_trip") {
      payload.returnTripId = state.selectedReturn.id;
      payload.returnTiming = mode === "round_trip_same_day" ? "same_day" : "different_day";
    }
    if (state.campaignCode) {
      payload.campaignCode = state.campaignCode;
    }
    if (hasValidBillingForPreview(b)) {
      payload.billing = {
        address: b.address,
        city: b.city,
        country: b.country,
      };
    }
    return payload;
  }

  function startLegalPreviewExpiryTimer(renderedAtIso) {
    if (legalPreviewExpiryTimer) {
      window.clearTimeout(legalPreviewExpiryTimer);
      legalPreviewExpiryTimer = null;
    }
    var renderedMs = Date.parse(String(renderedAtIso || ""));
    if (!isFinite(renderedMs)) renderedMs = Date.now();
    var expiresAtMs = renderedMs + LEGAL_PREVIEW_TTL_MS;
    state.legalPreviewExpiresAtMs = expiresAtMs;
    var remain = expiresAtMs - Date.now();
    if (remain <= 0) {
      state.legalPreviewExpired = true;
      return;
    }
    state.legalPreviewExpired = false;
    legalPreviewExpiryTimer = window.setTimeout(function () {
      state.legalPreviewExpired = true;
      state.renderedLegalPreview = null;
      state.checkoutIdempotencyKey = "";
      if (ui && ui.legalPreinfo) ui.legalPreinfo.checked = false;
      if (ui && ui.legalCarrier) ui.legalCarrier.checked = false;
      if (ui && ui.cartLegalStatus) {
        ui.cartLegalStatus.textContent = ERROR_MESSAGES.LEGAL_TRANSACTION_DOCUMENT_EXPIRED;
      }
      if (state.step === 3 && ui && ui.cartAlert) {
        setAlert(ui.cartAlert, ERROR_MESSAGES.LEGAL_TRANSACTION_DOCUMENT_EXPIRED);
      }
    }, Math.min(remain + 50, 2147483000));
  }

  function isRenderedLegalPreviewValid() {
    var pv = state.renderedLegalPreview;
    if (!pv || !pv.preInformationForm || !pv.distanceSalesContract) return false;
    if (state.legalPreviewExpired) return false;
    if (state.legalPreviewExpiresAtMs && Date.now() >= state.legalPreviewExpiresAtMs) {
      state.legalPreviewExpired = true;
      return false;
    }
    if (!pv.renderedAt || !pv.preInformationForm.transactionDocumentHash || !pv.distanceSalesContract.transactionDocumentHash) {
      return false;
    }
    if (!state.legalPreviewContextKey || state.legalPreviewContextKey !== computeLegalContextKey()) {
      return false;
    }
    return true;
  }

  function formatTrDateTime(iso) {
    if (!iso) return "—";
    try {
      return new Intl.DateTimeFormat("tr-TR", {
        timeZone: "Europe/Istanbul",
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
      }).format(new Date(iso));
    } catch (_e) {
      return String(iso);
    }
  }

  function renderLegalDocsViewer(preDoc, distDoc, renderedPreview) {
    if (!ui || !ui.legalDocsViewer) return;
    clear(ui.legalDocsViewer);
    if (renderedPreview && renderedPreview.preInformationForm && renderedPreview.distanceSalesContract) {
      var listRendered = [
        renderedPreview.preInformationForm,
        renderedPreview.distanceSalesContract,
      ];
      listRendered.forEach(function (doc) {
        var det = el("details", "bk-legal-doc-box");
        det.open = true;
        var sum = el(
          "summary",
          null,
          (doc.title || doc.documentType) +
            " · İşleme Özel Metin (Sürüm: " +
            (doc.version || "—") +
            " · Oluşturuldu: " +
            formatTrDateTime(doc.renderedAt || renderedPreview.renderedAt) +
            ")"
        );
        var metaLine = el(
          "p",
          "bk-cart-note-muted",
          "Satıcı / Düzenleyen: " +
            (doc.issuerEntity || "Turbudur Turizm Seyehat Ticaret Limited Şirketi") +
            " · Geçerlilik süresi: 15 dakika"
        );
        var pre = el("pre", null, doc.renderedContentText || "");
        det.appendChild(sum);
        det.appendChild(metaLine);
        det.appendChild(pre);
        ui.legalDocsViewer.appendChild(det);
      });
      ui.legalDocsViewer.hidden = false;
      return;
    }
    var list = [preDoc, distDoc].filter(Boolean);
    if (!list.length) {
      ui.legalDocsViewer.hidden = true;
      return;
    }
    list.forEach(function (doc) {
      var det = el("details", "bk-legal-doc-box");
      var sum = el("summary", null, (doc.title || doc.documentType) + " (Sürüm: " + (doc.version || "—") + ")");
      var pre = el("pre", null, doc.contentText || "");
      det.appendChild(sum);
      det.appendChild(pre);
      ui.legalDocsViewer.appendChild(det);
    });
    ui.legalDocsViewer.hidden = false;
  }

  function requestLegalPreview(opts) {
    var session = sessionApi();
    if (!ui || !ui.cartLegalStatus) return Promise.resolve(null);
    if (!session || !session.call || !isAuthed()) return Promise.resolve(null);
    if (!state.webPurchaseReady || !state.serverQuote || isQuoteBlocked(state.serverQuote) || state.quoteExpired) {
      return Promise.resolve(null);
    }
    var payload = buildLegalPreviewPayload();
    if (!payload) return Promise.resolve(null);

    var seq = ++state.legalPreviewSeq;
    var gen = state.paxSessionGen;
    var contextKey = computeLegalContextKey();
    state.legalPreviewInFlight = true;
    state.legalPreviewExpired = false;
    ui.cartLegalStatus.textContent = "İşleme özel Ön Bilgilendirme Formu ve Mesafeli Satış Sözleşmesi hazırlanıyor…";

    return session
      .call("POST", LEGAL_PREVIEW_ENDPOINT, payload)
      .then(function (res) {
        if (seq !== state.legalPreviewSeq || gen !== state.paxSessionGen) return null;
        state.legalPreviewInFlight = false;

        if (res && res.ok && res.data && res.data.preInformationForm && res.data.distanceSalesContract) {
          var pv = res.data;
          var prevPreHash = state.renderedLegalPreview && state.renderedLegalPreview.preInformationForm
            ? state.renderedLegalPreview.preInformationForm.transactionDocumentHash
            : "";
          var prevDistHash = state.renderedLegalPreview && state.renderedLegalPreview.distanceSalesContract
            ? state.renderedLegalPreview.distanceSalesContract.transactionDocumentHash
            : "";
          var nextPreHash = String(pv.preInformationForm.transactionDocumentHash || "");
          var nextDistHash = String(pv.distanceSalesContract.transactionDocumentHash || "");

          state.renderedLegalPreview = pv;
          state.legalPreviewContextKey = contextKey;
          startLegalPreviewExpiryTimer(pv.renderedAt || pv.preInformationForm.renderedAt);

          if ((prevPreHash && prevPreHash !== nextPreHash) || (prevDistHash && prevDistHash !== nextDistHash) || (opts && opts.resetCheckboxes)) {
            if (ui.legalPreinfo) ui.legalPreinfo.checked = false;
            if (ui.legalCarrier) ui.legalCarrier.checked = false;
            state.checkoutIdempotencyKey = "";
          }

          renderLegalDocsViewer(state.approvedPreInfoDoc, state.approvedDistanceDoc, pv);
          ui.cartLegalStatus.textContent =
            "İşleme özel Ön Bilgilendirme Formu (" +
            (pv.preInformationForm.version || "—") +
            ") ve Mesafeli Satış Sözleşmesi (" +
            (pv.distanceSalesContract.version || "—") +
            ") oluşturuldu (" +
            formatTrDateTime(pv.renderedAt) +
            " · 15 dk geçerli).";
          return pv;
        }

        state.renderedLegalPreview = null;
        state.legalPreviewContextKey = "";
        if (ui.legalPreinfo) ui.legalPreinfo.checked = false;
        if (ui.legalCarrier) ui.legalCarrier.checked = false;
        renderLegalDocsViewer(null, null, null);

        var errCode = (res && ((res.details && res.details.code) || res.code)) || "";
        var errMsg =
          ERROR_MESSAGES[errCode] ||
          (res && res.message) ||
          "İşleme özel satış sözleşmeleri oluşturulamadı; ödeme başlatılamaz.";
        ui.cartLegalStatus.textContent = errMsg;
        if (state.step === 3 && !(opts && opts.silentAlert)) {
          setAlert(ui.cartAlert, errMsg);
        }
        return null;
      })
      .catch(function () {
        if (seq !== state.legalPreviewSeq || gen !== state.paxSessionGen) return null;
        state.legalPreviewInFlight = false;
        state.renderedLegalPreview = null;
        state.legalPreviewContextKey = "";
        if (ui.legalPreinfo) ui.legalPreinfo.checked = false;
        if (ui.legalCarrier) ui.legalCarrier.checked = false;
        renderLegalDocsViewer(null, null, null);
        ui.cartLegalStatus.textContent = "İşleme özel satış sözleşmeleri şu anda oluşturulamadı; ödeme başlatılamaz.";
        return null;
      });
  }

  function onBillingFieldMutated(triggerImmediateRefresh) {
    var prevContext = state.legalPreviewContextKey;
    var nextContext = computeLegalContextKey();
    if (state.renderedLegalPreview || prevContext) {
      if (prevContext !== nextContext) {
        invalidateLegalPreview(true);
        if (ui && ui.cartLegalStatus && state.webPurchaseReady) {
          ui.cartLegalStatus.textContent =
            "Fatura bilgileri değiştiği için işleme özel sözleşmeler yenilenmelidir; onay kutuları sıfırlandı.";
        }
      }
    }
    if (!state.webPurchaseReady || state.step !== 3) return;
    if (billingPreviewTimer) {
      window.clearTimeout(billingPreviewTimer);
      billingPreviewTimer = null;
    }
    var run = function () {
      if (state.step === 3 && state.webPurchaseReady && state.serverQuote && !isQuoteBlocked(state.serverQuote) && !state.quoteExpired) {
        requestLegalPreview({ reason: "billing_changed", resetCheckboxes: true, silentAlert: true });
      }
    };
    if (triggerImmediateRefresh) {
      run();
    } else {
      billingPreviewTimer = window.setTimeout(run, 550);
    }
  }

  function loadCartLegalDocs() {
    var session = sessionApi();
    if (!ui || !ui.cartLegalStatus) return;
    var gen = state.paxSessionGen;
    var prevPreVer = state.approvedPreInfoDoc ? state.approvedPreInfoDoc.version + "|" + state.approvedPreInfoDoc.contentHash : "";
    var prevDistVer = state.approvedDistanceDoc ? state.approvedDistanceDoc.version + "|" + state.approvedDistanceDoc.contentHash : "";
    ui.cartLegalStatus.textContent = "Onaylı hukuki belge durumu kontrol ediliyor…";
    if (!session || !session.call) {
      state.webPurchaseReady = false;
      state.approvedPreInfoDoc = null;
      state.approvedDistanceDoc = null;
      renderLegalDocsViewer(null, null);
      ui.cartLegalStatus.textContent = "Hukuki belge servisi şu anda yanıt vermedi.";
      return Promise.resolve(false);
    }
    return session.call("GET", LEGAL_DOCS_ENDPOINT).then(function (res) {
      if (gen !== state.paxSessionGen) return false;
      var payload = res && res.ok && res.data ? res.data : {};
      var docs = Array.isArray(payload.documents) ? payload.documents : Array.isArray(payload) ? payload : [];
      state.cartLegalDocs = docs;
      var approvedPre = docs.find(function (d) {
        return d && d.documentType === "PRE_INFORMATION_FORM" && d.approvalStatus === "APPROVED" && (d.version || d.documentVersion) && d.contentHash;
      }) || null;
      var approvedDist = docs.find(function (d) {
        return d && d.documentType === "DISTANCE_SALES_CONTRACT" && d.approvalStatus === "APPROVED" && (d.version || d.documentVersion) && d.contentHash;
      }) || null;

      var normPre = approvedPre
        ? {
            documentType: "PRE_INFORMATION_FORM",
            version: approvedPre.version || approvedPre.documentVersion,
            contentHash: approvedPre.contentHash,
            title: approvedPre.title || "Ön Bilgilendirme Formu",
            contentText: approvedPre.contentText || "",
          }
        : null;
      var normDist = approvedDist
        ? {
            documentType: "DISTANCE_SALES_CONTRACT",
            version: approvedDist.version || approvedDist.documentVersion,
            contentHash: approvedDist.contentHash,
            title: approvedDist.title || "Mesafeli Satış Sözleşmesi",
            contentText: approvedDist.contentText || "",
          }
        : null;

      var nextPreVer = normPre ? normPre.version + "|" + normPre.contentHash : "";
      var nextDistVer = normDist ? normDist.version + "|" + normDist.contentHash : "";
      if ((prevPreVer && prevPreVer !== nextPreVer) || (prevDistVer && prevDistVer !== nextDistVer)) {
        if (ui.legalPreinfo) ui.legalPreinfo.checked = false;
        if (ui.legalCarrier) ui.legalCarrier.checked = false;
      }

      state.approvedPreInfoDoc = normPre;
      state.approvedDistanceDoc = normDist;
      state.webPurchaseReady = payload.webPurchaseReady === true && Boolean(normPre && normDist);

      if (state.webPurchaseReady) {
        renderLegalDocsViewer(normPre, normDist, state.renderedLegalPreview);
        if (!state.renderedLegalPreview) {
          ui.cartLegalStatus.textContent =
            "Onaylı Ön Bilgilendirme Formu (" +
            normPre.version +
            ") ve Mesafeli Satış Sözleşmesi (" +
            normDist.version +
            ") sunucudan doğrulandı; işleme özel sözleşme hazırlanıyor…";
        }
      } else {
        invalidateLegalPreview(true);
        renderLegalDocsViewer(null, null, null);
        ui.cartLegalStatus.textContent =
          "Satın alma belgeleri (Ön Bilgilendirme Formu ve Mesafeli Satış Sözleşmesi) henüz sunucuda APPROVED olarak yayınlanmamıştır; üyelik onayınız satın alma onayı yerine geçmez ve ödeme başlatılamaz.";
      }
      return state.webPurchaseReady;
    }).catch(function () {
      if (gen !== state.paxSessionGen) return false;
      state.webPurchaseReady = false;
      state.approvedPreInfoDoc = null;
      state.approvedDistanceDoc = null;
      invalidateLegalPreview(true);
      renderLegalDocsViewer(null, null, null);
      ui.cartLegalStatus.textContent = "Onaylı satın alma belgeleri kontrol edilemedi; ödeme başlatılamaz.";
      return false;
    });
  }

  function appendPriceRow(container, label, valueText, isDiscount) {
    var row = el("div", "bk-cart-price-row" + (isDiscount ? " is-discount" : ""));
    row.appendChild(el("span", null, label));
    row.appendChild(el("strong", null, valueText));
    container.appendChild(row);
  }

  function renderCartPricing() {
    if (!ui || !ui.cartFares || !ui.cartTotal) return;
    clear(ui.cartFares);
    clear(ui.cartTotal);
    var q = state.serverQuote;
    var blocked = isQuoteBlocked(q);
    var expired = state.quoteExpired || (state.quoteExpiresAtMs && Date.now() >= state.quoteExpiresAtMs);

    if (ui.cartBadge) {
      if (q && !blocked && !expired) {
        ui.cartBadge.textContent = "Fiyat Doğrulandı";
        ui.cartBadge.className = "bk-quote-badge is-verified";
      } else if (expired) {
        ui.cartBadge.textContent = "Teklif Süresi Doldu";
        ui.cartBadge.className = "bk-quote-badge is-blocked";
      } else {
        ui.cartBadge.textContent = "Satışa Uygun Değil";
        ui.cartBadge.className = "bk-quote-badge is-blocked";
      }
    }

    if (!q) {
      appendPriceRow(ui.cartFares, "Fiyat teklifi", "Yeniden doğrulama gerekiyor", false);
      if (ui.toPaymentBtn) ui.toPaymentBtn.disabled = true;
      return;
    }

    var pricing = q.pricing || q;
    var curr = (pricing && pricing.currency) || q.currency || (state.selectedOutbound && state.selectedOutbound.currency) || "EUR";
    var breakdown = (q.passengers && Array.isArray(q.passengers.breakdown) && q.passengers.breakdown) || (Array.isArray(q.breakdown) ? q.breakdown : []);

    breakdown.forEach(function (line) {
      var catKey = String(line.category || "").toUpperCase();
      var catLabel = CATEGORY_LABELS[catKey] || line.category || "Yolcu";
      var cnt = Number(line.count || 0);
      var sub = numVal(line.subtotal);
      var valStr = line.free || sub === 0 ? "Ücretsiz (" + formatMoney(0, line.currency || curr) + ")" : formatMoney(sub, line.currency || curr);
      appendPriceRow(ui.cartFares, catLabel + " × " + cnt, valStr, false);
    });

    var vehAmt = numVal(pricing.vehicleAmount !== undefined ? pricing.vehicleAmount : q.vehicleAmount);
    if (vehAmt > 0 || (q.vehicle && q.vehicle.requested)) {
      appendPriceRow(ui.cartFares, "Araç" + (q.vehicle && q.vehicle.category ? " (" + q.vehicle.category + ")" : ""), formatMoney(vehAmt, (q.vehicle && q.vehicle.currency) || curr), false);
    }

    var ancAmt = numVal(pricing.additionalServicesAmount !== undefined ? pricing.additionalServicesAmount : q.additionalServicesAmount);
    if (ancAmt > 0 || (Array.isArray(q.additionalServices) && q.additionalServices.length)) {
      appendPriceRow(ui.cartFares, "Ek Hizmetler", formatMoney(ancAmt, curr), false);
    }

    var subAmt = numVal(pricing.subtotal !== undefined ? pricing.subtotal : q.subtotal);
    if (subAmt !== null) {
      appendPriceRow(ui.cartFares, "Ara Toplam", formatMoney(subAmt, curr), false);
    }

    var discAmt = numVal(pricing.discountAmount !== undefined ? pricing.discountAmount : q.discountAmount);
    if (discAmt && discAmt > 0) {
      appendPriceRow(ui.cartFares, "Kampanya İndirimi", "-" + formatMoney(discAmt, curr), true);
    }

    var taxAmt = numVal(pricing.taxAmount !== undefined ? pricing.taxAmount : q.taxAmount);
    if (taxAmt !== null && taxAmt > 0) {
      appendPriceRow(ui.cartFares, "Vergi ve Ücretler", formatMoney(taxAmt, curr), false);
    } else {
      appendPriceRow(ui.cartFares, "Vergi ve Liman Ücretleri", "Ayrıştırılmadı (toplama dahil)", false);
    }

    var grand = numVal(pricing.grandTotal !== undefined ? pricing.grandTotal : q.grandTotal);
    ui.cartTotal.appendChild(el("span", null, "Genel Toplam (" + curr + ")"));
    ui.cartTotal.appendChild(el("span", null, grand !== null ? formatMoney(grand, curr) : NO_PRICE));

    var activeOut = state.activeCheckout ? normalizeCheckoutOutcome(state.activeCheckout) : "";
    var checkoutBlocked = Boolean(
      state.activeCheckout &&
        (state.activeCheckout.manualReview === true ||
          activeOut === "MANUAL_REVIEW" ||
          activeOut === "UNKNOWN" ||
          (state.activeCheckout.checkoutId &&
            (activeOut === "PENDING" ||
              activeOut === "PAYMENT_CONFIRMED_TICKET_PENDING" ||
              activeOut === "ISSUED")))
    );
    if (ui.toPaymentBtn) {
      ui.toPaymentBtn.disabled = Boolean(state.quoteInFlight || state.cartActionBusy || blocked || expired || checkoutBlocked);
    }
  }

  function renderCartCarrierRules() {
    if (!ui || !ui.cartCarrierRules) return;
    clear(ui.cartCarrierRules);
    var q = state.serverQuote || {};
    var out = state.selectedOutbound || {};
    var company = (q.outboundTrip && q.outboundTrip.companyName) || out.company || "Seçilen feribot firması";
    var rawRules =
      q.cancellationPolicy ||
      q.refundPolicy ||
      q.fareRules ||
      q.carrierRules ||
      (q.outboundTrip && q.outboundTrip.cancellationPolicy) ||
      "";
    var heading = el("strong", null, company + " — İptal, Değişiklik ve İade Koşulları: ");
    ui.cartCarrierRules.appendChild(heading);
    if (typeof rawRules === "string" && rawRules.trim()) {
      ui.cartCarrierRules.appendChild(document.createTextNode(rawRules.trim()));
      return;
    }
    ui.cartCarrierRules.appendChild(
      document.createTextNode(
        "Taşıyıcı beslemesinde sefere özel otomatik iade kural tablosu ayrıştırılmamıştır. " +
          "Mesafeli Sözleşmeler Yönetmeliği m. 2/2-(h) uyarınca deniz yoluyla yolcu taşıma biletlerinde " +
          "14 günlük cayma hakkı uygulanmaz; iptal ve değişiklik talepleri taşıyıcı tarifesi ve yetkili acenta " +
          "Turbudur Turizm (TÜRSAB 7057 · info@turbudur.com.tr · +90 546 164 16 05) onayına tabidir."
      )
    );
  }

  function renderCartView() {
    renderCartVoyage();
    renderCartPassengers();
    renderCartContact();
    renderCartCarrierRules();
    renderCartPricing();
  }

  function onCartEditPax() {
    if (state.activeCheckout) {
      var curOut = normalizeCheckoutOutcome(state.activeCheckout);
      if (
        state.activeCheckout.manualReview === true ||
        curOut === "MANUAL_REVIEW" ||
        curOut === "UNKNOWN" ||
        curOut === "PAYMENT_CONFIRMED_TICKET_PENDING" ||
        curOut === "ISSUED"
      ) {
        if (state.activeCheckout.checkoutId) {
          setBookingStep(4);
          pollCheckoutStatus(true);
        }
        return;
      }
    }
    state.checkoutIdempotencyKey = "";
    state.activeCheckout = null;
    setBookingStep(2);
  }

  function onCartChangeTrip() {
    invalidateServerQuote(false);
    state.checkoutIdempotencyKey = "";
    state.activeCheckout = null;
    state.selectedOutbound = null;
    state.selectedReturn = null;
    setBookingStep(1);
    if (ui && ui.returnSec) ui.returnSec.hidden = true;
    if (ui && ui.summary) ui.summary.hidden = true;
    renderOutboundList();
  }

  function onCartCancel() {
    invalidateServerQuote(false);
    clearAllPassengerForms();
    state.selectedOutbound = null;
    state.selectedReturn = null;
    setBookingStep(1);
    if (ui && ui.returnSec) ui.returnSec.hidden = true;
    if (ui && ui.summary) ui.summary.hidden = true;
    if (ui && ui.results && state.outboundMatches.length) {
      ui.results.hidden = false;
      renderOutboundList();
    }
    setAlert(ui.alert, "Sepet iptal edildi ve geçici yolcu bilgileri temizlendi.");
  }

  /* ------------------------------------------------------------------ */
  /* Adım 4: Gerçek Web Checkout, iyzico Yönlendirme ve Durum Takibi    */
  /* ------------------------------------------------------------------ */

  function newIdempotencyKey() {
    var rnd = "";
    if (window.crypto && window.crypto.getRandomValues) {
      var buf = new Uint8Array(12);
      window.crypto.getRandomValues(buf);
      for (var i = 0; i < buf.length; i += 1) {
        rnd += ("0" + buf[i].toString(16)).slice(-2);
      }
    } else {
      rnd = String(Math.floor(Math.random() * 1e12));
    }
    return "webchk-" + Date.now().toString(36) + "-" + rnd;
  }

  function isAllowedPaymentUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== "string") return "";
    var trimmed = rawUrl.trim();
    if (!trimmed) return "";
    try {
      var parsed = new URL(trimmed, window.location.origin);
      if (parsed.protocol !== "https:") return "";
      var host = parsed.hostname.toLowerCase();
      var sameHost = parsed.origin === window.location.origin;
      var iyzicoHost = /(^|\.)iyzipay\.com$/i.test(host) || /(^|\.)iyzico\.com$/i.test(host);
      if (!sameHost && !iyzicoHost) return "";
      return parsed.href;
    } catch (_e) {
      return "";
    }
  }

  function validateBillingFields() {
    var addr = ui && ui.billAddress ? ui.billAddress.value.trim() : state.billing.address.trim();
    var city = ui && ui.billCity ? ui.billCity.value.trim() : state.billing.city.trim();
    var country = ui && ui.billCountry ? ui.billCountry.value.trim() : state.billing.country.trim();
    state.billing = { address: addr, city: city, country: country };
    if (!isCleanBillingVal(addr) || addr.length < 5) {
      if (ui && ui.billAddress) ui.billAddress.focus();
      return "Ödeme için en az 5 karakterli geçerli bir fatura adresi girin.";
    }
    if (!isCleanBillingVal(city) || city.length < 2) {
      if (ui && ui.billCity) ui.billCity.focus();
      return "Ödeme için geçerli bir fatura şehri girin.";
    }
    if (!isCleanBillingVal(country) || country.length < 2) {
      if (ui && ui.billCountry) ui.billCountry.focus();
      return "Ödeme için geçerli bir fatura ülkesi girin.";
    }
    return "";
  }

  function mapCheckoutPassengers() {
    return state.passengerForms.map(function (slot) {
      var fn = String(slot.firstName || "").trim();
      var ln = String(slot.lastName || "").trim();
      var p = {
        firstName: fn,
        lastName: ln,
        fullName: (fn + " " + ln).trim(),
        type: String(slot.category || "ADULT").toLowerCase(),
        gender: slot.gender,
        birthDate: slot.birthDate,
        nationality: slot.nationality || "TR",
        documentType: slot.documentType,
      };
      if (slot.documentType === "NATIONAL_ID") {
        p.nationalId = String(slot.nationalId || "").trim();
      } else {
        p.passportNo = String(slot.passportNo || "").trim().toUpperCase();
        if (slot.expiryDate) p.expiryDate = slot.expiryDate;
        if (slot.issuingCountry) p.issuingCountry = slot.issuingCountry;
      }
      return p;
    });
  }

  function buildCheckoutPayload() {
    var q = state.serverQuote;
    var pv = state.renderedLegalPreview;
    var pvPre = pv && pv.preInformationForm ? pv.preInformationForm : null;
    var pvDist = pv && pv.distanceSalesContract ? pv.distanceSalesContract : null;
    var mode = effectiveTripMode();
    var tripType = mode === "open_return" ? "open_return" : state.tripType === "round_trip" ? "round_trip" : "one_way";
    var pricing = q && q.pricing ? q.pricing : q || {};
    var grand = numVal(pricing.grandTotal !== undefined ? pricing.grandTotal : q.grandTotal);
    var curr = String((pricing && pricing.currency) || (q && q.currency) || (state.selectedOutbound && state.selectedOutbound.currency) || "TRY").toUpperCase();

    var preConsent = {
      accepted: true,
      documentVersion: (pvPre && pvPre.version) || state.approvedPreInfoDoc.version,
      contentHash: (pvPre && pvPre.templateHash) || state.approvedPreInfoDoc.contentHash,
    };
    var distConsent = {
      accepted: true,
      documentVersion: (pvDist && pvDist.version) || state.approvedDistanceDoc.version,
      contentHash: (pvDist && pvDist.templateHash) || state.approvedDistanceDoc.contentHash,
    };
    if (pvPre && pvPre.transactionDocumentHash && (pvPre.renderedAt || pv.renderedAt)) {
      preConsent.transactionDocumentHash = pvPre.transactionDocumentHash;
      preConsent.renderedAt = pvPre.renderedAt || pv.renderedAt;
    }
    if (pvDist && pvDist.transactionDocumentHash && (pvDist.renderedAt || pv.renderedAt)) {
      distConsent.transactionDocumentHash = pvDist.transactionDocumentHash;
      distConsent.renderedAt = pvDist.renderedAt || pv.renderedAt;
    }

    var payload = {
      tripId: state.selectedOutbound.id,
      tripType: tripType,
      passengers: mapCheckoutPassengers(),
      currency: curr,
      priceVersion: q.priceVersion,
      quoteExpiresAt: q.quoteExpiresAt,
      billing: {
        address: state.billing.address,
        city: state.billing.city,
        country: state.billing.country,
      },
      legalConsents: {
        preInformationForm: preConsent,
        distanceSalesContract: distConsent,
        carrierRulesAccepted: true,
      },
      locale: "tr",
    };
    if (grand !== null && grand > 0) payload.expectedTotalAmount = grand;
    if (state.selectedReturn && tripType === "round_trip") {
      payload.returnTripId = state.selectedReturn.id;
      payload.returnTiming = mode === "round_trip_same_day" ? "same_day" : "different_day";
    }
    if (state.campaignCode) {
      payload.campaignCode = state.campaignCode;
    }
    return payload;
  }

  function stopPayPolling() {
    if (state.payPollTimer) {
      window.clearTimeout(state.payPollTimer);
      state.payPollTimer = null;
    }
  }

  function normalizeCheckoutOutcome(c) {
    if (!c) return "PENDING";
    var raw = String(c.lifecycleStatus || c.outcome || "").toUpperCase();
    var code = String(c.code || "").toUpperCase();
    var payStatus = String(c.paymentStatus || "").toUpperCase();
    var tState = String(c.ticketState || "").toUpperCase();
    var provRes = String(c.providerResult || "").toUpperCase();
    var isManualReview =
      c.manualReview === true ||
      raw === "MANUAL_REVIEW" ||
      raw === "REQUIRES_REVIEW" ||
      code === "PAYMENT_REVIEW_REQUIRED" ||
      code.indexOf("LATE_CAPTURE") !== -1 ||
      payStatus === "REQUIRES_REVIEW" ||
      tState === "MANUAL_REVIEW" ||
      tState === "MANUAL_REVIEW_REQUIRED" ||
      tState === "ISSUE_FAILED";
    if (isManualReview) return "MANUAL_REVIEW";
    if (raw === "UNKNOWN" || c.reconciliation === true || code === "PAYMENT_RESULT_UNKNOWN" || provRes === "UNKNOWN") {
      return "UNKNOWN";
    }
    if (
      c.paymentConfirmed === true &&
      (raw === "FAILED" ||
        raw === "CANCELLED" ||
        payStatus === "FAILED" ||
        payStatus === "EXPIRED" ||
        payStatus === "CANCELLED" ||
        provRes === "FAILED")
    ) {
      return "UNKNOWN";
    }
    if (c.paymentConfirmed === true && c.ticketIssued === true && c.ticketReady === true) return "ISSUED";
    if (raw === "ISSUED") {
      return c.paymentConfirmed === true && c.ticketIssued === true && c.ticketReady === true
        ? "ISSUED"
        : "PAYMENT_CONFIRMED_TICKET_PENDING";
    }
    if (raw === "VERIFIED" || raw === "PAYMENT_CONFIRMED_TICKET_PENDING" || c.paymentConfirmed === true) {
      return "PAYMENT_CONFIRMED_TICKET_PENDING";
    }
    if (raw === "FAILED") return "FAILED";
    if (raw === "CANCELLED") return "CANCELLED";
    return "PENDING";
  }

  function schedulePayPoll() {
    stopPayPolling();
    if (state.step !== 4 || !state.activeCheckout || !state.activeCheckout.checkoutId) return;
    if (document.hidden || state.payPollAttempt >= PAY_POLL_DELAYS_MS.length) return;
    var out = normalizeCheckoutOutcome(state.activeCheckout);
    if (out === "ISSUED" || out === "FAILED" || out === "CANCELLED") return;
    var delay = PAY_POLL_DELAYS_MS[state.payPollAttempt] || 10000;
    state.payPollAttempt += 1;
    state.payPollTimer = window.setTimeout(function () {
      pollCheckoutStatus(false);
    }, delay);
  }

  function renderPaymentView() {
    if (!ui || !ui.payView) return;
    var c = state.activeCheckout;
    clear(ui.paySummary);
    clear(ui.payTotal);
    var out = state.selectedOutbound;

    if (out) {
      appendDlRow(
        ui.paySummary,
        "Güzergâh",
        ((out.from && out.from.port) || "—") + " → " + ((out.to && out.to.port) || "—")
      );
    }
    var totalPax = state.pax.ADULT + state.pax.CHILD + state.pax.INFANT;
    appendDlRow(ui.paySummary, "Yolcu Sayısı", totalPax + " Yolcu");
    if (c && (c.checkoutId || c.paymentNo)) {
      appendDlRow(ui.paySummary, "Sipariş / Ödeme Referansı", c.checkoutId || c.paymentNo);
    }
    if (c && c.orderNo) appendDlRow(ui.paySummary, "Sipariş No", c.orderNo);
    if (c && c.ticketNo) appendDlRow(ui.paySummary, "Bilet No", c.ticketNo);

    var lifecycle = normalizeCheckoutOutcome(c);
    var ticketDone = Boolean(c && lifecycle === "ISSUED" && c.paymentConfirmed === true && c.ticketIssued === true && c.ticketReady === true);
    if (ticketDone && c.pnr) {
      appendDlRow(ui.paySummary, "PNR", c.pnr);
    }

    var curr = (c && c.currency) || (state.serverQuote && state.serverQuote.currency) || "EUR";
    var amt = c && c.amount !== undefined ? numVal(c.amount) : state.serverQuote ? numVal(state.serverQuote.grandTotal) : null;
    ui.payTotal.appendChild(el("span", null, "Genel Toplam (" + curr + ")"));
    ui.payTotal.appendChild(el("span", null, amt !== null ? formatMoney(amt, curr) : NO_PRICE));

    if (ui.payTestBadge) {
      ui.payTestBadge.hidden = !(c && String(c.paymentMode || "").toLowerCase() === "mock");
    }

    if (ui.payOpenHosted) {
      var safeUrl = c && c.paymentPageUrl ? isAllowedPaymentUrl(c.paymentPageUrl) : "";
      if (safeUrl && lifecycle === "PENDING") {
        ui.payOpenHosted.href = safeUrl;
        ui.payOpenHosted.setAttribute("rel", "noopener noreferrer");
        ui.payOpenHosted.hidden = false;
      } else {
        ui.payOpenHosted.href = "#";
        ui.payOpenHosted.hidden = true;
      }
      if (c && c.paymentPageUrl && !safeUrl) {
        setAlert(ui.payAlert, "Güvenlik engeli: Ödeme yönlendirme adresi izinli HTTPS sağlayıcı alan adında değil; yönlendirme durduruldu.");
      }
    }

    if (ui.payCancelBtn) {
      ui.payCancelBtn.hidden = !(c && c.checkoutId && lifecycle === "PENDING");
    }
    if (ui.payBackCart) {
      ui.payBackCart.hidden =
        lifecycle === "ISSUED" ||
        lifecycle === "PAYMENT_CONFIRMED_TICKET_PENDING" ||
        lifecycle === "MANUAL_REVIEW" ||
        lifecycle === "UNKNOWN";
    }

    if (lifecycle === "ISSUED") {
      ui.payStateBadge.textContent = "Biletiniz hazır";
      ui.payStateBadge.className = "bk-quote-badge is-verified";
      ui.payStatusMsg.textContent = "Biletiniz hazır";
      setAlert(ui.payOk, c && c.pnr ? "Ödemeniz doğrulandı ve biletiniz oluşturuldu (PNR: " + c.pnr + ")." : "Ödemeniz doğrulandı ve biletiniz oluşturuldu.");
      setBookingStepVisualOnly(true);
      if (ticketDone && c.ticketId) {
        openStep5Ticket(c.ticketId);
      }
    } else if (lifecycle === "PAYMENT_CONFIRMED_TICKET_PENDING") {
      ui.payStateBadge.textContent = "Biletiniz hazırlanıyor";
      ui.payStateBadge.className = "bk-quote-badge is-verified";
      ui.payStatusMsg.textContent = "Biletiniz hazırlanıyor";
      setAlert(ui.payOk, "Ödemeniz alındı. Biletiniz düzenleniyor. Lütfen tekrar ödeme yapmayınız.");
    } else if (lifecycle === "MANUAL_REVIEW" || lifecycle === "UNKNOWN") {
      ui.payStateBadge.textContent = "Ödemeniz inceleniyor";
      ui.payStateBadge.className = "bk-quote-badge";
      ui.payStatusMsg.textContent = "Ödemeniz inceleniyor";
      setAlert(ui.payAlert, "Ödeme durumunuz doğrulanıyor. Lütfen yeni ödeme başlatmayınız.");
    } else if (lifecycle === "FAILED") {
      ui.payStateBadge.textContent = "Ödeme tamamlanamadı";
      ui.payStateBadge.className = "bk-quote-badge is-blocked";
      ui.payStatusMsg.textContent = "Ödeme tamamlanamadı";
    } else if (lifecycle === "CANCELLED") {
      ui.payStateBadge.textContent = "İptal Edildi";
      ui.payStateBadge.className = "bk-quote-badge is-blocked";
      ui.payStatusMsg.textContent = "İşlem iptal edildi.";
    } else {
      ui.payStateBadge.textContent = "Ödeme Bekleniyor";
      ui.payStateBadge.className = "bk-quote-badge";
      ui.payStatusMsg.textContent = "Ödeme sonucunuz bekleniyor.";
    }
  }

  function clearStep5Ticket() {
    state.step5TicketId = "";
    state.step5TicketNo = "";
    if (!ui || !ui.ticketView) return;
    clear(ui.tkInfo);
    clear(ui.tkPassengers);
    setAlert(ui.tkAlert, "");
    setAlert(ui.tkOk, "");
    if (ui.tkQrImg) {
      ui.tkQrImg.hidden = true;
      ui.tkQrImg.removeAttribute("src");
    }
    if (ui.tkQrMsg) ui.tkQrMsg.textContent = "";
    if (ui.tkPdfStatus) ui.tkPdfStatus.textContent = "";
  }

  function openStep5Ticket(ticketId) {
    if (!ui || !ui.ticketView || !ticketId) return;
    if (state.step === 5 && state.step5TicketId === ticketId) return;
    var session = sessionApi();
    if (!session || !session.call || !isAuthed()) return;

    state.step5TicketId = String(ticketId);
    setBookingStep(5);
    clear(ui.tkInfo);
    clear(ui.tkPassengers);
    setAlert(ui.tkAlert, "");
    setAlert(ui.tkOk, "");
    if (ui.tkQrImg) {
      ui.tkQrImg.hidden = true;
      ui.tkQrImg.removeAttribute("src");
    }
    if (ui.tkQrMsg) {
      ui.tkQrMsg.hidden = false;
      ui.tkQrMsg.textContent = "QR kodunuz yükleniyor…";
    }
    if (ui.tkPdfStatus) ui.tkPdfStatus.textContent = "Bilet bilgileri yükleniyor…";
    if (ui.tkPdfBtn) ui.tkPdfBtn.disabled = true;

    var gen = state.paxSessionGen;
    session
      .call("GET", "/api/v1/web/tickets/" + encodeURIComponent(ticketId))
      .then(function (res) {
        if (gen !== state.paxSessionGen || state.step !== 5) return;
        if (!res || !res.ok || !res.data) {
          setAlert(ui.tkAlert, "Bilet detayları alınamadı. Biletlerim ekranından kontrol edebilirsiniz.");
          if (ui.tkQrMsg) ui.tkQrMsg.textContent = "QR kodu şu anda görüntülenemiyor.";
          if (ui.tkPdfStatus) ui.tkPdfStatus.textContent = "";
          return;
        }
        var d = res.data;
        if (!d.ticketReady || String(d.ticketStatus || "").toUpperCase() !== "ISSUED") {
          setAlert(ui.tkAlert, "Biletiniz henüz düzenleme aşamasında. Lütfen kısa süre sonra Biletlerim ekranından kontrol edin.");
          if (ui.tkQrMsg) ui.tkQrMsg.textContent = "QR kodunuz hazırlanıyor.";
          if (ui.tkPdfStatus) ui.tkPdfStatus.textContent = "PDF biletiniz hazırlanıyor.";
          return;
        }
        state.step5TicketNo = d.ticketNo || "";
        var tkApi = window.TG_WebTickets;
        var fmtMoney = tkApi && tkApi.formatMoney ? tkApi.formatMoney : formatMoney;
        var fmtDt = tkApi && tkApi.formatDateTime ? tkApi.formatDateTime : function (v) { return String(v || ""); };

        if (d.ticketNo) appendDlRow(ui.tkInfo, "Bilet Numarası", d.ticketNo);
        if (d.pnr) appendDlRow(ui.tkInfo, "PNR", d.pnr);
        appendDlRow(ui.tkInfo, "Güzergâh", (d.departurePort || "—") + " → " + (d.arrivalPort || "—"));
        if (d.departureAt || d.serviceDate) {
          appendDlRow(ui.tkInfo, "Sefer Tarihi", fmtDt(d.departureAt || d.serviceDate));
        }
        if (d.carrierName) appendDlRow(ui.tkInfo, "Taşıyıcı", d.carrierName);
        if (d.totalAmount !== null && d.totalAmount !== undefined) {
          appendDlRow(ui.tkInfo, "Ödenen Tutar", fmtMoney(d.totalAmount, d.currency));
        }

        var pax = Array.isArray(d.passengers) ? d.passengers : [];
        pax.forEach(function (p) {
          var li = el("li", "bk-cart-pax-row");
          li.appendChild(el("span", "bk-cart-pax-row__name", p.fullName || "—"));
          var meta = el("div", "bk-cart-pax-row__meta");
          if (p.documentNumberMasked) {
            meta.appendChild(el("span", "bk-cart-doc-chip", p.documentNumberMasked));
          }
          li.appendChild(meta);
          ui.tkPassengers.appendChild(li);
        });

        if (ui.tkPdfBtn) ui.tkPdfBtn.disabled = !d.pdfReady;
        if (ui.tkPdfStatus) {
          ui.tkPdfStatus.textContent = d.pdfReady
            ? "PDF biletiniz indirmeye hazır."
            : "PDF biletiniz hazırlanıyor.";
        }

        if (tkApi && typeof tkApi.loadQrInto === "function") {
          tkApi.loadQrInto(ticketId, ui.tkQrImg, ui.tkQrMsg, function () {
            return gen === state.paxSessionGen && state.step === 5 && state.step5TicketId === String(ticketId);
          });
        }
      })
      .catch(function () {
        if (gen !== state.paxSessionGen) return;
        setAlert(ui.tkAlert, "Bilet bilgileri alınırken bağlantı hatası oluştu.");
      });
  }

  function setBookingStepVisualOnly(ticketDone) {
    if (!ui || !ui.stepperItems) return;
    ui.stepperItems.forEach(function (li) {
      var n = Number(li.getAttribute("data-step"));
      if (n === 5) {
        li.classList.toggle("is-locked", !ticketDone);
        if (ticketDone) {
          li.removeAttribute("aria-disabled");
          li.classList.add("is-active");
          li.setAttribute("aria-current", "step");
        }
      } else if (ticketDone && n === 4) {
        li.classList.remove("is-active");
        li.removeAttribute("aria-current");
        li.classList.add("is-done");
      }
    });
  }

  function pollCheckoutStatus(manual) {
    var session = sessionApi();
    if (!session || !session.call || !state.activeCheckout || !state.activeCheckout.checkoutId || state.payInFlight) {
      return Promise.resolve(null);
    }
    var ref = state.activeCheckout.checkoutId;
    var gen = state.paxSessionGen;
    state.payInFlight = true;
    if (ui && ui.payRefreshBtn) ui.payRefreshBtn.disabled = true;
    if (manual && ui && ui.payStatusMsg) ui.payStatusMsg.textContent = "Ödeme sonucunuz kontrol ediliyor.";

    return session
      .call("GET", CHECKOUT_ENDPOINT + "/" + encodeURIComponent(ref) + "/status")
      .then(function (res) {
        if (gen !== state.paxSessionGen) return null;
        state.payInFlight = false;
        if (ui && ui.payRefreshBtn) ui.payRefreshBtn.disabled = false;

        if (res && res.ok && res.data) {
          state.activeCheckout = Object.assign({}, state.activeCheckout, res.data);
          renderPaymentView();
          schedulePayPoll();
          return res.data;
        }
        if (res && res.status === 401) {
          stopPayPolling();
          clearAllPassengerForms();
          setBookingStep(1);
          setAlert(ui.priceAlert, "Oturumunuz sona erdi. Giriş yaptıktan sonra ödeme sonucunuzu kontrol edebilirsiniz.");
          return null;
        }
        if (res && (res.status === 403 || res.status === 404)) {
          stopPayPolling();
          setAlert(ui.payAlert, "Bu ödeme kaydına erişilemiyor veya kayıt bulunamadı.");
          return null;
        }
        // Ağ veya geçici sunucu hatasını ödeme başarısızlığı sayma!
        if (ui && ui.payStatusMsg) ui.payStatusMsg.textContent = "Ödeme durumunuz şu anda doğrulanamıyor.";
        setAlert(ui.payAlert, "Geçici bir sunucu yanıtı alındı. Ağ hatası ödeme reddi değildir; lütfen yeni ödeme başlatmadan tekrar kontrol edin.");
        schedulePayPoll();
        return null;
      })
      .catch(function () {
        if (gen !== state.paxSessionGen) return null;
        state.payInFlight = false;
        if (ui && ui.payRefreshBtn) ui.payRefreshBtn.disabled = false;
        if (ui && ui.payStatusMsg) ui.payStatusMsg.textContent = "Ödeme durumunuz şu anda doğrulanamıyor.";
        setAlert(ui.payAlert, "Bağlantı kurulamadı. Ağ hatası ödeme reddi değildir; lütfen yeni ödeme başlatmadan tekrar kontrol edin.");
        schedulePayPoll();
        return null;
      });
  }

  function onCancelCheckoutClick() {
    var session = sessionApi();
    if (!session || !session.call || !state.activeCheckout || !state.activeCheckout.checkoutId || state.payInFlight) return;
    var ref = state.activeCheckout.checkoutId;
    var gen = state.paxSessionGen;
    state.payInFlight = true;
    stopPayPolling();
    if (ui && ui.payCancelBtn) ui.payCancelBtn.disabled = true;
    setAlert(ui.payAlert, "");

    session
      .call("POST", CHECKOUT_ENDPOINT + "/" + encodeURIComponent(ref) + "/cancel", {
        reason: "Kullanıcı web ödeme adımında işlemi iptal etti",
      })
      .then(function (res) {
        if (gen !== state.paxSessionGen) return;
        state.payInFlight = false;
        if (ui && ui.payCancelBtn) ui.payCancelBtn.disabled = false;
        if (res && res.ok && res.data) {
          state.activeCheckout = Object.assign({}, state.activeCheckout, { outcome: "CANCELLED", lifecycleStatus: "CANCELLED", state: "CANCELLED" });
          state.checkoutIdempotencyKey = "";
          renderPaymentView();
          pollCheckoutStatus(false);
          return;
        }
        var code = (res && ((res.details && res.details.code) || res.code)) || "";
        if (code === "PAYMENT_RESULT_UNKNOWN") {
          setAlert(ui.payAlert, "Ödeme sonucu henüz netleşmediği için iptal edilemez. Lütfen durumu kontrol edin.");
        } else if (code === "PAYMENT_ALREADY_CONFIRMED" || code === "CHECKOUT_CANCEL_NOT_ALLOWED") {
          setAlert(ui.payAlert, "Ödeme doğrulandığı için bu işlem iptal edilemez.");
        } else {
          setAlert(ui.payAlert, (res && res.message) || "İşlem iptal edilemedi; güncel durumu kontrol edin.");
        }
        pollCheckoutStatus(true);
      })
      .catch(function () {
        if (gen !== state.paxSessionGen) return;
        state.payInFlight = false;
        if (ui && ui.payCancelBtn) ui.payCancelBtn.disabled = false;
        setAlert(ui.payAlert, "İptal isteği sırasında bağlantı kurulamadı. Lütfen durumu kontrol edin.");
      });
  }

  function onToPaymentClick() {
    if (state.cartActionBusy || state.quoteInFlight) return;
    setAlert(ui.cartAlert, "");
    setAlert(ui.cartOk, "");
    setAlert(ui.paymentNote, "");

    if (!isAuthed()) {
      clearAllPassengerForms();
      setBookingStep(1);
      setAlert(ui.priceAlert, "Devam etmek için lütfen giriş yapın.");
      return;
    }

    // Mevcut aktif checkout varsa (özellikle MANUAL_REVIEW / UNKNOWN / PENDING / ISSUED) yeni ödeme başlatma
    if (state.activeCheckout) {
      var existingOut = normalizeCheckoutOutcome(state.activeCheckout);
      var manualReviewOrUnknownGuard =
        state.activeCheckout.manualReview === true ||
        existingOut === "MANUAL_REVIEW" ||
        existingOut === "UNKNOWN";
      if (
        manualReviewOrUnknownGuard ||
        (state.activeCheckout.checkoutId &&
          (existingOut === "PENDING" ||
            existingOut === "PAYMENT_CONFIRMED_TICKET_PENDING" ||
            existingOut === "ISSUED"))
      ) {
        if (state.activeCheckout.checkoutId) {
          setBookingStep(4);
          pollCheckoutStatus(true);
        } else {
          setAlert(ui.cartAlert, "Ödeme durumunuz inceleniyor. Lütfen yeni ödeme başlatmayınız.");
        }
        return;
      }
    }

    var paxErr = validateAllPassengerForms();
    if (paxErr) {
      setAlert(ui.cartAlert, paxErr);
      return;
    }

    var billErr = validateBillingFields();
    if (billErr) {
      setAlert(ui.cartAlert, billErr);
      return;
    }

    if (!state.webPurchaseReady || !state.approvedPreInfoDoc || !state.approvedDistanceDoc) {
      setAlert(
        ui.cartAlert,
        "Onaylı Ön Bilgilendirme Formu ve Mesafeli Satış Sözleşmesi henüz aktif olmadığı için ödeme başlatılamaz."
      );
      return;
    }

    if (state.legalPreviewInFlight) {
      setAlert(ui.cartAlert, "İşleme özel sözleşmeler oluşturuluyor. Lütfen tamamlanınca metinleri inceleyip onaylayın.");
      return;
    }

    if (!isRenderedLegalPreviewValid()) {
      var reasonExpired = Boolean(state.legalPreviewExpired);
      invalidateLegalPreview(true);
      setAlert(
        ui.cartAlert,
        reasonExpired
          ? ERROR_MESSAGES.LEGAL_TRANSACTION_DOCUMENT_EXPIRED
          : "İşleme özel Ön Bilgilendirme Formu ve Mesafeli Satış Sözleşmesi güncelleniyor. Lütfen güncel metinleri inceleyip onay kutularını yeniden işaretleyin."
      );
      requestLegalPreview({ reason: "refresh_before_checkout", resetCheckboxes: true, silentAlert: true });
      return;
    }

    if (!ui.legalPreinfo || !ui.legalPreinfo.checked || !ui.legalCarrier || !ui.legalCarrier.checked) {
      setAlert(
        ui.cartAlert,
        "Ödemeye geçmeden önce Ön Bilgilendirme / Mesafeli Satış ve Taşıyıcı İptal-İade onay kutularını işaretlemeniz gerekir."
      );
      return;
    }

    if (!state.serverQuote || state.quoteExpired || (state.quoteExpiresAtMs && Date.now() >= state.quoteExpiresAtMs)) {
      if (state.quoteExpiresAtMs && Date.now() >= state.quoteExpiresAtMs) updateExpiryCountdown();
      setAlert(ui.cartAlert, "Fiyat teklifinin geçerlilik süresi doldu. Lütfen fiyatı yeniden doğrulayın.");
      return;
    }

    if (isQuoteBlocked(state.serverQuote)) {
      setAlert(ui.cartAlert, safeIssuanceMessage(state.serverQuote.issuanceBlock));
      return;
    }

    var session = sessionApi();
    if (!session || !session.call) return;

    if (!state.checkoutIdempotencyKey) {
      state.checkoutIdempotencyKey = newIdempotencyKey();
    }

    var gen = state.paxSessionGen;
    state.cartActionBusy = true;
    if (ui.toPaymentBtn) ui.toPaymentBtn.disabled = true;
    setAlert(ui.paymentNote, "Ödeme işleminiz hazırlanıyor.");

    var payload = buildCheckoutPayload();

    session
      .call("POST", CHECKOUT_ENDPOINT, payload, { idempotencyKey: state.checkoutIdempotencyKey })
      .then(function (res) {
        if (gen !== state.paxSessionGen) return;
        state.cartActionBusy = false;
        renderCartPricing();

        if (res && res.ok && res.data) {
          var d = res.data;
          state.activeCheckout = {
            checkoutId: d.checkoutId || d.paymentNo || d.paymentId || "",
            ticketId: d.ticketId || null,
            orderNo: d.orderNo || null,
            paymentNo: d.paymentNo || null,
            ticketNo: d.ticketNo || null,
            amount: d.amount,
            currency: d.currency,
            paymentMode: d.paymentMode || "",
            paymentPageUrl: d.paymentPageUrl || null,
            outcome: d.manualReview ? "MANUAL_REVIEW" : d.reconciliation ? "UNKNOWN" : "PENDING",
            manualReview: Boolean(d.manualReview),
            code: d.code || "",
            paymentStatus: d.paymentStatus || "",
            ticketState: d.ticketState || "",
            providerResult: d.providerResult || "",
            paymentConfirmed: false,
            ticketIssued: false,
            ticketReady: false,
            pnr: null,
            reconciliation: Boolean(d.reconciliation),
          };
          renderCartPricing();
          state.payPollAttempt = 0;
          setBookingStep(4);
          setAlert(ui.payAlert, "");
          setAlert(ui.payOk, "");
          renderPaymentView();
          if (d.manualReview || d.reconciliation) {
            setAlert(ui.payAlert, "Ödeme durumunuz doğrulanıyor. Lütfen yeni ödeme başlatmayınız.");
          }
          schedulePayPoll();
          return;
        }

        setAlert(ui.paymentNote, "");
        var code = (res && ((res.details && res.details.code) || res.code)) || "";

        if (res && res.network) {
          // Ağ kesintisinde aynı Idempotency-Key korunur; yeni anahtar üretilmez!
          setAlert(
            ui.cartAlert,
            "Ödeme isteği sırasında bağlantı kesildi. Çift tahsilatı önlemek için yeni ödeme anahtarı oluşturulmadı; lütfen aynı işlemle tekrar kontrol edin."
          );
          return;
        }

        if (res && res.status === 401) {
          clearAllPassengerForms();
          setBookingStep(1);
          setAlert(ui.priceAlert, "Oturumunuz sona erdi. Devam etmek için yeniden giriş yapın.");
          return;
        }

        if (code === "PRICE_CHANGED" || code === "QUOTE_EXPIRED") {
          state.checkoutIdempotencyKey = "";
          invalidateLegalPreview(true);
          setAlert(ui.cartAlert, (res && res.message) || ERROR_MESSAGES[code] || "Fiyat teklifi güncellendi. Lütfen yeni tutarı ve sözleşmeleri inceleyip yeniden onaylayın.");
          requestServerQuote({ force: true, preserveAlert: true, afterPriceChange: code === "PRICE_CHANGED", useBirthDates: true });
          return;
        }

        if (code === "CAPACITY_UNAVAILABLE" || code === "SEAT_ALREADY_RESERVED") {
          state.checkoutIdempotencyKey = "";
          invalidateServerQuote(false);
          setBookingStep(1);
          setAlert(ui.priceAlert, (res && res.message) || "Seçilen seferde yeterli kapasite kalmadı. Lütfen başka bir sefer seçin.");
          return;
        }

        if (code === "BUYER_ADDRESS_REQUIRED" || code === "BUYER_CITY_REQUIRED" || code === "BUYER_COUNTRY_REQUIRED") {
          if (code === "BUYER_ADDRESS_REQUIRED" && ui.billAddress) ui.billAddress.focus();
          if (code === "BUYER_CITY_REQUIRED" && ui.billCity) ui.billCity.focus();
          if (code === "BUYER_COUNTRY_REQUIRED" && ui.billCountry) ui.billCountry.focus();
          setAlert(ui.cartAlert, (res && res.message) || "Lütfen eksik fatura bilgilerini tamamlayın.");
          return;
        }

        if (code === "LEGAL_PURCHASE_DOCUMENTS_NOT_READY" || code === "PURCHASE_LEGAL_DOCUMENTS_NOT_APPROVED") {
          invalidateLegalPreview(true);
          loadCartLegalDocs();
          setAlert(ui.cartAlert, (res && res.message) || ERROR_MESSAGES[code]);
          return;
        }

        if (
          code === "LEGAL_TRANSACTION_DOCUMENT_REQUIRED" ||
          code === "LEGAL_TRANSACTION_DOCUMENT_HASH_MISMATCH" ||
          code === "LEGAL_TRANSACTION_DOCUMENT_EXPIRED" ||
          code === "LEGAL_CONTRACT_DYNAMIC_DATA_MISSING" ||
          code === "LEGAL_UNRESOLVED_PLACEHOLDER"
        ) {
          invalidateLegalPreview(true);
          setAlert(ui.cartAlert, (res && res.message) || ERROR_MESSAGES[code]);
          if (code !== "LEGAL_CONTRACT_DYNAMIC_DATA_MISSING" && code !== "LEGAL_UNRESOLVED_PLACEHOLDER") {
            requestLegalPreview({ reason: "checkout_rejected_refresh", resetCheckboxes: true, silentAlert: true });
          }
          return;
        }

        if (code === "LEGAL_DOCUMENT_VERSION_MISMATCH" || code === "LEGAL_DOCUMENT_HASH_MISMATCH") {
          invalidateLegalPreview(true);
          loadCartLegalDocs().then(function (ready) {
            if (ready && state.step === 3) {
              requestLegalPreview({ reason: "legal_doc_updated", resetCheckboxes: true, silentAlert: true });
            }
          });
          setAlert(ui.cartAlert, (res && res.message) || ERROR_MESSAGES[code] || "Hukuki belgeler güncellendi. Lütfen güncel belgeleri inceleyip yeniden onaylayın.");
          return;
        }

        setAlert(ui.cartAlert, (res && res.message) || "Ödeme oturumu başlatılamadı. Lütfen bilgilerinizi kontrol edip tekrar deneyin.");
      })
      .catch(function () {
        if (gen !== state.paxSessionGen) return;
        state.cartActionBusy = false;
        renderCartPricing();
        setAlert(ui.paymentNote, "");
        setAlert(ui.cartAlert, "Bağlantı kurulamadı. Çift tahsilatı önlemek için yeni ödeme anahtarı oluşturulmadı; lütfen tekrar kontrol edin.");
      });
  }

  /* ------------------------------------------------------------------ */
  /* Doğrulama ve Arama                                                 */
  /* ------------------------------------------------------------------ */

  function invalidateSearch() {
    invalidateServerQuote(false);
    clearAllPassengerForms();
    state.step = 1;
    state.searchActive = false;
    state.outboundMatches = [];
    state.returnMatches = [];
    state.selectedOutbound = null;
    state.selectedReturn = null;
    state.prelimPricing = null;
    if (!ui) return;
    ui.searchForm.hidden = false;
    ui.paxView.hidden = true;
    if (ui.cartView) ui.cartView.hidden = true;
    ui.results.hidden = true;
    ui.returnSec.hidden = true;
    ui.summary.hidden = true;
    ui.emptyBox.hidden = true;
    ui.errorBox.hidden = true;
  }

  function validateSearchForm() {
    var today = todayStr();
    if (!state.fromKey || !state.routesByFrom[state.fromKey]) {
      return "Lütfen geçerli bir kalkış limanı seçin.";
    }
    if (!state.toKey || !state.routesByFrom[state.fromKey][state.toKey]) {
      return "Seçilen kalkış limanı için geçerli bir varış limanı seçin.";
    }
    if (!DATE_RE.test(state.date)) {
      return "Lütfen geçerli bir gidiş tarihi seçin.";
    }
    if (state.date < today) {
      return "Geçmiş bir tarih seçilemez. Lütfen bugün veya ileri bir tarih seçin.";
    }
    if (state.tripType === "round_trip") {
      if (!DATE_RE.test(state.returnDate)) {
        return "Gidiş-dönüş seyahat için lütfen dönüş tarihi seçin.";
      }
      if (state.returnDate < state.date) {
        return "Dönüş tarihi gidiş tarihinden önce olamaz.";
      }
    }
    if (state.pax.ADULT < 1) {
      return "En az 1 yetişkin yolcu seçilmelidir.";
    }
    var total = state.pax.ADULT + state.pax.CHILD + state.pax.INFANT;
    if (total > MAX_PASSENGERS) {
      return "Tek seferde en fazla " + MAX_PASSENGERS + " yolcu seçilebilir.";
    }
    return "";
  }

  function runSearch(event) {
    if (event) event.preventDefault();
    setAlert(ui.alert, "");
    ui.errorBox.hidden = true;
    ui.emptyBox.hidden = true;

    state.fromKey = ui.from.value;
    state.toKey = ui.to.value;
    state.date = ui.date.value;
    state.returnDate = state.tripType === "round_trip" ? ui.returnDate.value : "";

    var err = validateSearchForm();
    if (err) {
      setAlert(ui.alert, err);
      return;
    }

    loadAllVoyages(false)
      .then(function () {
        var matches = state.voyages.filter(function (v) {
          return portKey(v.from) === state.fromKey && portKey(v.to) === state.toKey && v.date === state.date;
        });
        invalidateServerQuote(false);
        state.searchActive = true;
        state.outboundMatches = matches;
        state.selectedOutbound = null;
        state.selectedReturn = null;
        state.returnMatches = [];
        ui.summary.hidden = true;
        ui.returnSec.hidden = true;

        if (!matches.length) {
          ui.results.hidden = true;
          ui.emptyBox.hidden = false;
          ui.emptyText.textContent =
            formatDate(state.date) +
            " tarihinde seçilen güzergâhta aktif sefer bulunamadı. Farklı bir tarih seçerek yeniden arayabilirsiniz.";
          setStatus("0 sefer bulundu.");
          return;
        }

        ui.emptyBox.hidden = true;
        ui.results.hidden = false;
        renderOutboundList();
        setStatus(matches.length + " gidiş seferi listelendi.");
      })
      .catch(function (e) {
        ui.results.hidden = true;
        ui.emptyBox.hidden = true;
        ui.errorBox.hidden = false;
        ui.errorText.textContent =
          (e && e.message) || "Sefer servisine bağlanırken bir hata oluştu. Lütfen tekrar deneyin.";
      });
  }

  /* ------------------------------------------------------------------ */
  /* Sefer Kartları (Gidiş & Dönüş)                                     */
  /* ------------------------------------------------------------------ */

  function buildVoyageCard(v, kind, opts) {
    var mode = effectiveTripMode();
    var pricing = kind === "outbound" ? calculatePreliminaryPricing(v, mode) : null;
    var card = el("article", "bk-card");
    if (opts && opts.selected) card.classList.add("is-selected");
    if (opts && opts.blockedReason) card.classList.add("is-disabled");

    var top = el("div", "bk-card__top");
    top.appendChild(el("span", "bk-card__company", v.company || "Feribot İşletmecisi"));
    var avail = v.sellableSeats !== null ? v.sellableSeats : v.remainingSeats;
    var availText = avail !== null ? (avail > 0 ? "Müsait (" + avail + " koltuk)" : "Dolu") : "Müsaitlik açık";
    var badge = el("span", "bk-badge" + (avail === 0 ? " is-soldout" : ""), availText);
    top.appendChild(badge);
    card.appendChild(top);

    var routeRow = el("div", "bk-card__route");
    routeRow.appendChild(el("strong", "bk-card__port", v.from.port));
    routeRow.appendChild(el("span", "bk-card__arrow", "→"));
    routeRow.appendChild(el("strong", "bk-card__port", v.to.port));
    card.appendChild(routeRow);

    var meta = el("div", "bk-card__meta");
    meta.appendChild(el("span", null, formatDate(v.date)));
    if (v.time) meta.appendChild(el("span", "bk-card__time", "Kalkış: " + v.time));
    if (v.arrTime) meta.appendChild(el("span", "bk-card__time", "Varış: " + v.arrTime));
    if (v.duration) meta.appendChild(el("span", null, "Süre: " + formatDuration(v.duration)));
    card.appendChild(meta);

    if (kind === "outbound" && pricing) {
      var fareList = el("div", "bk-card__fares");
      pricing.lines.forEach(function (line) {
        var row = el("div", "bk-fare-chip");
        var disp = formatFareDisplay(line.unit, line.currency, line.free);
        row.appendChild(el("span", "bk-fare-chip__label", line.label));
        row.appendChild(
          el("strong", "bk-fare-chip__val" + (disp.missing ? " is-missing" : ""), disp.text)
        );
        fareList.appendChild(row);
      });
      card.appendChild(fareList);

      var foot = el("div", "bk-card__foot");
      var totalWrap = el("div", "bk-card__total");
      if (pricing.complete && pricing.total !== null) {
        totalWrap.appendChild(el("span", "bk-card__total-lbl", tripTypeLabel(mode) + " Ön Fiyat"));
        totalWrap.appendChild(el("strong", "bk-card__total-val", formatMoney(pricing.total, pricing.currency)));
      } else {
        var reason = !pricing.supported
          ? pricing.unsupportedReason
          : pricing.missingCategory + " için fiyat bilgisi mevcut değil.";
        totalWrap.appendChild(el("span", "bk-card__unavail", reason));
      }
      foot.appendChild(totalWrap);

      var selectBtn = el(
        "button",
        "btn " + (opts && opts.selected ? "btn-ghost" : "btn-primary") + " bk-select-btn",
        opts && opts.selected ? "Seçildi" : "Seferi Seç"
      );
      selectBtn.type = "button";
      selectBtn.disabled = !pricing.complete;
      selectBtn.setAttribute("data-select-outbound", v.id);
      foot.appendChild(selectBtn);
      card.appendChild(foot);
    } else {
      var rFoot = el("div", "bk-card__foot");
      var rInfo = el("div", "bk-card__total");
      if (opts && opts.blockedReason) {
        rInfo.appendChild(el("span", "bk-card__unavail", opts.blockedReason));
      } else {
        rInfo.appendChild(el("span", "bk-card__total-lbl", "Dönüş Seferi"));
        rInfo.appendChild(el("strong", "bk-card__total-val", v.time ? v.time + " kalkış" : formatDate(v.date)));
      }
      rFoot.appendChild(rInfo);

      var rBtn = el(
        "button",
        "btn " + (opts && opts.selected ? "btn-ghost" : "btn-primary") + " bk-select-btn",
        opts && opts.selected ? "Seçildi" : "Dönüşü Seç"
      );
      rBtn.type = "button";
      rBtn.disabled = !!(opts && opts.blockedReason);
      rBtn.setAttribute("data-select-return", v.id);
      rFoot.appendChild(rBtn);
      card.appendChild(rFoot);
    }

    return card;
  }

  function renderOutboundList() {
    clear(ui.outboundList);
    ui.resultsTitle.textContent = "Gidiş Seferleri (" + state.outboundMatches.length + ")";
    state.outboundMatches.forEach(function (v) {
      var selected = !!(state.selectedOutbound && state.selectedOutbound.id === v.id);
      ui.outboundList.appendChild(buildVoyageCard(v, "outbound", { selected: selected }));
    });
  }

  function selectOutboundVoyage(voyageId) {
    var found = null;
    for (var i = 0; i < state.outboundMatches.length; i += 1) {
      if (state.outboundMatches[i].id === voyageId) {
        found = state.outboundMatches[i];
        break;
      }
    }
    if (!found) return;
    var pricing = calculatePreliminaryPricing(found, effectiveTripMode());
    if (!pricing.complete) return;

    invalidateServerQuote(false);
    state.selectedOutbound = found;
    state.selectedReturn = null;
    renderOutboundList();

    if (state.tripType === "round_trip") {
      renderReturnOptions(found);
      ui.summary.hidden = true;
    } else {
      ui.returnSec.hidden = true;
      openSummary();
    }
  }

  function renderReturnOptions(outbound) {
    var reverseMatches = state.voyages.filter(function (v) {
      return (
        portKey(v.from) === portKey(outbound.to) &&
        portKey(v.to) === portKey(outbound.from) &&
        v.date === state.returnDate
      );
    });
    state.returnMatches = reverseMatches;
    clear(ui.returnList);
    ui.returnSec.hidden = false;
    ui.returnTitle.textContent =
      "Dönüş Seferleri — " + outbound.to.port + " → " + outbound.from.port + " (" + formatDate(state.returnDate) + ")";

    var sameDay = state.returnDate === outbound.date;
    var outArrMin = sameDay ? outboundArrivalMinutes(outbound) : null;
    var blockedCount = 0;

    if (!reverseMatches.length) {
      setAlert(
        ui.returnNote,
        formatDate(state.returnDate) +
          " tarihinde dönüş seferi bulunamadı. Farklı bir dönüş tarihi seçebilirsiniz."
      );
      return;
    }

    reverseMatches.forEach(function (rv) {
      var blockedReason = "";
      var totalPax = state.pax.ADULT + state.pax.CHILD + state.pax.INFANT;
      var avail = rv.sellableSeats !== null ? rv.sellableSeats : rv.remainingSeats;
      if (avail !== null && avail < totalPax) {
        blockedReason = avail <= 0 ? "Bu dönüş seferinde boş koltuk yok." : "Yeterli kontenjan yok (kalan: " + avail + ").";
      } else if (sameDay && outArrMin !== null) {
        var retDepMin = parseMinutes(rv.time);
        if (retDepMin !== null && retDepMin <= outArrMin) {
          blockedReason =
            "Dönüş kalkış saati (" +
            rv.time +
            "), gidiş varış saatinden (" +
            (outbound.arrTime || outbound.time) +
            ") sonra olmalıdır.";
          blockedCount += 1;
        }
      }
      var selected = !!(state.selectedReturn && state.selectedReturn.id === rv.id);
      ui.returnList.appendChild(buildVoyageCard(rv, "return", { selected: selected, blockedReason: blockedReason }));
    });

    if (blockedCount > 0) {
      setAlert(
        ui.returnNote,
        "Aynı gün dönüşlerde gidiş seferinin varış saatinden (" +
          (outbound.arrTime || outbound.time) +
          ") önceki veya aynı saatteki dönüş seferleri seçilemez."
      );
    } else {
      setAlert(ui.returnNote, "");
    }
  }

  function selectReturnVoyage(voyageId) {
    var found = null;
    for (var i = 0; i < state.returnMatches.length; i += 1) {
      if (state.returnMatches[i].id === voyageId) {
        found = state.returnMatches[i];
        break;
      }
    }
    if (!found || !state.selectedOutbound) return;
    if (state.returnDate === state.selectedOutbound.date) {
      var outArr = outboundArrivalMinutes(state.selectedOutbound);
      var retDep = parseMinutes(found.time);
      if (outArr !== null && retDep !== null && retDep <= outArr) return;
    }
    invalidateServerQuote(false);
    state.selectedReturn = found;
    renderReturnOptions(state.selectedOutbound);
    openSummary();
  }

  /* ------------------------------------------------------------------ */
  /* Fiyat Detayları (Adım 1 Özeti)                                     */
  /* ------------------------------------------------------------------ */

  function openSummary() {
    if (!state.selectedOutbound) return;
    state.prelimPricing = calculatePreliminaryPricing(state.selectedOutbound, effectiveTripMode());
    renderSummary();
    ui.summary.hidden = false;
    setAlert(ui.nextNote, "");
    try {
      ui.summary.scrollIntoView({ behavior: "smooth", block: "nearest" });
    } catch (e) {
      // ignore
    }
    if (isAuthed()) {
      requestServerQuote({ reason: "select" });
    }
  }

  function addDlRow(dl, label, value) {
    if (!value) return;
    dl.appendChild(el("dt", null, label));
    dl.appendChild(el("dd", null, value));
  }

  function renderSummary() {
    var out = state.selectedOutbound;
    if (!out || !ui) return;
    var ret = state.selectedReturn;
    var q = state.serverQuote;
    var prelim = state.prelimPricing || calculatePreliminaryPricing(out, effectiveTripMode());
    clear(ui.summaryInfo);
    clear(ui.summaryFares);

    var mode = (q && q.tripType) || prelim.mode;
    addDlRow(ui.summaryInfo, "Güzergâh", out.from.port + " → " + out.to.port);
    addDlRow(ui.summaryInfo, "Feribot Firması", (q && q.outboundTrip && q.outboundTrip.companyName) || out.company || "—");
    addDlRow(ui.summaryInfo, "Seyahat Türü", tripTypeLabel(mode));
    addDlRow(
      ui.summaryInfo,
      "Gidiş Seferi",
      [formatDate(out.date), out.time ? "Kalkış " + out.time : "", out.arrTime ? "Varış " + out.arrTime : ""]
        .filter(Boolean)
        .join(" · ")
    );
    if (ret) {
      addDlRow(
        ui.summaryInfo,
        "Dönüş Seferi",
        [ret.from.port + " → " + ret.to.port, formatDate(ret.date), ret.time ? "Kalkış " + ret.time : ""]
          .filter(Boolean)
          .join(" · ")
      );
    } else if (mode === "open_return") {
      addDlRow(ui.summaryInfo, "Dönüş", "Açık dönüş (belirli dönüş seferi seçimi gerekmez)");
    }
    if (q && q.priceVersion) {
      addDlRow(ui.summaryInfo, "Fiyat Sürümü", q.priceVersion);
    }

    var table = el("div", "bk-price-list");

    if (q) {
      var p = q.pricing || {};
      var cur = p.currency || q.currency || out.currency || "";
      var breakdown = q.passengers && Array.isArray(q.passengers.breakdown) ? q.passengers.breakdown : [];

      breakdown.forEach(function (line) {
        if (!line || !line.count) return;
        var catKey = String(line.category || "").toUpperCase();
        var lbl = CATEGORY_LABELS[catKey] || line.category || "Yolcu";
        var lineCur = line.currency || cur;
        var unitDisp = formatFareDisplay(line.unitPrice, lineCur, line.free === true);
        var subDisp = formatFareDisplay(line.subtotal, lineCur, line.free === true);
        var row = el("div", "bk-price-row");
        row.appendChild(el("span", "bk-price-row__lbl", line.count + " × " + lbl + " (" + unitDisp.text + ")"));
        row.appendChild(el("strong", "bk-price-row__val" + (subDisp.missing ? " is-missing" : ""), subDisp.text));
        table.appendChild(row);
      });

      var subtotalStr = p.subtotalAmountStr || p.subtotal || q.subtotal || q.baseAmount;
      if (numVal(subtotalStr) !== null) {
        var subRow = el("div", "bk-price-row is-sub");
        subRow.appendChild(el("span", "bk-price-row__lbl", "Ara Toplam"));
        subRow.appendChild(el("strong", "bk-price-row__val", formatMoney(subtotalStr, cur)));
        table.appendChild(subRow);
      }

      var vehAmt = numVal((q.vehicle && q.vehicle.amount) || p.vehicleAmount || q.vehicleAmount);
      if ((q.vehicle && q.vehicle.requested) || (vehAmt !== null && vehAmt > 0)) {
        var vRow = el("div", "bk-price-row");
        var vLbl = "Araç Ücreti" + (q.vehicle && q.vehicle.category ? " (" + q.vehicle.category + ")" : "");
        vRow.appendChild(el("span", "bk-price-row__lbl", vLbl));
        vRow.appendChild(el("strong", "bk-price-row__val", formatMoney(vehAmt || 0, (q.vehicle && q.vehicle.currency) || cur)));
        table.appendChild(vRow);
      }

      var services = Array.isArray(q.additionalServices) ? q.additionalServices : [];
      if (services.length) {
        services.forEach(function (svc) {
          var sRow = el("div", "bk-price-row");
          sRow.appendChild(el("span", "bk-price-row__lbl", (svc.quantity || 1) + " × " + (svc.name || svc.code || "Ek Hizmet")));
          sRow.appendChild(el("strong", "bk-price-row__val", formatMoney(svc.totalAmount, svc.currency || cur)));
          table.appendChild(sRow);
        });
      } else {
        var addSvcAmt = numVal(p.additionalServicesAmount || q.additionalServicesAmount);
        if (addSvcAmt !== null && addSvcAmt > 0) {
          var asRow = el("div", "bk-price-row");
          asRow.appendChild(el("span", "bk-price-row__lbl", "Ek Hizmetler"));
          asRow.appendChild(el("strong", "bk-price-row__val", formatMoney(addSvcAmt, cur)));
          table.appendChild(asRow);
        }
      }

      var discStr = p.discountAmountStr || p.discountAmount || q.discountAmount;
      var discVal = numVal(discStr);
      if (discVal !== null && discVal > 0) {
        var dRow = el("div", "bk-price-row is-discount");
        var campCode = (q.campaign && (q.campaign.campaignCode || q.campaign.couponCode)) || q.campaignCode || q.couponCode;
        dRow.appendChild(el("span", "bk-price-row__lbl", campCode ? "İndirim (" + campCode + ")" : "İndirim"));
        dRow.appendChild(el("strong", "bk-price-row__val", "−" + formatMoney(discVal, cur)));
        table.appendChild(dRow);
      }

      var taxStr = p.taxAmountStr || p.taxAmount || q.taxAmount;
      var taxVal = numVal(taxStr);
      if (taxVal !== null && taxVal > 0) {
        var tRow = el("div", "bk-price-row");
        tRow.appendChild(el("span", "bk-price-row__lbl", "Vergi ve Ücretler"));
        tRow.appendChild(el("strong", "bk-price-row__val", formatMoney(taxVal, cur)));
        table.appendChild(tRow);
        if (ui.summaryTaxNote) {
          ui.summaryTaxNote.textContent = "";
          ui.summaryTaxNote.hidden = true;
        }
      } else {
        var tUnknownRow = el("div", "bk-price-row");
        tUnknownRow.appendChild(el("span", "bk-price-row__lbl", "Vergi ve Liman Ücretleri"));
        tUnknownRow.appendChild(el("strong", "bk-price-row__val", "Ayrıştırılmadı (toplama dahil)"));
        table.appendChild(tUnknownRow);
        if (ui.summaryTaxNote) {
          ui.summaryTaxNote.textContent =
            "Taşıyıcı beslemesi vergi/liman kalemlerini ayrı satırda iletmemektedir; belirsiz vergi tutarı sıfır olarak varsayılmaz.";
          ui.summaryTaxNote.hidden = false;
        }
      }

      var grandStr = p.grandTotalStr || p.grandTotal || q.grandTotalStr || q.grandTotal;
      var totalRow = el("div", "bk-price-row is-total");
      totalRow.appendChild(el("span", "bk-price-row__lbl", "Genel Toplam (" + (cur || "—") + ")"));
      totalRow.appendChild(el("strong", "bk-price-row__val", formatMoney(grandStr, cur) || NO_PRICE));
      table.appendChild(totalRow);

      var blocked = isQuoteBlocked(q);
      ui.quoteMeta.hidden = false;
      if (state.quoteExpired) {
        ui.quoteBadge.textContent = "Teklif Süresi Doldu";
        ui.quoteBadge.className = "bk-quote-badge is-blocked";
      } else if (blocked) {
        ui.quoteBadge.textContent = "Web Biletlemeye Kapalı";
        ui.quoteBadge.className = "bk-quote-badge is-blocked";
      } else {
        ui.quoteBadge.textContent = "Fiyat Doğrulandı";
        ui.quoteBadge.className = "bk-quote-badge is-verified";
      }

      ui.quoteNote.textContent =
        "Fiyat sunucu tarafından doğrulandı (quoteOnly: true, reservationGuaranteed: false). Bu teklif kesin rezervasyon, koltuk garantisi veya bilet değildir.";
      ui.continueBtn.disabled = blocked || state.quoteExpired || state.quoteInFlight;
    } else {
      prelim.lines.forEach(function (line) {
        if (line.count <= 0) return;
        var row = el("div", "bk-price-row");
        var unitDisp = formatFareDisplay(line.unit, line.currency, line.free);
        var rightText = line.total !== null ? formatFareDisplay(line.total, line.currency, line.free).text : NO_PRICE;
        row.appendChild(el("span", "bk-price-row__lbl", line.count + " × " + line.label + " (" + unitDisp.text + ")"));
        row.appendChild(el("strong", "bk-price-row__val" + (line.total === null ? " is-missing" : ""), rightText));
        table.appendChild(row);
      });

      var pTotalRow = el("div", "bk-price-row is-total");
      pTotalRow.appendChild(el("span", "bk-price-row__lbl", "Ön Toplam (" + (prelim.currency || "—") + ")"));
      pTotalRow.appendChild(
        el(
          "strong",
          "bk-price-row__val",
          prelim.complete && prelim.total !== null ? formatMoney(prelim.total, prelim.currency) : NO_PRICE
        )
      );
      table.appendChild(pTotalRow);

      ui.quoteMeta.hidden = false;
      ui.quoteBadge.textContent = isAuthed() ? "Sunucu Doğrulaması Gerekli" : "Ön Fiyat · Giriş ile Doğrula";
      ui.quoteBadge.className = "bk-quote-badge";
      ui.quoteExpiry.hidden = true;
      if (ui.summaryTaxNote) {
        ui.summaryTaxNote.textContent = "";
        ui.summaryTaxNote.hidden = true;
      }
      ui.quoteNote.textContent =
        "Gösterilen ön tutar sefer listesinden alınmıştır. Sunucu fiyat teklifi doğrulandığında nihai teklif tutarı gösterilir; fiyat teklifi kesin rezervasyon, koltuk garantisi veya bilet değildir.";
      ui.continueBtn.disabled = isAuthed() ? true : !prelim.complete;
    }

    ui.summaryFares.appendChild(table);
  }

  /* ------------------------------------------------------------------ */
  /* Üyelik / Giriş Akışı ve Adım 2 Geçişi                              */
  /* ------------------------------------------------------------------ */

  function promptLoginForQuote() {
    state.pendingAfterLogin = true;
    var loginBtn = document.getElementById("login-open");
    if (loginBtn) {
      loginBtn.click();
    } else {
      setAlert(ui.priceAlert, "Sunucu fiyat doğrulaması için lütfen giriş yapın.");
    }
  }

  function onContinueClick() {
    setAlert(ui.nextNote, "");
    if (!state.selectedOutbound) return;

    if (!isAuthed()) {
      promptLoginForQuote();
      return;
    }

    if (!state.serverQuote || state.quoteExpired) {
      setAlert(ui.priceAlert, "Yolcu bilgilerine geçmek için geçerli bir sunucu fiyat teklifi gereklidir.");
      return;
    }

    if (isQuoteBlocked(state.serverQuote)) {
      setAlert(ui.priceAlert, safeIssuanceMessage(state.serverQuote.issuanceBlock));
      return;
    }

    if (state.quoteExpiresAtMs && Date.now() >= state.quoteExpiresAtMs) {
      updateExpiryCountdown();
      return;
    }

    setBookingStep(2);
  }

  function onReverifyClick() {
    if (!state.selectedOutbound) return;
    if (!isAuthed()) {
      promptLoginForQuote();
      return;
    }
    var verifyPrevious = Boolean(state.serverQuote && !state.quoteExpired);
    requestServerQuote({ reason: "manual", verifyPrevious: verifyPrevious });
  }

  function onCampaignApply() {
    if (!ui) return;
    state.campaignCode = (ui.campaignInput.value || "").trim();
    invalidateServerQuote(false);
    renderSummary();
    if (!state.selectedOutbound) return;
    if (!isAuthed()) {
      promptLoginForQuote();
      return;
    }
    requestServerQuote({ reason: "campaign" });
  }

  function onAuthStateChange(event) {
    var detail = (event && event.detail) || {};
    if (detail.authenticated) {
      var nextKey = currentUserKey();
      // Hesap değiştiyse önceki müşterinin yolcu ve quote bilgilerini tamamen temizle
      if (state.lastAuthUserKey && nextKey && state.lastAuthUserKey !== nextKey) {
        clearAllPassengerForms();
        state.campaignCode = "";
        if (ui && ui.campaignInput) ui.campaignInput.value = "";
        if (state.step !== 1) setBookingStep(1);
      }
      state.lastAuthUserKey = nextKey;
      invalidateServerQuote(false);
      if (state.selectedOutbound) {
        var wasPending = state.pendingAfterLogin;
        state.pendingAfterLogin = false;
        if (wasPending) setMode("buy");
        ui.summary.hidden = state.step !== 1;
        renderSummary();
        requestServerQuote({ reason: "login" });
      }
    } else {
      // Çıkışta veya oturum iptalinde tüm yolcu belge verileri ve müşteriye özel quote temizlenir
      state.pendingAfterLogin = false;
      state.lastAuthUserKey = "";
      state.campaignCode = "";
      if (ui && ui.campaignInput) ui.campaignInput.value = "";
      clearAllPassengerForms();
      invalidateServerQuote(false);
      if (state.step !== 1) setBookingStep(1);
      if (state.selectedOutbound && ui && !ui.summary.hidden) {
        renderSummary();
      }
    }
  }

  /* ------------------------------------------------------------------ */
  /* Mod Geçişi & Dış Giriş Noktaları                                   */
  /* ------------------------------------------------------------------ */

  function setMode(mode) {
    state.mode = mode === "buy" ? "buy" : "browse";
    if (!ui) return;
    var isBuy = state.mode === "buy";
    ui.tabBrowse.classList.toggle("is-active", !isBuy);
    ui.tabBrowse.setAttribute("aria-selected", !isBuy ? "true" : "false");
    ui.tabBuy.classList.toggle("is-active", isBuy);
    ui.tabBuy.setAttribute("aria-selected", isBuy ? "true" : "false");
    ui.browseView.hidden = isBuy;
    ui.bookingView.hidden = !isBuy;

    if (isBuy && !state.loaded && !state.loading) {
      loadAllVoyages(false).catch(function () {
        ui.errorBox.hidden = false;
        ui.errorText.textContent = state.loadError || "Sefer servisine bağlanılamadı.";
      });
    }
  }

  function openSeferlerPanel() {
    var trigger = document.querySelector("[data-panel='seferler']");
    if (trigger) {
      trigger.click();
    } else if (window.location.hash !== "#seferler") {
      window.location.hash = "#seferler";
    }
  }

  function openWithVoyage(voyage) {
    openSeferlerPanel();
    setMode("buy");
    setBookingStep(1);
    loadAllVoyages(false)
      .then(function () {
        if (!voyage) return;
        state.tripType = "one_way";
        syncTripTypeUi();
        state.fromKey = portKey(voyage.from);
        renderPortSelects();
        state.toKey = portKey(voyage.to);
        renderToSelect(state.toKey);
        state.date = voyage.date || todayStr();
        ui.date.value = state.date;
        state.returnDate = "";
        ui.returnDate.value = "";

        var matches = state.voyages.filter(function (v) {
          return portKey(v.from) === state.fromKey && portKey(v.to) === state.toKey && v.date === state.date;
        });
        state.searchActive = true;
        state.outboundMatches = matches.length ? matches : [voyage];
        ui.emptyBox.hidden = true;
        ui.errorBox.hidden = true;
        ui.results.hidden = false;
        selectOutboundVoyage(voyage.id);
      })
      .catch(function () {
        ui.errorBox.hidden = false;
        ui.errorText.textContent = state.loadError || "Sefer servisine bağlanılamadı.";
      });
  }

  /* ------------------------------------------------------------------ */
  /* Form Kontrolleri                                                   */
  /* ------------------------------------------------------------------ */

  function syncTripTypeUi() {
    if (!ui) return;
    ui.typeRadios.forEach(function (r) {
      var active = r.value === state.tripType;
      r.checked = active;
      if (r.parentElement) r.parentElement.classList.toggle("is-active", active);
    });
    if (ui.tripNote) {
      if (state.tripType === "open_return") {
        ui.tripNote.textContent =
          "Bilgi: Gidiş-Açık Dönüş ürününün web üzerinden biletlenebilirliği sunucu fiyat teklifi aşamasında doğrulanır; desteklenmeyen seferlerde satışa devam edilmez.";
        ui.tripNote.hidden = false;
      } else if (state.tripType === "round_trip") {
        ui.tripNote.textContent =
          "Bilgi: Gidiş-Dönüş kombinasyonunun web bilet desteği sunucu fiyat doğrulamasında kontrol edilir.";
        ui.tripNote.hidden = false;
      } else {
        ui.tripNote.textContent = "";
        ui.tripNote.hidden = true;
      }
    }
    var isRound = state.tripType === "round_trip";
    ui.returnWrap.hidden = !isRound;
    ui.returnDate.required = isRound;
    if (!isRound) {
      ui.returnDate.value = "";
      state.returnDate = "";
    } else if (state.date) {
      ui.returnDate.min = state.date;
      if (ui.returnDate.value && ui.returnDate.value < state.date) {
        ui.returnDate.value = state.date;
        state.returnDate = state.date;
      }
    }
  }

  function updatePax(cat, delta) {
    var next = (state.pax[cat] || 0) + delta;
    var minVal = cat === "ADULT" ? 1 : 0;
    if (next < minVal) return;
    var total = state.pax.ADULT + state.pax.CHILD + state.pax.INFANT + delta;
    if (total > MAX_PASSENGERS) return;
    state.pax[cat] = next;
    renderPaxUi();
    syncPassengerForms();
    invalidateServerQuote(false);
    if (state.searchActive && state.outboundMatches.length) {
      renderOutboundList();
    }
    if (state.selectedOutbound && !ui.summary.hidden) {
      state.prelimPricing = calculatePreliminaryPricing(state.selectedOutbound, effectiveTripMode());
      renderSummary();
      if (isAuthed() && state.prelimPricing.complete) {
        requestServerQuote({ reason: "pax" });
      }
    }
  }

  function renderPaxUi() {
    if (!ui) return;
    var total = state.pax.ADULT + state.pax.CHILD + state.pax.INFANT;
    ui.adultVal.textContent = String(state.pax.ADULT);
    ui.childVal.textContent = String(state.pax.CHILD);
    ui.infantVal.textContent = String(state.pax.INFANT);
    ui.adultDec.disabled = state.pax.ADULT <= 1;
    ui.childDec.disabled = state.pax.CHILD <= 0;
    ui.infantDec.disabled = state.pax.INFANT <= 0;
    ui.adultInc.disabled = total >= MAX_PASSENGERS;
    ui.childInc.disabled = total >= MAX_PASSENGERS;
    ui.infantInc.disabled = total >= MAX_PASSENGERS;
  }

  function resetBookingForm() {
    state.tripType = "one_way";
    state.fromKey = "";
    state.toKey = "";
    state.date = todayStr();
    state.returnDate = "";
    state.pax = { ADULT: 1, CHILD: 0, INFANT: 0 };
    state.campaignCode = "";
    if (ui && ui.campaignInput) ui.campaignInput.value = "";
    syncTripTypeUi();
    renderPortSelects();
    ui.date.value = state.date;
    ui.returnDate.value = "";
    renderPaxUi();
    setAlert(ui.alert, "");
    invalidateSearch();
  }

  function init() {
    var view = document.getElementById("booking-view");
    if (!view) return;

    ui = {
      tabBrowse: document.getElementById("sched-tab-browse"),
      tabBuy: document.getElementById("sched-tab-buy"),
      browseView: document.getElementById("sched-browse-view"),
      bookingView: view,
      stepperItems: Array.prototype.slice.call(document.querySelectorAll("#bk-stepper .bk-step")),
      heroBuy: document.getElementById("hero-buy-ticket"),
      status: document.getElementById("bk-status"),
      alert: document.getElementById("bk-alert"),
      searchForm: document.getElementById("bk-search-form"),
      tripNote: document.getElementById("bk-trip-note"),
      typeRadios: Array.prototype.slice.call(document.querySelectorAll("input[name='bk-trip-type']")),
      from: document.getElementById("bk-from"),
      to: document.getElementById("bk-to"),
      date: document.getElementById("bk-date"),
      returnWrap: document.getElementById("bk-return-wrap"),
      returnDate: document.getElementById("bk-return-date"),
      adultDec: document.getElementById("bk-adult-dec"),
      adultVal: document.getElementById("bk-adult-val"),
      adultInc: document.getElementById("bk-adult-inc"),
      childDec: document.getElementById("bk-child-dec"),
      childVal: document.getElementById("bk-child-val"),
      childInc: document.getElementById("bk-child-inc"),
      infantDec: document.getElementById("bk-infant-dec"),
      infantVal: document.getElementById("bk-infant-val"),
      infantInc: document.getElementById("bk-infant-inc"),
      resetBtn: document.getElementById("bk-reset-btn"),
      errorBox: document.getElementById("bk-error-box"),
      errorText: document.getElementById("bk-error-text"),
      retryBtn: document.getElementById("bk-retry-btn"),
      emptyBox: document.getElementById("bk-empty-box"),
      emptyText: document.getElementById("bk-empty-text"),
      results: document.getElementById("bk-results"),
      resultsTitle: document.getElementById("bk-results-title"),
      editSearch: document.getElementById("bk-edit-search"),
      outboundList: document.getElementById("bk-outbound-list"),
      returnSec: document.getElementById("bk-return-sec"),
      returnTitle: document.getElementById("bk-return-title"),
      returnNote: document.getElementById("bk-return-note"),
      changeOutbound: document.getElementById("bk-change-outbound"),
      returnList: document.getElementById("bk-return-list"),
      summary: document.getElementById("bk-summary"),
      backResults: document.getElementById("bk-back-results"),
      priceAlert: document.getElementById("bk-price-alert"),
      priceOk: document.getElementById("bk-price-ok"),
      quoteMeta: document.getElementById("bk-quote-meta"),
      quoteBadge: document.getElementById("bk-quote-badge"),
      quoteExpiry: document.getElementById("bk-quote-expiry"),
      summaryInfo: document.getElementById("bk-summary-info"),
      summaryFares: document.getElementById("bk-summary-fares"),
      campaignInput: document.getElementById("bk-campaign-code"),
      campaignApply: document.getElementById("bk-campaign-apply"),
      quoteNote: document.getElementById("bk-quote-note"),
      summaryTaxNote: document.getElementById("bk-summary-tax-note"),
      continueBtn: document.getElementById("bk-continue-btn"),
      reverifyBtn: document.getElementById("bk-reverify-btn"),
      nextNote: document.getElementById("bk-next-note"),
      // Adım 2: Yolcu ve Belge Bilgileri
      paxView: document.getElementById("bk-passengers-view"),
      paxBackBtn: document.getElementById("bk-pax-back"),
      paxAlert: document.getElementById("bk-pax-alert"),
      paxOk: document.getElementById("bk-pax-ok"),
      paxForm: document.getElementById("bk-pax-form"),
      paxCards: document.getElementById("bk-pax-cards"),
      toCartBtn: document.getElementById("bk-to-cart-btn"),
      paxReverifyBtn: document.getElementById("bk-pax-reverify"),
      cartNote: document.getElementById("bk-cart-note"),
      paxBadge: document.getElementById("bk-pax-badge"),
      paxExpiry: document.getElementById("bk-pax-expiry"),
      paxSummaryInfo: document.getElementById("bk-pax-summary-info"),
      paxSummaryTotal: document.getElementById("bk-pax-summary-total"),
      // Adım 3: Sepet ve Rezervasyon
      cartView: document.getElementById("bk-cart-view"),
      cartEditPaxBtn: document.getElementById("bk-cart-edit-pax"),
      cartChangeTripBtn: document.getElementById("bk-cart-change-trip"),
      cartCancelBtn: document.getElementById("bk-cart-cancel"),
      cartAlert: document.getElementById("bk-cart-alert"),
      cartOk: document.getElementById("bk-cart-ok"),
      cartVoyage: document.getElementById("bk-cart-voyage"),
      cartPassengers: document.getElementById("bk-cart-passengers"),
      cartContact: document.getElementById("bk-cart-contact"),
      billAddress: document.getElementById("bk-bill-address"),
      billCity: document.getElementById("bk-bill-city"),
      billCountry: document.getElementById("bk-bill-country"),
      cartLegalStatus: document.getElementById("bk-cart-legal-status"),
      cartCarrierRules: document.getElementById("bk-cart-carrier-rules"),
      legalDocsViewer: document.getElementById("bk-legal-docs-viewer"),
      legalPreinfo: document.getElementById("bk-legal-preinfo"),
      legalCarrier: document.getElementById("bk-legal-carrier"),
      cartBadge: document.getElementById("bk-cart-badge"),
      cartExpiry: document.getElementById("bk-cart-expiry"),
      cartFares: document.getElementById("bk-cart-fares"),
      cartTotal: document.getElementById("bk-cart-total"),
      toPaymentBtn: document.getElementById("bk-to-payment-btn"),
      cartReverifyBtn: document.getElementById("bk-cart-reverify"),
      paymentNote: document.getElementById("bk-payment-note"),
      // Adım 4: Ödeme ve Sonuç
      payView: document.getElementById("bk-payment-view"),
      payTestBadge: document.getElementById("bk-pay-test-badge"),
      payBackCart: document.getElementById("bk-pay-back-cart"),
      payAlert: document.getElementById("bk-pay-alert"),
      payOk: document.getElementById("bk-pay-ok"),
      payStateBadge: document.getElementById("bk-pay-state-badge"),
      payStatusMsg: document.getElementById("bk-pay-status-msg"),
      payOpenHosted: document.getElementById("bk-pay-open-hosted"),
      payRefreshBtn: document.getElementById("bk-pay-refresh-status"),
      payCancelBtn: document.getElementById("bk-pay-cancel-btn"),
      paySummary: document.getElementById("bk-pay-summary"),
      payTotal: document.getElementById("bk-pay-total"),
      // Adım 5: Bilet Bilgileri
      ticketView: document.getElementById("bk-ticket-view"),
      tkAlert: document.getElementById("bk-tk-alert"),
      tkOk: document.getElementById("bk-tk-ok"),
      tkInfo: document.getElementById("bk-tk-info"),
      tkPassengers: document.getElementById("bk-tk-passengers"),
      tkQrImg: document.getElementById("bk-tk-qr-img"),
      tkQrMsg: document.getElementById("bk-tk-qr-msg"),
      tkPdfStatus: document.getElementById("bk-tk-pdf-status"),
      tkViewBtn: document.getElementById("bk-tk-view-btn"),
      tkPdfBtn: document.getElementById("bk-tk-pdf-btn"),
      tkListBtn: document.getElementById("bk-tk-list-btn"),
      tkHomeBtn: document.getElementById("bk-tk-home-btn"),
    };

    var minDate = todayStr();
    ui.date.min = minDate;
    ui.date.value = minDate;
    state.date = minDate;
    ui.returnDate.min = minDate;
    syncTripTypeUi();
    renderPaxUi();

    if (ui.heroBuy) {
      ui.heroBuy.addEventListener("click", function () {
        openSeferlerPanel();
        setMode("buy");
      });
    }
    ui.tabBrowse.addEventListener("click", function () {
      setMode("browse");
    });
    ui.tabBuy.addEventListener("click", function () {
      setMode("buy");
    });

    ui.typeRadios.forEach(function (r) {
      r.addEventListener("change", function () {
        if (!r.checked) return;
        state.tripType = r.value;
        syncTripTypeUi();
        invalidateSearch();
      });
    });

    ui.from.addEventListener("change", function () {
      state.fromKey = ui.from.value;
      renderToSelect("");
      invalidateSearch();
    });
    ui.to.addEventListener("change", function () {
      state.toKey = ui.to.value;
      invalidateSearch();
    });
    ui.date.addEventListener("change", function () {
      state.date = ui.date.value;
      if (state.tripType === "round_trip" && state.date) {
        ui.returnDate.min = state.date;
      }
      invalidateSearch();
    });
    ui.returnDate.addEventListener("change", function () {
      state.returnDate = ui.returnDate.value;
      invalidateSearch();
    });

    ui.adultDec.addEventListener("click", function () { updatePax("ADULT", -1); });
    ui.adultInc.addEventListener("click", function () { updatePax("ADULT", 1); });
    ui.childDec.addEventListener("click", function () { updatePax("CHILD", -1); });
    ui.childInc.addEventListener("click", function () { updatePax("CHILD", 1); });
    ui.infantDec.addEventListener("click", function () { updatePax("INFANT", -1); });
    ui.infantInc.addEventListener("click", function () { updatePax("INFANT", 1); });

    ui.searchForm.addEventListener("submit", runSearch);
    ui.resetBtn.addEventListener("click", resetBookingForm);
    ui.retryBtn.addEventListener("click", function () {
      ui.errorBox.hidden = true;
      loadAllVoyages(true)
        .then(function () {
          if (state.fromKey && state.toKey && state.date) runSearch();
        })
        .catch(function () {
          ui.errorBox.hidden = false;
          ui.errorText.textContent = state.loadError || "Sefer servisine bağlanılamadı.";
        });
    });

    ui.editSearch.addEventListener("click", function () { ui.from.focus(); });
    ui.changeOutbound.addEventListener("click", function () {
      invalidateServerQuote(false);
      state.selectedOutbound = null;
      state.selectedReturn = null;
      ui.returnSec.hidden = true;
      ui.summary.hidden = true;
      renderOutboundList();
    });
    ui.backResults.addEventListener("click", function () { ui.summary.hidden = true; });

    ui.outboundList.addEventListener("click", function (event) {
      var btn = event.target.closest ? event.target.closest("[data-select-outbound]") : null;
      if (btn && !btn.disabled) selectOutboundVoyage(btn.getAttribute("data-select-outbound"));
    });
    ui.returnList.addEventListener("click", function (event) {
      var btn = event.target.closest ? event.target.closest("[data-select-return]") : null;
      if (btn && !btn.disabled) selectReturnVoyage(btn.getAttribute("data-select-return"));
    });

    ui.continueBtn.addEventListener("click", onContinueClick);
    ui.reverifyBtn.addEventListener("click", onReverifyClick);
    if (ui.campaignApply) ui.campaignApply.addEventListener("click", onCampaignApply);

    // Adım 2 olayları
    if (ui.paxBackBtn) {
      ui.paxBackBtn.addEventListener("click", function () {
        setBookingStep(1);
      });
    }
    if (ui.paxForm) {
      ui.paxForm.addEventListener("submit", onPaxSubmit);
    }
    if (ui.paxReverifyBtn) {
      ui.paxReverifyBtn.addEventListener("click", function () {
        if (!isAuthed()) {
          setAlert(ui.paxAlert, "Fiyat doğrulaması için lütfen giriş yapın.");
          return;
        }
        requestServerQuote({
          reason: "manual",
          useBirthDates: true,
          verifyPrevious: Boolean(state.serverQuote && !state.quoteExpired),
        });
      });
    }

    // Adım 3 olayları
    if (ui.cartEditPaxBtn) ui.cartEditPaxBtn.addEventListener("click", onCartEditPax);
    if (ui.cartChangeTripBtn) ui.cartChangeTripBtn.addEventListener("click", onCartChangeTrip);
    if (ui.cartCancelBtn) ui.cartCancelBtn.addEventListener("click", onCartCancel);
    if (ui.toPaymentBtn) ui.toPaymentBtn.addEventListener("click", onToPaymentClick);
    [ui.billAddress, ui.billCity, ui.billCountry].forEach(function (fieldEl) {
      if (!fieldEl) return;
      fieldEl.addEventListener("input", function () {
        onBillingFieldMutated(false);
      });
      fieldEl.addEventListener("change", function () {
        onBillingFieldMutated(true);
      });
    });
    if (ui.cartReverifyBtn) {
      ui.cartReverifyBtn.addEventListener("click", function () {
        if (!isAuthed()) {
          setAlert(ui.cartAlert, "Fiyat doğrulaması için lütfen giriş yapın.");
          return;
        }
        requestServerQuote({
          reason: "cart_manual",
          useBirthDates: true,
          verifyPrevious: Boolean(state.serverQuote && !state.quoteExpired),
        });
      });
    }

    // Adım 4 olayları
    if (ui.payBackCart) {
      ui.payBackCart.addEventListener("click", function () {
        setBookingStep(3);
      });
    }
    if (ui.payRefreshBtn) {
      ui.payRefreshBtn.addEventListener("click", function () {
        state.payPollAttempt = 0;
        pollCheckoutStatus(true);
      });
    }
    if (ui.payCancelBtn) {
      ui.payCancelBtn.addEventListener("click", onCancelCheckoutClick);
    }

    // Adım 5 olayları
    if (ui.tkViewBtn) {
      ui.tkViewBtn.addEventListener("click", function () {
        if (state.step5TicketId && window.TG_WebTickets) {
          window.TG_WebTickets.openDetail(state.step5TicketId);
        }
      });
    }
    if (ui.tkPdfBtn) {
      ui.tkPdfBtn.addEventListener("click", function () {
        if (!state.step5TicketId || !window.TG_WebTickets) return;
        ui.tkPdfBtn.disabled = true;
        window.TG_WebTickets
          .fetchPdf(state.step5TicketId, state.step5TicketNo, "attachment", ui.tkPdfStatus, ui.tkAlert)
          .finally(function () {
            ui.tkPdfBtn.disabled = false;
          });
      });
    }
    if (ui.tkListBtn) {
      ui.tkListBtn.addEventListener("click", function () {
        if (window.TG_WebTickets) window.TG_WebTickets.openList();
      });
    }
    if (ui.tkHomeBtn) {
      ui.tkHomeBtn.addEventListener("click", function () {
        document.dispatchEvent(new CustomEvent("tg:close-panel", { detail: { panelId: "seferler" } }));
      });
    }

    window.addEventListener("tg:booking-open", function (event) {
      var voyage = event && event.detail ? event.detail.voyage : null;
      openWithVoyage(voyage);
    });
    document.addEventListener("tg:web-auth-state", onAuthStateChange);
    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState === "hidden") {
        stopPayPolling();
      } else if (document.visibilityState === "visible") {
        if (state.serverQuote && state.quoteExpiresAtMs) updateExpiryCountdown();
        if (state.step === 4 && state.activeCheckout && state.activeCheckout.checkoutId) {
          pollCheckoutStatus(false);
        }
      }
    });

    // Dışa açık salt özet API — ham kimlik/pasaport/kişisel veri dışarı verilmez
    window.TG_WebBooking = {
      setMode: setMode,
      openWithVoyage: openWithVoyage,
      requestQuote: function (opts) { return requestServerQuote(opts || {}); },
      isAllowedPaymentUrl: isAllowedPaymentUrl,
      getState: function () {
        var q = state.serverQuote;
        var p = q && q.pricing ? q.pricing : null;
        return {
          mode: state.mode,
          step: state.step,
          tripType: state.tripType,
          effectiveTripType: effectiveTripMode(),
          fromKey: state.fromKey,
          toKey: state.toKey,
          date: state.date,
          returnDate: state.returnDate,
          pax: { ADULT: state.pax.ADULT, CHILD: state.pax.CHILD, INFANT: state.pax.INFANT },
          passengerFormCount: state.passengerForms.length,
          campaignCode: state.campaignCode,
          selectedOutboundId: state.selectedOutbound ? state.selectedOutbound.id : null,
          selectedReturnId: state.selectedReturn ? state.selectedReturn.id : null,
          hasServerQuote: Boolean(q),
          quoteExpired: state.quoteExpired,
          quoteOnly: q ? Boolean(q.quoteOnly) : null,
          reservationGuaranteed: q ? Boolean(q.reservationGuaranteed) : null,
          saleable: q ? q.saleable : null,
          issuanceSupported: q ? q.issuanceSupported : null,
          issuanceBlock: q ? q.issuanceBlock : null,
          priceVersion: q ? q.priceVersion || "" : "",
          quoteExpiresAt: q ? q.quoteExpiresAt || "" : "",
          webPurchaseReady: state.webPurchaseReady,
          hasRenderedLegalPreview: Boolean(state.renderedLegalPreview),
          legalPreviewExpired: Boolean(state.legalPreviewExpired),
          legalPreviewContextMatched: isRenderedLegalPreviewValid(),
          hasActiveCheckout: Boolean(state.activeCheckout && state.activeCheckout.checkoutId),
          checkoutRef: state.activeCheckout ? state.activeCheckout.checkoutId || "" : "",
          checkoutOutcome: state.activeCheckout ? normalizeCheckoutOutcome(state.activeCheckout) : "",
          total: p ? numVal(p.grandTotal) : state.prelimPricing ? state.prelimPricing.total : null,
          grandTotalStr: p ? p.grandTotal || "" : "",
          currency: (p && p.currency) || (q && q.currency) || (state.prelimPricing ? state.prelimPricing.currency : ""),
        };
      },
    };
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
