/**
 * Statik site build & kontrollü hukuki belge yayım aracı
 *
 * Kullanım:
 *   node scripts/build.js                         -> production çıktısı (dist/)
 *   node scripts/build.js --mode=review --out=... -> hukuk incelemesi için izole tüm taslaklar (dist dışında)
 *   node scripts/build.js --mode=approved-test --out=... -> senaryo B/C test önizlemesi (dist dışında)
 */
"use strict";

const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const configPath = path.join(root, "legal-publication.config.json");

function parseArgs(argv) {
  let mode = "production";
  let outArg = "";
  for (const arg of argv) {
    if (arg.startsWith("--mode=")) mode = arg.slice("--mode=".length).trim();
    else if (arg.startsWith("--out=")) outArg = arg.slice("--out=".length).trim();
  }
  if (!["production", "review", "approved-test"].includes(mode)) {
    console.error("Geçersiz build modu:", mode);
    process.exit(1);
  }
  const outDir = outArg
    ? path.resolve(root, outArg)
    : path.join(root, "dist");
  const defaultDist = path.join(root, "dist");
  if (mode !== "production" && path.resolve(outDir) === path.resolve(defaultDist)) {
    console.error("GÜVENLİK ENGELİ: Onaylanmamış/test modları production dist/ klasörüne yazılamaz.");
    process.exit(1);
  }
  return { mode, outDir };
}

function rmDir(dir) {
  if (fs.existsSync(dir)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function copyFile(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}

function writeFile(dest, content) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, content, "utf8");
}

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (entry.name === ".DS_Store" || entry.name.endsWith(".map")) continue;
    const from = path.join(src, entry.name);
    const to = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDir(from, to);
    else copyFile(from, to);
  }
}

function isProductionApproved(doc) {
  return Boolean(
    doc &&
      doc.published === true &&
      (doc.approvalState === "PUBLISHED_ACTIVE" || doc.approvalState === "APPROVED")
  );
}

function isDocIncluded(doc, mode) {
  if (mode === "production") return isProductionApproved(doc);
  return true;
}

function buildFooterLegalBlock(docs, mode, opts) {
  const isIndex = Boolean(opts && opts.isIndex);
  const currentSlug = (opts && opts.currentSlug) || "";
  const footerSlugs = [
    "kullanim-kosullari",
    "gizlilik-politikasi",
    "kvkk-aydinlatma-metni",
    "cerez-politikasi",
    "mesafeli-satis",
    "iptal-iade",
    "odeme-guvenligi",
    "hesap-silme",
    "kvkk-basvuru",
  ];
  const bySlug = new Map(docs.map((d) => [d.slug, d]));
  const lines = ["<!-- TG_FOOTER_LEGAL_START -->"];

  for (const slug of footerSlugs) {
    const doc = bySlug.get(slug);
    if (!doc) continue;
    const label = doc.footerLabel || doc.title;
    const included = isDocIncluded(doc, mode);

    if (included) {
      const currentAttr = currentSlug === slug ? ' aria-current="page"' : "";
      lines.push(`        <a href="/${slug}"${currentAttr}>${label}</a>`);
    } else if (slug === "kvkk-aydinlatma-metni") {
      if (isIndex) {
        lines.push(`        <button type="button" class="footer-link-btn" data-panel="kvkk">${label}</button>`);
      } else {
        lines.push(`        <a href="/#kvkk">${label}</a>`);
      }
    } else {
      lines.push(`        <span aria-disabled="true" title="Hukuki onay bekleniyor">${label} (Yakında)</span>`);
    }
  }

  lines.push("        <!-- TG_FOOTER_LEGAL_END -->");
  return lines.join("\n");
}

function buildBookingPaxLegalBlock(docs, mode) {
  const bySlug = new Map(docs.map((d) => [d.slug, d]));
  const paxDoc = bySlug.get("yolcu-verileri-aydinlatma");
  const included = paxDoc && isDocIncluded(paxDoc, mode);
  const lines = ["<!-- TG_BOOKING_PAX_LEGAL_START -->"];
  lines.push('              <p class="bk-cart-note-muted">');
  lines.push(
    "                KVKK 2025/2120 sayılı ilke kararı uyarınca web satın alma akışında kimlik veya pasaport fotoğrafı yüklenmez; yolcu bilgileri tarayıcı deposuna yazılmaz."
  );
  if (included) {
    lines.push(
      '                <a href="/yolcu-verileri-aydinlatma" target="_blank" rel="noopener noreferrer">Yolcu Verileri Aydınlatma Metni ↗</a>'
    );
  }
  lines.push("              </p>");
  lines.push("              <!-- TG_BOOKING_PAX_LEGAL_END -->");
  return lines.join("\n");
}

function buildBookingLegalLinksBlock(docs, mode) {
  const bySlug = new Map(docs.map((d) => [d.slug, d]));
  const targets = [
    { slug: "on-bilgilendirme", label: "Ön Bilgilendirme Metni" },
    { slug: "mesafeli-satis", label: "Mesafeli Satış Koşulları" },
    { slug: "iptal-iade", label: "İptal ve İade Politikası" },
    { slug: "odeme-guvenligi", label: "Ödeme Güvenliği" },
    { slug: "yolcu-verileri-aydinlatma", label: "Yolcu Verileri Aydınlatma" },
    { slug: "gizlilik-politikasi", label: "Gizlilik Politikası" },
  ];
  const lines = ["<!-- TG_BOOKING_LEGAL_LINKS_START -->"];
  lines.push('                    <div class="bk-legal-links">');
  for (const item of targets) {
    const doc = bySlug.get(item.slug);
    if (doc && isDocIncluded(doc, mode)) {
      lines.push(
        `                      <span><a href="/${item.slug}" target="_blank" rel="noopener noreferrer">${item.label} ↗</a></span>`
      );
    }
  }
  lines.push("                    </div>");
  lines.push("                    <!-- TG_BOOKING_LEGAL_LINKS_END -->");
  return lines.join("\n");
}

function buildSettingsLegalLinksBlock(docs, mode) {
  const bySlug = new Map(docs.map((d) => [d.slug, d]));
  const lines = ["<!-- TG_SETTINGS_LEGAL_LINKS_START -->"];
  const items = [
    { slug: "gizlilik-politikasi", label: "Gizlilik Politikası", meta: "Sayfayı aç ↗" },
    { slug: "kullanim-kosullari", label: "Kullanım Koşulları", meta: "Sayfayı aç ↗" },
    { slug: "kvkk-aydinlatma-metni", label: "KVKK Aydınlatma Metni", fallbackHref: "/#kvkk", id: "settings-kvkk-link", fallbackMeta: "Metni aç" },
    { slug: "cerez-politikasi", label: "Çerez Politikası", meta: "Sayfayı aç ↗" },
    { slug: "kvkk-basvuru", label: "KVKK Başvuru Kanalları", meta: "Sayfayı aç ↗" },
    { slug: "hesap-silme", label: "Hesap Silme ve Veri Yönetimi", meta: "Sayfayı aç ↗" },
  ];
  for (const item of items) {
    const doc = bySlug.get(item.slug);
    if (doc && isDocIncluded(doc, mode)) {
      lines.push("            <li>");
      lines.push(`              <a class="settings-link" href="/${item.slug}" target="_blank" rel="noopener noreferrer">`);
      lines.push(`                <span>${item.label}</span>`);
      lines.push(`                <span class="settings-link__meta">${item.meta || "Sayfayı aç ↗"}</span>`);
      lines.push("              </a>");
      lines.push("            </li>");
    } else if (item.fallbackHref) {
      lines.push("            <li>");
      lines.push(`              <a class="settings-link" href="${item.fallbackHref}" id="${item.id}">`);
      lines.push(`                <span>${item.label}</span>`);
      lines.push(`                <span class="settings-link__meta">${item.fallbackMeta}</span>`);
      lines.push("              </a>");
      lines.push("            </li>");
    }
  }
  lines.push("            <!-- TG_SETTINGS_LEGAL_LINKS_END -->");
  return lines.join("\n");
}

function replaceBlock(html, startTag, endTag, replacement) {
  const re = new RegExp(startTag + "[\\s\\S]*?" + endTag, "g");
  return html.replace(re, replacement);
}

function transformLegalDocPage(rawHtml, doc, docs, mode) {
  let out = rawHtml;

  // Robots davranışı
  const robotsVal =
    mode === "production" && isProductionApproved(doc) ? "index, follow" : "noindex, nofollow";
  out = out.replace(
    /<!-- TG_DOC_ROBOTS -->[\s\S]*?<!-- \/TG_DOC_ROBOTS -->/,
    `<!-- TG_DOC_ROBOTS --><meta name="robots" content="${robotsVal}" /><!-- /TG_DOC_ROBOTS -->`
  );

  // Geçerli yayın durumu kutusu
  let statusHtml = "";
  if (mode === "approved-test") {
    statusHtml =
      '<!-- TG_DOC_PUB_STATUS_START -->\n          <div class="legal-status-box is-published" id="legal-pub-status">\n            <strong>Geçerli Yayın Durumu:</strong> İzole Test Onaylı Önizleme (Senaryo B/C Test Ortamı — Gerçek Avukat Onayı Değildir)\n          </div>\n          <!-- TG_DOC_PUB_STATUS_END -->';
  } else if (isProductionApproved(doc)) {
    statusHtml =
      '<!-- TG_DOC_PUB_STATUS_START -->\n          <div class="legal-status-box is-published" id="legal-pub-status">\n            <strong>Geçerli Yayın Durumu:</strong> Yayımda (Kamuya Açık Güncel Metin)\n          </div>\n          <!-- TG_DOC_PUB_STATUS_END -->';
  } else {
    statusHtml =
      '<!-- TG_DOC_PUB_STATUS_START -->\n          <div class="legal-status-box" id="legal-pub-status">\n            <strong>Geçerli Yayın Durumu:</strong> Hukuk Müşaviri Onayı Bekliyor (İzole İnceleme Kopyası — Yürürlükte Değildir)\n          </div>\n          <!-- TG_DOC_PUB_STATUS_END -->';
  }
  out = replaceBlock(out, "<!-- TG_DOC_PUB_STATUS_START -->", "<!-- TG_DOC_PUB_STATUS_END -->", statusHtml);

  // Footer yasal linkleri
  out = replaceBlock(
    out,
    "<!-- TG_FOOTER_LEGAL_START -->",
    "<!-- TG_FOOTER_LEGAL_END -->",
    buildFooterLegalBlock(docs, mode, { isIndex: false, currentSlug: doc.slug })
  );

  return out;
}

function buildSitemapXml(docs, mode) {
  const urls = [
    { loc: "https://www.ticket-go.net/", freq: "monthly", prio: "1.0" },
  ];
  for (const doc of docs) {
    if (isDocIncluded(doc, mode)) {
      urls.push({
        loc: `https://www.ticket-go.net/${doc.slug}`,
        freq: "monthly",
        prio: doc.slug === "gizlilik-politikasi" ? "0.8" : "0.7",
      });
    }
  }
  const rows = urls
    .map(
      (u) =>
        `  <url>\n    <loc>${u.loc}</loc>\n    <changefreq>${u.freq}</changefreq>\n    <priority>${u.prio}</priority>\n  </url>`
    )
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${rows}\n</urlset>\n`;
}

function run() {
  const { mode, outDir } = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(configPath)) {
    console.error("Eksik yapılandırma dosyası: legal-publication.config.json");
    process.exit(1);
  }
  const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
  const docs = Array.isArray(config.legalDocs) ? config.legalDocs : [];

  rmDir(outDir);
  fs.mkdirSync(outDir, { recursive: true });

  // Statik temel dosyalar (payment-result, favicon, robots)
  for (const file of ["payment-result.html", "favicon.ico"]) {
    const src = path.join(root, file);
    if (!fs.existsSync(src)) {
      console.error("Eksik dosya:", file);
      process.exit(1);
    }
    copyFile(src, path.join(outDir, file));
  }

  // robots.txt (production gerçek robots.txt; review/approved-test izole ortamlarda Disallow)
  if (mode === "production") {
    copyFile(path.join(root, "robots.txt"), path.join(outDir, "robots.txt"));
  } else {
    writeFile(path.join(outDir, "robots.txt"), "User-agent: *\nDisallow: /\n");
  }

  // Varlık klasörü (assets/)
  const assetsSrc = path.join(root, "assets");
  if (!fs.existsSync(assetsSrc)) {
    console.error("Eksik klasör: assets");
    process.exit(1);
  }
  copyDir(assetsSrc, path.join(outDir, "assets"));

  // index.html — moda ve gerçek yayın durumuna göre hukuki blokları işle
  let indexHtml = fs.readFileSync(path.join(root, "index.html"), "utf8");
  if (mode !== "production") {
    indexHtml = indexHtml.replace(
      /<meta name="robots" content="index, follow" \/>/,
      '<meta name="robots" content="noindex, nofollow" />'
    );
  }
  indexHtml = replaceBlock(
    indexHtml,
    "<!-- TG_FOOTER_LEGAL_START -->",
    "<!-- TG_FOOTER_LEGAL_END -->",
    buildFooterLegalBlock(docs, mode, { isIndex: true })
  );
  indexHtml = replaceBlock(
    indexHtml,
    "<!-- TG_BOOKING_PAX_LEGAL_START -->",
    "<!-- TG_BOOKING_PAX_LEGAL_END -->",
    buildBookingPaxLegalBlock(docs, mode)
  );
  indexHtml = replaceBlock(
    indexHtml,
    "<!-- TG_BOOKING_LEGAL_LINKS_START -->",
    "<!-- TG_BOOKING_LEGAL_LINKS_END -->",
    buildBookingLegalLinksBlock(docs, mode)
  );
  indexHtml = replaceBlock(
    indexHtml,
    "<!-- TG_SETTINGS_LEGAL_LINKS_START -->",
    "<!-- TG_SETTINGS_LEGAL_LINKS_END -->",
    buildSettingsLegalLinksBlock(docs, mode)
  );
  writeFile(path.join(outDir, "index.html"), indexHtml);

  // Onay durumuna göre yalnızca izinli hukuki sayfaları çıktıya al
  const publishedSlugs = [];
  for (const doc of docs) {
    if (!isDocIncluded(doc, mode)) continue;
    const srcPath = path.join(root, doc.source);
    if (!fs.existsSync(srcPath)) {
      console.error("Eksik hukuki belge kaynağı:", doc.source);
      process.exit(1);
    }
    const rawHtml = fs.readFileSync(srcPath, "utf8");
    const builtHtml = transformLegalDocPage(rawHtml, doc, docs, mode);
    writeFile(path.join(outDir, doc.slug + ".html"), builtHtml);
    writeFile(path.join(outDir, doc.slug, "index.html"), builtHtml);
    publishedSlugs.push(doc.slug);
  }

  // /payment/result temiz dönüş rotası
  copyFile(
    path.join(outDir, "payment-result.html"),
    path.join(outDir, "payment", "result", "index.html")
  );

  // Dinamik sitemap.xml (yalnızca ilgili build modunda yayımlanan sayfalar)
  writeFile(path.join(outDir, "sitemap.xml"), buildSitemapXml(docs, mode));

  const relOut = path.relative(root, outDir) || outDir;
  console.log(`Build tamamlandı [${mode}] → ${relOut}/`);
  console.log("Yayımlanan hukuki sayfalar:", publishedSlugs.join(", "));
  if (mode === "production") {
    console.log("Önizleme: npm run preview");
  }
}

run();
