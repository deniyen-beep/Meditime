---
name: meditime
description: MediTime (ilaç hatırlatma PWA'sı) üzerinde çalışırken kurallar, yapı, yerel test ve çeviri adımları. Bu repoda kod değiştirmeden, test etmeden, PR açmadan ya da sunucu/bildirim/aile/yedek kısımlarına dokunmadan önce yükle.
---

# MediTime ile çalışma

MediTime, Türkçe (ve İngilizce) bir ilaç hatırlatma PWA'sıdır. Canlı adres: https://meditime-rose.vercel.app
Proje sahibi bir lise öğrencisi; uygulama gerçek hastalar ve aileleri için. Hedef App Store / Google Play kalitesi.

## Kesin kurallar

- **Önce anlat, onay al, sonra kodla.** Her değişiklik paketinde hangi dosyaların, neden ve hangi riskle değişeceğini önce sade Türkçe anlat. Onay gelmeden kod değiştirme, PR açma.
- **Şifre/anahtar asla kodda, sohbette ya da ekran görüntüsünde olmaz.** Sunucu gizlileri Vercel ortam değişkenlerinde, GitHub tarafındakiler GitHub Actions Secrets'ta durur. Kullanıcıdan şifreyi sohbete yapıştırmasını isteme.
- **Çalışan özellikleri bozma:** bildirimler (uygulama açıkken ve kapalıyken), "Aldım" kayıtları, aile grubu (uçtan uca şifreli), yedek/taşıma, Sağlık Hafızam belgeleri.
- **Kolay mod tek dokunuşla çalışmalı;** ona ek adım ekleme.
- **PR'ı Claude açar, kullanıcı birleştirir.** Kullanıcıya her seferinde "Delete branch"e basmamasını hatırlat. Force-push yapma.
- Commit/PR'larda model adı yazma. Kullanıcının e-postasını hiçbir dış servise gönderme.
- Kullanıcıya talimatlar **teker teker**, kısa ve basit Türkçe adımlarla verilir (telefondan takip ediyor).
- Tanıtım ekran görüntülerinde sahte veri kullan ama "ÖRNEK VERİ" etiketi koyma.

## Yapı

- `index.html`: bütün uygulama tek dosyada (HTML + CSS + JS). Durum `S` nesnesi, `localStorage` anahtarı `is2`. `kaydet()` saklar, `ciz()` ekranı yeniden çizer.
- `sw.js`: servis çalışanı. **index.html ya da çeviri değişince `CACHE = "ilac-vNN"` sayısını bir artır.**
- `api/` (Vercel sunucusuz fonksiyonları, Hobby plan):
  - `aile.js`: aile grubu, kapalıyken bildirim (web-push, VAPID anahtarları Redis'te `vapid`), taşıma kodu, `tara` (5 dakikada bir tarama), `durum` (izleme).
  - `_depo.js`: Upstash Redis (`KV_REST_API_URL` / `KV_REST_API_TOKEN`). Yerelde `DEPO_BELLEK=1` ile bellekte çalışır.
  - `ilac.js`, `_gemini.js`: kutudan ilaç tanıma. `eczane.js`: eczaneler. `takvim.js`: takvim dosyası.
- Tarama tetikleyicileri: cron-job.org (ana) ve `.github/workflows/meditime-bildirim.yml` (yedek). İkisi de `CRON_SECRET` ile yetki alır (`Authorization: Bearer ...` ya da `?anahtar=...`; adresteki `anahtar` header'dan önce gelir). İzleme: UptimeRobot → `/api/aile?islem=durum` (son tarama 15 dakikadan eskiyse 503).
- Kimlik: her telefonun sunucuda bir `uid` + `token`'ı var (`S.aile`, rol `tek` / `takip` / `takipci`). Yedekten ya da taşıma koduyla gelen telefon `kimlikDevral()` ile kimliği devralır (sunucuda `islem: "devral"` şifreyi yeniler, eski telefonun bağlantısı kesilir).
- Kapalıyken bildirim bütün profiller için çalışır: `aileOzet()` ana profili `ilaclar` olarak, diğerlerini `ek` olarak (ad olmadan, sadece saatler) gönderir. Aile takipçisi sadece ana profili görür.
- Sağlık Hafızam dosyaları IndexedDB'de (`meditime-belgeler`), bilgileri `p.belgeler` içinde. Taşıma kodu dosyaları taşımaz, belgeli yedek taşır.

## Yerelde çalıştırma ve test

```bash
DEPO_BELLEK=1 PORT=3300 node yerel-sunucu.js &      # http://localhost:3300
node araclar/test/aile-tasi.cjs                     # taşıma / yedek / aile kimlik devri testi (iki telefon gibi)
node araclar/test/coklu-profil.mjs                  # sunucu: kapalıyken bütün profillere hatırlatma (sunucu açmaya gerek yok)
```

- Playwright ve Chromium ortamda hazır (`require('playwright')`); yeniden kurma.
- Testlerde `serviceWorkers: 'block'` kullan, ilk açılış ekranını geçmek için `S.ayar.hosgeldin = true; S.ayar.izinSonra = Date.now() + 9e9; kaydet()` yap ve sayfayı yenile.
- Değişikliği bitirince en az: sözdizimi kontrolü, ilgili akışın uçtan uca testi, Türkçe ve İngilizce ekranın ekran görüntüsü. Sonuçları kullanıcıya dürüstçe bildir; gerçek telefonda denenemeyen kısmı (bildirim, kamera, paylaş) açıkça söyle.

## Çeviri (İngilizce)

- Ekrandaki Türkçe yazılar çalışma anında `araclar/dil-motor.js` ile çevrilir. Yeni bir yazı eklediysen `dil/en.tsv` dosyasına `Türkçe<TAB>English` satırı ekle, sonra:
  ```bash
  python3 araclar/dil-uret.py dil/en.tsv    # dil/en.js'i yeniden üretir
  ```
- Değişken kısımlar `{}` ile yazılır. Birden çok boşluk/satır sonu tek boşluğa indirilir; `confirm` metinleri de böyle eşleşir.
- Kullanıcının yazdığı içerik (ilaç adı, belge başlığı, not) çevrilmesin diye `data-cevirme` ile işaretlenir.

## Git ve PR

- Çalışma dalı oturumda belirtilir; sadece oraya push et.
- Birleştirmeden sonra: `git fetch origin main && git merge --ff-only origin/main`, sonra push.
- PR açarken ne değiştiğini, nasıl test edildiğini ve gerçek telefonda kullanıcının neyi denemesi gerektiğini Türkçe yaz.
