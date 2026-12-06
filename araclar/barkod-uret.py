#!/usr/bin/env python3
"""TİTCK "Ruhsatlı Beşeri Tıbbi Ürünler Listesi" Excel dosyasından karekod/barkod arama dosyaları üretir.

Kullanım:
    python3 araclar/barkod-uret.py RuhsatliListe.xlsx

Liste: https://www.titck.gov.tr/dinamikmodul/85 (her hafta güncellenir)

Çıktı: barkod/00.json … barkod/99.json
  Barkodun son iki hanesine göre 100 küçük dosya. Uygulama sadece okutulan kutunun
  dosyasını indirir; arama telefonda yapılır, okutulan ilaç sunucuya gönderilmez.
  Her kayıt: barkod → [ad, güç, şekil, kutudaki adet, etken madde, resmî ürün adı]
"""
import json
import re
import sys
from pathlib import Path

import openpyxl

KOK = Path(__file__).resolve().parent.parent
CIKTI = KOK / "barkod"

# Uygulamadaki ilaç şekilleri (index.html → FORMLAR); sıra önemli: özel olan önce
SEKIL = [
    (r"YUMUŞAK KAPSÜL|YUMUSAK KAPSUL", "yumusak"),
    (r"İNHALASYON|INHALASYON|İNHALER|INHALER|İNHALASYONLUK", "inhaler"),
    (r"KAPSÜL|KAPSUL", "kapsul"),
    (r"FİLM KAPLI TABLET|FILM KAPLI TABLET|FİLM TABLET|FILM TABLET", "oval"),
    (r"TABLET|DRAJE|PASTİL|PASTIL", "tablet"),
    (r"ŞURUP|SURUP|SÜSPANSİYON|SUSPANSIYON|ORAL ÇÖZELTİ|ORAL COZELTI|ŞERBET|ELİKSİR", "surup"),
    (r"DAMLA", "damla"),
    (r"ENJEKSİYON|ENJEKSIYON|ENJEKTÖR|KALEM|FLAKON|AMPUL|İNFÜZYON|INFUZYON|İ\.V\.|I\.V\.", "igne"),
    (r"KREM|MERHEM|JEL|POMAD|LOSYON|KÖPÜK|TOPİKAL|TOPIKAL|ŞAMPUAN", "krem"),
    (r"SAŞE|SASE|GRANÜL|GRANUL|TOZ", "sase"),
]
# Kutudaki adet sadece sayılabilen şekiller için stok olarak işe yarar
SAYILIR = {"TABLET": "tablet", "FİLM TABLET": "tablet", "KAPSÜL": "kapsül", "KAPSUL": "kapsül", "SAŞE": "saşe", "SASE": "saşe",
           "DRAJE": "tablet", "EFERVESAN TABLET": "tablet", "PASTİL": "pastil", "ÇİĞNEME TABLETİ": "tablet"}
GUC = re.compile(
    r"%\s?\d+(?:[.,]\d+)?"
    r"|\d+(?:[.,]\d+)?(?:\s?/\s?\d+(?:[.,]\d+)?)*\s?(?:MG|MCG|µG|MİKROGRAM|MIKROGRAM|G|ML|IU|İU|Ü|ÜNİTE|UNITE|U)\b"
    r"(?:\s?/\s?\d*(?:[.,]\d+)?\s?(?:MG|MCG|IU|ML|G|DOZ|SAAT|PUF|DAMLA)\b)?"
)
DUR = re.compile(r"\b(" + "|".join([
    "FİLM", "FILM", "TABLET", "KAPSÜL", "KAPSUL", "ŞURUP", "SURUP", "DAMLA", "KREM", "MERHEM", "JEL", "ENJEKSİYON", "ENJEKSIYON",
    "SÜSPANSİYON", "SUSPANSIYON", "ÇÖZELTİ", "COZELTI", "İNHALASYON", "INHALASYON", "SPREY", "SAŞE", "SASE", "TOZ", "GRANÜL",
    "EFERVESAN", "ORAL", "DRAJE", "FORT", "PLUS"]) + r")\b")


def kucuk(s):
    """Türkçe uyumlu küçük harf. Marka adlarındaki I çoğunlukla Latince i'dir (CORASPIN → Coraspin)."""
    return s.replace("İ", "i").replace("I", "i").lower()


def bas_buyuk(s):
    out = []
    for w in kucuk(s).split():
        out.append(("İ" if w[0] == "i" else w[0].upper()) + w[1:])
    return " ".join(out)


def ayristir(tam):
    tam = re.sub(r"\s+", " ", str(tam or "").replace("\xa0", " ")).strip()
    urun, paket = (tam.rsplit(", ", 1) + [""])[:2] if ", " in tam else (tam, "")
    u = urun.upper()
    g = GUC.search(u)
    guc = ""
    if g:
        guc = g.group(0)
        guc = re.sub(r"\s?/\s?", "/", guc)
        guc = re.sub(r"(\d)\s?(MG|MCG|µG|G|ML|IU|İU|Ü|ÜNİTE|U)\b", r"\1 \2", guc)
        guc = re.sub(r"%\s+", "%", kucuk(guc).replace("iu", "IU").replace(".", ","))
    # Marka: başta, ilk sayıdan ya da şekil kelimesinden önceki kısım
    marka = u
    kes = [x.start() for x in (g, DUR.search(u), re.search(r"\d", u)) if x]
    if kes:
        marka = u[:min(kes)]
    marka = marka.strip(" -,%")
    if not marka:  # "% 0,4 LIDODEKS ..." gibi güçle başlayanlar
        sonra = u[g.end():] if g else u
        d = DUR.search(sonra)
        marka = (sonra[:d.start()] if d else sonra).strip(" -,%")
    ad = bas_buyuk(marka)[:40] or bas_buyuk(urun)[:40]
    sekil = next((k for desen, k in SEKIL if re.search(desen, u)), "tablet")
    adet = None
    m = re.match(r"(\d+)\s+(.+)$", paket.upper())
    if m:
        birim = m.group(2).strip()
        if (birim in SAYILIR or (birim == "ADET" and sekil in ("tablet", "oval", "kapsul", "yumusak", "sase"))) and 0 < int(m.group(1)) < 2000:
            adet = int(m.group(1))
    return ad, guc[:20], sekil, adet, tam


def main(yol):
    wb = openpyxl.load_workbook(yol, read_only=True)
    ws = wb.worksheets[0]
    parcalar = {f"{i:02d}": {} for i in range(100)}
    n = 0
    for r in ws.iter_rows(min_row=3, values_only=True):
        barkod, urun, etken = r[1], r[2], r[3]
        if not barkod or not urun:
            continue
        b = re.sub(r"\D", "", str(barkod))
        if len(b) not in (8, 12, 13, 14):
            continue
        b = b.zfill(13)[-13:] if len(b) == 14 else b.zfill(13)
        ad, guc, sekil, adet, tam = ayristir(urun)
        etken = re.sub(r"\s+", " ", str(etken or "")).strip()[:80]
        parcalar[b[-2:]][b] = [ad, guc, sekil, adet, etken, tam[:120]]
        n += 1
    CIKTI.mkdir(exist_ok=True)
    for k, v in parcalar.items():
        (CIKTI / f"{k}.json").write_text(json.dumps(v, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"{n} ürün yazıldı → {CIKTI}")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
