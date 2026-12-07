# MediTime · İlaçlarını Unutma

İlaç hatırlatma uygulaması (telefona yüklenebilen web uygulaması). Canlı adres: https://meditime-rose.vercel.app

## Neler yapar
- İlaç saatinde, ilaçtan önce (60 / 30 / 15 / 10 / 5 dk) ve kaçırınca hatırlatma; uygulama kapalıyken de bildirim (Web Push)
- Sakin "Huzur" müziği, ilacı sesli okuma, başucu modu
- Karekodla ilaç ekleme: kutudaki karekodu okut, ad, güç, kutudaki adet ve son kullanma tarihi gelsin (telefonda okunur, TİTCK resmî listesi)
- Kolay görünüm: büyükler için tek ekran, kocaman ALDIM düğmesi
- Kutudan tanıma, ilaç bilgisi ve ilaç etkileşimi kontrolü (Google Gemini)
- Yakındaki ve nöbetçi eczaneler (OpenStreetMap + CollectAPI)
- Aile grubu: annen/baban kendi telefonunda kullanır, sen takip edersin; ilaç adları uçtan uca şifreli
- Aile akşam özeti: takip eden kişiye her akşam tek bildirim ("Annem bugün 3/3 ilacını aldı ✓"); üst üste kaçırınca daha güçlü uyarı. Ailem ekranından "Her akşam / Sadece kaçırınca / Kapalı" seçilir
- Vücudum: boy ve kiloyla tartı göstergesi (zayıf / normal / fazla kilolu / obez); 18 yaş altında yorum yapmaz
- Tanıtım sayfası: `/tanitim/` (paylaşım görseli `tanitim/paylas.jpg`). Ekran görüntüleri uygulamanın kendisinden alınır
- Ölçümler (tansiyon, şeker, nabız…), randevular, doktor raporu (PDF), takvime ekleme
- Kodla taşıma: 10 haneli kodla bilgileri başka telefona aktar (şifreli, 24 saat)

## Dosyalar
- `index.html` uygulamanın tamamı · `sw.js` çevrimdışı çalışma ve bildirimler · `manifest.json`
- `api/aile.js` aile grubu, kapalıyken hatırlatma, kodla taşıma · `api/_depo.js` Upstash Redis
- `api/ilac.js` kutudan tanıma, bilgi, etkileşim · `api/eczane.js` eczaneler · `api/takvim.js` takvim dosyası
- `barkod/` karekod arama dosyaları · `araclar/barkod-uret.py` bunları üretir · `vendor/zxing/` karekod okuyucu
- `.github/workflows/meditime-bildirim.yml` yedek zamanlayıcı (asıl zamanlayıcı: cron-job.org, her 5 dk `/api/aile?islem=tara`)

## Vercel ortam değişkenleri
- `GEMINI_API_KEY` (Google AI Studio) · `COLLECTAPI_KEY` (nöbetçi eczane)
- Upstash for Redis bağlanınca `KV_REST_API_URL` ve `KV_REST_API_TOKEN` kendiliğinden gelir (ön ek: `KV`)

## Yerelde denemek
`npm install` → `DEPO_BELLEK=1 npm run dev` → http://localhost:3000

## İlaç listesini güncellemek
TİTCK her hafta "Ruhsatlı Beşeri Tıbbi Ürünler Listesi"ni yayınlar: https://www.titck.gov.tr/dinamikmodul/85
En yeni Excel dosyasını indir, sonra: `pip install openpyxl` → `python3 araclar/barkod-uret.py dosya.xlsx`
`barkod/` klasöründeki değişiklikleri gönder. Birkaç ayda bir güncellemek yeterli.

## Lisanslar
Karekod okuyucu: zxing-wasm (MIT) ve zxing-cpp (Apache-2.0), bkz. `vendor/zxing/`. İlaç listesi: T.C. Sağlık Bakanlığı TİTCK.

Huzur müziği MIDI olarak yazılıp FluidSynth ve FluidR3_GM SoundFont (MIT lisansı, Frank Wen) ile seslendirildi.

MediTime bir hatırlatma aracıdır, tıbbi tavsiye vermez.
