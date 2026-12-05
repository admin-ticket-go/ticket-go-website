/**
 * Temel bütünlük kontrolü (asset yolları, zorunlu dosyalar)
 */
"use strict";

const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
let errors = 0;

function fail(msg) {
  console.error("HATA:", msg);
  errors += 1;
}

function ok(msg) {
  console.log("OK:", msg);
}

const required = [
  "index.html",
  "gizlilik-politikasi.html",
  "hesap-silme.html",
  "favicon.ico",
  "robots.txt",
  "sitemap.xml",
  "package.json",
  "README.md",
  ".gitignore",
  "assets/css/style.css",
  "assets/js/app.js",
  "assets/js/site-content.js",
  "assets/images/logo.png",
  "assets/images/logo-mark.png",
  "assets/images/favicon.png",
];

required.push("assets/images/cta-bg.jpg", "assets/images/slides/CREDITS.md");
required.push(
  "assets/css/technology-details.css",
  "assets/js/technology-details.js",
  "assets/images/technology/dijital-biletleme.svg",
  "assets/images/technology/guvenli-odeme.svg",
  "assets/images/technology/bildirim-teknolojisi.svg",
  "assets/images/technology/qr-bilet.svg",
  "assets/images/technology/mobil-deneyim.svg",
  "assets/images/technology/api-entegrasyon.svg"
);

// Hero slider destinasyon kataloğu (site-content.js → window.TG_DESTINATIONS)
const vm = require("vm");
const catalogSandbox = { window: {} };
vm.runInNewContext(
  fs.readFileSync(path.join(root, "assets/js/site-content.js"), "utf8"),
  catalogSandbox
);
const destCfg = catalogSandbox.window.TG_DESTINATIONS || { slides: [] };
const destSlides = destCfg.slides || [];
for (const d of destSlides) {
  required.push("assets/images/slides/" + d.id + "-1920.jpg");
  required.push("assets/images/slides/" + d.id + "-960.jpg");
}

for (const rel of required) {
  const p = path.join(root, rel);
  if (fs.existsSync(p)) ok(rel);
  else fail("eksik → " + rel);
}

function collectLocalRefs(html) {
  const refs = [];
  const re = /(?:src|href)="([^"]+)"/g;
  let m;
  while ((m = re.exec(html))) {
    const ref = m[1];
    if (
      ref.startsWith("http") ||
      ref.startsWith("mailto:") ||
      ref.startsWith("tel:") ||
      ref.startsWith("#") ||
      ref.startsWith("/") ||
      ref.startsWith("data:")
    ) {
      continue;
    }
    // Önbellek sürümü (?v=...) dosya yolunun parçası değildir
    refs.push(ref.replace(/\?v=[\w.-]+$/, ""));
  }
  return refs;
}

const htmlFiles = ["index.html", "gizlilik-politikasi.html", "hesap-silme.html"];
for (const file of htmlFiles) {
  const html = fs.readFileSync(path.join(root, file), "utf8");
  for (const ref of collectLocalRefs(html)) {
    const p = path.join(root, ref);
    if (fs.existsSync(p)) ok(file + " ref " + ref);
    else fail(file + " kırık yol → " + ref);
  }
  if (/fetch\(|localStorage|sessionStorage|document\.cookie/i.test(html)) {
    fail(file + " içinde yasaklı istemci API kullanımı");
  } else {
    ok(file + " — fetch/storage/cookie yok");
  }
}

// --- Hero slider doğrulaması ---
{
  const indexSrc = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const creditsMd = fs.existsSync(path.join(root, "assets/images/slides/CREDITS.md"))
    ? fs.readFileSync(path.join(root, "assets/images/slides/CREDITS.md"), "utf8")
    : "";
  if (destSlides.length >= 3) ok("slider kataloğu — " + destSlides.length + " destinasyon");
  else fail("slider kataloğu en az 3 destinasyon içermeli");

  const ids = destSlides.map((d) => d.id);
  if (new Set(ids).size === ids.length) ok("slider destinasyonları tekil");
  else fail("slider destinasyonlarında tekrar var");

  const htmlIds = [...indexSrc.matchAll(/class="hero-slide[^"]*"\s+data-dest="([^"]+)"/g)].map(
    (m) => m[1]
  );
  if (JSON.stringify(htmlIds) === JSON.stringify(ids)) ok("index.html slaytları katalogla eşleşiyor");
  else fail("index.html slaytları katalogla eşleşmiyor → " + htmlIds.join(","));

  for (const d of destSlides) {
    const c = d.credit || {};
    if (!d.name || !d.alt || !(d.ports || []).length) fail("slider katalog alanı eksik → " + d.id);
    if (!/^(CC0|CC BY(-SA)? [0-9.]+|Public domain)$/.test(c.license || "")) {
      fail("slider lisansı uygun değil → " + d.id + " (" + c.license + ")");
    }
    if (!c.author || !/^https:\/\/commons\.wikimedia\.org\/wiki\/File:/.test(c.source || "")) {
      fail("slider kaynak/fotoğrafçı eksik → " + d.id);
    }
    if (!creditsMd.includes(c.source || "\u0000")) fail("CREDITS.md kaynak içermiyor → " + d.id);
  }
  ok("slider fotoğraf kaynak/lisans kayıtları");

  const slideDir = path.join(root, "assets/images/slides");
  const stale = fs.readdirSync(slideDir).filter((f) => /^slide-\d+\.jpg$/.test(f));
  if (stale.length) fail("eski slider görselleri duruyor → " + stale.join(", "));
  else ok("eski slider görselleri kaldırıldı");

  if (destCfg.intervalMs === 5000 && destCfg.fadeMs === 1000) ok("slider 5000 ms aralık / 1000 ms fade");
  else fail("slider aralık/fade değerleri hatalı");

  const api = destCfg.apiUrl || "";
  if (/^\/api\/v1\/mobile\/voyages\/search(\?|$)/.test(api)) {
    ok("slider API ucu → same-origin herkese açık sefer arama");
  } else {
    fail("slider API ucu same-origin /api/v1/mobile/voyages/search olmalı → " + api);
  }

  const cssSrc = fs.readFileSync(path.join(root, "assets/css/style.css"), "utf8");
  if (/object-fit:\s*cover/.test(cssSrc) && /prefers-reduced-motion/.test(cssSrc)) {
    ok("slider CSS: object-fit cover + reduced-motion");
  } else {
    fail("slider CSS object-fit/reduced-motion eksik");
  }
}


// --- Header slider: görsel üstünde kaynak/lisans yazısı olmamalı; atıflar footer'da ---
{
  const idx = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const css0 = fs.readFileSync(path.join(root, "assets/css/style.css"), "utf8");
  const appJs = fs.readFileSync(path.join(root, "assets/js/app.js"), "utf8");
  const hero = idx.slice(idx.indexOf('id="hero-track"'), idx.indexOf("</section>", idx.indexOf('id="hero-track"')));
  if (/hero-caption__credit|Fotoğraf:|Wikimedia|CC BY|commons\.wikimedia\.org|creativecommons\.org/.test(hero)) {
    fail("hero slider üzerinde kaynak/lisans/fotoğrafçı yazısı var");
  } else {
    ok("hero slider — görsel üstünde kaynak/lisans/fotoğrafçı yazısı yok");
  }
  if (/hero-caption__credit/.test(css0 + appJs)) fail("hero kaynak yazısı CSS/JS kalıntısı");
  else ok("hero kaynak yazısı CSS/JS kalıntısı yok");
  const foot = idx.slice(idx.indexOf('<footer class="site-footer"'));
  if (!/id="gorsel-kaynaklari"/.test(foot)) fail("footer'da Görsel Kaynakları bölümü yok");
  for (const d of destSlides) {
    const c = d.credit;
    if (!foot.includes(c.source.replace(/&/g, "&amp;")) || !foot.includes(">" + c.author + "</a>") || !foot.includes(c.licenseUrl)) {
      fail("footer atfı eksik → " + d.id);
    }
  }
  ok("footer — Görsel Kaynakları: " + destSlides.length + " atıf (yazar, lisans, kaynak)");
}

const privacy = fs.readFileSync(path.join(root, "gizlilik-politikasi.html"), "utf8");
const privacyNeedles = [
  "Ticket-Go Gizlilik Politikası",
  "TicketGo Teknoloji A.Ş.",
  "iyzico",
  "MRZ",
  "kvkk@ticket-go.net",
  "https://www.ticket-go.net/gizlilik-politikasi",
  'rel="canonical"',
];
for (const needle of privacyNeedles) {
  if (privacy.includes(needle)) ok("privacy içerik → " + needle);
  else fail("privacy eksik → " + needle);
}

const indexHtml = fs.readFileSync(path.join(root, "index.html"), "utf8");
if (indexHtml.includes('href="/gizlilik-politikasi"')) ok("footer/index gizlilik linki");
else fail("index.html gizlilik-politikasi linki yok");
if (indexHtml.includes('href="/hesap-silme"')) ok("footer/index hesap silme linki");
else fail("index.html hesap-silme linki yok");
if (indexHtml.includes('id="gizlilik"')) ok("#gizlilik paneli korunuyor");
else fail("#gizlilik paneli eksik");

// --- Eski "salt tanıtım sitesi" hukuki ifadeleri geri gelmemeli (üyelik ve bilet satış altyapısıyla çelişir) ---
{
  const staleLegal = [
    /Bu tanıtım sitesi üyelik, ödeme veya form yoluyla kişisel veri toplamaz/,
    /Bu tanıtım sitesi üzerinden toplanan üyelik veya form verisi olmadığından/,
    /Bu kurumsal tanıtım sitesi üzerinden üyelik kaydı, bilet satışı veya ödeme formu\s+sunulmaz/,
    /Bu site kapsamında doğrudan toplanan kimlik, iletişim veya ödeme verisi yoktur/,
    /Bu web sitesi yalnızca tanıtım, sefer ve fiyat bilgilendirmesi amacıyla hizmet vermektedir/,
    /web sitesi üzerinden satın alma veya rezervasyon yapılmaz/,
  ];
  const pages = ["index.html", "gizlilik-politikasi.html", "hesap-silme.html", "assets/js/ferry-schedules.js"];
  let stale = 0;
  for (const rel of pages) {
    const src = fs.readFileSync(path.join(root, rel), "utf8");
    for (const re of staleLegal) if (re.test(src)) { stale++; fail(rel + " eski/geçersiz hukuki ifade içeriyor → " + re); }
  }
  if (!stale) ok("eski tanıtım sitesi hukuki ifadeleri yok (üyelik + bilet satış altyapısıyla uyumlu)");
}

// --- Önbellek koruması: değişen CSS/JS dosyaları sürüm parametresiyle yüklenmeli, sayfalar arasında tutarlı olmalı ---
{
  const versioned = ["assets/css/style.css", "assets/js/app.js", "assets/js/ferry-schedules.js", "assets/js/web-auth.js", "assets/js/web-google-auth.js", "assets/js/web-tickets.js"];
  const pageList = ["index.html", "gizlilik-politikasi.html", "hesap-silme.html", "payment-result.html", "payment/result/index.html"];
  const tokens = new Set();
  for (const page of pageList) {
    const src = fs.readFileSync(path.join(root, page), "utf8");
    for (const asset of versioned) {
      const re = new RegExp('(?:src|href)="/?' + asset.replace(/[./]/g, "\\$&") + '(\\?v=([\\w.-]+))?"', "g");
      let m;
      while ((m = re.exec(src))) {
        if (!m[2]) fail(page + " → " + asset + " sürüm parametresi (?v=) olmadan yükleniyor");
        else tokens.add(m[2]);
      }
    }
  }
  if (tokens.size === 1) ok("önbellek koruması — değişen CSS/JS dosyaları tek sürüm parametresiyle yükleniyor (" + [...tokens][0] + ")");
  else fail("önbellek sürüm parametreleri tutarsız veya yok → " + [...tokens].join(", "));
}

const deletion = fs.readFileSync(path.join(root, "hesap-silme.html"), "utf8");
const deletionNeedles = [
  "Ticket-Go Hesap Silme Talebi",
  "Hesap Silme Talebi Oluştur",
  "destek@ticket-go.net",
  "mailto:destek@ticket-go.net?subject=Ticket-Go%20Hesap%20Silme%20Talebi",
  'href="/gizlilik-politikasi"',
  "https://www.ticket-go.net/hesap-silme",
  'rel="canonical"',
];
for (const needle of deletionNeedles) {
  if (deletion.includes(needle)) ok("hesap-silme içerik → " + needle);
  else fail("hesap-silme eksik → " + needle);
}
if (/info@ticket-go\.net|kvkk@ticket-go\.net/i.test(deletion)) {
  fail("hesap-silme doğrulanmamış posta kutusu kullanıyor");
} else {
  ok("hesap-silme — yalnızca destek@ticket-go.net");
}
if (/<form\b|<input\b|<textarea\b/i.test(deletion)) {
  fail("hesap-silme form alanı içeriyor");
} else {
  ok("hesap-silme — giriş formu yok");
}
if (!/düğmeye tıklamak/i.test(deletion)) {
  fail("hesap-silme mailto uyarısı eksik");
} else {
  ok("hesap-silme — mailto gönderim sayılmaz");
}

const sitemap = fs.readFileSync(path.join(root, "sitemap.xml"), "utf8");
if (sitemap.includes("https://www.ticket-go.net/hesap-silme")) ok("sitemap hesap-silme");
else fail("sitemap hesap-silme yok");

const js = fs.readFileSync(path.join(root, "assets/js/app.js"), "utf8");
if (/localStorage|sessionStorage|document\.cookie|indexedDB/i.test(js)) {
  fail("app.js içinde yasaklı istemci depolama kullanımı");
} else {
  ok("app.js — storage/cookie yok");
}
// app.js ağ isteği yapmaz; tüm okuma istekleri ferry-schedules.js içindeki tek GET çağrısındadır
if (/\bfetch\(|XMLHttpRequest|sendBeacon|WebSocket|EventSource/.test(js)) {
  fail("app.js doğrudan ağ isteği içeriyor (yalnızca ferry-schedules.js yapabilir)");
} else {
  ok("app.js — doğrudan ağ isteği yok");
}

const FRONT_JS = [
  "assets/js/app.js",
  "assets/js/site-content.js",
  "assets/js/destination-images.js",
  "assets/js/ferry-schedules.js",
  "assets/js/technology-details.js",
  "assets/js/web-booking.js",
];
const frontSrc = {};
for (const rel of FRONT_JS) {
  if (!fs.existsSync(path.join(root, rel))) {
    fail("eksik → " + rel);
    frontSrc[rel] = "";
  } else {
    frontSrc[rel] = fs.readFileSync(path.join(root, rel), "utf8");
  }
}

// Gizli anahtar / yetkilendirme taraması (tüm frontend JS)
for (const rel of FRONT_JS) {
  const re = rel === "assets/js/web-booking.js"
    ? /api[_-]?key|secret|bearer|authorization|x-api|token|password|kart no|card ?number|cvv|\bmrz\b|\bocr\b/i
    : /api[_-]?key|secret|bearer|authorization|x-api|token|password|passport|pasaport|tckn|kart no|card ?number|cvv/i;
  if (re.test(frontSrc[rel])) {
    fail(rel + " içinde gizli anahtar/yetkilendirme/kart/MRZ ifadesi var");
  } else {
    ok(rel + " — gizli anahtar/yetkilendirme/kart/MRZ alanı yok");
  }
}

// Güvensiz DOM kullanımı
for (const rel of ["assets/js/ferry-schedules.js", "assets/js/destination-images.js", "assets/js/web-booking.js"]) {
  const noComments = frontSrc[rel].replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  if (/innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function\(/.test(noComments)) {
    fail(rel + " güvensiz DOM/eval kullanıyor");
  } else {
    ok(rel + " — innerHTML/eval yok");
  }
  if (/localStorage|sessionStorage|document\.cookie|indexedDB/.test(frontSrc[rel])) {
    fail(rel + " istemci depolama kullanıyor");
  } else {
    ok(rel + " — storage/cookie yok");
  }
}

// Seferler: salt okunur ağ kullanımı (tek GET, çerezsiz, doğrulanmış genel uç)
{
  const fs_ = frontSrc["assets/js/ferry-schedules.js"];
  const calls = fs_.match(/\bfetch\(/g) || [];
  if (
    calls.length === 1 &&
    /fetch\(url,\s*\{[^}]*method:\s*"GET"/.test(fs_) &&
    /credentials:\s*"omit"/.test(fs_)
  ) {
    ok("ferry-schedules.js — tek salt okunur GET fetch (credentials: omit)");
  } else {
    fail("ferry-schedules.js fetch kullanımı tek GET isteği değil");
  }
  if (/method:\s*"(POST|PUT|PATCH|DELETE)"/i.test(fs_) || /XMLHttpRequest|sendBeacon|WebSocket|FormData\(/.test(fs_ + frontSrc["assets/js/web-booking.js"])) {
    fail("ferry-schedules.js yazma yöntemi veya güvensiz transport içeriyor");
  } else {
    ok("ferry-schedules.js salt okunur GET & web-booking.js güvenli transport");
  }
  if (/method:\s*"(PUT|PATCH|DELETE)"/i.test(frontSrc["assets/js/web-booking.js"]) || /\bfetch\(/.test(frontSrc["assets/js/web-booking.js"])) {
    fail("web-booking.js doğrudan fetch veya PUT/PATCH/DELETE kullanıyor (TG_WebSession.call kullanmalı)");
  } else {
    ok("web-booking.js — doğrudan fetch yok, yalnızca TG_WebSession.call ile Web Quote");
  }
  if (/\/(checkout|payment|pay|cart|basket|reservation|reserve|order|ticket-sale|iyzico|pnr)\b/i.test(fs_ + frontSrc["assets/js/site-content.js"])) {
    fail("vitrin JS ödeme/rezervasyon ucu içeriyor");
  } else {
    ok("vitrin JS — ödeme/rezervasyon ucu yok");
  }
  if (/\/api\/v1\/mobile\/(tickets\/(quote|purchase|checkout)|payments|checkout)/i.test(frontSrc["assets/js/web-booking.js"])) {
    fail("web-booking.js mobil ödeme/quote/checkout ucunu çağırıyor");
  } else if (/\/api\/v1\/web\/tickets\/quote/.test(frontSrc["assets/js/web-booking.js"]) && /\/api\/v1\/web\/tickets\/checkout/.test(frontSrc["assets/js/web-booking.js"])) {
    ok("web-booking.js — yalnızca /api/v1/web/tickets/(quote|checkout) uçları kullanılıyor");
  } else {
    fail("web-booking.js içinde /api/v1/web/tickets/quote veya checkout ucu bulunamadı");
  }
  if (/\b(customerId|userId|salesChannel|sourceApplication|paymentDomain|agencyId|callbackUrl|redirectUrl)\s*:/.test(frontSrc["assets/js/web-booking.js"])) {
    fail("web-booking.js istemciden yasak sunucu/kanal alanı gönderiyor");
  } else {
    ok("web-booking.js — istemciden customerId/userId/salesChannel/paymentDomain/agencyId/callbackUrl/redirectUrl gönderilmiyor");
  }
  const urls = (fs_ + frontSrc["assets/js/app.js"] + frontSrc["assets/js/site-content.js"]).match(/https?:\/\/[^\s"')]+/g) || [];
  const badUrl = urls.filter(
    (u) => !/^https:\/\/api\.ticket-go\.net\/api\/v1\/mobile\/voyages\/search/.test(u) &&
      !/^https?:\/\/(www\.)?ticket-go\.net/.test(u) &&
      !/^https:\/\/commons\.wikimedia\.org\/wiki\/File:/.test(u) &&
      !/^https:\/\/creativecommons\.org\//.test(u) &&
      !/^http:\/\/www\.w3\.org\//.test(u)
  );
  if (badUrl.length) fail("beklenmeyen dış URL → " + badUrl.join(", "));
  else ok("frontend JS — yalnızca doğrulanmış genel sefer ucu ve kaynak bağlantıları");
}

// --- Seferler modülü HTML doğrulaması ---
{
  const must = [
    'id="seferler"',
    'data-panel="seferler"',
    "Feribot Seferlerini Keşfedin",
    "Güncel feribot seferlerini, destinasyonları ve yolcu fiyatlarını inceleyin.",
    "Sefer Ara",
    "Filtreleri Temizle",
    "Sefer ve fiyat bilgileri bilgilendirme amaçlıdır.",
    "Kullanım Koşulları (Yakında)",
    "Mesafeli Satış / Bilet Koşulları (Yakında)",
  ];
  for (const n of must) {
    if (indexHtml.includes(n)) ok("index.html → " + n);
    else fail("index.html eksik → " + n);
  }
  const nav = indexHtml.match(/<ul[^>]*class="nav-list"[^>]*>[\s\S]*?<\/ul>/);
  const navText = nav ? [...nav[0].matchAll(/<a[^>]*>([^<]+)<\/a>/g)].map((m) => m[1].trim()) : [];
  if (navText.slice(0, 2).join("|") === "Ana Sayfa|Seferler") ok("menü sırası → " + navText.join(", "));
  else fail("menüde Ana Sayfa'dan sonra Seferler yok → " + navText.join(", "));

  const panel = (indexHtml.match(/<article[^>]*id="seferler"[\s\S]*?<\/article>/) || [""])[0];
  const forbiddenPay = /(kart numarası|cvv|kart son kullanma|3ds doğrulama kodu)/i;
  const pFrom = panel + frontSrc["assets/js/ferry-schedules.js"] + frontSrc["assets/js/web-booking.js"];
  const negation = /toplanmaz|saklanmaz|yapılmaz|yapılamaz|bulunmaz|başlatılmaz|değildir|^\s*(\*|\/\/|\/\*)/i;
  const payLines = pFrom.split("\n").filter((l) => forbiddenPay.test(l) && !negation.test(l));
  if (payLines.length) fail("Seferler/Bilet Al doğrudan kart/CVV alanı içeriyor");
  else ok("Seferler & Bilet Al — doğrudan kart/CVV toplama yok (barındırılan güvenli ödeme)");
  if (/id="booking-view"/.test(panel) && /id="bk-search-form"/.test(panel) && /id="bk-summary"/.test(panel)) {
    ok("Seferler — Aşama 1 Sefer Seçimi ve Fiyatlandırma arayüzü mevcut");
  } else {
    fail("Seferler — Aşama 1 Sefer Seçimi ve Fiyatlandırma arayüzü eksik");
  }
  if (/name="(card|kart|cvv)/i.test(panel) || /type="(password|tel|email)"/i.test(panel)) {
    fail("Seferler kart/şifre/ödeme alanı içeriyor");
  } else {
    ok("Seferler — kart/şifre/ödeme alanı yok");
  }
  if (/id="bk-stepper"/.test(panel) && /id="bk-passengers-view"/.test(panel) && /id="bk-to-cart-btn"/.test(panel)) {
    ok("Seferler — Adım 2 Yolcu ve Belge Bilgileri ekranı ve 5 adımlı çubuk mevcut");
  } else {
    fail("Seferler — Adım 2 Yolcu ve Belge Bilgileri ekranı eksik");
  }
  if (/id="bk-cart-view"/.test(panel) && /id="bk-to-payment-btn"/.test(panel) && /id="bk-cart-cancel"/.test(panel)) {
    ok("Seferler — Adım 3 Sepet ve Rezervasyon ekranı mevcut");
  } else {
    fail("Seferler — Adım 3 Sepet ve Rezervasyon ekranı eksik");
  }
  if (/id="bk-payment-view"/.test(panel) && /id="bk-pay-open-hosted"/.test(panel) && /id="bk-pay-cancel-btn"/.test(panel)) {
    ok("Seferler — Adım 4 Ödeme ve Sonuç ekranı mevcut");
  } else {
    fail("Seferler — Adım 4 Ödeme ve Sonuç ekranı eksik");
  }
  const prHtmlPath = path.join(root, "payment-result.html");
  const prJsPath = path.join(root, "assets/js/web-payment-result.js");
  if (fs.existsSync(prHtmlPath) && fs.existsSync(prJsPath)) {
    const prHtml = fs.readFileSync(prHtmlPath, "utf8");
    const prJs = fs.readFileSync(prJsPath, "utf8");
    if (!/name="referrer"\s+content="no-referrer"/.test(prHtml) || !/no-store/.test(prHtml)) {
      fail("payment-result.html referrer veya no-store başlığı eksik");
    } else if (/innerHTML|localStorage|sessionStorage|indexedDB|\bconsole\./i.test(prJs)) {
      fail("web-payment-result.js güvensiz depolama/innerHTML/console içeriyor");
    } else {
      ok("payment-result.html & web-payment-result.js — güvenli no-referrer/no-store, depolama/innerHTML yok");
    }
  } else {
    fail("payment-result.html veya assets/js/web-payment-result.js eksik");
  }
  if (/<form\b[^>]*\b(action|method)=/i.test(panel)) fail("Seferler formu sunucuya gönderim yapıyor");
  else ok("Seferler formu yalnızca istemci tarafı filtre");

  // Hedef: yeni görseller
  for (const d of destSlides) {
    for (const ext of ["jpg", "webp"]) {
      for (const f of ["slides/" + d.id + "-1920." + ext, "slides/" + d.id + "-960." + ext, "destinations/" + d.id + "-640." + ext]) {
        if (!fs.existsSync(path.join(root, "assets/images", f))) fail("eksik görsel → " + f);
      }
    }
  }
  ok("destinasyon görselleri (slider + kart, WebP + JPEG)");
  if (!fs.existsSync(path.join(root, "assets/images/destinations/placeholder.svg"))) fail("placeholder.svg eksik");

  // CSS url() başvuruları mevcut dosyalara gitmeli
  const css = fs.readFileSync(path.join(root, "assets/css/style.css"), "utf8");
  for (const m of css.matchAll(/url\("?(\.\.\/[^")]+)"?\)/g)) {
    const f = path.join(root, "assets/css", m[1]);
    if (!fs.existsSync(f)) fail("CSS kırık görsel yolu → " + m[1]);
  }
  ok("CSS url() yolları");
  for (const sel of [".sched-card", ".sched-grid", ".info-shell--wide", ".sched-tab", ".sk "]) {
    if (!css.includes(sel)) fail("CSS seçici eksik → " + sel);
  }
  ok("Seferler CSS seçicileri");
}

// --- Teknoloji altyapımız: tıklanabilir kartlar + tanıtım penceresi ---
{
  const src = frontSrc["assets/js/technology-details.js"];
  const sandbox = { window: {}, document: { getElementById: () => null, addEventListener() {} } };
  try {
    vm.runInNewContext(src, sandbox);
  } catch (e) {
    fail("technology-details.js çalıştırılamadı → " + e.message);
  }
  const details = sandbox.window.TG_TECH_DETAILS || {};
  const techCfg = (catalogSandbox.window.TG_HOME || {}).tech || [];
  const expected = {
    ticketing: ["Biletleme altyapısı", "Dijital Biletleme Altyapısı", "dijital-biletleme.svg"],
    payment: ["Güvenli ödeme katmanı", "Güvenli Dijital Ödeme Altyapısı", "guvenli-odeme.svg"],
    notification: ["Bildirim motoru", "Akıllı Bildirim Teknolojisi", "bildirim-teknolojisi.svg"],
    qr: ["QR bilet", "Dijital QR Bilet Teknolojisi", "qr-bilet.svg"],
    mobile: ["Mobil uyumluluk", "Her Ekranda Dijital Deneyim", "mobil-deneyim.svg"],
    api: ["API orkestrasyonu", "Merkezi API ve Entegrasyon Altyapısı", "api-entegrasyon.svg"],
  };
  const images = new Set();
  for (const [id, [cardTitle, modalTitle, file]] of Object.entries(expected)) {
    const card = techCfg.find((t) => t.id === id);
    const d = details[id];
    if (!card || card.title !== cardTitle) fail("teknoloji kartı eksik/yanlış → " + id);
    else if (!d || d.title !== modalTitle || !d.text || !d.alt || !(d.image || "").endsWith(file)) fail("teknoloji penceresi içeriği eksik → " + id);
    else if (!fs.existsSync(path.join(root, d.image))) fail("teknoloji görseli yok → " + d.image);
    else {
      images.add(d.image);
      ok("teknoloji penceresi → " + id + " (" + modalTitle + ")");
    }
  }
  if (images.size !== 6) fail("her teknoloji kartı kendine özgü görsel kullanmalı");
  if (!/id="teknoloji-detay"[^>]*data-modal="tech"/.test(indexHtml)) fail("index.html teknoloji paneli (#teknoloji-detay) yok");
  else ok("index.html → mevcut bilgi penceresi içinde #teknoloji-detay paneli");
  const dialogs = indexHtml.match(/id="(?:info-card|reg-dialog|login-dialog|phone-dialog|reset-dialog|profile-dialog|settings-dialog)"[\s\S]{0,120}role="dialog"/g) || [];
  if ((indexHtml.match(/role="dialog"/g) || []).length !== 7 || dialogs.length !== 7) {
    fail("modal sayısı bilgi penceresi + üyelik + giriş + telefon doğrulama + şifre yenileme + Profilim + Hesap Ayarları ekranı olmalı");
  } else ok("modallar: bilgi penceresi, üyelik, giriş, telefon doğrulama, şifre yenileme, Profilim ve Hesap Ayarları (7/7)");
  if (!/technology-details\.css/.test(indexHtml) || !/technology-details\.js/.test(indexHtml)) fail("index.html teknoloji CSS/JS bağlantısı eksik");
  const css2 = fs.readFileSync(path.join(root, "assets/css/technology-details.css"), "utf8");
  if (/navy|lacivert|#(0b1d3a|0f172a|1e3a8a|172554|1e293b|001f3f)/i.test(css2)) fail("technology-details.css koyu mavi/lacivert içeriyor");
  else ok("technology-details.css — lacivert/koyu mavi yok");
  for (const f of Object.values(expected).map((x) => x[2])) {
    const svg = fs.readFileSync(path.join(root, "assets/images/technology", f), "utf8");
    if (/<image\b|href="https?:|xlink:href="https?:|<script|data:image/i.test(svg)) fail("SVG harici/gömülü varlık içeriyor → " + f);
    if (/#(1e3a8a|1e40af|172554|0f172a|1e293b|0b1d3a|001f3f)/i.test(svg)) fail("SVG lacivert ton içeriyor → " + f);
  }
  ok("teknoloji SVG'leri — özgün, harici varlık ve lacivert yok");
  const foot2 = indexHtml.slice(indexHtml.indexOf('<footer class="site-footer"'));
  if (!/Teknoloji tanıtım görselleri/.test(foot2)) fail("Görsel Kaynakları bölümünde teknoloji görseli lisans bilgisi yok");
  else ok("Görsel Kaynakları — teknoloji görseli lisans bilgisi");
  if (!/data-tech=/.test(frontSrc["assets/js/app.js"])) fail("app.js teknoloji kartı düğmesi üretmiyor");
  if (!/data-panel="teknoloji-detay"/.test(frontSrc["assets/js/app.js"])) fail("kartlar mevcut panel sistemine bağlı değil");
  else ok("teknoloji kartları → mevcut bilgi penceresi sistemi");
}

// --- Güvenli dijital seyahat: 6 güvenlik kartı + 2 kurumsal kart, teknoloji bölümünün hemen sonrasında ---
{
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const css = fs.readFileSync(path.join(root, "assets/css/style.css"), "utf8");
  const start = html.indexOf('id="guvenli-seyahat"');
  const sec = start >= 0 ? html.slice(start, html.indexOf("</section>", start)) : "";
  if (!sec) fail("index.html #guvenli-seyahat bölümü yok");
  else {
    const iTech = html.indexOf('id="teknoloji"');
    const techEnd = html.indexOf("</section>", iTech) + "</section>".length;
    if (!/^\s*<section class="section section-secure" id="guvenli-seyahat"/.test(html.slice(techEnd))) fail("güvenli seyahat bölümü Teknoloji Altyapımız bölümünün hemen sonrasında değil");
    if (!/<div class="tech-grid" id="tech-grid"><\/div>/.test(html.slice(iTech, techEnd)) || !/Teknoloji altyapımız/.test(html.slice(iTech, techEnd))) fail("Teknoloji Altyapımız bölümü değişmiş");
    const need = [
      "GÜVENLİ DİJİTAL SEYAHAT", "Güvenli Bilet, Güvenli Yolculuk", "Deniz yolculuğunuz Ticket-Go ile başlasın.",
      "Güvenli Ödeme", "3D Secure destekli ödeme altyapısı.",
      "Veri Güvenliği", "Kişisel bilgilerinizin korunmasına öncelik veriyoruz.",
      "Yetkili Acente", "TÜRSAB A Grubu 7057 belgeli seyahat acentesi.",
      "Dijital Bilet", "Biletlerinize kolayca ve dijital olarak ulaşın.",
      "Şeffaf Fiyatlandırma", "Ödeyeceğiniz tutarı satın almadan önce görün.",
      "Müşteri Desteği", "Bilet ve seyahat işlemlerinizde destek alın.",
      "TicketGo Teknoloji A.Ş.", "Teknoloji ve Dijital Platform Sağlayıcısı",
      "Turbudur Turizm Seyehat Ticaret Limited Şirketi", "Yetkili Seyahat Acentesi ve Bilet Satış Hizmetleri",
      "Belge No: 7057",
      "Siz rotanızı belirleyin, yolculuğunuz Ticket-Go ile başlasın.",
      "yalnızca gerekli hukuki belgeler onaylanıp yayımlandığında ve ödeme altyapısı etkinleştirildiğinde başlatılabilir",
    ];
    for (const n of need) if (!sec.includes(n)) fail("güvenli seyahat bölümü eksik → " + n);
    if ((sec.match(/class="sec-card"/g) || []).length !== 6) fail("güvenlik kartı sayısı 6 olmalı");
    if ((sec.match(/class="sec-corp__card"/g) || []).length !== 2) fail("kurumsal kart sayısı 2 olmalı");
    if (/%\s?100|yüzde\s?100|garanti|kesin(?:likle)? güven/i.test(sec)) fail("güvenli seyahat bölümünde mutlak güvenlik/garanti ifadesi var");
    if (/<img\b|<form\b|<input\b|<button\b|<script\b|iyzico|visa|mastercard|ssl|pci/i.test(sec)) fail("güvenli seyahat bölümünde doğrulanmamış logo/sertifika veya form/düğme var");
    if (/[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/u.test(sec)) fail("güvenli seyahat bölümünde emoji var");
    const secCss = css.slice(css.indexOf(".section-secure {"), css.indexOf("/* Kurumsal yapımız"));
    if (!secCss || /navy|lacivert|#(1e3a8a|1e40af|172554|0f172a|1e293b|0b1d3a|001f3f)/i.test(secCss)) fail("güvenli seyahat CSS'i yok veya lacivert içeriyor");
    if (secCss.split("\n").some((l) => /\{/.test(l) && !/^\s*(@media|@keyframes|\})/.test(l) && !/\.section-secure/.test(l) && !/^\s+\.section-secure/.test(l))) fail("güvenli seyahat CSS'i yalnızca .section-secure kapsamında olmalı");
    ok("güvenli dijital seyahat — 6 güvenlik kartı, 2 kurumsal kart, slogan, kapsamlı CSS");
  }
}

// --- Kurumsal yapımız: iki şirket kartı, görev ayrımı, bilgilendirme ---
{
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const css = fs.readFileSync(path.join(root, "assets/css/style.css"), "utf8");
  const start = html.indexOf('id="kurumsal"');
  const sec = start >= 0 ? html.slice(start, html.indexOf("</section>", start)) : "";
  if (!sec) fail("index.html #kurumsal bölümü yok");
  else {
    const need = [
      "KURUMSAL YAPIMIZ", "Teknolojiden Denizlere",
      "TicketGo Teknoloji A.Ş.", "Turbudur Turizm Seyehat Ticaret Limited Şirketi",
      "TEKNOLOJİ VE YAZILIM", "TURİZM VE SEYAHAT",
      "Feribot bileti satış hizmetleri.", "Bilet bedellerinin tahsilatı.", "Faturalandırma işlemleri.",
      "Platform ve Hizmet Sağlayıcı Bilgilendirmesi",
      "yalnızca gerekli hukuki belgeler onaylanıp yayımlandığında ve ödeme altyapısı etkinleştirildiğinde başlatılabilir; bunun dışında gerçekleştirilmemektedir.",
      "TÜRSAB A Grubu • 7057", "Acente Belgesini Sorgula",
    ];
    for (const n of need) if (!sec.includes(n)) fail("kurumsal bölüm eksik → " + n);
    const verify = sec.match(/<a class="corp-verify"[^>]*>/);
    if (!verify) fail("TÜRSAB doğrulama bağlantısı (corp-verify) yok");
    else if (!/href="https:\/\/www\.tursab\.org\.tr\/tr\/ddsv"/.test(verify[0]) || !/target="_blank"/.test(verify[0]) || !/rel="noopener noreferrer"/.test(verify[0])) fail("TÜRSAB bağlantısı resmî adres/target/rel değerlerini içermiyor");
    if (/<iframe\b/i.test(sec)) fail("kurumsal bölümde iframe var");
    if (/Ticket-Go Teknoloji|Ticket Go Teknoloji|TicketGo Teknoloji A\.Ş\.\s*Limited|Turbudur[^<]{0,40}A\.Ş\./.test(sec)) fail("kurumsal bölümde hatalı şirket unvanı");
    if (/İş ortakları ve feribot ağı|id="ag"|partner-grid/.test(html)) fail("kaldırılan iş ortakları bölümü geri gelmiş");
    if (/<form\b|<input\b|<button\b|type="submit"|iyzico|checkout|sepet/i.test(sec)) fail("kurumsal bölümde satın alma/ödeme/form öğesi var");
    for (const f of ["ticketgo-teknoloji.svg", "turbudur-turizm-800.webp", "turbudur-turizm-1600.webp", "turbudur-turizm-800.jpg", "turbudur-turizm-1600.jpg"]) {
      if (!fs.existsSync(path.join(root, "assets/images/corporate", f))) fail("kurumsal görsel yok → " + f);
    }
    const svgC = fs.readFileSync(path.join(root, "assets/images/corporate/ticketgo-teknoloji.svg"), "utf8");
    if (/<image\b|href="https?:|<script|data:image/i.test(svgC)) fail("kurumsal SVG harici/gömülü varlık içeriyor");
    if (/#(1e3a8a|1e40af|172554|0f172a|1e293b|0b1d3a|001f3f)/i.test(svgC)) fail("kurumsal SVG lacivert ton içeriyor");
    const corpCss = css.slice(css.indexOf(".section-corporate"), css.indexOf(".review-grid {"));
    if (/navy|lacivert|#(1e3a8a|1e40af|172554|0f172a|1e293b|0b1d3a|001f3f)/i.test(corpCss)) fail("kurumsal CSS lacivert içeriyor");
    if (/(Fotoğraf:|Wikimedia|CC BY|dronepicr)/.test(sec)) fail("kurumsal bölümde görsel üstünde kaynak/lisans yazısı var");
    const foot3 = html.slice(html.indexOf('<footer class="site-footer"'));
    if (!/dronepicr/.test(foot3) || !/creativecommons\.org\/licenses\/by\/2\.0/.test(foot3)) fail("Görsel Kaynakları'nda kurumsal fotoğraf atfı yok");
    if (!/<summary class="footer-credits__toggle">Kaynaklar<\/summary>/.test(foot3)) fail("Kaynaklar açma/kapatma düğmesi bozulmuş");
    ok("kurumsal yapımız — şirket unvanları, görev ayrımı, bilgilendirme, görsel ve atıf");
  }
}

// --- dist doğrulaması (build sonrası): hukuki taslak / iç dokümanlar dışarıda kalmalı ---
{
  const dist = path.join(root, "dist");
  if (fs.existsSync(dist)) {
    const banned = [/^docs(\/|$)/, /^README\.md$/i, /^DEVAM\.md$/i, /^AGENTS\.md$/i, /^\.env/, /^\.git/, /\.md$/i, /taslak/i, /draft/i, /\.map$/, /\.DS_Store$/];
    const walk = (d, rel) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const r = rel ? rel + "/" + e.name : e.name;
        if (e.isDirectory()) walk(path.join(d, e.name), r);
        else {
          if (banned.some((re) => re.test(r)) && r !== "assets/images/slides/CREDITS.md") fail("dist içinde olmaması gereken dosya → " + r);
          if (r.endsWith(".js") || r.endsWith(".html")) {
            const content = fs.readFileSync(path.join(d, e.name), "utf8");
            if (/https:\/\/api\.ticket-go\.net|localhost:\d+|\/__live\/|__mock-iyzico|\.test-token/.test(content)) {
              fail("dist dosyası sabit canlı/yerel/test adresi içeriyor → " + r);
            }
          }
        }
      }
    };
    walk(dist, "");
    for (const must of ["gizlilik-politikasi/index.html", "hesap-silme/index.html", "assets/js/ferry-schedules.js", "assets/js/destination-images.js"]) {
      if (!fs.existsSync(path.join(dist, must))) fail("dist eksik → " + must);
    }
    ok("dist — hukuki taslak/iç doküman yok, rota kopyaları ve yeni dosyalar var");
  } else {
    ok("dist henüz yok (build sonrası tekrar çalıştırın)");
  }
}

// --- Web üyelik: aynı origin CSRF, çerez oturumu, token deposu yok ---
{
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const jsPath = path.join(root, "assets/js/web-register.js");
  const css = fs.readFileSync(path.join(root, "assets/css/style.css"), "utf8");
  if (!html.includes('id="reg-open"') || !html.includes(">Üye Ol<")) fail("header Üye Ol butonu yok");
  else ok("header Üye Ol butonu");
  const nav = html.match(/<ul[^>]*class="nav-list"[^>]*>[\s\S]*?<\/ul>/);
  if (nav && /Üye Ol/.test(nav[0])) fail("Üye Ol mevcut menü listesinin içine eklenmiş");
  else ok("Üye Ol menü sırasını değiştirmiyor");
  if (!fs.existsSync(jsPath) || !html.includes('src="assets/js/web-register.js"')) fail("web-register.js bağlı değil");
  const reg = fs.existsSync(jsPath) ? fs.readFileSync(jsPath, "utf8") : "";
  if (/localStorage|sessionStorage|document\.cookie|indexedDB|innerHTML/.test(reg)) fail("web-register.js depolama veya innerHTML kullanıyor");
  else ok("web-register.js — depolama/innerHTML yok");
  if (/accessToken|refreshToken/.test(reg)) fail("web-register.js access/refresh token tutuyor");
  else ok("web-register.js — access/refresh token yok");
  if (!/credentials:\s*"same-origin"/.test(reg) || !/X-CSRF-Token/.test(reg)) fail("web-register.js aynı origin CSRF başlığı kullanmıyor");
  else ok("web-register.js — same-origin + X-CSRF-Token");
  const urls = reg.match(/["'`](\/[^"'`]+)["'`]/g) || [];
  const allowed = new Set([
    "/api/v1/web/auth/csrf",
    "/api/v1/web/auth/legal/documents?locale=tr",
    "/api/v1/web/auth/register/start",
    "/api/v1/web/auth/register/verify-otp",
    "/api/v1/web/auth/register/complete",
    "/api/v1/web/auth/session",
  ]);
  const unexpected = urls
    .map((u) => u.slice(1, -1))
    .filter((u) => u.startsWith("/api/") && !allowed.has(u));
  if (unexpected.length) fail("web-register.js beklenmeyen API → " + unexpected.join(", "));
  else ok("web-register.js — yalnızca üyelik uçları");
  if (/https?:\/\//.test(reg)) fail("web-register.js harici adres içeriyor");
  else ok("web-register.js — harici adres yok");
  const regCss = css.slice(css.indexOf("/* Üye Ol */"));
  if (!regCss || /navy|lacivert|#(0b1d3a|0f172a|1e3a8a|1e40af|172554|1e293b|001f3f)/i.test(regCss)) {
    fail("Üye Ol CSS yok veya lacivert içeriyor");
  } else ok("Üye Ol CSS — lacivert yok");
  if (!html.includes('id="reg-form"') || /<form class="reg-form"[^>]*(action|method)=/i.test(html)) {
    fail("üyelik formu eksik veya tarayıcıdan doğrudan gönderiliyor");
  } else ok("üyelik formu istemci tarafında");
}

// --- Web giriş ve oturum: aynı origin CSRF, yalnızca HttpOnly çerez ---
{
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const jsPath = path.join(root, "assets/js/web-auth.js");
  const css = fs.readFileSync(path.join(root, "assets/css/style.css"), "utf8");
  const actions = html.match(/<div class="header-actions">[\s\S]*?id="reg-open"/);
  if (!actions || !/id="login-open"[\s\S]*>Giriş Yap</.test(actions[0])) fail("header Giriş Yap butonu Üye Ol'un solunda değil");
  else ok("header Giriş Yap butonu Üye Ol'un solunda");
  if (!/id="account"[^>]*hidden/.test(html) || !/id="logout-btn"[\s\S]{0,400}Çıkış Yap/.test(html)) fail("Hesabım menüsü veya Çıkış Yap eksik");
  else ok("Hesabım menüsü varsayılan gizli, Çıkış Yap mevcut");
  const menu = html.match(/<div class="account-menu"[\s\S]*?<\/div>/);
  if (!menu || /Sepetim|href=/.test(menu[0])) fail("Hesabım menüsünde izin verilmeyen öğe var");
  else ok("Hesabım menüsünde Sepetim veya bağlantı yok");
  const menuButtons = menu ? (menu[0].match(/<button[^>]*id="([^"]+)"/g) || []).map((b) => b.match(/id="([^"]+)"/)[1]) : [];
  if (
    menuButtons.join(",") !== "account-tickets,account-profile,account-settings,account-phone-verify,logout-btn" ||
    !/id="account-phone-verify"[^>]*hidden/.test(html) ||
    !/id="account-tickets"[\s\S]{0,400}<svg[\s\S]{0,900}Biletlerim/.test(html) ||
    !/id="account-profile"[\s\S]{0,400}<svg[\s\S]{0,900}Profilim/.test(html) ||
    !/id="account-settings"[\s\S]{0,600}<svg[\s\S]{0,1200}Hesap Ayarları/.test(html)
  ) {
    fail("Hesabım menüsü sıralaması Biletlerim, Profilim, Hesap Ayarları, (gizli) Telefonumu Doğrula, Çıkış Yap olmalı");
  } else ok("Hesabım menüsü: Biletlerim (ikonlu) + Profilim (ikonlu) + Hesap Ayarları (ikonlu) + Telefonumu Doğrula (gizli) + Çıkış Yap");
  if ((html.match(/Şifremi Unuttum/g) || []).length !== 1 || !/id="login-password"[\s\S]{0,900}class="login-forgot"[\s\S]{0,200}id="login-forgot"[^>]*>Şifremi Unuttum</.test(html)) {
    fail("Şifremi Unuttum bağlantısı giriş ekranında şifre alanının altında tek kez bulunmalı");
  } else ok("Şifremi Unuttum bağlantısı şifre alanının altında");
  if (!fs.existsSync(jsPath) || !/src="assets\/js\/web-auth\.js(\?v=[\w.-]+)?"/.test(html)) fail("web-auth.js bağlı değil");
  const auth = fs.existsSync(jsPath) ? fs.readFileSync(jsPath, "utf8") : "";
  if (/localStorage|sessionStorage|document\.cookie|indexedDB|innerHTML|console\./.test(auth)) fail("web-auth.js depolama/innerHTML/console kullanıyor");
  else ok("web-auth.js — depolama/innerHTML/console yok");
  if (/accessToken|refreshToken/.test(auth)) fail("web-auth.js access/refresh token tutuyor");
  else ok("web-auth.js — access/refresh token yok");
  if (!/credentials:\s*"same-origin"/.test(auth) || !/X-CSRF-Token/.test(auth)) fail("web-auth.js aynı origin CSRF başlığı kullanmıyor");
  else ok("web-auth.js — same-origin + X-CSRF-Token");
  const urls = (auth.match(/["'`](\/[^"'`]+)["'`]/g) || []).map((u) => u.slice(1, -1)).filter((u) => u.startsWith("/api/"));
  const allowed = new Set([
    "/api/v1/web/auth/csrf",
    "/api/v1/web/auth/login",
    "/api/v1/web/auth/otp/send",
    "/api/v1/web/auth/otp/verify",
    "/api/v1/web/auth/session",
    "/api/v1/web/auth/refresh",
    "/api/v1/web/auth/logout",
    "/api/v1/web/profile/phone/change-start",
    "/api/v1/web/profile/phone/change-confirm",
  ]);
  const unexpected = urls.filter((u) => !allowed.has(u));
  if (unexpected.length) fail("web-auth.js beklenmeyen API → " + unexpected.join(", "));
  else ok("web-auth.js — yalnızca giriş/oturum/telefon doğrulama uçları");
  if (!/id="login-mode-sms"[\s\S]{0,600}SMS ile Giriş Yap/.test(html) || !/id="login-sms-to-register"/.test(html)) {
    fail("SMS ile Giriş Yap seçeneği veya Üye Ol yönlendirmesi eksik");
  } else ok("SMS ile Giriş Yap seçeneği ve Üye Ol yönlendirmesi");
  if (!/SESSION_REVOKED:\s*true/.test(auth) || !/function isEnded/.test(auth)) fail("web-auth.js SESSION_REVOKED yanıtını kesin sonlanma olarak ele almıyor");
  else ok("web-auth.js — SESSION_REVOKED refresh denenmeden oturumu kapatır");
  if (/newPhone|currentPassword/.test(auth)) fail("web-auth.js telefon değiştirme akışı içeriyor (bu aşamada yalnızca bekleyen telefon doğrulanır)");
  else ok("web-auth.js — yalnızca bekleyen telefon doğrulanır, değişiklik akışı yok");
  if (/https?:\/\//.test(auth)) fail("web-auth.js harici adres içeriyor");
  else ok("web-auth.js — harici adres yok");
  if (!/<form class="login-form" id="login-form"/.test(html) || /<form class="login-form"[^>]*(action|method)=/i.test(html)) {
    fail("giriş formu eksik veya tarayıcıdan doğrudan gönderiliyor");
  } else ok("giriş formu istemci tarafında");
  const regJs = fs.readFileSync(path.join(root, "assets/js/web-register.js"), "utf8");
  if (/classList\.(add|remove|toggle)\("reg-open"/.test(auth + regJs) || /body\.reg-open/.test(css)) {
    fail("body kilit sınıfı Üye Ol butonunun .reg-open sınıfıyla çakışıyor");
  } else ok("modal kilidi ayrı sınıf (tg-modal-open) kullanıyor");
  const authCss = css.slice(css.indexOf("/* Giriş Yap ve Hesabım */"));
  if (css.indexOf("/* Giriş Yap ve Hesabım */") < 0 || /navy|lacivert|#(0b1d3a|0f172a|1e3a8a|1e40af|172554|1e293b|001f3f)/i.test(authCss)) {
    fail("Giriş Yap CSS yok veya lacivert içeriyor");
  } else ok("Giriş Yap CSS — lacivert yok");
  if (css.indexOf("/* SMS ile Giriş ve Telefon Doğrulama */") < 0) fail("SMS giriş / telefon doğrulama CSS bloğu yok");
  else ok("SMS giriş / telefon doğrulama CSS bloğu");
  if ((html.match(/role="dialog"/g) || []).length !== 7 || !/id="phone-dialog"[^>]*aria-modal="true"/.test(html)) {
    fail("dialog sayısı (7) veya telefon doğrulama penceresi erişilebilir değil");
  } else ok("telefon doğrulama ve hesap ayarları pencereleri erişilebilir dialog (7/7)");
  if (!/payload\.phone = flow\.pendingPhone/.test(regJs) || !/phoneVerificationRequired/.test(regJs)) {
    fail("e-posta üyeliğinde bekleyen telefon gönderilmiyor veya doğrulama durumu okunmuyor");
  } else ok("e-posta üyeliği bekleyen telefonu backend'e iletir, doğrulama durumunu sunucudan okur");
}

// --- Google giriş / üyelik / bağlama: GIS + same-origin, gizli değer deposu yok ---
{
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const css = fs.readFileSync(path.join(root, "assets/css/style.css"), "utf8");
  const jsPath = path.join(root, "assets/js/web-google-auth.js");
  if (!fs.existsSync(jsPath) || !/src="assets\/js\/web-google-auth\.js(\?v=[\w.-]+)?"/.test(html)) {
    fail("web-google-auth.js bağlı değil");
  } else ok("web-google-auth.js bağlı");
  if (!/name="tg-google-web-client-id"/.test(html) || /GOOGLE_CLIENT_SECRET|client_secret/i.test(html)) {
    fail("Google Web Client ID meta eksik veya client secret sızıntısı var");
  } else ok("Google Web Client ID meta mevcut, client secret yok");
  if (!/id="login-google"/.test(html) || !/aria-label="Google ile giriş yap"/.test(html)) {
    fail("Giriş Yap penceresinde Google buton alanı eksik");
  } else ok("Giriş Yap — Google ile giriş yap alanı");
  if (!/id="reg-google"/.test(html) || !/aria-label="Google ile devam et"/.test(html)) {
    fail("Üye Ol penceresinde Google buton alanı eksik");
  } else ok("Üye Ol — Google ile devam et alanı");
  if (!/id="login-google-legal"/.test(html) || !/id="login-google-terms"/.test(html) || !/id="login-google-kvkk"/.test(html)) {
    fail("Google üyelik hukuki onay paneli eksik");
  } else ok("Google üyelik hukuki onay paneli");
  if (/id="login-google-terms"[^>]*checked|id="login-google-kvkk"[^>]*checked|id="login-google-marketing"[^>]*checked/.test(html)) {
    fail("Google hukuki onay kutuları önceden işaretli");
  } else ok("Google hukuki onay kutuları varsayılan boş");
  if (!/id="settings-google-box"/.test(html) || !/id="sg-link-panel"/.test(html) || !/id="sg-reauth"/.test(html)) {
    fail("Hesap Ayarları Google bağlama alanı eksik");
  } else ok("Hesap Ayarları — Google bağlama alanı");
  if (!/id="sg-mode-password"/.test(html) || !/id="sg-mode-otp"/.test(html) || !/id="sg-otp-send"/.test(html)) {
    fail("Google bağlama yeniden doğrulama (şifre/OTP) eksik");
  } else ok("Google bağlama — şifre ve OTP yeniden doğrulama");
  const googleJs = fs.readFileSync(jsPath, "utf8");
  const googleCode = googleJs.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  if (/localStorage|sessionStorage|document\.cookie|indexedDB|console\./.test(googleJs)) {
    fail("web-google-auth.js depolama/console kullanıyor");
  } else ok("web-google-auth.js — depolama/console yok");
  if (/accessToken|refreshToken/.test(googleCode)) fail("web-google-auth.js access/refresh token tutuyor");
  else ok("web-google-auth.js — access/refresh token yok");
  if (!/credentials:\s*"same-origin"/.test(googleJs) || !/X-CSRF-Token/.test(googleJs)) {
    fail("web-google-auth.js aynı origin CSRF başlığı kullanmıyor");
  } else ok("web-google-auth.js — same-origin + X-CSRF-Token");
  if (!/accounts\.google\.com\/gsi\/client/.test(googleJs)) fail("web-google-auth.js resmi GIS SDK adresini kullanmıyor");
  else ok("web-google-auth.js — resmi GIS SDK");
  if (!/auto_select:\s*false/.test(googleJs) || /google\.accounts\.id\.prompt\s*\(/.test(googleJs)) {
    fail("web-google-auth.js otomatik One Tap / prompt başlatıyor");
  } else ok("web-google-auth.js — otomatik One Tap yok");
  if (!/WEB_GOOGLE_AUTH_DISABLED/.test(googleJs) || !/markDisabled/.test(googleJs)) {
    fail("web-google-auth.js özellik kapalı davranışını işlemiyor");
  } else ok("web-google-auth.js — özellik kapalıysa butonlar gizlenir");
  if (!/google\/status/.test(googleJs) || !/fetchGoogleStatus|ensureFeature/.test(googleJs) || !/data\.enabled === true/.test(googleJs)) {
    fail("web-google-auth.js Google status (data.enabled) entegrasyonu eksik");
  } else ok("web-google-auth.js — GET google/status + data.enabled");
  if (!/paintGoogleLinkedFromSession/.test(googleJs) || !/googleLinked/.test(googleJs) || !/Durum doğrulanamadı/.test(googleJs)) {
    fail("web-google-auth.js session user.googleLinked entegrasyonu eksik");
  } else ok("web-google-auth.js — user.googleLinked oturum entegrasyonu");
  if (!/api\.refresh/.test(googleJs) || !/refreshSettingsAvailability/.test(googleJs)) {
    fail("web-google-auth.js bağlama sonrası session yenilemesi eksik");
  } else ok("web-google-auth.js — bağlama sonrası session yenilemesi");
  if (!/clearLinkedState/.test(googleJs)) fail("web-google-auth.js oturum değişiminde bağlantı durumu temizliği eksik");
  else ok("web-google-auth.js — oturum bitince bağlantı durumu temizlenir");
  if (!/LEGAL_CONSENTS_REQUIRED/.test(googleJs) || !/registrationProof/.test(googleJs)) {
    fail("web-google-auth.js registrationProof / hukuki devam akışı eksik");
  } else ok("web-google-auth.js — registrationProof hukuki devam");
  if (!/ACCOUNT_LINK_REQUIRED/.test(googleJs) || !/link\/reauth/.test(googleJs) || !/reauthToken/.test(googleJs)) {
    fail("web-google-auth.js hesap bağlama / reauth akışı eksik");
  } else ok("web-google-auth.js — hesap bağlama + reauth");
  if (!/clearSecrets|clearNonce|clearProof|clearReauth/.test(googleJs)) {
    fail("web-google-auth.js geçici gizli değer temizliği eksik");
  } else ok("web-google-auth.js — geçici gizli değer temizliği");
  const googleUrls = (googleCode.match(/["'`](\/[^"'`]+)["'`]/g) || [])
    .map((u) => u.slice(1, -1))
    .filter((u) => u.startsWith("/api/"));
  const googleAllowed = new Set([
    "/api/v1/web/auth/csrf",
    "/api/v1/web/auth/legal/documents?locale=tr",
    "/api/v1/web/auth/google/status",
    "/api/v1/web/auth/google/challenge",
    "/api/v1/web/auth/google",
    "/api/v1/web/auth/google/link/reauth",
    "/api/v1/web/auth/google/link",
    "/api/v1/web/auth/otp/send",
  ]);
  const googleUnexpected = googleUrls.filter((u) => !googleAllowed.has(u));
  if (googleUnexpected.length) fail("web-google-auth.js beklenmeyen API → " + googleUnexpected.join(", "));
  else ok("web-google-auth.js — yalnızca Google/auth uçları");
  if (!googleUrls.includes("/api/v1/web/auth/google/status") || !googleUrls.includes("/api/v1/web/auth/google/challenge")) {
    fail("web-google-auth.js status veya challenge uçları eksik");
  } else ok("web-google-auth.js — status keşif + challenge işlem ayrımı");
  if (css.indexOf("/* Google ile giriş / üyelik / bağlama */") < 0) fail("Google CSS bloğu yok");
  else ok("Google CSS bloğu");
  const googleCss = css.slice(css.indexOf("/* Google ile giriş / üyelik / bağlama */"));
  const googleCssEnd = googleCss.indexOf("/* SMS ile Giriş ve Telefon Doğrulama */");
  const googleCssBlock = googleCssEnd > 0 ? googleCss.slice(0, googleCssEnd) : googleCss.slice(0, 1200);
  if (/navy|lacivert|#(0b1d3a|0f172a|1e3a8a|1e40af|172554|1e293b|001f3f)/i.test(googleCssBlock)) {
    fail("Google CSS lacivert içeriyor");
  } else ok("Google CSS — lacivert yok");
}

// --- Şifre sıfırlama: yalnızca backend'in desteklediği e-posta akışı, gizli değer deposu yok ---
{
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const css = fs.readFileSync(path.join(root, "assets/css/style.css"), "utf8");
  const jsPath = path.join(root, "assets/js/web-password-reset.js");
  if (!fs.existsSync(jsPath) || !html.includes('src="assets/js/web-password-reset.js"')) fail("web-password-reset.js bağlı değil");
  const js = fs.existsSync(jsPath) ? fs.readFileSync(jsPath, "utf8") : "";
  if (/localStorage|sessionStorage|document\.cookie|indexedDB|innerHTML|console\./.test(js)) fail("web-password-reset.js depolama/innerHTML/console kullanıyor");
  else ok("web-password-reset.js — depolama/innerHTML/console yok");
  if (/accessToken|refreshToken|resetToken|location\.(search|hash)|history\.(push|replace)State/.test(js)) fail("web-password-reset.js token veya URL parametresi kullanıyor");
  else ok("web-password-reset.js — token ve URL parametresi yok");
  if (!/credentials:\s*"same-origin"/.test(js) || !/X-CSRF-Token/.test(js)) fail("web-password-reset.js aynı origin CSRF başlığı kullanmıyor");
  else ok("web-password-reset.js — same-origin + X-CSRF-Token");
  const urls = (js.match(/["'`](\/[^"'`]+)["'`]/g) || []).map((u) => u.slice(1, -1)).filter((u) => u.startsWith("/api/"));
  const allowed = new Set([
    "/api/v1/web/auth/csrf",
    "/api/v1/web/auth/password/forgot",
    "/api/v1/web/auth/password/verify-code",
    "/api/v1/web/auth/password/reset",
  ]);
  const unexpected = urls.filter((u) => !allowed.has(u));
  if (unexpected.length || urls.length !== allowed.size) fail("web-password-reset.js beklenmeyen veya eksik API → " + unexpected.join(", "));
  else ok("web-password-reset.js — yalnızca şifre sıfırlama uçları");
  if (/https?:\/\//.test(js)) fail("web-password-reset.js harici adres içeriyor");
  else ok("web-password-reset.js — harici adres yok");
  if (!/Date\.now\(\) \+ Math\.floor\(seconds\) \* 1000/.test(js) || /left -= 1/.test(js)) fail("web-password-reset.js sayaç gerçek saate dayanmıyor");
  else ok("web-password-reset.js — sayaç gerçek saate göre (arka plan sekmesi güvenli)");
  if (/name="reset-channel"|SMS ile şifre|sms/i.test(html.slice(html.indexOf('id="reset-shell"'), html.indexOf('id="reg-shell"')))) {
    fail("şifre sıfırlama ekranı backend'in desteklemediği SMS yöntemini gösteriyor");
  } else ok("şifre sıfırlama yalnızca backend'in desteklediği e-posta yöntemini sunar");
  if (!/id="reset-dialog"[^>]*aria-modal="true"/.test(html) || !/Şifrenizi Yenileyin/.test(html) || !/Hesabınıza bağlı doğrulanmış iletişim bilginiz üzerinden şifrenizi yenileyin\./.test(html)) {
    fail("şifre sıfırlama penceresi veya başlık/açıklama eksik");
  } else ok("şifre sıfırlama penceresi erişilebilir dialog, başlık ve açıklama");
  if (!/Bilgileriniz uygun ise doğrulama kodunuz gönderilecektir\./.test(js) || !/Şifreniz başarıyla yenilendi\. Yeni şifrenizle giriş yapabilirsiniz\./.test(html)) {
    fail("güvenli bilgilendirme veya başarı mesajı eksik");
  } else ok("güvenli bilgilendirme ve başarı mesajı");
  const resetCss = css.slice(css.indexOf("/* Şifremi Unuttum */"));
  if (css.indexOf("/* Şifremi Unuttum */") < 0 || /navy|lacivert|#(0b1d3a|0f172a|1e3a8a|1e40af|172554|1e293b|001f3f)/i.test(resetCss)) fail("Şifremi Unuttum CSS yok veya lacivert içeriyor");
  else ok("Şifremi Unuttum CSS — lacivert yok");
  const auth = fs.readFileSync(path.join(root, "assets/js/web-auth.js"), "utf8");
  if (/password\/(forgot|reset|verify-code)/.test(auth)) fail("web-auth.js şifre sıfırlama uçlarını doğrudan çağırıyor");
  else ok("web-auth.js — şifre sıfırlama yalnızca olayla devredilir");
}

// Profilim modülü
{
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const css = fs.readFileSync(path.join(root, "assets/css/style.css"), "utf8");
  const auth = fs.readFileSync(path.join(root, "assets/js/web-auth.js"), "utf8");
  const jsPath = path.join(root, "assets/js/web-profile.js");
  if (!fs.existsSync(jsPath) || !html.includes('src="assets/js/web-profile.js"')) fail("web-profile.js bağlı değil");
  else {
    ok("web-profile.js bağlı");
    const js = fs.readFileSync(jsPath, "utf8");
    if (/localStorage|sessionStorage|document\.cookie|indexedDB|innerHTML|insertAdjacentHTML|console\./.test(js)) fail("web-profile.js depolama/innerHTML/console kullanıyor");
    else ok("web-profile.js — depolama/innerHTML/console yok");
    if (/accessToken|refreshToken|passwordHash|authEpoch|location\.(search|hash)|history\.(push|replace)State/.test(js)) fail("web-profile.js token, iç alan veya URL parametresi kullanıyor");
    else ok("web-profile.js — token, iç alan ve URL parametresi yok");
    if (/\bfetch\s*\(|XMLHttpRequest/.test(js) || !/TG_WebSession/.test(js)) fail("web-profile.js ortak oturum/CSRF altyapısı yerine kendi isteğini yapıyor");
    else ok("web-profile.js — yalnızca ortak oturum/CSRF altyapısı (TG_WebSession)");
    const urls = (js.match(/["'`](\/api\/[^"'`]+)["'`]/g) || []).map((u) => u.slice(1, -1));
    const allowedUrls = new Set([
      "/api/v1/web/profile", "/api/v1/web/auth/session", "/api/v1/web/auth/email/send", "/api/v1/web/auth/email/verify",
      "/api/v1/web/profile/email/change-start", "/api/v1/web/profile/email/change-confirm",
      "/api/v1/web/profile/phone/change-start", "/api/v1/web/profile/phone/change-confirm",
    ]);
    const unexpectedUrls = urls.filter((u) => !allowedUrls.has(u));
    if (unexpectedUrls.length || urls.length !== allowedUrls.size) fail("web-profile.js beklenmeyen veya eksik API → " + unexpectedUrls.join(", "));
    else ok("web-profile.js — yalnızca profil/doğrulama uçları");
    if (/customerId|\brole\b|body\.username|body\.status/.test(js.replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, ""))) fail("web-profile.js istek gövdesine kimlik/rol/kullanıcı adı ekliyor");
    else ok("web-profile.js — gövdeye customerId/rol/kullanıcı adı eklenmiyor");
    if (!/Date\.now\(\) \+ Math\.floor\(seconds\) \* 1000/.test(js) || /left -= 1/.test(js)) fail("web-profile.js sayaç gerçek saate dayanmıyor");
    else ok("web-profile.js — sayaç gerçek saate göre (arka plan sekmesi güvenli)");
    if (!/tg:web-auth-state/.test(js) || !/closeProfile\(false\)/.test(js)) fail("web-profile.js oturum bitince/değişince profil verisini silmiyor");
    else ok("web-profile.js — oturum bitince/değişince profil verisi silinir");
    const code = js.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    if (/smsConsent|emailConsent|consent|passport|nationality|identity|mrz|pushEnabled|marketing/i.test(code.replace(/"CONSENT_UPDATE_NOT_ALLOWED"/g, ""))) fail("web-profile.js onay/pasaport/kimlik/MRZ alanlarına bağımlı (Profilim bu alanları kullanmamalı)");
    else ok("web-profile.js — onay (smsConsent/emailConsent), pasaport, kimlik ve MRZ alanı yok; PATCH yalnızca profil alanları");
    if (!/pf-birth-clear/.test(code) || !/=== "birthDate" && values\[key\] === "" \? null/.test(code) || !/todayIso\(\)/.test(code) || !/timeZone:\s*"Europe\/Istanbul"/.test(code)) fail("web-profile.js doğum tarihi temizleme (null), bugünden sonrası reddi veya Europe/Istanbul gün sınırı eksik");
    else ok("web-profile.js — doğum tarihi: Temizle → null, değişmediyse gönderilmez, Europe/Istanbul gün sınırı, gelecek tarih reddi");
    if (/EMAIL_EXISTS/.test(code) || !/Eğer adres uygunsa doğrulama kodu gönderildi\./.test(code)) fail("web-profile.js e-posta değişiminde adresin varlığını açık edebilir veya sabit mesaj eksik");
    else ok("web-profile.js — e-posta değişimi: sabit, ifşa etmeyen mesaj; EMAIL_EXISTS ifşası yok");
    if (/PHONE_EXISTS/.test(code) || !/Eğer telefon numarası uygunsa doğrulama kodu gönderildi\./.test(code) || !/PHONE_UNCHANGED/.test(code)) fail("web-profile.js telefon değişiminde numara varlığını açık edebilir veya nötr mesaj / PHONE_UNCHANGED eksik");
    else ok("web-profile.js — telefon değişimi: nötr mesaj, PHONE_UNCHANGED desteği, PHONE_EXISTS ifşası yok");
    const authCode = auth.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    if (/PHONE_EXISTS/.test(authCode) || !/Eğer telefon numarası uygunsa doğrulama kodu gönderildi\./.test(authCode)) fail("web-auth.js bekleyen telefon doğrulamasında numara varlığını açık edebilir veya nötr mesaj eksik");
    else ok("web-auth.js — bekleyen telefon doğrulaması: nötr mesaj, PHONE_EXISTS ifşası yok");
    if (!/OTP_EXPIRY_DEFAULT\s*=\s*180/.test(code) || !/OTP_RESEND_DEFAULT\s*=\s*60/.test(code) || !/OTP_RESEND_WAIT/.test(code) || !/armExpiry/.test(code) || !/armResend/.test(code) || !/resendAvailableIn/.test(code)) fail("web-profile.js OTP geçerlilik (180) / yeniden gönderme (60) sayaçları veya OTP_RESEND_WAIT eşitlemesi eksik");
    else ok("web-profile.js — e-posta OTP: geçerlilik 180 sn ve yeniden gönderme 60 sn ayrı sayaç, OTP_RESEND_WAIT eşitleme");
    if (!/d\.contact\b/.test(code) || /individualBilling\.(city|address|postalCode)/.test(code) || /billingAddress|invoiceAddress|faturaAdres/i.test(code)) fail("web-profile.js adresi tek kayıt (contact) olarak ele almıyor");
    else ok("web-profile.js — şehir/adres tek kayıttan (contact) okunur; ikinci fatura adresi yok");
  }
  const shell = html.slice(html.indexOf('id="profile-shell"'), html.indexOf('id="settings-shell"'));
  if (!/id="profile-dialog"[^>]*aria-modal="true"/.test(html) || !/id="profile-title"/.test(html) || /type="file"|<img/.test(shell)) fail("Profilim penceresi erişilebilir dialog değil veya fotoğraf alanı içeriyor");
  else ok("Profilim penceresi erişilebilir dialog, fotoğraf yükleme yok");
  if (!/id="pf-user"[^>]*readonly/.test(html) || /type="password"[^>]*id="pf-(first|last|city)/.test(shell)) fail("kullanıcı adı salt okunur olmalı");
  else ok("kullanıcı adı salt okunur");
  if (/Biletlerim|Sepetim|Hesap Ayarları|Şifre değiştir|Hesabı sil/i.test(shell)) fail("Profilim penceresi kapsam dışı modül içeriyor");
  else ok("Profilim penceresi yalnızca Profilim kapsamında");
  if (!/TG_WebSession\s*=\s*Object\.freeze/.test(auth) || !/tg:profile-open/.test(auth)) fail("web-auth.js ortak oturum API'si veya profil olayı eksik");
  else ok("web-auth.js — ortak oturum API'si (dondurulmuş) ve profil olayı");
  const profCss = css.slice(css.indexOf("/* Profilim */"));
  if (css.indexOf("/* Profilim */") < 0 || /navy|lacivert|#(0b1d3a|0f172a|1e3a8a|1e40af|172554|1e293b|001f3f|0a2540|111827)/i.test(profCss)) fail("Profilim CSS yok veya lacivert içeriyor");
  else ok("Profilim CSS — lacivert yok");
  if (!/prefers-reduced-motion/.test(profCss) || !/max-width:\s*640px/.test(profCss)) fail("Profilim CSS duyarlı/azaltılmış hareket kuralları eksik");
  else ok("Profilim CSS — duyarlı ve azaltılmış hareket kuralları");
}

// --- Hesap Ayarları: şifre değişimi, iletişim tercihleri, hukuki belgeler, hesap silme ---
{
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const css = fs.readFileSync(path.join(root, "assets/css/style.css"), "utf8");
  const jsPath = path.join(root, "assets/js/web-settings.js");
  const auth = fs.readFileSync(path.join(root, "assets/js/web-auth.js"), "utf8");
  if (!fs.existsSync(jsPath) || !html.includes('src="assets/js/web-settings.js"')) fail("web-settings.js bağlı değil");
  else ok("web-settings.js bağlı");
  if (fs.existsSync(jsPath)) {
    const js = fs.readFileSync(jsPath, "utf8");
    const code = js.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    if (/localStorage|sessionStorage|document\.cookie|indexedDB|innerHTML|console\./.test(js)) fail("web-settings.js depolama/innerHTML/console kullanıyor");
    else ok("web-settings.js — depolama/innerHTML/console yok");
    if (/accessToken|refreshToken|customerId/.test(code)) fail("web-settings.js token veya customerId içeriyor");
    else ok("web-settings.js — token veya customerId yok");
    if (/https?:\/\//.test(js)) fail("web-settings.js harici adres içeriyor");
    else ok("web-settings.js — harici adres yok");
    const urls = (code.match(/["'`](\/[^"'`]+)["'`]/g) || []).map((u) => u.slice(1, -1)).filter((u) => u.startsWith("/api/"));
    const allowed = new Set([
      "/api/v1/web/auth/password/change",
      "/api/v1/web/auth/account",
      "/api/v1/web/auth/legal/documents?locale=tr",
      "/api/v1/web/auth/legal/consents?locale=tr",
      "/api/v1/web/auth/legal/consents/marketing",
      "/api/v1/web/auth/legal/consents/history",
    ]);
    const unexpected = urls.filter((u) => !allowed.has(u));
    if (unexpected.length) fail("web-settings.js beklenmeyen API → " + unexpected.join(", "));
    else ok("web-settings.js — yalnızca şifre değişimi, hesap silme, onaylı belgeler, pazarlama izni ve onay geçmişi uçları");
    if (/smsConsent|emailConsent|\/api\/v1\/web\/profile/.test(code)) fail("web-settings.js genel profil PATCH veya onay alanı içeriyor");
    else ok("web-settings.js — genel profil PATCH ile onay güncelleme yok");
    if (!/approvalStatus !== "APPROVED"/.test(code) || !/contentHash/.test(code)) fail("web-settings.js onaylı belge (APPROVED + contentHash) doğrulaması eksik");
    else ok("web-settings.js — yalnızca APPROVED ve contentHash doğrulamalı belgeler");
    if (/İYS ile senkronize edildi|İYS onayı alındı/i.test(js)) fail("web-settings.js sahte İYS senkronizasyonu iddiası içeriyor");
    else ok("web-settings.js — sahte İYS senkronizasyonu iddiası yok");
  }
  const settingsShell = html.slice(html.indexOf('id="settings-shell"'), html.indexOf('id="reset-shell"'));
  if (!/id="settings-dialog"[^>]*aria-modal="true"/.test(settingsShell) || !/id="settings-title"/.test(settingsShell)) {
    fail("Hesap Ayarları penceresi erişilebilir dialog değil");
  } else ok("Hesap Ayarları penceresi erişilebilir dialog");
  if (!/id="settings-security"/.test(settingsShell) || !/id="settings-prefs"/.test(settingsShell) || !/id="settings-legal"/.test(settingsShell) || !/id="settings-danger"/.test(settingsShell)) {
    fail("Hesap Ayarları 4 zorunlu bölümden biri eksik");
  } else ok("Hesap Ayarları 4 bölüm mevcut (Şifre ve Güvenlik, İletişim Tercihleri, Gizlilik ve Hukuki Belgeler, Hesabımı Sil)");
  if (/checked/.test(settingsShell)) fail("Hesap Ayarları içinde önceden işaretlenmiş onay kutusu var");
  else ok("Hesap Ayarları — önceden işaretlenmiş onay kutusu yok");
  if (!/tg:settings-open/.test(auth) || !/clearSession/.test(auth)) fail("web-auth.js Hesap Ayarları olayı veya clearSession eksik");
  else ok("web-auth.js — tg:settings-open ve clearSession mevcut");
  const settingsJs = fs.existsSync(jsPath) ? fs.readFileSync(jsPath, "utf8") : "";
  if (/kalıcı olarak silindi/i.test(auth + settingsJs) || !/anonimleştirildi/.test(auth) || !/Yasal saklama/.test(auth) || !/Yasal saklama/.test(settingsJs)) {
    fail("hesap silme mesajı gerçek backend anonimleştirme/yasal saklama davranışıyla uyumlu değil");
  } else ok("hesap silme mesajı: hesap kapatma, anonimleştirme ve yasal saklama doğru ifade ediliyor");
  const settingsCss = css.slice(css.indexOf("/* Hesap Ayarları */"));
  if (css.indexOf("/* Hesap Ayarları */") < 0 || /navy|lacivert|#(0b1d3a|0f172a|1e3a8a|1e40af|172554|1e293b|001f3f|0a2540|111827)/i.test(settingsCss)) {
    fail("Hesap Ayarları CSS yok veya lacivert içeriyor");
  } else ok("Hesap Ayarları CSS — lacivert yok");
}

// --- Biletlerim ve Adım 5 Bilet Bilgileri ---
{
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const css = fs.readFileSync(path.join(root, "assets/css/style.css"), "utf8");
  const jsPath = path.join(root, "assets/js/web-tickets.js");
  if (!fs.existsSync(jsPath) || !/src="assets\/js\/web-tickets\.js(\?v=[\w.-]+)?"/.test(html)) {
    fail("web-tickets.js bağlı değil");
  } else {
    ok("web-tickets.js bağlı");
    const js = fs.readFileSync(jsPath, "utf8");
    const code = js.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    if (/localStorage|sessionStorage|document\.cookie|indexedDB|innerHTML|insertAdjacentHTML|console\./.test(code)) {
      fail("web-tickets.js depolama/innerHTML/console kullanıyor");
    } else ok("web-tickets.js — depolama/innerHTML/console yok");
    if (/\bfetch\s*\(|XMLHttpRequest/.test(code) || !/TG_WebSession/.test(code)) {
      fail("web-tickets.js doğrudan fetch kullanıyor (TG_WebSession kullanmalı)");
    } else ok("web-tickets.js — yalnızca TG_WebSession üzerinden API erişimi");
    if (/https?:\/\//.test(code)) fail("web-tickets.js harici URL içeriyor");
    else ok("web-tickets.js — harici URL yok");
    if (!/\/api\/v1\/web\/tickets/.test(code) || /\/api\/v1\/mobile\//.test(code)) {
      fail("web-tickets.js yalnızca /api/v1/web/tickets uçlarını kullanmalıdır");
    } else ok("web-tickets.js — yalnızca /api/v1/web/tickets uçları");
    if (!/tg:web-auth-state/.test(code) || !/revokeAllBlobUrls/.test(code)) {
      fail("web-tickets.js oturum değişiminde veri ve blob temizliği eksik");
    } else ok("web-tickets.js — oturum/hesap değişiminde veri, QR ve blob URL temizliği");
  }
  if (!/id="biletlerim"[^>]*class=|class="info-panel tickets-panel" id="biletlerim"/.test(html)) {
    fail("index.html #biletlerim paneli eksik");
  } else ok("index.html — #biletlerim paneli mevcut (yeni modal eklenmedi)");
  if (!/id="bk-ticket-view"/.test(html) || !/Biletiniz Hazır!/.test(html)) {
    fail("index.html Adım 5 (#bk-ticket-view) eksik");
  } else ok("index.html — Adım 5 Bilet Bilgileri (#bk-ticket-view) mevcut");
  const tkCss = css.slice(css.indexOf("/* Biletlerim ve Adım 5 Bilet Bilgileri */"));
  if (css.indexOf("/* Biletlerim ve Adım 5 Bilet Bilgileri */") < 0 || /navy|lacivert|#(0b1d3a|0f172a|1e3a8a|1e40af|172554|1e293b|001f3f|0a2540|111827)/i.test(tkCss)) {
    fail("Biletlerim CSS yok veya lacivert içeriyor");
  } else ok("Biletlerim ve Adım 5 CSS — lacivert yok");
}

// --- Hukuki belge yayım yapılandırması, 11 sayfa bütünlüğü, İYS/vergi koruması ve temiz dist ---
{
  const cfgPath = path.join(root, "legal-publication.config.json");
  if (!fs.existsSync(cfgPath)) {
    fail("legal-publication.config.json eksik");
  } else {
    let cfg = null;
    try {
      cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
    } catch (e) {
      fail("legal-publication.config.json geçersiz JSON");
    }
    const docs = cfg && Array.isArray(cfg.legalDocs) ? cfg.legalDocs : [];
    const expectedSlugs = [
      "kullanim-kosullari",
      "gizlilik-politikasi",
      "kvkk-aydinlatma-metni",
      "cerez-politikasi",
      "mesafeli-satis",
      "iptal-iade",
      "odeme-guvenligi",
      "hesap-silme",
      "kvkk-basvuru",
      "yolcu-verileri-aydinlatma",
      "on-bilgilendirme",
    ];
    const docBySlug = new Map(docs.map((d) => [d.slug, d]));
    for (const slug of expectedSlugs) {
      const doc = docBySlug.get(slug);
      if (!doc) {
        fail("legal-publication.config.json eksik belge → " + slug);
        continue;
      }
      const srcPath = path.join(root, doc.source);
      if (!fs.existsSync(srcPath)) {
        fail("hukuki sayfa kaynağı eksik → " + doc.source);
        continue;
      }
      const html = fs.readFileSync(srcPath, "utf8");
      const canonical = `https://www.ticket-go.net/${slug}`;
      if (!html.includes(`href="${canonical}"`) || !html.includes('rel="canonical"')) {
        fail(doc.source + " canonical URL eksik/uyumsuz → " + canonical);
      }
      if (!html.includes(doc.docCode) || !html.includes(doc.version)) {
        fail(doc.source + " belge kodu veya sürümü eksik → " + doc.docCode + " / " + doc.version);
      }
      if (!html.includes('id="legal-pub-status"') || !html.includes('href="/"') || !/<h1\b/.test(html) || !/<h2\b/.test(html)) {
        fail(doc.source + " yayın durumu kutusu, başlık yapısı veya ana sayfaya dönüş eksik");
      }
      if (!/TicketGo Teknoloji A\.Ş\.|Turbudur Turizm/.test(html)) {
        fail(doc.source + " şirket unvanı eksik");
      }
      if (!/0547 319 50 05|destek@ticket-go\.net|info@turbudur\.com\.tr|kvkk@ticket-go\.net/.test(html)) {
        fail(doc.source + " şirket iletişim bilgisi eksik");
      }
      if (/<form\b|<input\b|<textarea\b/i.test(html) || /fetch\(|localStorage|sessionStorage|document\.cookie|innerHTML|console\./i.test(html)) {
        fail(doc.source + " yasaklı form veya istemci API içeriyor");
      }
      if (/Baro ve Sicil No|Kaşe ve İmza|Onay Durumu \(Hukuk Müşaviri/i.test(html)) {
        fail(doc.source + " dahili imza/inceleme formu kalıntısı içeriyor");
      }
      const expectedCache = cfg.cacheToken || "20261205-2";
      if (!html.includes(`/assets/css/style.css?v=${expectedCache}`) || !html.includes(`/assets/js/app.js?v=${expectedCache}`)) {
        fail(doc.source + " önbellek sürüm parametresi uyumsuz → " + expectedCache);
      }
      for (const ref of collectLocalRefs(html)) {
        const refPath = path.join(root, ref);
        if (!fs.existsSync(refPath)) fail(doc.source + " kırık yerel ref → " + ref);
      }
      if (doc.published !== true && /<meta name="robots" content="index/i.test(html)) {
        fail(doc.source + " onay bekleyen belge indexlenebilir işaretlenmiş");
      }
    }
    ok("hukuki sayfalar — 11 belge kaynağı, canonical, kod/sürüm, robots, iletişim ve cache token doğrulandı");

    // İYS & vergi şeffaflığı kontrolleri
    const regJs = fs.readFileSync(path.join(root, "assets/js/web-register.js"), "utf8");
    const setJs = fs.readFileSync(path.join(root, "assets/js/web-settings.js"), "utf8");
    const bookJs = fs.readFileSync(path.join(root, "assets/js/web-booking.js"), "utf8");
    if (!/iysReady|iysSyncStatus/.test(regJs) || !/iysSyncStatus/.test(setJs)) {
      fail("web-register.js veya web-settings.js İYS hazırlık kontrolü eksik");
    } else {
      ok("İYS koruması — İYS hazır değilse ticari ileti izni aktif edilmez");
    }
    if (!/Ayrıştırılmadı/.test(bookJs)) {
      fail("web-booking.js belirsiz vergi/liman ücreti açıklaması eksik");
    } else {
      ok("fiyat/vergi şeffaflığı — belirsiz vergi tutarı 0 olarak gösterilmez");
    }

    // Dinamik satış sözleşmesi & müşteri sözleşme arşivi kontrolleri
    const requiredLegalCodes = [
      "LEGAL_TRANSACTION_DOCUMENT_REQUIRED",
      "LEGAL_TRANSACTION_DOCUMENT_HASH_MISMATCH",
      "LEGAL_TRANSACTION_DOCUMENT_EXPIRED",
      "LEGAL_PURCHASE_DOCUMENTS_NOT_READY",
      "LEGAL_DOCUMENT_VERSION_MISMATCH",
      "LEGAL_DOCUMENT_HASH_MISMATCH",
      "PRICE_CHANGED",
      "QUOTE_EXPIRED",
    ];
    const missingCodes = requiredLegalCodes.filter((c) => !bookJs.includes(c));
    if (
      !/\/api\/v1\/web\/tickets\/legal\/preview/.test(bookJs) ||
      !/transactionDocumentHash/.test(bookJs) ||
      !/renderedAt/.test(bookJs) ||
      !/15 \* 60 \* 1000/.test(bookJs) ||
      missingCodes.length
    ) {
      fail(
        "web-booking.js dinamik satış sözleşmesi uyumluluğu eksik" +
          (missingCodes.length ? " → " + missingCodes.join(", ") : "")
      );
    } else if (/crypto\.subtle|sha256|createHash/i.test(bookJs)) {
      fail("web-booking.js istemci tarafında sahte sözleşme hash üretimi yapamaz");
    } else {
      ok("dinamik satış sözleşmesi — /api/v1/web/tickets/legal/preview, 15 dk TTL, backend hash ve hata kodları doğrulandı");
    }

    const ticketsJs = fs.readFileSync(path.join(root, "assets/js/web-tickets.js"), "utf8");
    if (!/\/legal-documents/.test(ticketsJs) || !indexHtml.includes('id="tk-det-legal-sec"')) {
      fail("web-tickets.js veya index.html onaylanan satış sözleşmesi arşivi eksik");
    } else {
      ok("bilet sözleşme arşivi — GET /api/v1/web/tickets/:ticketId/legal-documents entegre");
    }

    // dist temizliği ve yayın durumu uyumu
    const dist = path.join(root, "dist");
    if (fs.existsSync(dist)) {
      const forbiddenInDist = ["legal-pages", "legal-publication.config.json"];
      for (const rel of forbiddenInDist) {
        if (fs.existsSync(path.join(dist, rel))) fail("dist içinde bulunmaması gereken dosya/klasör → " + rel);
      }
      for (const doc of docs) {
        const isPub = doc.published === true && (doc.approvalState === "PUBLISHED_ACTIVE" || doc.approvalState === "APPROVED");
        const htmlExists = fs.existsSync(path.join(dist, doc.slug + ".html"));
        const dirExists = fs.existsSync(path.join(dist, doc.slug, "index.html"));
        if (!isPub && (htmlExists || dirExists)) {
          fail("dist içine onaylanmamış taslak hukuki sayfa sızmış → " + doc.slug);
        }
        if (isPub && (!htmlExists || !dirExists)) {
          fail("dist içinde yayındaki hukuki sayfa eksik → " + doc.slug);
        }
      }
      // dist içindeki tüm HTML dosyalarında iç rapor/imza metni olmamalı ve root linkler sağlam olmalı
      const distHtmlFiles = [];
      const walkDist = (d, rel) => {
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
          const r = rel ? rel + "/" + e.name : e.name;
          if (e.isDirectory()) walkDist(path.join(d, e.name), r);
          else if (e.name.endsWith(".html")) distHtmlFiles.push(r);
        }
      };
      walkDist(dist, "");
      for (const rel of distHtmlFiles) {
        const h = fs.readFileSync(path.join(dist, rel), "utf8");
        if (/Baro ve Sicil No|Kaşe ve İmza|Onay Durumu \(Hukuk Müşaviri|Hukuki Onay Paketi/i.test(h)) {
          fail("dist HTML dahili hukuk/imza metni içeriyor → " + rel);
        }
        const hrefs = [...h.matchAll(/href="(\/[^"#?]*)"/g)].map((m) => m[1]);
        for (const href of hrefs) {
          if (href === "/" || href.startsWith("/api/")) continue;
          const clean = href.replace(/^\//, "");
          const okTarget =
            fs.existsSync(path.join(dist, clean)) ||
            fs.existsSync(path.join(dist, clean + ".html")) ||
            fs.existsSync(path.join(dist, clean, "index.html"));
          if (!okTarget) fail("dist içinde kırık link (" + rel + ") → " + href);
        }
      }
      ok("dist — yalnızca onaylı/yayımdaki hukuki sayfalar dahil, kırık link ve dahili evrak yok");
    }
  }
}

if (errors) {
  console.error("\nKontrol başarısız:", errors, "hata");
  process.exit(1);
}

console.log("\nTüm kontroller geçti.");
