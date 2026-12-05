/**
 * Ticket-Go kurumsal site
 * - Sticky header (scroll → koyu zemin)
 * - Hero carousel (destinasyon slider; backend'in herkese açık sefer arama ucundan
 *   salt okunur GET — yalnızca slider destinasyonları için)
 * - Ana sayfa içerik render (site-content.js)
 * - Seferler paneli (ferry-schedules.js; salt okunur, satış/rezervasyon yok)
 * - Yasal / kurumsal bilgi kartları
 * - Sefer/bilet arama yok (tanıtım yüzü)
 * storage / cookie yok; gizli anahtar yok
 */
(function () {
  "use strict";

  var nav = document.getElementById("site-nav");
  var toggle = document.getElementById("nav-toggle");
  var header = document.getElementById("site-header");
  var yearEl = document.getElementById("footer-year");
  var shell = document.getElementById("info-shell");
  var card = document.getElementById("info-card");
  var cardTitle = document.getElementById("info-card-title");
  var closeBtn = document.getElementById("info-close");
  var panels = document.querySelectorAll(".info-panel");
  var lastFocus = null;
  var openPanelId = null;

  /* Oturum gerektiren paneller: yalnızca doğrulanmış müşteri oturumuyla açılır (menü, #hash, olay — tek kapı). */
  var PROTECTED_PANELS = { biletlerim: true };
  var LOGIN_PROMPT = "Biletlerinizi görüntülemek için hesabınıza giriş yapın.";
  var guardSeq = 0;
  var domReady = document.readyState === "complete";
  var domQueue = [];

  document.addEventListener("DOMContentLoaded", function () {
    domReady = true;
    var queued = domQueue.splice(0, domQueue.length);
    queued.forEach(function (fn) {
      fn();
    });
  });

  function afterDomReady(fn) {
    if (domReady) fn();
    else domQueue.push(fn);
  }

  function sessionApi() {
    return window.TG_WebSession || null;
  }

  function hasSession() {
    var s = sessionApi();
    return Boolean(s && typeof s.isAuthenticated === "function" && s.isAuthenticated());
  }

  /** Biletlerim modülündeki liste, detay, QR ve PDF nesne URL verilerini temizler. */
  function releaseTicketData() {
    var t = window.TG_WebTickets;
    if (t && typeof t.onPanelClose === "function") t.onPanelClose();
  }

  function setMenuOpen(open) {
    if (!nav || !toggle) return;
    nav.classList.toggle("is-open", open);
    toggle.setAttribute("aria-expanded", open ? "true" : "false");
    toggle.setAttribute("aria-label", open ? "Menüyü kapat" : "Menüyü aç");
  }

  function updateHeaderScroll() {
    if (!header) return;
    var y = window.scrollY || window.pageYOffset;
    header.classList.toggle("is-scrolled", y > 24);
  }

  function setActiveNav() {
    var links = document.querySelectorAll(".site-nav .nav-link");
    var sections = document.querySelectorAll("main section[id]");
    var y = window.scrollY || window.pageYOffset;
    var current = "anasayfa";
    sections.forEach(function (section) {
      if (section.offsetTop - 90 <= y) {
        current = section.id;
      }
    });
    links.forEach(function (link) {
      var href = link.getAttribute("href") || "";
      var id = href.charAt(0) === "#" ? href.slice(1) : "";
      link.classList.toggle("is-active", id === current);
    });
  }

  var closeTimer = null;

  function finishClose(restoreFocus) {
    if (closeTimer) {
      window.clearTimeout(closeTimer);
      closeTimer = null;
    }
    shell.hidden = true;
    shell.classList.remove("info-shell--wide", "info-shell--tech", "is-closing");
    shell.setAttribute("aria-hidden", "true");
    document.body.classList.remove("info-open");
    panels.forEach(function (panel) {
      panel.hidden = true;
    });
    if (openPanelId === "biletlerim") releaseTicketData();
    openPanelId = null;
    setActiveNav();
    if (restoreFocus === false) {
      lastFocus = null;
      return;
    }
    if (lastFocus && typeof lastFocus.focus === "function") {
      try {
        lastFocus.focus({ preventScroll: true });
      } catch (e) {
        lastFocus.focus();
      }
    }
    lastFocus = null;
  }

  function closePanel() {
    if (!shell) return;
    if (closeTimer) return;
    // Teknoloji tanıtım penceresi: yumuşak kapanış animasyonu (diğer paneller anında kapanır)
    var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!shell.hidden && shell.classList.contains("info-shell--tech") && !reduce) {
      shell.classList.add("is-closing");
      closeTimer = window.setTimeout(function () {
        closeTimer = null;
        finishClose();
      }, 220);
      return;
    }
    finishClose();
  }

  /** Oturum yoksa korumalı panel açılmaz; bilet verisi temizlenir ve mevcut giriş penceresi açılır. */
  function denyProtected(panelId) {
    releaseTicketData();
    if (openPanelId === panelId) finishClose(false);
    var hash = (location.hash || "").replace(/^#/, "");
    if (hash === panelId && history.replaceState) {
      history.replaceState(null, "", location.pathname + location.search);
    }
    var s = sessionApi();
    if (s && typeof s.openLogin === "function") s.openLogin(LOGIN_PROMPT);
  }

  /** Korumalı paneller için tek oturum kapısı. true: şimdi açılabilir. false: reddedildi veya oturum doğrulaması bekleniyor. */
  function requireSession(panelId, sourceEl) {
    if (!PROTECTED_PANELS[panelId] || hasSession()) return true;
    var seq = (guardSeq += 1);
    afterDomReady(function () {
      if (seq !== guardSeq) return;
      var settle = function () {
        if (seq !== guardSeq) return;
        if (hasSession()) openPanel(panelId, sourceEl);
        else denyProtected(panelId);
      };
      var s = sessionApi();
      // Sayfa ilk yüklenirken oturum doğrulaması sürüyor olabilir: sonucu bekle, sonra karar ver.
      if (s && typeof s.whenChecked === "function") s.whenChecked().then(settle, settle);
      else settle();
    });
    return false;
  }

  function openPanel(panelId, sourceEl) {
    var panel = document.getElementById(panelId);
    if (!shell || !panel || !card) return;
    if (!panel.classList.contains("info-panel")) return;
    if (!requireSession(panelId, sourceEl)) return;
    guardSeq += 1;

    // Modül değişiminde Biletlerim verisi (liste, detay, QR/PDF nesne URL'leri) diğer modüllere taşınmaz.
    if (openPanelId === "biletlerim" && panelId !== "biletlerim") releaseTicketData();

    if (closeTimer) {
      window.clearTimeout(closeTimer);
      closeTimer = null;
      shell.classList.remove("is-closing");
    }

    lastFocus = sourceEl || document.activeElement;
    setMenuOpen(false);

    panels.forEach(function (item) {
      item.hidden = item.id !== panelId;
    });

    if (cardTitle) {
      cardTitle.textContent = panel.getAttribute("data-title") || "Bilgi";
    }

    shell.classList.toggle("info-shell--wide", panel.getAttribute("data-wide") === "true");
    shell.classList.toggle("info-shell--tech", panel.getAttribute("data-modal") === "tech");
    shell.hidden = false;
    shell.setAttribute("aria-hidden", "false");
    document.body.classList.add("info-open");
    openPanelId = panelId;
    document.querySelectorAll(".site-nav .nav-link").forEach(function (link) {
      link.classList.toggle("is-active", link.getAttribute("data-panel") === panelId);
    });

    if (panelId === "seferler" && window.TG_Schedules) {
      window.TG_Schedules.open();
    }
    if (panelId === "biletlerim" && window.TG_WebTickets && typeof window.TG_WebTickets.onPanelOpen === "function") {
      window.TG_WebTickets.onPanelOpen();
    }

    window.requestAnimationFrame(function () {
      card.focus();
      var body = document.getElementById("info-card-body");
      if (body) body.scrollTop = 0;
    });
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  var BENEFIT_ICONS = {
    payment:
      '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<rect x="2" y="5" width="20" height="14" rx="2"/>' +
      '<path d="M2 10h20"/>' +
      '<path d="M6 15h4"/>' +
      '<path d="M16 14.5v1"/>' +
      "</svg>",
    ticket:
      '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M4 8a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v1a2 2 0 0 0 0 4v1a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-1a2 2 0 0 0 0-4V8z"/>' +
      '<path d="M12 6v12"/>' +
      "</svg>",
    ops:
      '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<circle cx="12" cy="12" r="2.5"/>' +
      '<circle cx="5" cy="6" r="1.75"/>' +
      '<circle cx="19" cy="6" r="1.75"/>' +
      '<circle cx="5" cy="18" r="1.75"/>' +
      '<circle cx="19" cy="18" r="1.75"/>' +
      '<path d="M6.5 7.2 10.2 10.5M17.5 7.2 13.8 10.5M6.5 16.8 10.2 13.5M17.5 16.8 13.8 13.5"/>' +
      "</svg>",
    notify:
      '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M12 3a5 5 0 0 0-5 5v2.2c0 .7-.2 1.4-.6 2L5 14h14l-1.4-1.8c-.4-.6-.6-1.3-.6-2V8a5 5 0 0 0-5-5z"/>' +
      '<path d="M10 18a2 2 0 0 0 4 0"/>' +
      "</svg>",
    support:
      '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M4 12a8 8 0 0 1 16 0"/>' +
      '<path d="M4 12v3a2 2 0 0 0 2 2h1v-5H6a2 2 0 0 0-2 2z"/>' +
      '<path d="M20 12v3a2 2 0 0 1-2 2h-1v-5h1a2 2 0 0 1 2 2z"/>' +
      '<path d="M14 19h-2a2 2 0 0 1-2-2v-1"/>' +
      "</svg>",
    scale:
      '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M4 18V9"/>' +
      '<path d="M10 18V6"/>' +
      '<path d="M16 18v-7"/>' +
      '<path d="M20 18V4"/>' +
      '<path d="M3 20h18"/>' +
      "</svg>",
  };

  function renderHome() {
    var data = window.TG_HOME;
    if (!data) return;

    if (data.hero) {
      var eyebrow = document.getElementById("hero-eyebrow");
      var title = document.getElementById("hero-title");
      var lead = document.getElementById("hero-lead");
      if (eyebrow && data.hero.eyebrow) eyebrow.textContent = data.hero.eyebrow;
      if (title && data.hero.title) title.textContent = data.hero.title;
      if (lead && data.hero.lead) lead.textContent = data.hero.lead;
    }

    var benefitStrip = document.getElementById("benefit-strip");
    if (benefitStrip && data.benefits) {
      benefitStrip.innerHTML = data.benefits
        .map(function (b) {
          var iconSvg = BENEFIT_ICONS[b.icon] || BENEFIT_ICONS.ops;
          return (
            '<article class="benefit-item">' +
            '<span class="benefit-icon" aria-hidden="true">' +
            iconSvg +
            "</span>" +
            "<div><strong>" +
            escapeHtml(b.title) +
            "</strong><span>" +
            escapeHtml(b.desc) +
            "</span></div></article>"
          );
        })
        .join("");
    }

    var techGrid = document.getElementById("tech-grid");
    if (techGrid && data.tech) {
      techGrid.innerHTML = data.tech
        .map(function (t) {
          return (
            '<article class="tech-card"><h3><button type="button" class="tech-card__btn" data-panel="teknoloji-detay" data-tech="' +
            escapeHtml(t.id || "") +
            '" aria-haspopup="dialog">' +
            escapeHtml(t.title) +
            "</button></h3><p>" +
            escapeHtml(t.desc) +
            '</p><span class="tech-card__arrow" aria-hidden="true">' +
            '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17 17 7"/><path d="M8 7h9v9"/></svg>' +
            "</span></article>"
          );
        })
        .join("");
    }

    var reviewGrid = document.getElementById("review-grid");
    if (reviewGrid && data.reviews) {
      reviewGrid.innerHTML = data.reviews
        .map(function (r) {
          return (
            '<article class="review-card">' +
            "<blockquote>“" +
            escapeHtml(r.quote) +
            "”</blockquote>" +
            "<footer><strong>" +
            escapeHtml(r.name) +
            "</strong><span>" +
            escapeHtml(r.role) +
            "</span></footer></article>"
          );
        })
        .join("");
    }

    if (data.cta) {
      var ctaTitle = document.getElementById("cta-title");
      var ctaBtn = document.getElementById("cta-contact-btn");
      if (ctaTitle && data.cta.title) ctaTitle.textContent = data.cta.title;
      if (ctaBtn && data.cta.button) ctaBtn.textContent = data.cta.button;
    }

    var blurb = document.getElementById("footer-blurb");
    if (blurb && data.footerBlurb) blurb.textContent = data.footerBlurb;
  }

  document.addEventListener("click", function (event) {
    var homeLink = event.target.closest("[data-home]");
    if (homeLink) {
      event.preventDefault();
      closePanel();
      setMenuOpen(false);
      window.scrollTo({ top: 0, behavior: "smooth" });
      if (history.replaceState) {
        history.replaceState(null, "", "#anasayfa");
      } else {
        location.hash = "anasayfa";
      }
      return;
    }

    var trigger = event.target.closest("[data-panel]");
    if (!trigger) return;
    var panelId = trigger.getAttribute("data-panel");
    if (!panelId) return;
    event.preventDefault();
    if (panelId === "close") {
      closePanel();
      return;
    }
    openPanel(panelId, trigger);
  });

  if (closeBtn) {
    closeBtn.addEventListener("click", function () {
      closePanel();
    });
  }

  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape") {
      if (openPanelId) closePanel();
      setMenuOpen(false);
    }
  });

  if (toggle && nav) {
    toggle.addEventListener("click", function () {
      setMenuOpen(!nav.classList.contains("is-open"));
    });
  }

  document.querySelectorAll(".site-nav .nav-link").forEach(function (link) {
    link.addEventListener("click", function () {
      setMenuOpen(false);
    });
  });

  window.addEventListener("resize", function () {
    if (window.innerWidth > 900) setMenuOpen(false);
  });

  window.addEventListener(
    "scroll",
    function () {
      updateHeaderScroll();
      setActiveNav();
    },
    { passive: true }
  );
  updateHeaderScroll();
  setActiveNav();

  if (yearEl) {
    yearEl.textContent = String(new Date().getFullYear());
  }

  renderHome();

  document.addEventListener("tg:open-panel", function (event) {
    var detail = event && event.detail ? event.detail : {};
    if (detail.panelId) openPanel(String(detail.panelId), detail.sourceEl || null);
  });

  document.addEventListener("tg:close-panel", function (event) {
    var detail = event && event.detail ? event.detail : {};
    if (!detail.panelId || openPanelId === detail.panelId) closePanel();
  });

  // Oturum sona erdiğinde (çıkış, süre dolumu, iptal) açık korumalı panel kapanır; bilet verisi temizlenir.
  document.addEventListener("tg:web-auth-state", function (event) {
    var detail = event && event.detail ? event.detail : {};
    if (detail.authenticated) return;
    if (openPanelId && PROTECTED_PANELS[openPanelId]) finishClose(false);
  });

  var initial = (location.hash || "").replace(/^#/, "");
  if (
    initial &&
    /^[a-z0-9-]+$/i.test(initial) &&
    document.getElementById(initial) &&
    document.getElementById(initial).classList.contains("info-panel")
  ) {
    openPanel(initial, null);
  }

  (function initHeroCarousel() {
    var hero = document.querySelector(".hero");
    var track = document.getElementById("hero-track");
    var dotsWrap = document.getElementById("hero-dots");
    var prevBtn = document.getElementById("hero-prev");
    var nextBtn = document.getElementById("hero-next");
    var toggleBtn = document.getElementById("hero-toggle");
    var controls = document.querySelector(".hero-controls");
    if (!hero || !track || !dotsWrap) return;

    var cfg = window.TG_DESTINATIONS || {};
    var INTERVAL = cfg.intervalMs || 5000;
    var FADE = cfg.fadeMs || 1000;
    var motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");

    var slides = [];
    var dots = [];
    var index = 0;
    var timer = null;
    var cleanupTimer = null;
    var userPaused = motionQuery.matches; // hareket azaltma: otomatik geçiş kapalı başlar
    var hoverPaused = false;

    function mod(n) {
      return ((n % slides.length) + slides.length) % slides.length;
    }

    function collectSlides() {
      slides = Array.prototype.slice.call(track.querySelectorAll(".hero-slide"));
    }

    function labelSlides() {
      slides.forEach(function (slide, i) {
        var name = slide.querySelector(".hero-caption__name");
        slide.setAttribute(
          "aria-label",
          i + 1 + " / " + slides.length + (name ? ": " + name.textContent : "")
        );
      });
    }

    function syncA11y() {
      slides.forEach(function (slide, i) {
        var on = i === index;
        slide.setAttribute("aria-hidden", on ? "false" : "true");
      });
      dots.forEach(function (dot, i) {
        var on = i === index;
        dot.classList.toggle("is-active", on);
        dot.setAttribute("aria-selected", on ? "true" : "false");
      });
    }

    function buildDots() {
      dotsWrap.innerHTML = "";
      dots = slides.map(function (slide, i) {
        var btn = document.createElement("button");
        var name = slide.querySelector(".hero-caption__name");
        btn.type = "button";
        btn.className = "hero-dot";
        btn.setAttribute("role", "tab");
        btn.setAttribute("aria-label", name ? name.textContent : "Görsel " + (i + 1));
        btn.addEventListener("click", function () {
          goTo(i);
          schedule();
        });
        dotsWrap.appendChild(btn);
        return btn;
      });
      var multiple = slides.length > 1;
      [prevBtn, nextBtn, toggleBtn, dotsWrap].forEach(function (el) {
        if (el) el.hidden = !multiple;
      });
    }

    function goTo(n) {
      if (slides.length < 2) return;
      var target = mod(n);
      if (target === index) return;
      var leaving = slides[index];
      var entering = slides[target];

      // Hızlı art arda geçişte eski "leaving" katmanlarını temizle
      slides.forEach(function (slide) {
        if (slide !== leaving && slide !== entering) {
          slide.classList.remove("is-active", "is-leaving");
        }
      });

      leaving.classList.remove("is-active");
      leaving.classList.add("is-leaving");
      entering.classList.remove("is-leaving");
      entering.classList.add("is-active");
      index = target;
      syncA11y();

      window.clearTimeout(cleanupTimer);
      cleanupTimer = window.setTimeout(function () {
        leaving.classList.remove("is-leaving");
      }, FADE + 80);
    }

    function stopTimer() {
      if (timer) {
        window.clearTimeout(timer);
        timer = null;
      }
    }

    function schedule() {
      stopTimer();
      if (userPaused || hoverPaused || document.hidden || slides.length < 2) return;
      timer = window.setTimeout(function () {
        goTo(index + 1);
        schedule();
      }, INTERVAL);
    }

    function syncToggle() {
      hero.classList.toggle("is-paused", userPaused);
      track.setAttribute("aria-live", userPaused ? "polite" : "off");
      if (toggleBtn) {
        toggleBtn.setAttribute("aria-pressed", userPaused ? "true" : "false");
        toggleBtn.setAttribute(
          "aria-label",
          userPaused ? "Otomatik geçişi başlat" : "Otomatik geçişi durdur"
        );
      }
    }

    function init() {
      collectSlides();
      if (!slides.length) return;
      var active = slides.findIndex(function (s) {
        return s.classList.contains("is-active");
      });
      index = active >= 0 ? active : 0;
      slides.forEach(function (s, i) {
        s.classList.toggle("is-active", i === index);
        s.classList.remove("is-leaving");
      });
      labelSlides();
      buildDots();
      syncA11y();
      syncToggle();
      schedule();
    }

    /** API'den gelen destinasyonlarla yeniden kur (olmayanları kaldır) */
    function applyDestinations(allowedIds) {
      var current = slides[index] ? slides[index].getAttribute("data-dest") : null;
      var kept = 0;
      Array.prototype.slice.call(track.querySelectorAll(".hero-slide")).forEach(function (slide) {
        if (allowedIds.indexOf(slide.getAttribute("data-dest")) === -1) {
          track.removeChild(slide);
        } else {
          kept += 1;
        }
      });
      if (!kept) return;
      collectSlides();
      var keep = slides.findIndex(function (s) {
        return s.getAttribute("data-dest") === current;
      });
      index = keep >= 0 ? keep : 0;
      slides.forEach(function (s, i) {
        s.classList.toggle("is-active", i === index);
        s.classList.remove("is-leaving");
      });
      labelSlides();
      buildDots();
      syncA11y();
      schedule();
    }

    if (prevBtn) {
      prevBtn.addEventListener("click", function () {
        goTo(index - 1);
        schedule();
      });
    }
    if (nextBtn) {
      nextBtn.addEventListener("click", function () {
        goTo(index + 1);
        schedule();
      });
    }
    if (toggleBtn) {
      toggleBtn.addEventListener("click", function () {
        userPaused = !userPaused;
        syncToggle();
        schedule();
      });
    }

    // Klavye: yalnızca slider kontrolleri odaktayken
    hero.addEventListener("keydown", function (event) {
      if (event.key === "ArrowLeft") {
        goTo(index - 1);
        schedule();
      } else if (event.key === "ArrowRight") {
        goTo(index + 1);
        schedule();
      }
    });

    // Kontroller üzerinde gezinirken / odaktayken geçici durdur
    if (controls) {
      controls.addEventListener("mouseenter", function () {
        hoverPaused = true;
        stopTimer();
      });
      controls.addEventListener("mouseleave", function () {
        hoverPaused = false;
        schedule();
      });
      controls.addEventListener("focusin", function () {
        hoverPaused = true;
        stopTimer();
      });
      controls.addEventListener("focusout", function (event) {
        if (!controls.contains(event.relatedTarget)) {
          hoverPaused = false;
          schedule();
        }
      });
    }

    // Dokunmatik kaydırma
    var touchX = 0;
    var touchY = 0;
    var touching = false;
    hero.addEventListener(
      "touchstart",
      function (event) {
        if (event.touches.length !== 1) {
          touching = false;
          return;
        }
        touching = true;
        touchX = event.touches[0].clientX;
        touchY = event.touches[0].clientY;
      },
      { passive: true }
    );
    hero.addEventListener(
      "touchend",
      function (event) {
        if (!touching || !event.changedTouches.length) return;
        touching = false;
        var dx = event.changedTouches[0].clientX - touchX;
        var dy = event.changedTouches[0].clientY - touchY;
        if (Math.abs(dx) < 45 || Math.abs(dx) < Math.abs(dy) * 1.2) return;
        goTo(dx < 0 ? index + 1 : index - 1);
        schedule();
      },
      { passive: true }
    );
    hero.addEventListener("touchcancel", function () {
      touching = false;
    });

    document.addEventListener("visibilitychange", schedule);

    function onMotionChange(event) {
      userPaused = event.matches;
      syncToggle();
      schedule();
    }
    if (motionQuery.addEventListener) motionQuery.addEventListener("change", onMotionChange);
    else if (motionQuery.addListener) motionQuery.addListener(onMotionChange);

    init();

    /* ---- Backend: gerçek sefer verisinden destinasyonlar (TG_Voyages, salt okunur GET) ---- */

    function collectFromData(data, found) {
      var Img = window.TG_DestImages;
      ["outbound", "returns"].forEach(function (key) {
        (Array.isArray(data[key]) ? data[key] : []).forEach(function (voyage) {
          if (!voyage) return;
          [
            [voyage.kalkisLimani, voyage.kalkisLimanKodu],
            [voyage.varisLimani, voyage.varisLimanKodu],
          ].forEach(function (end) {
            var dest = Img.resolve(end[0], end[1]);
            if (dest && found.indexOf(dest.id) === -1) found.push(dest.id);
          });
        });
      });
    }

    function loadDestinations() {
      if (!window.TG_Voyages || !window.TG_DestImages || !(cfg.slides || []).length) return;
      var found = [];
      var maxPages = cfg.maxPages || 1;

      function step(page) {
        return window.TG_Voyages.loadPage(page, false).then(function (data) {
          collectFromData(data, found);
          var totalPages = (data.meta && Number(data.meta.totalPages)) || 1;
          if (page < totalPages && page < maxPages) return step(page + 1);
        });
      }

      step(1)
        .catch(function () {
          // Kısmi sonuç varsa kullan; yoksa HTML'deki varsayılan slaytlar kalır.
        })
        .then(function () {
          if (found.length) applyDestinations(found);
        });
    }

    if (document.readyState === "complete") window.setTimeout(loadDestinations, 0);
    else window.addEventListener("load", loadDestinations);
  })();

  /* WhatsApp destek balonu — yalnızca kullanıcı kapatır; otomatik sohbet açılmaz */
  (function initWhatsAppFab() {
    var bubble = document.getElementById("tg-wa-bubble");
    var closeBtn = document.getElementById("tg-wa-bubble-close");
    if (!bubble || !closeBtn) return;
    closeBtn.addEventListener("click", function () {
      bubble.hidden = true;
    });
  })();
})();
