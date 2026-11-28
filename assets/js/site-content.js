/**
 * Ticket-Go kurumsal tanıtım içerikleri (reklam / vitrin yüzü)
 * Sefer arama / rezervasyon akışı yok
 */
window.TG_HOME = {
  hero: {
    eyebrow: "TicketGo Teknoloji A.Ş.",
    title: "Deniz Ulaşımında Güvenilir Teknoloji",
    lead:
      "Ticket-Go; feribot biletleme ve deniz ulaşımı operasyonları için geliştirilmiş kurumsal teknoloji platformudur.",
  },
  benefits: [
    { icon: "payment", title: "Güvenli ödeme", desc: "Yetkili ödeme altyapısı" },
    { icon: "ticket", title: "Dijital bilet", desc: "Elektronik teslimat" },
    { icon: "ops", title: "Merkezi operasyon", desc: "Tek platform yönetimi" },
    { icon: "notify", title: "Bildirimler", desc: "SMS ve e-posta" },
    { icon: "support", title: "7/24 destek", desc: "Kurumsal iletişim" },
    { icon: "scale", title: "Ölçeklenebilir", desc: "Modern yazılım mimarisi" },
  ],
  tech: [
    { id: "ticketing", title: "Biletleme altyapısı", desc: "Elektronik bilet ve operasyon çekirdeği." },
    { id: "payment", title: "Güvenli ödeme katmanı", desc: "Lisanslı sağlayıcılar üzerinden tahsilat." },
    { id: "notification", title: "Bildirim motoru", desc: "SMS, e-posta ve olay tabanlı iletim." },
    { id: "qr", title: "QR bilet", desc: "Mobil ve web üzerinde doğrulanabilir bilet." },
    { id: "mobile", title: "Mobil uyumluluk", desc: "Telefon ve tablet için optimize arayüz." },
    { id: "api", title: "API orkestrasyonu", desc: "Paneller ve entegrasyonlar tek merkezden." },
  ],
  reviews: [
    {
      quote: "Kurumsal bir teknoloji dili var; deniz ulaşımı operasyonuna uygun duruyor.",
      name: "A. Yılmaz",
      role: "Sektör paydaşı",
    },
    {
      quote: "Platform yaklaşımı net; ödeme ve bildirim katmanı güven veriyor.",
      name: "M. Kaya",
      role: "Operasyon",
    },
    {
      quote: "Arayüz sade ve premium; marka algısı güçlü.",
      name: "S. Demir",
      role: "Kurumsal iletişim",
    },
  ],
  cta: {
    title: "Deniz ulaşımı teknolojisinde yanınızdayız.",
    button: "İletişim",
  },
  footerBlurb:
    "Ticket-Go; deniz ulaşımı ve feribot biletleme alanında teknoloji altyapısı sunan kurumsal bir platformdur.",
};

/**
 * Hero slider — destinasyon kataloğu
 *
 * Destinasyonlar Ticket-Go backend'inin herkese açık, salt okunur sefer arama
 * ucundan (GET /api/v1/mobile/voyages/search → voyages.mobile.routes.ts) gelen
 * gerçek kalkış / varış limanlarından seçilir. Bu dosya yalnızca limanı
 * destinasyona ve fotoğrafa eşler; sefer veya destinasyon üretmez.
 * Gizli anahtar yok; istek anonim, çerezsiz ve yalnızca GET.
 *
 * portCodes: backend sefer verisindeki liman kodları (kalkisLimanKodu / varisLimanKodu;
 *   canlı sefer yanıtında gözlenen kodlar). Eşleşmede önce kod, sonra ad kullanılır.
 * ports: normalize edilmiş (küçük harf, aksansız) liman adı eşleşmeleri.
 * country: destinasyonun ülkesi (sefer API'si ülke alanı döndürmez; doğrulanmış coğrafi bilgi).
 * Eşleşmeyen liman (ör. "BUYUK LİMAN PORT", DNT40) slider'a eklenmez ve sefer
 * kartında destinasyon fotoğrafı yerine nötr yer tutucu kullanılır — tahmin yok.
 * Fotoğraf kaynak/lisans bilgisi: assets/images/slides/CREDITS.md
 */
window.TG_DESTINATIONS = {
  apiUrl: "/api/v1/mobile/voyages/search?pageSize=100",
  maxPages: 3,
  timeoutMs: 9000,
  intervalMs: 5000,
  fadeMs: 1000,
  slides: [
    {
      id: "bodrum",
      name: "Bodrum",
      alt: "Bodrum Kalesi ve limanı",
      ports: ["kale port", "bodrum"],
      portCodes: ["DNT19"],
      country: "Türkiye",
      pos: "55% 30%",
      credit: {
        author: "Serhio Magpie",
        license: "CC BY 4.0",
        licenseUrl: "https://creativecommons.org/licenses/by/4.0",
        source: "https://commons.wikimedia.org/wiki/File:Bodrum_Castle_(2017).jpg",
      },
    },
    {
      id: "turgutreis",
      name: "Turgutreis",
      alt: "Turgutreis limanı ve deniz fenerleri",
      ports: ["d-marin port", "turgutreis"],
      portCodes: ["DNT26"],
      country: "Türkiye",
      pos: "50% 55%",
      credit: {
        author: "Tanya Dedyukhina",
        license: "CC BY 3.0",
        licenseUrl: "https://creativecommons.org/licenses/by/3.0",
        source: "https://commons.wikimedia.org/wiki/File:Turgutreis_-_panoramio_(11).jpg",
      },
    },
    {
      id: "kos",
      name: "Kos Adası",
      alt: "Kos Adası limanı ve sahil şeridi",
      ports: ["kos port", "kos", "kos adasi"],
      portCodes: ["DNT20"],
      country: "Yunanistan",
      pos: "50% 40%",
      credit: {
        author: "Asurnipal",
        license: "CC BY-SA 4.0",
        licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0",
        source: "https://commons.wikimedia.org/wiki/File:Kos-Harbour-05ASD.jpg",
      },
    },
    {
      id: "samos",
      name: "Sisam Adası",
      alt: "Sisam (Samos) Adası'nda koy ve şehir manzarası",
      ports: ["vathi port", "samos", "sisam"],
      portCodes: ["DNT28"],
      country: "Yunanistan",
      pos: "50% 50%",
      credit: {
        author: "Pe-sa",
        license: "CC BY-SA 3.0",
        licenseUrl: "https://creativecommons.org/licenses/by-sa/3.0",
        source: "https://commons.wikimedia.org/wiki/File:Samos_049_2009.JPG",
      },
    },
    {
      id: "patmos",
      name: "Patmos Adası",
      alt: "Patmos Adası'nda Hora yerleşimi ve manastır",
      ports: ["patmos port", "patmos"],
      portCodes: ["DNT39"],
      country: "Yunanistan",
      pos: "50% 18%",
      credit: {
        author: "Francesco Bini",
        license: "CC BY-SA 4.0",
        licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0",
        source:
          "https://commons.wikimedia.org/wiki/File:Patmos,_chiesa_di_sant%27elia_(hagios_ilias),_veduta_verso_chora_06.jpg",
      },
    },
    {
      id: "rodos",
      name: "Rodos Adası",
      alt: "Rodos Mandraki Limanı ve Aziz Nikolaos Kalesi",
      ports: ["rodos port", "rodos", "rodos adasi"],
      portCodes: ["DNT31"],
      country: "Yunanistan",
      pos: "50% 55%",
      credit: {
        author: "Pjotr Mahhonin",
        license: "CC BY-SA 4.0",
        licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0",
        source:
          "https://commons.wikimedia.org/wiki/File:Argo_arriving_in_Mandraki_Harbour_Port_of_Rhodes_6_September_2024.jpg",
      },
    },
    {
      id: "fethiye",
      name: "Fethiye",
      alt: "Fethiye körfezi ve marina — havadan görünüm",
      ports: ["fethiye port", "fethiye"],
      portCodes: ["DNT30"],
      country: "Türkiye",
      pos: "50% 35%",
      credit: {
        author: "Alexey Komarov",
        license: "CC BY-SA 4.0",
        licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0",
        source: "https://commons.wikimedia.org/wiki/File:Fethiye_2020-03-15-4.jpg",
      },
    },
    {
      id: "midilli",
      name: "Midilli Adası",
      alt: "Midilli (Mytilene) limanı ve şehir silueti",
      ports: ["midilli port", "midilli", "mytilene"],
      portCodes: ["DNT38"],
      country: "Yunanistan",
      pos: "50% 60%",
      credit: {
        author: "Timeheritage",
        license: "CC BY-SA 4.0",
        licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0",
        source: "https://commons.wikimedia.org/wiki/File:Mytilene_port.jpg",
      },
    },
    {
      id: "dikili",
      name: "Dikili",
      alt: "Dikili sahili ve Midilli yönünde gün batımı",
      ports: ["dikili port", "dikili"],
      portCodes: ["DNT41"],
      country: "Türkiye",
      pos: "50% 60%",
      credit: {
        author: "Tomhannen",
        license: "CC BY-SA 4.0",
        licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0",
        source: "https://commons.wikimedia.org/wiki/File:Dikili_beach_looking_towards_Lesbos_island.jpg",
      },
    },
    {
      id: "seferihisar",
      name: "Seferihisar",
      alt: "Sığacık Kalesi ve limanı — havadan görünüm",
      ports: ["seferihisar", "sigacik"],
      portCodes: ["DNT47"],
      country: "Türkiye",
      pos: "50% 45%",
      credit: {
        author: "BSRF",
        license: "CC BY-SA 4.0",
        licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0",
        source:
          "https://commons.wikimedia.org/wiki/File:S%C4%B1%C4%9Fac%C4%B1k_Castle,_Harbour_and_Teos_Marina_01.jpg",
      },
    },
  ],
};
