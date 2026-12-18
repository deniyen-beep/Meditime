// Uçtan uca test: taşıma kodu, yedekten geri yükleme ve aile grubunda kimlik devri (iki telefon gibi).
// Çalıştırma: DEPO_BELLEK=1 PORT=3300 node yerel-sunucu.js  (ayrı terminalde)  →  node araclar/test/aile-tasi.cjs
const { chromium } = require('playwright');
const fs = require('fs');
const O = process.env.ADRES || 'http://localhost:3300';
const os = require('os'), path = require('path'), GECICI = fs.mkdtempSync(path.join(os.tmpdir(), 'meditime-test-'));
const api = async (v) => { const r = await fetch(O + '/api/aile', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(v) }); return { s: r.status, j: await r.json() }; };
let fail = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fail++; };
(async () => {
  // --- Sunucu: devral + aldim ay başı ---
  const t = (await api({ islem: 'tek' })).j;
  await api({ islem: 'push', uid: t.uid, token: t.token, abonelik: { endpoint: 'https://ornek.test/x', keys: { p256dh: 'a', auth: 'b' } } });
  const d = await api({ islem: 'devral', uid: t.uid, token: t.token });
  ok(d.s === 200 && d.j.token && d.j.token !== t.token, 'devral yeni şifre verir');
  ok((await api({ islem: 'senk', uid: t.uid, token: t.token, ozet: { ilaclar: [] } })).s === 401, 'eski şifre artık 401');
  ok((await api({ islem: 'senk', uid: t.uid, token: d.j.token, ozet: { ilaclar: [] } })).s === 200, 'yeni şifre çalışır');
  for (const g of ['2026-11-20', '2026-11-30']) await api({ islem: 'aldim', uid: t.uid, token: d.j.token, gun: g, anahtarlar: ['x@08:00'] });
  await api({ islem: 'aldim', uid: t.uid, token: d.j.token, gun: '2026-12-01', anahtarlar: ['x@09:00'] });
  const uz = (await api({ islem: 'senk', uid: t.uid, token: d.j.token, ozet: { ilaclar: [] } })).j.uzak;
  ok(uz['2026-11-30'] && !uz['2026-11-20'] && uz['2026-12-01'], 'ay başında dünkü kayıt kalır, 8 günden eski silinir: ' + Object.keys(uz).join(','));

  // --- Tarayıcı: iki telefon ---
  const b = await chromium.launch();
  const tel = async (ad) => {
    const c = await b.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', locale: 'tr-TR' });
    const p = await c.newPage(); p.hata = []; p.on('pageerror', e => p.hata.push(e.message));
    p.on('dialog', x => { p.sonDialog = x.message(); x.accept(); });
    await p.goto(O + '/'); await p.evaluate(() => { S.ayar.hosgeldin = true; S.ayar.izinSonra = Date.now() + 9e9; kaydet(); });
    await p.reload(); await p.waitForTimeout(500); p.ad = ad; return p;
  };
  const A = await tel('A'), B = await tel('B');
  await A.evaluate(() => { const pr = S.profiller[0]; pr.ilaclar = [{ id: 'm1', ad: 'Beloc', guc: '50 mg', miktar: 1, birim: 'tablet', form: 'oval', renk1: '#fff', renk2: '#fff', plan: 'her', gunler: [], aralik: 2, saatler: ['08:00'], nasil: 'Fark etmez', baslangic: bugun(), bitis: '', stok: 30 }];
    pr.belgeler = [{ id: 'b1', tur: 'tahlil', baslik: 'Kan tahlili', tarih: bugun(), tip: 'image/jpeg', boyut: 1000 }]; kaydet(); });
  await A.evaluate(() => tekKayit()); await B.evaluate(() => tekKayit());
  const aK = await A.evaluate(() => ({ ...S.aile })), bK = await B.evaluate(() => ({ ...S.aile }));
  ok(aK.uid && bK.uid && aK.uid !== bK.uid, 'iki telefonun kendi kimliği var');
  // Taşıma kodu
  const kod = await A.evaluate(async () => { const k = await tasiKodAl(); tasiKodGoster(k); return k; });
  await A.waitForTimeout(300);
  ok(await A.locator('text=Sağlık Hafızam belgeleri kodla taşınmaz').isVisible(), 'taşıma ekranında belge uyarısı görünür');
  ok(await A.locator('button:has-text("Belgeli yedek al")').isVisible(), 'belgeli yedek düğmesi görünür');
  await A.screenshot({ path: path.join(GECICI, 'tasi-uyari.png') });
  await B.evaluate(k => tasiGetir(k), kod); await B.waitForTimeout(3500);
  const bYeni = await B.evaluate(() => ({ ...S.aile }));
  ok(bYeni.uid === aK.uid && bYeni.token !== aK.token, 'yeni telefon kimliği devraldı, şifre yenilendi');
  ok((await api({ islem: 'senk', uid: bK.uid, token: bK.token, ozet: { ilaclar: [] } })).s === 401, 'yeni telefonun önceki kimliği sunucudan silindi');
  await A.evaluate(() => aileSenk()); await A.waitForTimeout(500);
  ok(await A.evaluate(() => !S.aile), 'eski telefonun bağlantısı kesildi (hayalet bildirim yok)');
  await B.evaluate(() => belgeAc('b1')); await B.waitForTimeout(400);
  ok(await B.locator('text=Dosya bu telefonda yok').isVisible(), 'eksik belge dosyası düzgün mesaj gösterir');

  // --- Yedekten geri yükleme ---
  const C = await tel('C');
  await C.evaluate(() => tekKayit()); const cK = await C.evaluate(() => ({ ...S.aile }));
  const yedek = await B.evaluate(() => JSON.stringify({ uygulama: 'ilac-saatim', surum: 2, veri: S }));
  fs.writeFileSync(path.join(GECICI, 'yedek.json'), yedek);
  await C.setInputFiles('#yedekInp', path.join(GECICI, 'yedek.json')); await C.waitForTimeout(2000);
  const cYeni = await C.evaluate(() => ({ aile: S.aile && { ...S.aile }, n: S.profiller[0].ilaclar.length }));
  ok(cYeni.n === 1 && cYeni.aile?.uid === aK.uid, 'yedek yüklendi, kimlik devralındı');
  ok((await api({ islem: 'senk', uid: cK.uid, token: cK.token, ozet: { ilaclar: [] } })).s === 401, 'C telefonunun önceki kimliği silindi');
  await B.evaluate(() => aileSenk()); await B.waitForTimeout(500);
  ok(await B.evaluate(() => !S.aile), 'yedeği alınan telefonun bağlantısı kesildi');

  // --- Aile grubu: takipçi telefonu değiştiriyor ---
  const F = await tel('F'), U = await tel('U');
  await F.evaluate(async () => { const { ozel, acik } = await anahtarUret(); const j = await aileApi({ islem: 'kur', ad: 'Deniz', onay: true, acik }); S.aile = { uid: j.uid, token: j.token, rol: j.rol, kod: j.kod, ozel }; kaydet(); });
  const fK = await F.evaluate(() => ({ ...S.aile }));
  await U.evaluate(async kod => { const { ozel, acik } = await anahtarUret(); const j = await aileApi({ islem: 'katil', ad: 'Annem', onay: true, acik, kod }); S.aile = { uid: j.uid, token: j.token, rol: j.rol, ozel, hedef: j.takipciAcik }; kaydet(); await aileSenk(); }, fK.kod);
  const kod2 = await F.evaluate(() => tasiKodAl());
  const G = await tel('G');
  await G.evaluate(k => tasiGetir(k), kod2); await G.waitForTimeout(3000); await G.reload(); await G.waitForTimeout(1500);
  await G.evaluate(() => aileSenk()); await G.waitForTimeout(800);
  const g = await G.evaluate(() => ({ rol: S.aile?.rol, uyeler: (S.aileSon?.uyeler || []).map(x => x.ad + ':' + (x.liste || []).length) }));
  ok(g.rol === 'takipci' && g.uyeler.length === 1, 'yeni telefonda aile grubu ve takip edilen kişi duruyor: ' + JSON.stringify(g));
  // Aile üyesi olan telefona yedek yüklenirse uyarı çıkar
  fs.writeFileSync(path.join(GECICI, 'yedek2.json'), yedek);
  await U.setInputFiles('#yedekInp', path.join(GECICI, 'yedek2.json')); await U.waitForTimeout(1500);
  ok(/aile grubu bağlantısı da kaldırılacak/.test(U.sonDialog || ''), 'aile üyesi telefonda onay metni uyarır');

  for (const p of [A, B, C, F, U, G]) if (p.hata.length) ok(false, p.ad + ' sayfa hatası: ' + p.hata.join(' | '));
  console.log(fail ? `\n${fail} HATA` : '\nHEPSİ GEÇTİ'); console.log('Ekran görüntüsü: ' + path.join(GECICI, 'tasi-uyari.png')); process.exitCode = fail ? 1 : 0;
  await b.close();
})();
