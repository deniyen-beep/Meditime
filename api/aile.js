// MediTime — aile grubu ve sunucudan bildirim
// Gizlilik: ilaç adı, gücü, miktarı, rengi ve nasıl alındığı telefonlarda şifrelenir (AES-GCM, anahtar ECDH ile
// sadece takip eden kişi ve ilgili üyenin telefonunda hesaplanır). Sunucu sadece saatleri ve plan bilgisini görür;
// bildirimlerde ilaç numarası gider, adı telefon kendi listesinden bulur.
// POST { islem: "kur", ad, onay }              → takip eden kişi için aile grubu ve davet kodu
// POST { islem: "katil", kod, ad, onay }       → davet koduyla gruba katılma
// POST { islem: "tek" }                       → aile grubu olmadan, sadece kendi hatırlatmaları için kayıt (uygulama kapalıyken bildirim)
// POST { islem: "push", uid, token, abonelik } → bu telefonun bildirim aboneliğini kaydet
// POST { islem: "senk", uid, token, ozet, aksam } → bu telefonun ilaç özetini gönder; aile durumunu al
//                                                  (aksam: takip eden kişinin akşam özeti tercihi "her" | "kacinca" | "kapali")
// POST { islem: "aldim", uid, token, gun, anahtarlar } → bildirimdeki "Aldım" düğmesi
// POST { islem: "yeniKod", uid, token }        → (takip eden) süresi dolan davet kodunun yerine yenisini al (48 saat geçerli)
// POST { islem: "ayril", uid, token }          → gruptan ayrıl, bu telefonun verilerini sil
// POST { islem: "devral", uid, token }         → (yedekten/taşımayla gelen telefon) kimliği devral: yeni şifre al, eski telefonun bağlantısı kesilir
// POST { islem: "tasiKoy", id, veri }         → yeni adrese taşınma: şifreli yedeği 24 saat sakla (sunucu kodu ve içeriği bilmez)
// POST { islem: "tasiAl", id }                → şifreli yedeği geri ver
// GET  ?islem=anahtar                          → bildirim için genel anahtar
// GET  ?islem=durum                            → son taramanın kaç dakika önce yapıldığı (izleme servisleri için; 15 dk'yı geçerse 503)
// GET  ?islem=tara                             → (her 5 dakikada bir zamanlayıcı çağırır) saati gelen ve kaçırılan dozlar için bildirim,
//                                                 akşamları da takip eden kişiye günlük özet gönderir
import crypto from "node:crypto";
import webpush from "web-push";
import { oku, yaz, sil, birKez, kumeEkle, kumeCikar, kume, depoHazir } from "./_depo.js";
import { sinirKontrol } from "./_limit.js";

const HARF = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const kodUret = () => Array.from(crypto.randomBytes(6), b => HARF[b % HARF.length]).join("");
const idUret = () => crypto.randomBytes(9).toString("base64url");
const temiz = (s, n = 40) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const acikAnahtar = j => j && j.kty === "EC" && j.crv === "P-256" && typeof j.x === "string" && typeof j.y === "string" && j.x.length < 60 && j.y.length < 60 ? { kty: "EC", crv: "P-256", x: j.x, y: j.y } : null;
const KOD_SURE = 48 * 3600;              // davet kodu 48 saat geçerli
const ESKI_GUN = 120;                    // 120 gün hiç kullanılmayan kayıtlar silinir
// Şifre/anahtar karşılaştırması (harcanan süreden ipucu vermeden)
const esit = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const sonKullanim = u => Math.max(u.guncel || 0, u.katilma || 0, u.sonAldim || 0);
async function kodVer(aid, aile) {
  let kod; for (let i = 0; i < 5; i++) { kod = kodUret(); if (!(await oku("kod:" + kod))) break; }
  if (aile.kod) await sil("kod:" + aile.kod);
  await yaz("kod:" + kod, aid, KOD_SURE);
  aile.kod = kod; aile.kodBitis = Date.now() + KOD_SURE * 1000;
}
const gecerliKod = aile => aile?.kod && (!aile.kodBitis || aile.kodBitis > Date.now()) ? aile.kod : null;
const GUN_U = ["Pazar", "Pazartesi", "Salı", "Çarşamba", "Perşembe", "Cuma", "Cumartesi"];

async function vapid() {
  let v = await oku("vapid");
  if (!v) { v = webpush.generateVAPIDKeys(); await yaz("vapid", v); }
  return v;
}
async function giris(b) {
  const uid = temiz(b.uid, 20), u = uid && await oku("uye:" + uid);
  if (!u || !b.token || !esit(u.token, b.token)) return null;
  return { uid, u };
}

// ---- İlaç planı (uygulamadakiyle aynı kurallar) ----
const dkS = s => { const [h, m] = String(s).split(":").map(Number); return h * 60 + m; };
const gunFark = (a, b) => Math.round((Date.parse(b + "T12:00:00Z") - Date.parse(a + "T12:00:00Z")) / 864e5);
function yerelZaman(tz) {
  const d = new Date(Date.now() + (Number.isFinite(Number(tz)) ? Number(tz) : 180) * 60000);
  return { gun: d.toISOString().slice(0, 10), dk: d.getUTCHours() * 60 + d.getUTCMinutes(), hg: d.getUTCDay() };
}
function planli(m, gun, hg) {
  if (m.plan === "gerekirse") return false;
  if (m.baslangic && gun < m.baslangic) return false;
  if (m.bitis && gun > m.bitis) return false;
  if (m.durdu && gun >= m.durdu) return false;
  if (m.plan === "gunler") return (m.gunler || []).includes(hg);
  if (m.plan === "aralik") { const f = gunFark(m.baslangic || gun, gun); return f >= 0 && f % Math.max(2, m.aralik || 2) === 0; }
  return true;
}
function bugunkuDozlar(ozet, z) {
  const out = [];
  for (const m of ozet.ilaclar || []) if (planli(m, z.gun, z.hg)) for (const s of m.saatler || []) out.push({ m, saat: s, key: m.id + "@" + s });
  return out.sort((a, b) => a.saat.localeCompare(b.saat));
}
const alindiMi = (u, gun, key) => u.ozet?.kayit?.[gun]?.[key] || u.uzak?.[gun]?.[key];

// Bir üyenin bugünkü durumu (takip eden kişinin ekranı için)
function durumOzeti(u) {
  if (!u.ozet) return { ad: u.ad, rol: u.rol, bos: true };
  const z = yerelZaman(u.ozet.tz), ds = bugunkuDozlar(u.ozet, z);
  const liste = ds.map(d => {
    const k = alindiMi(u, z.gun, d.key), f = z.dk - dkS(d.saat);
    const durum = k ? (k.d === "skip" ? "atlandi" : "alindi") : f >= (u.gecikme || 30) ? "kacirildi" : f >= 0 ? "simdi" : "bekliyor";
    return { saat: d.saat, id: d.m.id, durum, t: k?.t || null };
  });
  const gizli = Object.fromEntries((u.ozet.ilaclar || []).filter(m => m.gizli).map(m => [m.id, m.gizli]));
  return { ad: u.ad, rol: u.rol, liste, gizli, acik: u.acik || null, guncel: u.guncel || null, push: !!u.push };
}

// ---- Akşam özeti: takip eden kişiye günde bir bildirim ----
const AKSAM = ["her", "kacinca", "kapali"];
const M = (alici, tr, en) => (alici?.dil === "en" ? en : tr);  // bildirimi alacak kişinin diline göre
const gunKaydir = (gun, n) => new Date(Date.parse(gun + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10);
// Bir günün sonucu. simdiDk verilirse, saati henüz gelmemiş (ya da gecikme süresi dolmamış) dozlar kaçırılmış sayılmaz.
function gunSonucu(u, gun, simdiDk) {
  const hg = new Date(gun + "T12:00:00Z").getUTCDay(), gec = u.gecikme || 30;
  const r = { toplam: 0, alinan: 0, atlanan: 0, kacan: [], bekleyen: 0 };
  for (const d of bugunkuDozlar(u.ozet, { gun, hg })) {
    r.toplam++;
    const k = alindiMi(u, gun, d.key);
    if (k) k.d === "skip" ? r.atlanan++ : r.alinan++;
    else if (simdiDk != null && simdiDk - dkS(d.saat) < gec) r.bekleyen++;
    else r.kacan.push(d.saat);
  }
  return r;
}
// Özet saati: günün son dozu + gecikme + 30 dk; en erken 21:30, en geç 23:30 (üyenin saatine göre)
function ozetSaati(u, z) {
  const ds = bugunkuDozlar(u.ozet, z);
  if (!ds.length) return null;
  return Math.min(23 * 60 + 30, Math.max(21 * 60 + 30, dkS(ds[ds.length - 1].saat) + (u.gecikme || 30) + 30));
}
function aksamMesaji(u, z, en) {
  const bugunR = gunSonucu(u, z.gun, z.dk), ad = u.ad || (en ? "Your family" : "Ailen");
  if (!bugunR.toplam) return null;
  // Bugün hiç kayıt yok ve telefon uzun süredir bağlanmadıysa: "almadı" demek yerine bilgi gelmediğini söyle
  const sessiz = !bugunR.alinan && !bugunR.atlanan && (!u.guncel || Date.now() - u.guncel > 20 * 3600e3);
  if (sessiz && en) return { sorun: true, baslik: `${ad}: no update today`, govde: `There were ${bugunR.toplam} doses today but nothing came from their phone. It may be off or the app wasn't opened. Want to give them a call?` };
  if (sessiz) return { sorun: true, baslik: `${ad}: bugün bilgi gelmedi`, govde: `Bugün ${bugunR.toplam} dozu vardı ama telefonundan haber gelmedi. Telefonu kapalı ya da uygulamayı açmamış olabilir. Bir arayıp sormak ister misin?` };
  if (!bugunR.kacan.length && en) {
    const ek = bugunR.bekleyen ? ` · ${bugunR.bekleyen} dose(s) not due yet` : bugunR.atlanan ? ` · skipped ${bugunR.atlanan}` : "";
    return { sorun: false, baslik: `${ad} took ${bugunR.alinan}/${bugunR.toplam} medicines today ✓`, govde: (!bugunR.atlanan && bugunR.alinan === bugunR.toplam ? "All of today's doses were taken. Good night!" : "No missed doses today.") + ek };
  }
  if (!bugunR.kacan.length) {
    const ek = bugunR.bekleyen ? ` · ${bugunR.bekleyen} dozun saati henüz dolmadı` : bugunR.atlanan ? ` · ${bugunR.atlanan} dozu atladı` : "";
    return { sorun: false, baslik: `${ad} bugün ${bugunR.alinan}/${bugunR.toplam} ilacını aldı ✓`, govde: (bugunR.alinan + bugunR.atlanan === bugunR.toplam && !bugunR.atlanan ? "Bugünkü bütün dozlar alındı. İyi geceler!" : "Bugün kaçırılan doz yok.") + ek };
  }
  // Üst üste kaç gün doz kaçırdı? (Gruba katılmadan önceki günler sayılmaz)
  let seri = 1;
  const ilkGun = u.ilk ? new Date(u.ilk + (u.ozet.tz ?? 180) * 60000).toISOString().slice(0, 10) : null;
  for (let i = 1; i < 7; i++) {
    const g = gunKaydir(z.gun, -i);
    if (ilkGun && g < ilkGun) break;
    const r = gunSonucu(u, g);
    if (!r.toplam) continue;
    if (!r.kacan.length) break;
    seri++;
  }
  if (en) {
    const g = `${bugunR.alinan}/${bugunR.toplam} taken · Missed: ${bugunR.kacan.join(", ")}. Want to give them a call?`;
    if (seri >= 2) return { sorun: true, guclu: true, baslik: `⚠ ${ad} has missed doses ${seri} days in a row`, govde: g };
    return { sorun: true, baslik: `${ad} missed ${bugunR.kacan.length} dose(s) today`, govde: g };
  }
  const govde = `${bugunR.alinan}/${bugunR.toplam} alındı · Alınmayan: ${bugunR.kacan.join(", ")}. Bir arayıp sormak ister misin?`;
  if (seri >= 2) return { sorun: true, guclu: true, baslik: `⚠ ${ad} ${seri} gündür ilaç kaçırıyor`, govde };
  return { sorun: true, baslik: `${ad} bugün ${bugunR.kacan.length} dozu almadı`, govde };
}

// Telefondan gelen bir ilacın sadece hatırlatma için gereken alanları (ad yok; ad sadece şifreli "gizli" içinde)
const ilacTemiz = m => ({
  id: temiz(m?.id, 16), plan: temiz(m?.plan, 10),
  gizli: typeof m?.gizli === "string" && /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(m.gizli) && m.gizli.length < 2400 ? m.gizli : undefined,
  gunler: (Array.isArray(m?.gunler) ? m.gunler : []).map(Number).filter(n => n >= 0 && n <= 6), aralik: Number(m?.aralik) || 2,
  saatler: (Array.isArray(m?.saatler) ? m.saatler : []).filter(s => /^\d{2}:\d{2}$/.test(s)).slice(0, 12),
  baslangic: temiz(m?.baslangic, 10), bitis: temiz(m?.bitis, 10), durdu: temiz(m?.durdu, 10)
});

async function pushGonder(uid, u, yuk) {
  if (!u?.push) return false;
  try {
    await webpush.sendNotification(u.push, JSON.stringify({ ...yuk, dil: u.dil === "en" ? "en" : "tr" }), { TTL: 3600, urgency: "high" });
    if (u.push403) { delete u.push403; await yaz("uye:" + uid, u); }
    return true;
  } catch (e) {
    // 404/410: abonelik artık yok. 403: abonelik başka bir bildirim anahtarıyla yapılmış (art arda 3 kez olursa geçersiz say).
    // Silinen aboneliği telefon, uygulama bir sonraki açılışında kendiliğinden yeniden kaydeder.
    if (e.statusCode === 404 || e.statusCode === 410) { delete u.push; delete u.push403; await yaz("uye:" + uid, u); }
    else if (e.statusCode === 403) {
      u.push403 = (u.push403 || 0) + 1;
      if (u.push403 >= 3) { delete u.push; delete u.push403; }
      await yaz("uye:" + uid, u);
    }
    else console.error("Bildirim gönderilemedi:", e.statusCode || e.message);
    return false;
  }
}

async function tara(site) {
  const v = await vapid();
  webpush.setVapidDetails(site, v.publicKey, v.privateKey);
  let gonderilen = 0;
  for (const aid of await kume("aileler")) {
    const aile = await oku("aile:" + aid);
    if (!aile) { await kumeCikar("aileler", aid); continue; }
    // Eski davet kodlarına da süre ver (bu güncellemeden önce kurulan gruplar)
    if (aile.kod && !aile.kodBitis) { aile.kodBitis = Date.now() + KOD_SURE * 1000; await yaz("kod:" + aile.kod, aid, KOD_SURE); await yaz("aile:" + aid, aile); }
    // 120 gün hiç kullanılmayan kişileri sil
    const uyeler = {}, kalan = [];
    for (const uid of aile.uyeler || []) {
      const u = await oku("uye:" + uid);
      if (!u) continue;
      if (Date.now() - sonKullanim(u) > ESKI_GUN * 864e5) { await sil("uye:" + uid); continue; }
      uyeler[uid] = u; kalan.push(uid);
    }
    if (kalan.length !== (aile.uyeler || []).length) {
      if (!kalan.length) { await sil("aile:" + aid); if (aile.kod) await sil("kod:" + aile.kod); await kumeCikar("aileler", aid); continue; }
      aile.uyeler = kalan; await yaz("aile:" + aid, aile);
    }
    for (const [uid, u] of Object.entries(uyeler)) {
      if (!u.ozet) continue;
      const z = yerelZaman(u.ozet.tz), once = (u.ozet.once || []).filter(n => n > 0 && n <= 240).sort((a, b) => a - b);
      // Gece yarısını geçen dozlar için yarının ilk dozlarına da "önceden" hatırlatma
      const yarin = { gun: new Date(Date.parse(z.gun + "T12:00:00Z") + 864e5).toISOString().slice(0, 10), hg: (z.hg + 1) % 7 };
      // Ana profil + bu telefondaki diğer profiller. Aile uyarıları ve akşam özeti sadece ana profil için.
      const profiller = [{ pid: u.ozet.pid, ilaclar: u.ozet.ilaclar, ana: true }, ...(u.ozet.ek || [])];
      for (const pr of profiller) for (const d of bugunkuDozlar(pr, yarin)) {
        const fark = dkS(d.saat) + 1440 - z.dk, kim = `${yarin.gun}:${uid}:${d.key}`, o = once.find(n => fark > 0 && fark <= n);
        if (o == null || !(await birKez(`h:${kim}:o${o}`, 86400))) continue;
        for (const n of once.filter(n => n > o)) await birKez(`h:${kim}:o${n}`, 86400);
        if (await pushGonder(uid, u, { tip: "once", dk: fark, saat: d.saat, uid, ilac: d.m.id, baslik: M(u, `${fark} dk sonra ilaç zamanı`, `Medicine time in ${fark} min`), govde: M(u, `Saat ${d.saat}`, `At ${d.saat}`), tag: `once-${yarin.gun}-${d.saat}` })) gonderilen++;
      }
      for (const pr of profiller) for (const d of bugunkuDozlar(pr, z)) {
        if (alindiMi(u, z.gun, d.key)) continue;
        const fark = dkS(d.saat) - z.dk, kim = `${z.gun}:${uid}:${d.key}`;
        const govde = M(u, `Saat ${d.saat} · ayrıntılar için dokun`, `At ${d.saat} · tap for details`), bilgi = { saat: d.saat, uid, ilac: d.m.id };
        const veri = { dozlar: [[pr.pid, d.key]], gun: z.gun, uzak: { uid, token: u.token } };
        // 1) İlaçtan önce (en yakın süre için bir kez)
        const o = once.find(n => fark > 0 && fark <= n);
        if (o != null && await birKez(`h:${kim}:o${o}`, 86400)) {
          for (const n of once.filter(n => n > o)) await birKez(`h:${kim}:o${n}`, 86400);
          if (await pushGonder(uid, u, { ...bilgi, tip: "once", dk: fark, baslik: M(u, `${fark} dk sonra ilaç zamanı`, `Medicine time in ${fark} min`), govde: M(u, `Saat ${d.saat}`, `At ${d.saat}`), tag: `once-${z.gun}-${d.saat}` })) gonderilen++;
        }
        // 2) Saatinde ve 15 dk sonra bir kez daha
        if (fark <= 0 && fark > -15 && await birKez(`h:${kim}:z`, 86400)) {
          if (await pushGonder(uid, u, { ...bilgi, tip: "zaman", baslik: M(u, "İlaç zamanı", "Medicine time"), govde, tag: `ilac-${z.gun}-${d.key}`, israr: true, veri })) gonderilen++;
        } else if (fark <= -15 && fark > -60 && await birKez(`h:${kim}:z2`, 86400)) {
          await birKez(`h:${kim}:z`, 86400);
          if (await pushGonder(uid, u, { ...bilgi, tip: "bekliyor", baslik: M(u, "İlaç dozu bekliyor", "A dose is waiting"), govde, tag: `ilac-${z.gun}-${d.key}`, israr: true, veri })) gonderilen++;
        }
        // 3) Gecikince takip eden kişiye haber
        const gec = u.gecikme || 30;
        if (pr.ana && -fark >= gec && -fark < gec + 240) for (const [tid, t] of Object.entries(uyeler)) {
          if (tid === uid || t.rol !== "takipci" || !t.push) continue;
          if (!(await birKez(`t:${tid}:${kim}`, 86400))) continue;
          if (await pushGonder(tid, t, { ...bilgi, tip: "aile", uyeAd: u.ad, dk: -fark, baslik: M(t, `${u.ad} ilacını almadı`, `${u.ad} hasn't taken a dose`), govde: M(t, `Saat ${d.saat} dozu ${-fark} dakikadır bekliyor. Bir arayıp sormak ister misin?`, `The ${d.saat} dose has been waiting ${-fark} minutes. Want to give them a call?`), tag: `aile-${kim}`, israr: true })) gonderilen++;
        }
      }
      // 4) Akşam özeti (sadece takip edilen kişiler için, her takip edene günde bir kez)
      if (u.rol === "takip") {
        const saat = ozetSaati(u, z);
        if (saat != null && z.dk >= saat && z.dk < 24 * 60) {
          let mesaj;  // takip edenin diline göre
          for (const [tid, t] of Object.entries(uyeler)) {
            if (tid === uid || t.rol !== "takipci" || !t.push) continue;
            const tercih = AKSAM.includes(t.aksam) ? t.aksam : "her";
            if (tercih === "kapali") continue;
            mesaj = aksamMesaji(u, z, t.dil === "en");
            if (!mesaj || (tercih === "kacinca" && !mesaj.sorun)) continue;
            if (!(await birKez(`oz:${tid}:${uid}:${z.gun}`, 2 * 86400))) continue;
            if (await pushGonder(tid, t, { tip: "ozet", uid, uyeAd: u.ad, baslik: mesaj.baslik, govde: mesaj.govde, tag: `aile-ozet-${uid}-${z.gun}`, israr: !!mesaj.guclu })) gonderilen++;
          }
        }
      }
    }
  }
  await yaz("sonTara", Date.now());
  return gonderilen;
}

export default async function handler(req, res) {
  const b = req.method === "POST" ? (req.body || {}) : (req.query || {});
  const islem = b.islem;
  if (!depoHazir()) return res.status(503).json({ hata: "Aile özelliği için sunucuda veri deposu henüz bağlanmamış.", kurulum: true });
  try {
    if (islem === "anahtar") return res.status(200).json({ anahtar: (await vapid()).publicKey });

    if (islem === "durum") {
      const son = await oku("sonTara"), dk = son ? Math.round((Date.now() - son) / 60000) : null;
      return res.status(dk != null && dk <= 15 ? 200 : 503).json({ sonTara: son, dakikaOnce: dk });
    }
    if (islem === "tara") {
      // CRON_SECRET tanımlıysa tarama sadece şifreyle çalışır (?anahtar=... ya da "Authorization: Bearer ...")
      const gizli = process.env.CRON_SECRET;
      const gelen = b.anahtar || String(req.headers?.authorization || "").replace(/^Bearer\s+/i, "");
      if (gizli && !esit(gelen, gizli)) return res.status(401).json({ hata: "Yetkisiz." });
      const site = `https://${req.headers?.host || "meditime.app"}`;
      return res.status(200).json({ tamam: true, gonderilen: await tara(site) });
    }
    if (req.method !== "POST") return res.status(405).json({ hata: "Sadece POST." });

    if (islem === "tasiKoy" || islem === "tasiAl") {
      const sinir = await sinirKontrol(req, "aile-" + islem, 30, 6);
      if (sinir) return res.status(429).json({ hata: sinir });
      const id = String(b.id || "");
      if (!/^[a-f0-9]{32}$/.test(id)) return res.status(400).json({ hata: "Kod okunamadı." });
      if (islem === "tasiKoy") {
        const veri = String(b.veri || "");
        if (!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(veri) || veri.length > 900000) return res.status(400).json({ hata: "Bilgiler çok büyük ya da okunamadı." });
        await yaz("tasi:" + id, veri, 86400);
        return res.status(200).json({ tamam: true });
      }
      const veri = await oku("tasi:" + id);
      if (!veri) return res.status(404).json({ hata: "Bu kod bulunamadı ya da süresi doldu. Eski uygulamada yeni bir kod al." });
      return res.status(200).json({ veri });
    }
    if (islem === "tek") {
      const sinir = await sinirKontrol(req, "aile-tek", 30, 5);
      if (sinir) return res.status(429).json({ hata: sinir });
      const aid = idUret(), uid = idUret(), token = crypto.randomBytes(18).toString("base64url");
      await yaz("uye:" + uid, { aid, ad: "", rol: "tek", token, gecikme: 30, katilma: Date.now() });
      await yaz("aile:" + aid, { kod: null, tek: true, uyeler: [uid], t: Date.now() });
      await kumeEkle("aileler", aid);
      return res.status(200).json({ uid, token, rol: "tek" });
    }
    if (islem === "kur" || islem === "katil") {
      const sinir = await sinirKontrol(req, "aile", 20, 5);
      if (sinir) return res.status(429).json({ hata: sinir });
      if (b.onay !== true) return res.status(400).json({ hata: "Devam etmek için paylaşım onayı gerekli." });
      const ad = temiz(b.ad, 20), acik = acikAnahtar(b.acik);
      if (!acik) return res.status(400).json({ hata: "Şifreleme anahtarı oluşturulamadı. Uygulamayı güncelleyip tekrar dene." });
      if (!ad) return res.status(400).json({ hata: "Adını yaz." });
      let aid, aile;
      if (islem === "kur") {
        aid = idUret();
        aile = { uyeler: [], t: Date.now(), takipciAcik: acik };
        await kodVer(aid, aile);
        await kumeEkle("aileler", aid);
      } else {
        const kod = temiz(b.kod, 10).toUpperCase().replace(/[^A-Z0-9]/g, "");
        aid = kod && await oku("kod:" + kod);
        aile = aid && await oku("aile:" + aid);
        if (!aile || aile.kod !== kod || (aile.kodBitis && aile.kodBitis < Date.now())) return res.status(404).json({ hata: "Bu davet kodu bulunamadı ya da süresi doldu. Seni davet eden kişiden yeni kod iste." });
        if ((aile.uyeler || []).length >= 12) return res.status(400).json({ hata: "Bu grup dolu." });
      }
      const uid = idUret(), token = crypto.randomBytes(18).toString("base64url");
      const rol = islem === "kur" ? "takipci" : "takip";
      await yaz("uye:" + uid, { aid, ad, rol, token, acik, gecikme: 30, katilma: Date.now(), onay: Date.now() });
      aile.uyeler = [...(aile.uyeler || []), uid];
      await yaz("aile:" + aid, aile);
      return res.status(200).json({ uid, token, rol, kod: rol === "takipci" ? aile.kod : undefined, kodBitis: rol === "takipci" ? aile.kodBitis : undefined, takipciAcik: aile.takipciAcik });
    }

    const g = await giris(b);
    if (!g) return res.status(401).json({ hata: "Aile grubuna bağlantı bulunamadı. Yeniden katılman gerekebilir.", cikis: true });
    const { uid, u } = g;

    if (islem === "push") {
      const a = b.abonelik;
      if (!a || typeof a.endpoint !== "string" || !/^https:\/\//.test(a.endpoint) || !a.keys?.p256dh || !a.keys?.auth) return res.status(400).json({ hata: "Bildirim aboneliği okunamadı." });
      u.push = { endpoint: a.endpoint.slice(0, 1000), keys: { p256dh: String(a.keys.p256dh).slice(0, 200), auth: String(a.keys.auth).slice(0, 100) } };
      await yaz("uye:" + uid, u);
      return res.status(200).json({ tamam: true });
    }

    if (islem === "senk") {
      const o = b.ozet || {};
      if (o && Array.isArray(o.ilaclar)) {
        u.ozet = {
          pid: temiz(o.pid, 20), tz: Math.max(-720, Math.min(840, Number.isFinite(Number(o.tz)) ? Number(o.tz) : 180)),
          once: (Array.isArray(o.once) ? o.once : []).map(Number).filter(n => n > 0 && n <= 240).slice(0, 4),
          ilaclar: o.ilaclar.slice(0, 40).map(ilacTemiz),
          // Bu telefondaki diğer profiller (annem, çocuğum…): sadece bu telefona hatırlatma için; aileyle paylaşılmaz
          ek: (Array.isArray(o.ek) ? o.ek : []).slice(0, 8).map(e => ({ pid: temiz(e?.pid, 20), ilaclar: (Array.isArray(e?.ilaclar) ? e.ilaclar : []).slice(0, 40).map(m => ({ ...ilacTemiz(m), gizli: undefined })) })).filter(e => e.pid && e.ilaclar.length),
          kayit: {}
        };
        for (const [gun, gv] of Object.entries(o.kayit || {}).slice(-8)) {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(gun)) continue;
          u.ozet.kayit[gun] = {};
          for (const [k, v] of Object.entries(gv || {}).slice(0, 300)) if (v && (v.d === "ok" || v.d === "skip")) u.ozet.kayit[gun][temiz(k, 40)] = { d: v.d, t: Number(v.t) || 0 };
        }
        if (!u.ilk) u.ilk = Date.now();
        if (o.gecikme) u.gecikme = Math.max(10, Math.min(180, Number(o.gecikme) || 30));
        u.guncel = Date.now();
        await yaz("uye:" + uid, u);
      }
      if (AKSAM.includes(b.aksam) && u.aksam !== b.aksam) { u.aksam = b.aksam; await yaz("uye:" + uid, u); }
      if ((b.dil === "tr" || b.dil === "en") && u.dil !== b.dil) { u.dil = b.dil; await yaz("uye:" + uid, u); }
      const aile = await oku("aile:" + u.aid);
      let uyeler = [];
      if (aile && u.rol === "takipci") {
        for (const id of aile.uyeler || []) {
          if (id === uid) continue;
          const x = await oku("uye:" + id);
          if (x) uyeler.push({ id, ...durumOzeti(x) });
        }
      }
      const tk = u.rol === "takipci";
      return res.status(200).json({ rol: u.rol, kod: tk ? gecerliKod(aile) : undefined, kodBitis: tk ? (aile?.kodBitis || 0) : undefined, uzak: u.uzak || {}, uyeler, uyeSayisi: (aile?.uyeler || []).length });
    }

    if (islem === "aldim") {
      const gun = temiz(b.gun, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(gun)) return res.status(400).json({ hata: "Gün okunamadı." });
      u.uzak = u.uzak || {};
      const sinirGun = gunKaydir(gun, -8);   // son 8 günü tut (ay başında dünkü kayıtlar silinmesin)
      for (const k of Object.keys(u.uzak)) if (k < sinirGun) delete u.uzak[k];
      u.uzak[gun] = u.uzak[gun] || {};
      for (const k of (Array.isArray(b.anahtarlar) ? b.anahtarlar : []).slice(0, 10)) u.uzak[gun][temiz(k, 40)] = { d: "ok", t: Date.now() };
      u.sonAldim = Date.now();
      await yaz("uye:" + uid, u);
      return res.status(200).json({ tamam: true });
    }

    if (islem === "yeniKod") {
      if (u.rol !== "takipci") return res.status(403).json({ hata: "Davet kodunu sadece grubu kuran kişi yenileyebilir." });
      const sinir = await sinirKontrol(req, "aile-kod", 20, 3);
      if (sinir) return res.status(429).json({ hata: sinir });
      const aile = await oku("aile:" + u.aid);
      if (!aile) return res.status(404).json({ hata: "Aile grubu bulunamadı.", cikis: true });
      if ((aile.uyeler || []).length >= 12) return res.status(400).json({ hata: "Bu grup dolu." });
      await kodVer(u.aid, aile);
      await yaz("aile:" + u.aid, aile);
      return res.status(200).json({ kod: aile.kod, kodBitis: aile.kodBitis });
    }

    if (islem === "devral") {
      // Yedekten ya da taşıma koduyla gelen telefon bu kimliği devralır. Şifre yenilenir: eski telefonun elindeki
      // şifre geçersiz olur, bir sonraki bağlantısında gruptan çıkarılır ve aynı kişiye iki telefondan bildirim gitmez.
      u.token = crypto.randomBytes(18).toString("base64url");
      delete u.push; delete u.push403;   // yeni telefon kendi aboneliğini kaydedecek
      await yaz("uye:" + uid, u);
      return res.status(200).json({ token: u.token, rol: u.rol });
    }

    if (islem === "ayril") {
      const aile = await oku("aile:" + u.aid);
      if (aile) {
        aile.uyeler = (aile.uyeler || []).filter(x => x !== uid);
        if (!aile.uyeler.length) { await sil("aile:" + u.aid); if (aile.kod) await sil("kod:" + aile.kod); await kumeCikar("aileler", u.aid); }
        else await yaz("aile:" + u.aid, aile);
      }
      await sil("uye:" + uid);
      return res.status(200).json({ tamam: true });
    }

    return res.status(400).json({ hata: "Bilinmeyen işlem." });
  } catch (e) {
    console.error("Aile servisi:", e?.message);
    return res.status(500).json({ hata: "Şu an bağlanılamadı. Biraz sonra tekrar dene." });
  }
}
