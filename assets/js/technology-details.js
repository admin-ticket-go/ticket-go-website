/**
 * Teknoloji altyapımız — tanıtım penceresi içerikleri
 * - Ayrı bir modal altyapısı yoktur: mevcut bilgi penceresi (#info-shell, app.js) yeniden kullanılır.
 * - Bu dosya yalnızca seçilen kartın içeriğini #teknoloji-detay panelinde hazırlar
 *   ve pencere açıkken Tab odağını pencere içinde tutar.
 * - Ağ isteği, depolama, ödeme/satış akışı yoktur. Görseller yerel, özgün SVG illüstrasyonlardır.
 */
(function () {
  "use strict";

  var IMG = "assets/images/technology/";

  var DETAILS = {
    ticketing: {
      kicker: "Biletleme altyapısı",
      title: "Dijital Biletleme Altyapısı",
      text:
        "Ticket-Go, elektronik biletleme ve feribot operasyonlarını merkezi bir dijital altyapıda birleştirerek bilet süreçlerinin ve sefer bilgilerinin yönetilmesini sağlar.",
      image: IMG + "dijital-biletleme.svg",
      alt: "Feribot ve dijital elektronik bilet kartını gösteren üç boyutlu illüstrasyon",
    },
    payment: {
      kicker: "Güvenli ödeme katmanı",
      title: "Güvenli Dijital Ödeme Altyapısı",
      text:
        "Ticket-Go ödeme altyapısı, yetkili ödeme hizmeti sağlayıcılarıyla entegre çalışarak mobil uygulama üzerinden gerçekleştirilen ödeme süreçlerini destekler.",
      image: IMG + "guvenli-odeme.svg",
      alt: "Kilit simgeli güvenlik kalkanı, ödeme kartı ve madeni paralardan oluşan üç boyutlu illüstrasyon",
    },
    notification: {
      kicker: "Bildirim motoru",
      title: "Akıllı Bildirim Teknolojisi",
      text:
        "Olay tabanlı bildirim altyapısı sayesinde bilet ve operasyon süreçlerine ilişkin bilgilendirmeler SMS, e-posta ve desteklenen mobil bildirim kanalları üzerinden iletilir.",
      image: IMG + "bildirim-teknolojisi.svg",
      alt: "Akıllı telefon, e-posta, SMS ve bildirim simgelerinden oluşan üç boyutlu illüstrasyon",
    },
    qr: {
      kicker: "QR bilet",
      title: "Dijital QR Bilet Teknolojisi",
      text:
        "QR kod tabanlı elektronik bilet altyapısı, biletlerin dijital ortamda görüntülenmesini ve desteklenen doğrulama sistemleri üzerinden kontrol edilmesini sağlar.",
      image: IMG + "qr-bilet.svg",
      alt: "Akıllı telefonda temsili QR bilet ve doğrulama terminalini gösteren üç boyutlu illüstrasyon",
    },
    mobile: {
      kicker: "Mobil uyumluluk",
      title: "Her Ekranda Dijital Deneyim",
      text:
        "Ticket-Go, telefon ve tablet ekranlarına uyum sağlayan modern arayüzleriyle sefer bilgilerine ve desteklenen mobil hizmetlere kolay erişim sunmayı hedefler.",
      image: IMG + "mobil-deneyim.svg",
      alt: "Telefon, tablet ve bilgisayar ekranlarında aynı arayüzü gösteren üç boyutlu illüstrasyon",
    },
    api: {
      kicker: "API orkestrasyonu",
      title: "Merkezi API ve Entegrasyon Altyapısı",
      text:
        "Ticket-Go, mobil uygulamalar, yönetim panelleri ve desteklenen üçüncü taraf entegrasyonlarını merkezi bir yazılım altyapısı üzerinden bir araya getirir.",
      image: IMG + "api-entegrasyon.svg",
      alt: "Sunucular, bulut, panel ve mobil uygulama bağlantılarını gösteren üç boyutlu illüstrasyon",
    },
  };

  window.TG_TECH_DETAILS = DETAILS;

  var PANEL_ID = "teknoloji-detay";
  var shell = document.getElementById("info-shell");
  var card = document.getElementById("info-card");
  var panel = document.getElementById(PANEL_ID);
  var imgEl = document.getElementById("tech-modal-image");
  var kickerEl = document.getElementById("tech-modal-kicker");
  var titleEl = document.getElementById("tech-modal-title");
  var textEl = document.getElementById("tech-modal-text");

  if (!shell || !card || !panel || !imgEl || !kickerEl || !titleEl || !textEl) return;

  function fill(key) {
    var d = DETAILS[key];
    if (!d) return false;
    kickerEl.textContent = d.kicker;
    titleEl.textContent = d.title;
    textEl.textContent = d.text;
    imgEl.alt = d.alt;
    imgEl.src = d.image;
    // Pencerenin erişilebilir adı (app.js bunu araç çubuğu başlığına yazar)
    panel.setAttribute("data-title", d.title);
    return true;
  }

  // Yakalama aşaması: app.js tıklama dinleyicisinden (yayılma aşaması) ÖNCE içeriği hazırlar.
  document.addEventListener(
    "click",
    function (event) {
      var trigger = event.target.closest && event.target.closest("[data-tech]");
      if (!trigger) return;
      fill(trigger.getAttribute("data-tech"));
    },
    true
  );

  function isOpen() {
    return !shell.hidden && shell.classList.contains("info-shell--tech") && !shell.classList.contains("is-closing");
  }

  function focusables() {
    return Array.prototype.filter.call(
      card.querySelectorAll('button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])'),
      function (el) {
        return !el.disabled && el.offsetParent !== null;
      }
    );
  }

  // Odak yönetimi: Tab / Shift+Tab pencere içinde kalır.
  document.addEventListener("keydown", function (event) {
    if (event.key !== "Tab" || !isOpen()) return;
    var items = focusables();
    if (!items.length) {
      event.preventDefault();
      card.focus();
      return;
    }
    var first = items[0];
    var last = items[items.length - 1];
    var active = document.activeElement;
    var inside = card.contains(active);
    if (event.shiftKey) {
      if (!inside || active === first || active === card) {
        event.preventDefault();
        last.focus();
      }
    } else if (!inside || active === last) {
      event.preventDefault();
      first.focus();
    }
  });
})();
