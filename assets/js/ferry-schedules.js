/**
 * Ticket-Go — Seferler modülü (salt okunur, bilgilendirme amaçlı)
 *
 * Tek veri kaynağı: Ticket-Go backend'in herkese açık sefer arama ucu
 *   GET /api/v1/mobile/voyages/search   (voyages.mobile.routes.ts, JWT zorunlu değil)
 * Bu dosyada sabit sefer / fiyat listesi YOKTUR. Yalnızca API'nin döndürdüğü alanlar gösterilir;
 * eksik alan uydurulmaz. Satın alma, rezervasyon, ödeme, sepet, yolcu/kimlik formu yoktur.
 * İstekler: yalnızca GET, çerezsiz (credentials: "omit"), gizli anahtar yok.
 * API'den gelen metinler yalnızca textContent ile yazılır (innerHTML kullanılmaz).
 */
(function () {
  "use strict";

  var cfg = window.TG_DESTINATIONS || {};
  var Img = window.TG_DestImages;
  var TTL_MS = 60000; // aynı sayfa için tekrar istek penceresi (kontrolsüz polling yok)
  var PAGE_SIZE = 100;
  var RENDER_STEP = 30;

  /* ------------------------------------------------------------------ */
  /* API istemcisi                                                      */
  /* ------------------------------------------------------------------ */

  var pageCache = {};

  function requestPage(page) {
    if (!cfg.apiUrl || typeof fetch !== "function") {
      return Promise.reject(new Error("API tanımlı değil"));
    }
    var url = cfg.apiUrl + (page > 1 ? "&page=" + page : "");
    var controller = typeof AbortController === "function" ? new AbortController() : null;
    var abortTimer = controller
      ? window.setTimeout(function () {
          controller.abort();
        }, cfg.timeoutMs || 9000)
      : null;
    return fetch(url, {
      method: "GET",
      headers: { Accept: "application/json" },
      credentials: "omit",
      mode: "same-origin",
      signal: controller ? controller.signal : undefined,
    })
      .then(function (res) {
        if (!res.ok) throw new Error("HTTP " + res.status);
        return res.json();
      })
      .then(function (json) {
        if (abortTimer) window.clearTimeout(abortTimer);
        if (!json || json.success !== true || !json.data || !Array.isArray(json.data.outbound)) {
          throw new Error("Beklenmeyen yanıt");
        }
        return json.data;
      })
      .catch(function (err) {
        if (abortTimer) window.clearTimeout(abortTimer);
        throw err;
      });
  }

  /** Sayfayı yükler; TTL içinde aynı sayfa için ağ isteği tekrarlanmaz. */
  function loadPage(page, force) {
    var entry = pageCache[page];
    if (!force && entry && Date.now() - entry.at < TTL_MS) return entry.promise;
    var promise = requestPage(page);
    pageCache[page] = { at: Date.now(), promise: promise };
    promise.catch(function () {
      if (pageCache[page] && pageCache[page].promise === promise) delete pageCache[page];
    });
    return promise;
  }

  window.TG_Voyages = {
    loadPage: loadPage,
    normalize: normalize,
    istanbulToday: istanbulToday,
    formatMoney: formatMoney,
    formatDate: formatDate,
    formatDuration: formatDuration,
    getItems: function () {
      return state.items.slice();
    },
  };

  /* ------------------------------------------------------------------ */
  /* Veri normalizasyonu (yalnızca API'nin sunduğu alanlar)             */
  /* ------------------------------------------------------------------ */

  var CATEGORY_LABELS = { ADULT: "Yetişkin", CHILD: "Çocuk", INFANT: "Bebek" };
  var CATEGORY_ORDER = ["ADULT", "CHILD", "INFANT"];
  var TIME_RE = /^\d{2}:\d{2}$/;
  var DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

  function str(v) {
    return typeof v === "string" && v.trim() ? v.trim() : "";
  }

  function num(v) {
    return typeof v === "number" && isFinite(v) ? v : null;
  }

  function currencyCode(v) {
    var c = str(v).toUpperCase();
    return /^[A-Z]{3}$/.test(c) ? c : "";
  }

  function validDateTime(v) {
    var t = Date.parse(v);
    return isFinite(t) && t > Date.UTC(2001, 0, 1) ? t : null;
  }

  function titleCasePort(name) {
    var lower = String(name).toLocaleLowerCase("tr");
    return lower.replace(/(^|[\s\-])(\S)/g, function (_, sep, ch) {
      return sep + ch.toLocaleUpperCase("tr");
    });
  }

  function parseFares(v) {
    var fares = v.fiyatlar && typeof v.fiyatlar === "object" ? v.fiyatlar.fares : null;
    var list = fares && Array.isArray(fares.passengerFares) ? fares.passengerFares : [];
    var voyageCurrency = currencyCode(v.currency) || currencyCode(fares && fares.currency);
    var out = [];

    list.forEach(function (pf) {
      if (!pf || typeof pf.category !== "string") return;
      var category = pf.category.toUpperCase();
      out.push({
        category: category,
        label:
          CATEGORY_LABELS[category] || str(pf.providerPassengerTypeName) || str(pf.category),
        providerLabel: str(pf.providerPassengerTypeName),
        currency: currencyCode(pf.currency) || voyageCurrency,
        oneWay: num(pf.oneWayAmount),
        sameDay: num(pf.sameDayRoundTripAmount),
        diffDay: num(pf.differentDayRoundTripAmount),
        openReturn:
          num(pf.openReturnAmount) !== null
            ? num(pf.openReturnAmount)
            : num(pf.openReturn) !== null
            ? num(pf.openReturn)
            : category === "ADULT" && fares && fares.adult
            ? num(fares.adult.openReturn)
            : null,
      });
    });

    if (!out.length && fares && fares.passengerPrices) {
      ["adult", "child", "infant"].forEach(function (key) {
        var entry = fares.passengerPrices[key];
        if (entry && entry.present === true && num(entry.amount) !== null) {
          out.push({
            category: key.toUpperCase(),
            label: CATEGORY_LABELS[key.toUpperCase()],
            currency: currencyCode(entry.currency) || voyageCurrency,
            oneWay: num(entry.amount),
            sameDay: null,
            diffDay: null,
          });
        }
      });
    }

    out.sort(function (a, b) {
      var ia = CATEGORY_ORDER.indexOf(a.category);
      var ib = CATEGORY_ORDER.indexOf(b.category);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });
    return out;
  }

  function parseTripTypes(v, fares) {
    var bundle =
      (v.fiyatlar && v.fiyatlar.fareBundle) ||
      (v.fiyatlar && v.fiyatlar.fares && v.fiyatlar.fares.fareBundle) ||
      v.fareBundle ||
      null;
    var options = bundle && bundle.options ? bundle.options : null;
    var types = { oneWay: false, roundTrip: false, openReturn: false, roundTripUnverified: false };
    if (options) {
      types.oneWay = !!(options.ONE_WAY && options.ONE_WAY.supported === true);
      types.roundTrip = !!(options.ROUND_TRIP && options.ROUND_TRIP.supported === true);
      types.openReturn = !!(options.OPEN_RETURN && options.OPEN_RETURN.supported === true);
      var unknown = bundle && Array.isArray(bundle.unknownFields) ? bundle.unknownFields : [];
      types.roundTripUnverified =
        unknown.some(function (x) {
          return typeof x === "string" && x.indexOf("returnAmountScope:UNVERIFIED") !== -1;
        }) ||
        /unverified/i.test(str(options.ROUND_TRIP && options.ROUND_TRIP.sourceKind));
    } else {
      types.oneWay = fares.some(function (f) {
        return f.oneWay !== null;
      });
    }
    return types;
  }

  /** İstanbul takvim günü (YYYY-MM-DD) */
  function istanbulToday() {
    try {
      var parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Europe/Istanbul",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date());
      return DATE_RE.test(parts) ? parts : new Date().toISOString().slice(0, 10);
    } catch (e) {
      return new Date().toISOString().slice(0, 10);
    }
  }

  /** Kamuya gösterilebilir, aktif ve geçmemiş sefer → normalize kayıt; aksi halde null */
  function normalize(v) {
    if (!v || typeof v !== "object") return null;
    var id = str(v.id) || str(v.tripId);
    var status = str(v.seferDurumu || v.status).toLowerCase();
    var date = str(v.kalkisTarihi);
    var time = str(v.kalkisSaati);
    var fromName = str(v.kalkisLimani);
    var toName = str(v.varisLimani);
    if (!id || !fromName || !toName || !DATE_RE.test(date)) return null;
    if (status !== "open") return null; // iptal / kapalı / bilinmeyen → gösterme

    var depTs = Date.parse(date + "T" + (TIME_RE.test(time) ? time : "23:59") + ":00+03:00");
    if (isFinite(depTs) && depTs < Date.now()) return null; // geçmiş sefer

    var fromDest = Img.resolve(fromName, str(v.kalkisLimanKodu));
    var toDest = Img.resolve(toName, str(v.varisLimanKodu));
    var fares = parseFares(v);
    var fiyatlar = v.fiyatlar && v.fiyatlar.fares ? v.fiyatlar.fares : null;
    var fetchedAt = validDateTime(fiyatlar && fiyatlar.fetchedAt);
    var duration = num(v.yolculukSuresi);
    var adult = null;
    fares.forEach(function (f) {
      if (f.category === "ADULT") adult = f;
    });

    return {
      id: id,
      seferNo: str(v.seferNo),
      company: str(v.firma),
      companyCode: str(v.firmaKodu),
      providerId: str(v.providerId || v.apiSaglayici || v.provider).toLowerCase(),
      providerName: str(v.providerName),
      ship: str(v.gemi),
      route: str(v.guzergah),
      from: {
        name: fromName,
        code: str(v.kalkisLimanKodu),
        dest: fromDest,
        label: fromDest ? fromDest.name : titleCasePort(fromName),
        port: titleCasePort(fromName),
      },
      to: {
        name: toName,
        code: str(v.varisLimanKodu),
        dest: toDest,
        label: toDest ? toDest.name : titleCasePort(toName),
        port: titleCasePort(toName),
      },
      date: date,
      time: TIME_RE.test(time) ? time : "",
      arrDate: DATE_RE.test(str(v.varisTarihi)) ? str(v.varisTarihi) : "",
      arrTime: TIME_RE.test(str(v.varisSaati)) ? str(v.varisSaati) : "",
      duration: duration !== null && duration > 0 ? duration : null,
      status: status,
      direct: v.direkt === true,
      currency: currencyCode(v.currency) || (fares[0] && fares[0].currency) || "",
      fares: fares,
      adult: adult,
      priceUpdatedAt: fetchedAt,
      priceVersion: str(v.priceVersion) || str(v.fiyatlar && v.fiyatlar.priceVersion) || "",
      remainingSeats: num(v.kalanKontenjan),
      sellableSeats: num(v.satilabilirKontenjan),
      fees: Array.isArray(v.fiyatlar && v.fiyatlar.fees) ? v.fiyatlar.fees : [],
      discountAmount: num(v.fiyatlar && v.fiyatlar.discountAmount),
      types: parseTripTypes(v, fares),
      sortTs: isFinite(depTs) ? depTs : 0,
    };
  }

  /* ------------------------------------------------------------------ */
  /* Biçimlendirme                                                      */
  /* ------------------------------------------------------------------ */

  function formatMoney(amount, currency) {
    if (amount === null || amount === undefined) return null;
    try {
      return new Intl.NumberFormat("tr-TR", {
        style: "currency",
        currency: currency || "EUR",
        minimumFractionDigits: 2,
      }).format(amount);
    } catch (e) {
      return amount.toFixed(2).replace(".", ",") + (currency ? " " + currency : "");
    }
  }

  function formatDate(dateStr) {
    if (!DATE_RE.test(dateStr)) return "";
    var p = dateStr.split("-");
    var d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2], 12));
    try {
      return new Intl.DateTimeFormat("tr-TR", {
        timeZone: "UTC",
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
      }).format(d);
    } catch (e) {
      return dateStr;
    }
  }

  function formatDateTimeIstanbul(ts) {
    try {
      return new Intl.DateTimeFormat("tr-TR", {
        timeZone: "Europe/Istanbul",
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      }).format(new Date(ts));
    } catch (e) {
      return new Date(ts).toISOString();
    }
  }

  function formatDuration(min) {
    if (min === null) return "Süre bilgisi mevcut değil";
    var h = Math.floor(min / 60);
    var m = Math.round(min % 60);
    if (!h) return m + " dk";
    return h + " sa" + (m ? " " + m + " dk" : "");
  }

  var NO_PRICE = "Fiyat bilgisi mevcut değil";

  /* ------------------------------------------------------------------ */
  /* DOM yardımcıları                                                   */
  /* ------------------------------------------------------------------ */

  function h(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function svgIcon(pathD, extra) {
    var ns = "http://www.w3.org/2000/svg";
    var svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", "18");
    svg.setAttribute("height", "18");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.75");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    var path = document.createElementNS(ns, "path");
    path.setAttribute("d", pathD);
    svg.appendChild(path);
    if (extra) {
      var p2 = document.createElementNS(ns, "path");
      p2.setAttribute("d", extra);
      svg.appendChild(p2);
    }
    return svg;
  }

  var ICON = {
    calendar: ["M7 3v3M17 3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z"],
    clock: ["M12 7v5l3 2", "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z"],
    ship: ["M3 17l2 3h14l2-3-9-3-9 3z", "M12 14V4m0 0l5 4h-5"],
    building: ["M4 20V8l8-4 8 4v12M9 20v-6h6v6", "M4 20h16"],
    pin: ["M12 21s-7-6.2-7-11a7 7 0 1 1 14 0c0 4.8-7 11-7 11z", "M12 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4z"],
  };

  function icon(name) {
    var d = ICON[name];
    return svgIcon(d[0], d[1]);
  }

  /* ------------------------------------------------------------------ */
  /* Arayüz                                                             */
  /* ------------------------------------------------------------------ */

  var ui = null;
  var state = {
    items: [],
    meta: null,
    pagesLoaded: 0,
    shown: RENDER_STEP,
    mode: "oneWay",
    loading: false,
  };

  function qs(id) {
    return document.getElementById(id);
  }

  function bind() {
    if (ui) return true;
    var form = qs("sched-form");
    if (!form) return false;
    ui = {
      form: form,
      q: qs("sched-q"),
      from: qs("sched-from"),
      to: qs("sched-to"),
      dest: qs("sched-dest"),
      date: qs("sched-date"),
      company: qs("sched-company"),
      type: qs("sched-type"),
      priceMin: qs("sched-price-min"),
      priceMax: qs("sched-price-max"),
      currency: qs("sched-currency"),
      currencyWrap: qs("sched-currency-wrap"),
      sort: qs("sched-sort"),
      reset: qs("sched-reset"),
      status: qs("sched-status"),
      grid: qs("sched-grid"),
      moreLocal: qs("sched-more-local"),
      moreApi: qs("sched-more-api"),
      note: qs("sched-sort-note"),
    };

    form.addEventListener("submit", function (event) {
      event.preventDefault();
      applyFilters(true);
    });
    ui.reset.addEventListener("click", function () {
      form.reset();
      state.mode = "oneWay";
      applyFilters(true);
    });
    [ui.from, ui.to, ui.company, ui.type, ui.sort, ui.currency, ui.date].forEach(function (control) {
      if (control) {
        control.addEventListener("change", function () {
          if (control === ui.type) state.mode = typeMode();
          applyFilters(true);
        });
      }
    });
    var timer = null;
    [ui.q, ui.dest, ui.priceMin, ui.priceMax].forEach(function (control) {
      control.addEventListener("input", function () {
        window.clearTimeout(timer);
        timer = window.setTimeout(function () {
          applyFilters(true);
        }, 220);
      });
    });
    ui.moreLocal.addEventListener("click", function () {
      state.shown += RENDER_STEP;
      render();
    });
    ui.moreApi.addEventListener("click", loadMore);
    ui.grid.addEventListener("click", onGridClick);
    return true;
  }

  function typeMode() {
    var v = ui.type.value;
    return v === "roundTrip" || v === "openReturn" ? v : "oneWay";
  }

  function setStatus(text) {
    ui.status.textContent = text || "";
  }

  function skeletons() {
    clear(ui.grid);
    ui.grid.setAttribute("aria-busy", "true");
    for (var i = 0; i < 6; i += 1) {
      var card = h("div", "sched-card sched-card--skeleton");
      card.setAttribute("aria-hidden", "true");
      card.appendChild(h("div", "sk sk-media"));
      var body = h("div", "sched-card__body");
      body.appendChild(h("div", "sk sk-line sk-w60"));
      body.appendChild(h("div", "sk sk-line sk-w90"));
      body.appendChild(h("div", "sk sk-line sk-w75"));
      body.appendChild(h("div", "sk sk-block"));
      card.appendChild(body);
      ui.grid.appendChild(card);
    }
    ui.moreLocal.hidden = true;
    ui.moreApi.hidden = true;
  }

  function showError() {
    clear(ui.grid);
    ui.grid.setAttribute("aria-busy", "false");
    ui.moreLocal.hidden = true;
    ui.moreApi.hidden = true;
    var box = h("div", "sched-state sched-state--error");
    box.setAttribute("role", "alert");
    box.appendChild(h("p", "sched-state__title", "Sefer bilgilerine şu anda ulaşılamıyor."));
    box.appendChild(h("p", "sched-state__text", "Lütfen kısa bir süre sonra tekrar deneyin."));
    var retry = h("button", "btn btn-primary", "Yeniden Dene");
    retry.type = "button";
    retry.addEventListener("click", function () {
      fetchFirst(true);
    });
    box.appendChild(retry);
    ui.grid.appendChild(box);
    setStatus("Sefer bilgilerine şu anda ulaşılamıyor.");
  }

  function ingest(data, replace) {
    var list = (Array.isArray(data.outbound) ? data.outbound : [])
      .map(normalize)
      .filter(Boolean);
    state.items = replace ? list : state.items.concat(list);
    state.meta = data.meta && typeof data.meta === "object" ? data.meta : state.meta;
  }

  function fetchFirst(force) {
    if (!bind()) return;
    state.loading = true;
    setStatus("Seferler yükleniyor…");
    skeletons();
    loadPage(1, force)
      .then(function (data) {
        state.loading = false;
        state.pagesLoaded = 1;
        ingest(data, true);
        populateControls();
        applyFilters(true);
      })
      .catch(function () {
        state.loading = false;
        state.items = [];
        showError();
      });
  }

  function loadMore() {
    var total = state.meta ? Number(state.meta.totalPages) || 1 : 1;
    if (state.loading || state.pagesLoaded >= total) return;
    state.loading = true;
    ui.moreApi.disabled = true;
    ui.moreApi.textContent = "Yükleniyor…";
    loadPage(state.pagesLoaded + 1, false)
      .then(function (data) {
        state.pagesLoaded += 1;
        state.loading = false;
        ingest(data, false);
        populateControls();
        applyFilters(false);
      })
      .catch(function () {
        state.loading = false;
        setStatus("Daha fazla sefer yüklenemedi. Lütfen tekrar deneyin.");
      })
      .then(function () {
        ui.moreApi.disabled = false;
        ui.moreApi.textContent = "Daha Fazla Sefer Yükle";
      });
  }

  function fillSelect(select, firstLabel, options, keepValue) {
    var previous = keepValue ? select.value : "";
    clear(select);
    var first = document.createElement("option");
    first.value = "";
    first.textContent = firstLabel;
    select.appendChild(first);
    options.forEach(function (opt) {
      var o = document.createElement("option");
      o.value = opt.value;
      o.textContent = opt.label;
      select.appendChild(o);
    });
    if (previous && options.some(function (o) { return o.value === previous; })) select.value = previous;
  }

  function portKey(end) {
    return end.code || Img.fold(end.name);
  }

  function portOptionLabel(end) {
    return end.dest && end.dest.name !== end.port ? end.dest.name + " (" + end.port + ")" : end.label;
  }

  function populateControls() {
    var fromMap = {};
    var toMap = {};
    var companies = {};
    var currencies = {};
    var types = { oneWay: false, roundTrip: false, openReturn: false };
    state.items.forEach(function (v) {
      fromMap[portKey(v.from)] = portOptionLabel(v.from);
      toMap[portKey(v.to)] = portOptionLabel(v.to);
      if (v.company) companies[v.company] = v.company;
      if (v.currency) currencies[v.currency] = v.currency;
      v.fares.forEach(function (f) {
        if (f.currency) currencies[f.currency] = f.currency;
      });
      types.oneWay = types.oneWay || v.types.oneWay;
      types.roundTrip = types.roundTrip || v.types.roundTrip;
      types.openReturn = types.openReturn || v.types.openReturn;
    });
    function sortedOptions(map) {
      return Object.keys(map)
        .map(function (k) {
          return { value: k, label: map[k] };
        })
        .sort(function (a, b) {
          return a.label.localeCompare(b.label, "tr");
        });
    }
    fillSelect(ui.from, "Tüm kalkış limanları", sortedOptions(fromMap), true);
    fillSelect(ui.to, "Tüm varış limanları", sortedOptions(toMap), true);
    fillSelect(ui.company, "Tüm firmalar", sortedOptions(companies), true);

    // Sefer türü: yalnızca backend'in desteklediği türler
    var typeOptions = [];
    if (types.oneWay) typeOptions.push({ value: "oneWay", label: "Tek yön" });
    if (types.roundTrip) typeOptions.push({ value: "roundTrip", label: "Gidiş-dönüş" });
    if (types.openReturn) typeOptions.push({ value: "openReturn", label: "Gidiş - açık dönüş" });
    fillSelect(ui.type, "Tüm sefer türleri", typeOptions, true);

    var codes = Object.keys(currencies).sort();
    fillSelect(
      ui.currency,
      codes.length > 1 ? "Para birimi seçin" : "Para birimi",
      codes.map(function (c) {
        return { value: c, label: c };
      }),
      true
    );
    ui.currencyWrap.hidden = codes.length < 2;
    if (codes.length === 1) ui.currency.value = codes[0];

    var today = istanbulToday();
    ui.date.min = today;
  }

  function matches(v, f) {
    if (f.from && portKey(v.from) !== f.from) return false;
    if (f.to && portKey(v.to) !== f.to) return false;
    if (f.company && v.company !== f.company) return false;
    if (f.date && v.date !== f.date) return false;
    if (f.type) {
      if (f.type === "oneWay" && !v.types.oneWay) return false;
      if (f.type === "roundTrip" && !v.types.roundTrip) return false;
      if (f.type === "openReturn" && !v.types.openReturn) return false;
    }
    if (f.dest) {
      var names = [v.from.label, v.from.port, v.to.label, v.to.port, v.to.dest ? v.to.dest.name : "", v.from.dest ? v.from.dest.name : ""];
      [v.from.dest, v.to.dest].forEach(function (d) {
        if (d) names = names.concat(d.ports || []);
      });
      var hit = names.some(function (n) {
        return Img.fold(n).indexOf(f.dest) !== -1;
      });
      if (!hit) return false;
    }
    if (f.q) {
      var hay = Img.fold(
        [
          v.seferNo,
          v.company,
          v.ship,
          v.route,
          v.from.label,
          v.from.port,
          v.to.label,
          v.to.port,
          v.to.dest ? v.to.dest.country : "",
          v.from.dest ? v.from.dest.country : "",
          formatDate(v.date),
          v.date,
          v.time,
        ].join(" ")
      );
      var words = f.q.split(" ");
      for (var i = 0; i < words.length; i += 1) {
        if (words[i] && hay.indexOf(words[i]) === -1) return false;
      }
    }
    if (f.priceMin !== null || f.priceMax !== null) {
      // Yetişkin tek yön fiyatı; yalnızca seçili para biriminde, kur çevrimi yok
      var a = v.adult;
      if (!a || a.oneWay === null) return false;
      if (f.currency && a.currency !== f.currency) return false;
      if (f.priceMin !== null && a.oneWay < f.priceMin) return false;
      if (f.priceMax !== null && a.oneWay > f.priceMax) return false;
    }
    return true;
  }

  function readFilters() {
    function number(input) {
      var raw = String(input.value || "").replace(",", ".").trim();
      if (!raw) return null;
      var n = Number(raw);
      return isFinite(n) && n >= 0 ? n : null;
    }
    return {
      q: Img.fold(ui.q.value),
      dest: Img.fold(ui.dest.value),
      from: ui.from.value,
      to: ui.to.value,
      date: ui.date.value,
      company: ui.company.value,
      type: ui.type.value,
      priceMin: number(ui.priceMin),
      priceMax: number(ui.priceMax),
      currency: ui.currency.value,
    };
  }

  function adultKey(v) {
    return v.adult && v.adult.oneWay !== null ? v.adult : null;
  }

  var SORTERS = {
    nearest: function (a, b) {
      return a.sortTs - b.sortTs;
    },
    earliest: function (a, b) {
      return (a.time || "99:99").localeCompare(b.time || "99:99") || a.sortTs - b.sortTs;
    },
    cheapest: function (a, b) {
      return comparePrice(a, b, 1);
    },
    priciest: function (a, b) {
      return comparePrice(a, b, -1);
    },
    destination: function (a, b) {
      return a.to.label.localeCompare(b.to.label, "tr") || a.sortTs - b.sortTs;
    },
  };

  /** Farklı para birimleri kıyaslanmaz: önce para birimine göre gruplanır */
  function comparePrice(a, b, dir) {
    var pa = adultKey(a);
    var pb = adultKey(b);
    if (!pa && !pb) return a.sortTs - b.sortTs;
    if (!pa) return 1;
    if (!pb) return -1;
    if (pa.currency !== pb.currency) return pa.currency.localeCompare(pb.currency);
    return (pa.oneWay - pb.oneWay) * dir || a.sortTs - b.sortTs;
  }

  function currentList() {
    var f = readFilters();
    var list = state.items.filter(function (v) {
      return matches(v, f);
    });
    var sorter = SORTERS[ui.sort.value] || SORTERS.nearest;
    return list.slice().sort(sorter);
  }

  function applyFilters(resetShown) {
    if (!ui) return;
    if (resetShown) state.shown = RENDER_STEP;
    state.mode = typeMode();
    render();
  }

  /* ---- Kart ---- */

  function dl(rows) {
    var list = h("dl", "sched-facts");
    rows.forEach(function (row) {
      if (!row.value) return;
      var item = h("div", "sched-fact");
      var dt = h("dt");
      if (row.icon) dt.appendChild(icon(row.icon));
      dt.appendChild(h("span", null, row.label));
      item.appendChild(dt);
      item.appendChild(h("dd", null, row.value));
      list.appendChild(item);
    });
    return list;
  }

  function priceTile(fare, mode, v) {
    var tile = h("div", "sched-price" + (fare.category === "ADULT" ? " is-adult" : ""));
    tile.appendChild(h("span", "sched-price__label", fare.label));
    if (mode === "roundTrip") {
      [
        ["Aynı gün", fare.sameDay],
        ["Farklı gün", fare.diffDay],
      ].forEach(function (pair) {
        var line = h("span", "sched-price__line");
        line.appendChild(h("small", null, pair[0]));
        var txt = formatMoney(pair[1], fare.currency || v.currency);
        line.appendChild(h("strong", txt ? null : "is-missing", txt || NO_PRICE));
        tile.appendChild(line);
      });
    } else {
      var txt2 = formatMoney(fare.oneWay, fare.currency || v.currency);
      tile.appendChild(h("strong", "sched-price__amount" + (txt2 ? "" : " is-missing"), txt2 || NO_PRICE));
    }
    return tile;
  }

  function renderPrices(container, v, mode) {
    clear(container);
    if (mode === "openReturn") {
      var tile = h("div", "sched-price is-adult");
      tile.appendChild(h("span", "sched-price__label", "Yetişkin"));
      tile.appendChild(h("strong", "sched-price__amount is-missing", NO_PRICE));
      container.appendChild(tile);
      return;
    }
    if (!v.fares.length) {
      container.appendChild(h("p", "sched-price__none", NO_PRICE));
      return;
    }
    v.fares.forEach(function (fare) {
      container.appendChild(priceTile(fare, mode, v));
    });
  }

  function buildCard(v, index) {
    var card = h("article", "sched-card");
    card.setAttribute("data-index", String(index));

    // Üst: fotoğraf + destinasyon + durum
    var media = h("div", "sched-card__media");
    media.appendChild(Img.picture(v.to.dest));
    var shade = h("div", "sched-card__shade");
    shade.setAttribute("aria-hidden", "true");
    media.appendChild(shade);
    var chips = h("div", "sched-chips");
    chips.appendChild(h("span", "sched-chip sched-chip--status", "Sefer açık"));
    if (v.direct) chips.appendChild(h("span", "sched-chip", "Direkt sefer"));
    media.appendChild(chips);
    var cap = h("div", "sched-card__caption");
    cap.appendChild(h("h3", "sched-card__dest", v.to.label));
    if (v.to.dest && v.to.dest.country) {
      var country = h("p", "sched-card__country");
      country.appendChild(icon("pin"));
      country.appendChild(h("span", null, v.to.dest.country));
      cap.appendChild(country);
    }
    media.appendChild(cap);
    card.appendChild(media);

    var body = h("div", "sched-card__body");

    // Orta: güzergâh
    var route = h("div", "sched-route");
    var a = h("div", "sched-route__end");
    a.appendChild(h("span", "sched-route__tag", "Kalkış"));
    a.appendChild(h("strong", null, v.from.label));
    if (v.from.label !== v.from.port) a.appendChild(h("small", null, v.from.port));
    var arrow = h("span", "sched-route__arrow", "→");
    arrow.setAttribute("aria-hidden", "true");
    var b = h("div", "sched-route__end");
    b.appendChild(h("span", "sched-route__tag", "Varış"));
    b.appendChild(h("strong", null, v.to.label));
    if (v.to.label !== v.to.port) b.appendChild(h("small", null, v.to.port));
    route.appendChild(a);
    route.appendChild(arrow);
    route.appendChild(b);
    body.appendChild(route);

    body.appendChild(
      dl([
        { icon: "calendar", label: "Sefer tarihi", value: formatDate(v.date) },
        { icon: "clock", label: "Kalkış saati", value: v.time },
        { icon: "clock", label: "Varış saati", value: v.arrTime },
        { icon: "clock", label: "Yolculuk süresi", value: formatDuration(v.duration) },
        { icon: "building", label: "Feribot firması", value: v.company },
        { icon: "ship", label: "Feribot", value: v.ship },
      ])
    );

    // Alt: fiyatlar
    var priceBox = h("div", "sched-pricing");
    var tabs = [];
    if (v.types.oneWay) tabs.push(["oneWay", "Tek yön"]);
    if (v.types.roundTrip) tabs.push(["roundTrip", "Gidiş-dönüş"]);
    if (v.types.openReturn) tabs.push(["openReturn", "Açık dönüş"]);
    var mode = tabs.some(function (t) { return t[0] === state.mode; }) ? state.mode : tabs.length ? tabs[0][0] : "oneWay";
    var prices = h("div", "sched-prices");
    if (tabs.length > 1) {
      var tablist = h("div", "sched-tabs");
      tablist.setAttribute("role", "tablist");
      tablist.setAttribute("aria-label", "Fiyat türü");
      tabs.forEach(function (t) {
        var btn = h("button", "sched-tab" + (t[0] === mode ? " is-active" : ""), t[1]);
        btn.type = "button";
        btn.setAttribute("role", "tab");
        btn.setAttribute("aria-selected", t[0] === mode ? "true" : "false");
        btn.setAttribute("data-mode", t[0]);
        tablist.appendChild(btn);
      });
      priceBox.appendChild(tablist);
    } else {
      priceBox.appendChild(h("p", "sched-pricing__title", tabs.length ? tabs[0][1] + " fiyatları" : "Fiyatlar"));
    }
    renderPrices(prices, v, mode);
    priceBox.appendChild(prices);
    var rtNote = h("p", "sched-pricing__note");
    if (mode === "openReturn") {
      rtNote.hidden = false;
      rtNote.textContent = "Açık dönüş seçeneğinin web biletleme desteği ve fiyatı sunucu tarafından doğrulanmadıkça yalnızca bilgi amaçlıdır.";
    } else {
      rtNote.hidden = !(mode === "roundTrip" && v.types.roundTripUnverified);
      rtNote.textContent =
        "Gidiş-dönüş tutarlarının kapsamı henüz doğrulanmamıştır; yalnızca bilgi amaçlı gösterilir.";
    }
    priceBox.appendChild(rtNote);
    if (v.priceUpdatedAt) {
      priceBox.appendChild(
        h("p", "sched-pricing__updated", "Fiyat güncellemesi: " + formatDateTimeIstanbul(v.priceUpdatedAt))
      );
    }
    body.appendChild(priceBox);

    // Detay ve Bilet Al (Aşama 1: seçilen gerçek seferi satın alma ekranına taşır)
    var cardActions = h("div", "sched-card__actions");
    var buyBtn = h("button", "btn btn-primary sched-buy-btn", "Bilet Al");
    buyBtn.type = "button";
    buyBtn.setAttribute("data-buy-voyage", String(index));
    cardActions.appendChild(buyBtn);

    var detailId = "sched-detail-" + index;
    var toggle = h("button", "btn btn-ghost sched-detail-btn", "Sefer Detayları");
    toggle.type = "button";
    toggle.setAttribute("aria-expanded", "false");
    toggle.setAttribute("aria-controls", detailId);
    toggle.setAttribute("data-toggle", "detail");
    cardActions.appendChild(toggle);
    body.appendChild(cardActions);

    var detail = h("div", "sched-detail");
    detail.id = detailId;
    detail.hidden = true;
    detail.appendChild(buildDetail(v));
    body.appendChild(detail);

    body.appendChild(h("p", "sched-card__note", "Sefer ve fiyat bilgileri bilgilendirme amaçlıdır."));
    card.appendChild(body);
    return card;
  }

  function buildDetail(v) {
    var wrap = document.createElement("div");
    wrap.appendChild(
      dl([
        { label: "Sefer no", value: v.seferNo },
        { label: "Güzergâh", value: v.route || v.from.port + " — " + v.to.port },
        {
          label: "Kalkış",
          value: [formatDate(v.date), v.time].filter(Boolean).join(" · "),
        },
        {
          label: "Varış",
          value: [v.arrDate ? formatDate(v.arrDate) : "", v.arrTime].filter(Boolean).join(" · "),
        },
        { label: "Yolculuk süresi", value: formatDuration(v.duration) },
        { label: "Feribot firması", value: v.company },
        { label: "Feribot", value: v.ship },
      ])
    );

    if (v.fares.length) {
      var table = h("table", "sched-table");
      var cap = h("caption", "sr-only", "Yolcu kategorilerine göre fiyatlar");
      table.appendChild(cap);
      var head = h("tr");
      ["Yolcu kategorisi", "Tek yön"].concat(v.types.roundTrip ? ["Aynı gün gidiş-dönüş", "Farklı gün gidiş-dönüş"] : []).forEach(function (t) {
        var th = h("th", null, t);
        th.scope = "col";
        head.appendChild(th);
      });
      var thead = h("thead");
      thead.appendChild(head);
      table.appendChild(thead);
      var tbody = h("tbody");
      v.fares.forEach(function (f) {
        var tr = h("tr");
        var th = h("th", null, f.label);
        th.scope = "row";
        tr.appendChild(th);
        var cells = [f.oneWay];
        if (v.types.roundTrip) cells.push(f.sameDay, f.diffDay);
        cells.forEach(function (amount) {
          var money = formatMoney(amount, f.currency || v.currency);
          tr.appendChild(h("td", money ? null : "is-missing", money || NO_PRICE));
        });
        tbody.appendChild(tr);
      });
      table.appendChild(tbody);
      var scroll = h("div", "sched-table-wrap");
      scroll.appendChild(table);
      wrap.appendChild(scroll);
      if (v.types.roundTrip && v.types.roundTripUnverified) {
        wrap.appendChild(
          h(
            "p",
            "sched-pricing__note",
            "Gidiş-dönüş tutarlarının kapsamı henüz doğrulanmamıştır; yalnızca bilgi amaçlı gösterilir."
          )
        );
      }
    } else {
      wrap.appendChild(h("p", "sched-price__none", NO_PRICE));
    }

    wrap.appendChild(h("p", "sched-detail__info", "Bu bilgiler bilgilendirme amaçlıdır; web sitesinden satın alma, yalnızca gerekli hukuki belgeler onaylanıp ödeme altyapısı etkinleştirildiğinde yapılabilir."));
    return wrap;
  }

  function onGridClick(event) {
    var buyBtn = event.target.closest ? event.target.closest("[data-buy-voyage]") : null;
    var tab = event.target.closest ? event.target.closest(".sched-tab") : null;
    var toggle = event.target.closest ? event.target.closest("[data-toggle='detail']") : null;
    if (buyBtn) {
      var buyCard = buyBtn.closest(".sched-card");
      var buyList = currentList();
      var buyVoyage = buyCard ? buyList[Number(buyCard.getAttribute("data-index"))] : null;
      if (buyVoyage) {
        window.dispatchEvent(new CustomEvent("tg:booking-open", { detail: { voyage: buyVoyage } }));
      }
      return;
    }
    if (tab) {
      var card = tab.closest(".sched-card");
      var list = currentList();
      var voyage = list[Number(card.getAttribute("data-index"))];
      if (!voyage) return;
      var mode = tab.getAttribute("data-mode");
      card.querySelectorAll(".sched-tab").forEach(function (t) {
        var on = t === tab;
        t.classList.toggle("is-active", on);
        t.setAttribute("aria-selected", on ? "true" : "false");
      });
      renderPrices(card.querySelector(".sched-prices"), voyage, mode);
      var note = card.querySelector(".sched-pricing > .sched-pricing__note");
      if (note) {
        if (mode === "openReturn") {
          note.hidden = false;
          note.textContent = "Açık dönüş seçeneğinin web biletleme desteği ve fiyatı sunucu tarafından doğrulanmadıkça yalnızca bilgi amaçlıdır.";
        } else {
          note.hidden = !(mode === "roundTrip" && voyage.types.roundTripUnverified);
          note.textContent =
            "Gidiş-dönüş tutarlarının kapsamı henüz doğrulanmamıştır; yalnızca bilgi amaçlı gösterilir.";
        }
      }
    } else if (toggle) {
      var panel = document.getElementById(toggle.getAttribute("aria-controls"));
      var open = toggle.getAttribute("aria-expanded") !== "true";
      toggle.setAttribute("aria-expanded", open ? "true" : "false");
      toggle.textContent = open ? "Detayları Gizle" : "Sefer Detayları";
      if (panel) panel.hidden = !open;
    }
  }

  function render() {
    clear(ui.grid);
    ui.grid.setAttribute("aria-busy", "false");
    var list = currentList();
    var total = state.meta ? Number(state.meta.total) || 0 : 0;
    var totalPages = state.meta ? Number(state.meta.totalPages) || 1 : 1;
    var more = state.pagesLoaded < totalPages;

    if (!state.items.length) {
      var empty = h("div", "sched-state");
      empty.appendChild(h("p", "sched-state__title", "Şu anda listelenecek sefer bulunmuyor."));
      ui.grid.appendChild(empty);
      setStatus("Şu anda listelenecek sefer bulunmuyor.");
      ui.moreLocal.hidden = true;
      ui.moreApi.hidden = true;
      return;
    }

    if (!list.length) {
      var none = h("div", "sched-state");
      none.appendChild(h("p", "sched-state__title", "Aramanıza uygun sefer bulunamadı."));
      none.appendChild(h("p", "sched-state__text", "Filtreleri değiştirerek yeniden deneyebilirsiniz."));
      ui.grid.appendChild(none);
      setStatus("Aramanıza uygun sefer bulunamadı. 0 sefer.");
    } else {
      list.slice(0, state.shown).forEach(function (v, i) {
        ui.grid.appendChild(buildCard(v, i));
      });
      var msg = list.length + " sefer bulundu";
      if (more && total) msg += " · yüklenen " + state.items.length + " / toplam " + total + " sefer";
      setStatus(msg);
    }

    ui.moreLocal.hidden = list.length <= state.shown;
    if (!ui.moreLocal.hidden) {
      ui.moreLocal.textContent = "Daha Fazla Göster (" + (list.length - state.shown) + ")";
    }
    ui.moreApi.hidden = !more;

    var sort = ui.sort.value;
    var multi = false;
    var seen = "";
    list.forEach(function (v) {
      var c = v.adult ? v.adult.currency : "";
      if (c && seen && c !== seen) multi = true;
      if (c) seen = c;
    });
    ui.note.hidden = !((sort === "cheapest" || sort === "priciest") && multi);
  }

  function open() {
    if (!bind()) return;
    fetchFirst(false);
  }

  window.TG_Schedules = { open: open, normalize: normalize };
})();
