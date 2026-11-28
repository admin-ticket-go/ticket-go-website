/**
 * Ticket-Go — İmleç Takip Eden Feribot (İzole Modül)
 *
 * - Normal sistem imleci korunur; pointer-events: none ile tıklama ve seçimi engellemez.
 * - Yalnızca fare (hover: hover ve pointer: fine) cihazlarda çalışır.
 * - Dokunmatik cihazlarda ve prefers-reduced-motion: reduce durumunda tamamen kapalıdır.
 * - Sayfa gizlendiğinde, pencere odağı kaybedildiğinde veya imleç çıktığında rAF durdurulur.
 * - Çerez / depolama / ağ isteği kullanmaz; fare konumunu kaydetmez veya göndermez.
 */
(function () {
  "use strict";

  var scriptEl = document.currentScript;
  var ferrySrc = "/assets/images/cursor/ferry.svg";
  if (scriptEl && scriptEl.src) {
    try {
      ferrySrc = new URL("../images/cursor/ferry.svg", scriptEl.src).href;
    } catch (e) {
      ferrySrc = "/assets/images/cursor/ferry.svg";
    }
  }

  var fineMQ = window.matchMedia ? window.matchMedia("(hover: hover) and (pointer: fine)") : null;
  var reduceMQ = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;

  var SIZE = 42;
  var PAD = 8;
  var OFFSET_X = 20;
  var OFFSET_Y = 22;
  var WAKE_COUNT = 5;
  var FORM_SELECTOR = "input, textarea, select, [contenteditable=''], [contenteditable='true']";

  var root = null;
  var craft = null;
  var wakeEl = null;
  var imgEl = null;
  var wakeLayer = null;
  var rings = [];
  var ringIdx = 0;

  var rafId = 0;
  var inside = false;
  var overForm = false;
  var typingHidden = false;
  var hasPos = false;
  var touchSuspended = false;

  var mx = 0;
  var my = 0;
  var cx = 0;
  var cy = 0;
  var lastKeyX = 0;
  var lastKeyY = 0;
  var angle = -18;
  var wakePower = 0;
  var distAccum = 0;
  var lastTime = 0;

  function canRun() {
    if (touchSuspended || document.hidden) return false;
    if (fineMQ && !fineMQ.matches) return false;
    if (reduceMQ && reduceMQ.matches) return false;
    return true;
  }

  function clampTarget(px, py) {
    var vw = document.documentElement.clientWidth || window.innerWidth || 1024;
    var vh = document.documentElement.clientHeight || window.innerHeight || 768;
    var maxX = Math.max(PAD, vw - SIZE - PAD);
    var maxY = Math.max(PAD, vh - SIZE - PAD);
    return {
      x: Math.min(Math.max(px + OFFSET_X, PAD), maxX),
      y: Math.min(Math.max(py + OFFSET_Y, PAD), maxY),
    };
  }

  function normAngle(deg) {
    while (deg > 180) deg -= 360;
    while (deg < -180) deg += 360;
    return deg;
  }

  function lerpAngle(a, b, t) {
    return a + normAngle(b - a) * t;
  }

  function ensureDOM() {
    if (root || !document.body) return;

    wakeLayer = document.createElement("div");
    wakeLayer.className = "tg-ferry-wake-layer";
    wakeLayer.setAttribute("aria-hidden", "true");

    for (var i = 0; i < WAKE_COUNT; i += 1) {
      var ring = document.createElement("span");
      ring.className = "tg-ferry-wake-ring";
      wakeLayer.appendChild(ring);
      rings.push({ el: ring, x: 0, y: 0, angle: 0, life: 0 });
    }

    root = document.createElement("div");
    root.className = "tg-ferry-cursor";
    root.id = "tg-ferry-cursor";
    root.setAttribute("aria-hidden", "true");

    craft = document.createElement("div");
    craft.className = "tg-ferry-cursor__craft";

    wakeEl = document.createElement("span");
    wakeEl.className = "tg-ferry-cursor__wake";
    var core = document.createElement("span");
    core.className = "tg-ferry-cursor__wake-core";
    wakeEl.appendChild(core);

    imgEl = document.createElement("img");
    imgEl.className = "tg-ferry-cursor__img";
    imgEl.src = ferrySrc;
    imgEl.alt = "";
    imgEl.width = SIZE;
    imgEl.height = SIZE;
    imgEl.decoding = "async";
    imgEl.draggable = false;

    craft.appendChild(wakeEl);
    craft.appendChild(imgEl);
    root.appendChild(craft);

    document.body.appendChild(wakeLayer);
    document.body.appendChild(root);
  }

  function stopLoop() {
    if (rafId) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    }
    lastTime = 0;
  }

  function clearWakeRings() {
    for (var i = 0; i < rings.length; i += 1) {
      rings[i].life = 0;
      rings[i].el.style.opacity = "0";
    }
  }

  function hideAll() {
    stopLoop();
    inside = false;
    wakePower = 0;
    if (root) root.classList.remove("is-visible");
    if (wakeEl) wakeEl.style.opacity = "0";
    clearWakeRings();
  }

  function showCursor() {
    if (!root) return;
    root.classList.add("is-visible");
    root.classList.toggle("is-hidden-form", overForm || typingHidden);
  }

  function isFormTarget(target) {
    if (!target || target.nodeType !== 1 || !target.closest) return false;
    return !!target.closest(FORM_SELECTOR);
  }

  function spawnWake(x, y, deg) {
    if (!rings.length) return;
    var rad = (deg * Math.PI) / 180;
    var r = rings[ringIdx];
    ringIdx = (ringIdx + 1) % rings.length;
    r.x = x + SIZE * 0.5 - Math.cos(rad) * 19;
    r.y = y + SIZE * 0.5 - Math.sin(rad) * 19;
    r.angle = deg;
    r.life = 1;
  }

  function tick(now) {
    rafId = 0;
    if (!canRun() || !inside) {
      hideAll();
      return;
    }

    var dt = lastTime ? Math.min((now - lastTime) / 1000, 0.05) : 0.016;
    lastTime = now;

    var target = clampTarget(mx, my);
    var dx = target.x - cx;
    var dy = target.y - cy;
    var follow = 1 - Math.pow(0.0004, dt);
    var vx = dx * follow;
    var vy = dy * follow;
    cx += vx;
    cy += vy;

    var speed = Math.hypot(vx, vy) / Math.max(dt * 60, 0.25);

    if (speed > 0.7) {
      var desired = (Math.atan2(vy, vx) * 180) / Math.PI;
      angle = lerpAngle(angle, desired, Math.min(0.24, 0.08 + speed * 0.012));
      wakePower = Math.min(1, wakePower + dt * 5.2);
      distAccum += Math.hypot(vx, vy);
      if (distAccum >= 18) {
        distAccum = 0;
        spawnWake(cx, cy, angle);
      }
    } else {
      wakePower = Math.max(0, wakePower - dt * 3.8);
      distAccum = 0;
    }

    // Durduğunda hafif dalgalanma animasyonu (yalnızca transform)
    var idleWeight = 1 - wakePower;
    var bobY = Math.sin(now * 0.0032) * (1.1 + idleWeight * 1.4);
    var bobRot = Math.cos(now * 0.0024) * (0.9 + idleWeight * 1.8);
    var bankScale = 1 - Math.min(speed * 0.003, 0.03);

    root.classList.toggle("is-hidden-form", overForm || typingHidden);
    root.style.transform =
      "translate3d(" + cx.toFixed(2) + "px, " + cy.toFixed(2) + "px, 0)";
    craft.style.transform =
      "translate3d(0, " +
      bobY.toFixed(2) +
      "px, 0) rotate(" +
      (angle + bobRot).toFixed(2) +
      "deg) scale(" +
      (1 + wakePower * 0.03).toFixed(3) +
      ", " +
      bankScale.toFixed(3) +
      ")";

    if (wakePower > 0.01 && !overForm && !typingHidden) {
      var stretch = 0.65 + wakePower * 0.5;
      var pulse = 0.92 + Math.sin(now * 0.02) * 0.08;
      wakeEl.style.opacity = (wakePower * 0.9).toFixed(3);
      wakeEl.style.transform =
        "scale(" + (stretch * pulse).toFixed(3) + ", " + (0.75 + wakePower * 0.25).toFixed(3) + ")";
    } else {
      wakeEl.style.opacity = "0";
    }

    // Kuyruk su dalgası halkaları (önceden oluşturulmuş havuz)
    for (var i = 0; i < rings.length; i += 1) {
      var rg = rings[i];
      if (rg.life > 0) {
        rg.life = Math.max(0, rg.life - dt * 2.35);
        if (rg.life <= 0 || overForm || typingHidden) {
          rg.el.style.opacity = "0";
        } else {
          var s = 0.55 + (1 - rg.life) * 0.95;
          rg.el.style.opacity = (rg.life * 0.55).toFixed(3);
          rg.el.style.transform =
            "translate3d(" +
            rg.x.toFixed(1) +
            "px, " +
            rg.y.toFixed(1) +
            "px, 0) rotate(" +
            rg.angle.toFixed(1) +
            "deg) scale(" +
            s.toFixed(3) +
            ")";
        }
      }
    }

    rafId = window.requestAnimationFrame(tick);
  }

  function startLoop() {
    if (!rafId && canRun() && inside) {
      lastTime = 0;
      rafId = window.requestAnimationFrame(tick);
    }
  }

  function handlePointerMove(e) {
    if (e.pointerType && e.pointerType !== "mouse") {
      touchSuspended = true;
      hideAll();
      return;
    }
    if (touchSuspended) touchSuspended = false;

    mx = e.clientX;
    my = e.clientY;
    overForm = isFormTarget(e.target);
    if (!overForm && typingHidden && Math.hypot(mx - lastKeyX, my - lastKeyY) > 10) {
      typingHidden = false;
    }

    if (!canRun()) {
      hideAll();
      return;
    }

    ensureDOM();
    if (!hasPos || !inside) {
      var initPos = clampTarget(mx, my);
      cx = initPos.x;
      cy = initPos.y;
      hasPos = true;
    }
    inside = true;
    showCursor();
    startLoop();
  }

  function handleMouseLeave(e) {
    if (e.type === "mouseout" && (e.relatedTarget || e.toElement)) return;
    hideAll();
  }

  function init() {
    if (!document.body) return;
    if ((!fineMQ || fineMQ.matches) && (!reduceMQ || !reduceMQ.matches)) {
      ensureDOM();
    }

    var moveEvent = window.PointerEvent ? "pointermove" : "mousemove";
    document.addEventListener(moveEvent, handlePointerMove, { passive: true });
    document.addEventListener("mouseleave", hideAll, { passive: true });
    document.addEventListener("mouseout", handleMouseLeave, { passive: true });
    window.addEventListener("blur", hideAll, { passive: true });

    document.addEventListener(
      "touchstart",
      function () {
        touchSuspended = true;
        hideAll();
      },
      { passive: true }
    );

    document.addEventListener(
      "focusin",
      function (e) {
        if (isFormTarget(e.target)) {
          typingHidden = true;
          lastKeyX = mx;
          lastKeyY = my;
          if (root) root.classList.add("is-hidden-form");
        }
      },
      { passive: true }
    );

    document.addEventListener(
      "keydown",
      function (e) {
        if (isFormTarget(e.target)) {
          typingHidden = true;
          lastKeyX = mx;
          lastKeyY = my;
          if (root) root.classList.add("is-hidden-form");
        }
      },
      { passive: true }
    );

    document.addEventListener(
      "focusout",
      function () {
        typingHidden = false;
        if (root && !overForm) root.classList.remove("is-hidden-form");
      },
      { passive: true }
    );

    document.addEventListener("visibilitychange", function () {
      if (document.hidden) hideAll();
    });

    function onEnvChange() {
      if (!canRun()) {
        hideAll();
      } else {
        ensureDOM();
      }
    }
    if (fineMQ && fineMQ.addEventListener) fineMQ.addEventListener("change", onEnvChange);
    if (reduceMQ && reduceMQ.addEventListener) reduceMQ.addEventListener("change", onEnvChange);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();
