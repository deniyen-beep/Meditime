// Basit kullanım sınırı (kişi başına, IP adresine göre).
// İki katman: önce sunucunun belleği (hızlı), sonra Redis (bütün sunucular için ortak sayaç).
// IP adresi Redis'e açık yazılmaz, karıştırılmış (hash) hali kullanılır ve en geç 1 gün sonra silinir.
import crypto from "node:crypto";
import { depoHazir, say } from "./_depo.js";

const kayitlar = new Map();
const TUZ = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || "meditime";
const GUN_MESAJ = "Bugünlük hakkın doldu. Yarın tekrar gel! 🌙";
const DK_MESAJ = "Biraz yavaşla şef 🙂 Bir dakika sonra tekrar dene.";

export function ipAl(req) {
  const xf = req.headers?.["x-forwarded-for"];
  return (Array.isArray(xf) ? xf[0] : String(xf || "")).split(",")[0].trim() || req.socket?.remoteAddress || "bilinmiyor";
}

function bellekKontrol(anahtar, gunluk, dakika) {
  const simdi = Date.now();
  const gun = new Date().toISOString().slice(0, 10);
  let k = kayitlar.get(anahtar);
  if (!k || k.gun !== gun) k = { gun, sayi: 0, son: [] };
  k.son = k.son.filter(t => simdi - t < 60000);
  if (k.sayi >= gunluk) return GUN_MESAJ;
  if (k.son.length >= dakika) return DK_MESAJ;
  k.sayi++; k.son.push(simdi);
  kayitlar.set(anahtar, k);
  if (kayitlar.size > 5000) { for (const [a, v] of kayitlar) if (v.gun !== gun) kayitlar.delete(a); }
  return null;
}

// tur: işlemin adı; gunluk: günlük hak; dakika: 1 dakikadaki hak. Sınır aşıldıysa mesaj, değilse null döner.
export async function sinirKontrol(req, tur, gunluk, dakika) {
  const ip = ipAl(req);
  const b = bellekKontrol(`${tur}:${ip}`, gunluk, dakika);
  if (b || !depoHazir()) return b;
  try {
    const kim = crypto.createHash("sha256").update(TUZ + ":" + ip).digest("base64url").slice(0, 16);
    const gun = new Date().toISOString().slice(0, 10), dk = Math.floor(Date.now() / 60000);
    const [g, d] = await Promise.all([say(`s:${tur}:${kim}:${gun}`, 90000), say(`s:${tur}:${kim}:${dk}`, 120)]);
    if (g > gunluk) return GUN_MESAJ;
    if (d > dakika) return DK_MESAJ;
  } catch (e) { console.error("Sınır sayacı:", e?.message); }  // Redis'e ulaşılamazsa kullanıcıyı engelleme
  return null;
}
