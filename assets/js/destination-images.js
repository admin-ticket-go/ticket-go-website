/**
 * Destinasyon görsel eşleştirme (slider + sefer kartları)
 *
 * Kaynak katalog: window.TG_DESTINATIONS (site-content.js).
 * Eşleştirme sırası: backend liman kodu (kalkisLimanKodu / varisLimanKodu) → normalize liman adı.
 * Katalogda doğrulanmamış bir liman asla "yakın" bir destinasyona bağlanmaz;
 * eşleşme yoksa null döner ve nötr yer tutucu görsel kullanılır.
 * Harici görsel servisi yok; yalnızca site içi dosyalar.
 */
(function () {
  "use strict";

  var cfg = window.TG_DESTINATIONS || { slides: [] };
  var BASE = "assets/images/destinations/";
  var PLACEHOLDER = BASE + "placeholder.svg";
  var byId = {};
  var byCode = {};
  var byName = {};

  /** Türkçe karakter / büyük-küçük harf duyarsız karşılaştırma anahtarı */
  function fold(value) {
    return String(value == null ? "" : value)
      .replace(/[İIı]/g, "i")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/\s+/g, " ")
      .trim();
  }

  (cfg.slides || []).forEach(function (dest) {
    byId[dest.id] = dest;
    (dest.portCodes || []).forEach(function (code) {
      byCode[String(code).toUpperCase()] = dest;
    });
    (dest.ports || []).forEach(function (port) {
      byName[fold(port)] = dest;
    });
  });

  function resolve(portName, portCode) {
    var code = portCode ? String(portCode).trim().toUpperCase() : "";
    if (code && byCode[code]) return byCode[code];
    var key = fold(portName);
    return key && byName[key] ? byName[key] : null;
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  /**
   * Sefer kartı görseli (<picture>: WebP + JPEG, lazy). Bozuk dosyada ya da
   * eşleşmeyen limanda nötr yer tutucu gösterilir ve gerçek fotoğraf gibi etiketlenmez.
   */
  function picture(dest, options) {
    var opts = options || {};
    var wrap = el("picture", "dest-picture");
    var img = document.createElement("img");
    img.width = 640;
    img.height = 400;
    img.decoding = "async";
    img.loading = opts.eager ? "eager" : "lazy";

    function usePlaceholder() {
      if (img.getAttribute("data-fallback") === "1") return;
      img.setAttribute("data-fallback", "1");
      while (wrap.firstChild && wrap.firstChild !== img) wrap.removeChild(wrap.firstChild);
      img.src = PLACEHOLDER;
      img.alt = "Genel deniz ulaşımı görseli (destinasyon fotoğrafı değildir)";
      wrap.classList.add("is-placeholder");
    }

    if (!dest) {
      wrap.appendChild(img);
      usePlaceholder();
      return wrap;
    }

    var source = document.createElement("source");
    source.type = "image/webp";
    source.srcset = BASE + dest.id + "-640.webp";
    wrap.appendChild(source);
    img.src = BASE + dest.id + "-640.jpg";
    img.alt = dest.alt || dest.name;
    img.addEventListener("error", usePlaceholder);
    wrap.appendChild(img);
    return wrap;
  }

  window.TG_DestImages = {
    fold: fold,
    resolve: resolve,
    getById: function (id) {
      return byId[id] || null;
    },
    picture: picture,
    placeholderUrl: PLACEHOLDER,
  };
})();
