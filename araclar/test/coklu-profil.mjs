// Sunucu testi: uygulama kapalıyken bütün profillere hatırlatma (ana profil + "ek" profiller).
// Çalıştırma: DEPO_BELLEK=1 node araclar/test/coklu-profil.mjs   (gerçek bildirim gönderilmez, web-push taklit edilir)
process.env.DEPO_BELLEK = "1"; delete process.env.CRON_SECRET;
const webpush = (await import("web-push")).default;
const giden = [];
webpush.sendNotification = async (abone, yuk) => { giden.push(JSON.parse(yuk)); return {}; };
const aile = (await import("../../api/aile.js")).default;
const cagir = (b, get) => new Promise(ok => {
  const req = { method: get ? "GET" : "POST", body: get ? {} : b, query: get ? b : {}, headers: { host: "localhost" } };
  const res = { status(c) { this.c = c; return this; }, json(j) { ok({ s: this.c, j }); }, setHeader() {}, end() { ok({ s: this.c }); } };
  aile(req, res);
});
let hata = 0; const kontrol = (k, m) => { console.log((k ? "PASS " : "FAIL ") + m); if (!k) hata++; };
const simdi = new Date(Date.now() + 180 * 60000), gun = simdi.toISOString().slice(0, 10);
const saat = simdi.toISOString().slice(11, 16);   // tz=180 ile şu anki yerel saat
const ilac = (id) => ({ id, plan: "her", gunler: [], aralik: 2, saatler: [saat], baslangic: gun, bitis: "", durdu: "" });
const t = (await cagir({ islem: "tek" })).j;
await cagir({ islem: "push", uid: t.uid, token: t.token, abonelik: { endpoint: "https://ornek.test/x", keys: { p256dh: "a", auth: "b" } } });
await cagir({ islem: "senk", uid: t.uid, token: t.token, ozet: { pid: "ben", tz: 180, once: [], ilaclar: [ilac("ana1")], ek: [{ pid: "annem", ilaclar: [ilac("ek1")] }], kayit: {} } });
await cagir({ islem: "tara" }, true);
const zaman = giden.filter(g => g.tip === "zaman");
kontrol(zaman.some(g => g.ilac === "ana1"), "ana profilin dozu için bildirim gitti");
kontrol(zaman.some(g => g.ilac === "ek1" && g.veri?.dozlar?.[0]?.[0] === "annem"), "ikinci profilin dozu için bildirim gitti (doğru profil kimliğiyle)");
// İkinci profilin dozu alınmış olarak gelirse tekrar hatırlatılmasın
giden.length = 0;
const t2 = (await cagir({ islem: "tek" })).j;
await cagir({ islem: "push", uid: t2.uid, token: t2.token, abonelik: { endpoint: "https://ornek.test/y", keys: { p256dh: "a", auth: "b" } } });
await cagir({ islem: "senk", uid: t2.uid, token: t2.token, ozet: { pid: "ben", tz: 180, once: [], ilaclar: [], ek: [{ pid: "annem", ilaclar: [ilac("ek2")] }], kayit: { [gun]: { [`ek2@${saat}`]: { d: "ok", t: Date.now() } } } } });
await cagir({ islem: "tara" }, true);
kontrol(!giden.some(g => g.ilac === "ek2"), "alınmış doz tekrar hatırlatılmadı");
// Aile: takip eden kişiye sadece ana profilin gecikmesi gider, ek profil paylaşılmaz
const sonuc = (await cagir({ islem: "senk", uid: t.uid, token: t.token, ozet: { pid: "ben", tz: 180, once: [], ilaclar: [ilac("ana1")], ek: [{ pid: "annem", ilaclar: [ilac("ek1")] }], kayit: {} } })).j;
kontrol(sonuc && !JSON.stringify(sonuc).includes("ek1"), "ek profil bilgisi senk cevabında dönmüyor");
console.log(hata ? `\n${hata} HATA` : "\nHEPSİ GEÇTİ"); process.exit(hata ? 1 : 0);
