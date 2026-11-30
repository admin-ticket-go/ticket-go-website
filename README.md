# Ticket-Go — Kurumsal Web Sitesi Arayüzü

**Proje adı:** ticket-go.net web sitesi arayüz
**Domain:** https://ticket-go.net
**Şirket:** TicketGo Teknoloji A.Ş.

## Projenin amacı

Ticket-Go markasının kurumsal sitesidir. Feribot / deniz ulaşımı teknolojisi hakkında bilgilendirme; iletişim, gizlilik ve KVKK metinlerini sunar. Web müşteri üyeliği, Biletlerim ve bilet satın alma arayüzleri bulunur; bunlar yalnızca backend API (`/api/v1/web/*`) ilgili modülleri ve onaylı hukuki belgeleri etkinleştirdiğinde çalışır (backend kapalıyken sahte başarı gösterilmez, ödeme başlatılmaz).

Bu depo **yalnızca arayüz** içerir. Backend API, ödeme altyapısı, analytics veya çerez takibi bu depoda yoktur; kart bilgisi toplanmaz, oturum HttpOnly çerez ile backend tarafından yönetilir.

Statik dosya önbelleği: değişen CSS/JS dosyaları HTML içinde `?v=<sürüm>` ile yüklenir; ilgili dosya değiştiğinde sürüm değeri tüm sayfalarda birlikte artırılmalıdır (`npm run check` tutarlılığı doğrular).

## Kullanılan teknolojiler

| Katman | Teknoloji |
|--------|-----------|
| Markup | HTML5 (tek sayfa) |
| Stil | CSS3 (vanilla, responsive) |
| Davranış | Vanilla JavaScript (ES5 uyumlu IIFE) |
| Çalıştırma | Node.js ≥ 18 + `serve` (devDependency) |
| Framework | **Yok** — React / Next.js / Vue / Vite kullanılmaz |

## Kurulum adımları

```bash
cd "/Users/ticket-go/Desktop/ticket-go.net web sitesi arayüz"
npm install
```

## Geliştirme ortamında çalıştırma

```bash
npm run dev
```

Tarayıcı: http://127.0.0.1:5173/

Alternatif (Node olmadan):

```bash
python3 -m http.server 8080
```

## Production build

```bash
npm run build
```

Çıktı: `dist/` (statik dosya kopyası)

Önizleme:

```bash
npm run preview
```

Bütünlük kontrolü:

```bash
npm run check
```

## Klasör yapısı

```text
.
├── index.html                 # Ana sayfa
├── gizlilik-politikasi.html   # Bağımsız Gizlilik Politikası (Play URL adayı)
├── favicon.ico
├── robots.txt
├── sitemap.xml
├── package.json
├── .gitignore
├── .env.example
├── README.md
├── docs/
│   └── PRIVACY_PAGE_DELIVERY.md
├── scripts/
│   ├── build.js            # dist/ üretim
│   └── check.js            # asset / yol kontrolü
└── assets/
    ├── css/
    │   └── style.css
    ├── js/
    │   └── app.js
    └── images/
        ├── logo.png
        ├── logo-mark.png
        ├── favicon.png
        ├── hero-ticket-go.jpg
        └── slides/
            ├── slide-1.jpg … slide-6.jpg
```

**Gizlilik politikası (Play):** `https://www.ticket-go.net/gizlilik-politikasi`
Yerel: `npm run build && npm run preview` → http://127.0.0.1:4173/gizlilik-politikasi
Canlı dağıtım yapılmadan Play URL’si hazır sayılmaz.

## Ortam değişkenleri

Bu proje statiktir; zorunlu ortam değişkeni yoktur.
Detay: `.env.example`

`.env` dosyası Git’e eklenmez (`.gitignore`).

## Sayfa akışı

1. Sticky header — premium 3D logo, menü, İletişim (yeşil nabız)
2. Hero — kurumsal başlık + yatay görsel geçişi (otomatik + nokta/ok kontrol)
3. Footer — logo, kurumsal / yasal / iletişim

Hakkımızda, İletişim, Gizlilik ve KVKK içerikleri üst bilgi kartında (dialog) açılır.

**Kullanılmayanlar:** yan slider, dikey slider, side/vertical carousel yok.

## Deploy bilgileri

`dist/` veya kökteki statik dosyalar herhangi bir statik hosta yüklenebilir:

- Nginx / Apache
- GitHub Pages
- Cloudflare Pages
- Netlify
- Vercel (static)

Yayın öncesi:

1. `npm run check && npm run build`
2. `robots.txt` / `sitemap.xml` / canonical (`https://ticket-go.net/`) doğrulaması
3. Gizlilik ve KVKK metinlerinin hukuki kontrolü

### GitHub’a yükleme

```bash
cd "/Users/ticket-go/Desktop/ticket-go.net web sitesi arayüz github"
git push -u origin main
```

Uzak depo: `https://github.com/admin-ticket-go/ticket-go-website.git`

## Lisans

Kaynak kod ve içerik TicketGo Teknoloji A.Ş. mülkiyetindedir.
İzinsiz kopyalama / yeniden yayınlama yasaktır.
