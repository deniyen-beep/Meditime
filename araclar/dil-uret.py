#!/usr/bin/env python3
"""İngilizce sözlüğü (dil/en.js) üretir.

Kullanım:
    python3 araclar/dil-uret.py dil/en.tsv

en.tsv: her satır "Türkçe<TAB>English". {} uygulamadaki değişken yerleri (sayı, saat, ad) demektir.
İngilizcede sıra değişiyorsa {0}, {1} yazılabilir. Başı ya da sonu {} olan satırlarda {} çoğunlukla
bir simgedir; İngilizcede yazılmadıysa simgesiz hâli de eklenir.
"""
import json, re, sys
from pathlib import Path

KOK = Path(__file__).resolve().parent.parent

def main(yol):
    tam, desen = {}, []
    for satir in Path(yol).read_text(encoding="utf-8").splitlines():
        if not satir.strip() or satir.startswith("#") or "\t" not in satir:
            continue
        tr, en = satir.split("\t", 1)
        tr, en = tr.strip(), en.strip()
        if not tr or not en or tr == en:
            continue
        n_tr, n_en = tr.count("{}"), len(re.findall(r"\{\d*\}", en))
        # Baştaki / sondaki simge yeri İngilizcede yoksa simgesiz anahtar kullan
        while n_tr > n_en and (tr.startswith("{} ") or tr.endswith(" {}")):
            tr = tr[3:] if tr.startswith("{} ") else tr[:-3]
            n_tr -= 1
        if n_tr == 0:
            tam[tr] = en
            continue
        harf = re.sub(r"\{\}|[^A-Za-zÇĞİÖŞÜçğıöşü]", "", tr)
        if len(harf) < 3:  # "{} sa{}" gibi kısa kalıplar başka kelimeleri bozar
            continue
        parcalar = tr.split("{}")
        re_ = "^" + "(.+?)".join(re.escape(p) for p in parcalar) + "$"
        ipucu = max(parcalar, key=len).strip()
        desen.append([re_, en, ipucu])
    # Uzun ve özgül desenler önce denensin
    desen.sort(key=lambda d: -len(d[2]))
    motor = (KOK / "araclar" / "dil-motor.js").read_text(encoding="utf-8")
    cikti = ("// Bu dosya araclar/dil-uret.py ile üretilir; elle düzenleme, dil/en.tsv'yi düzenle.\n"
             f"window.CEVIRI = {{ tam: {json.dumps(tam, ensure_ascii=False, separators=(',', ':'))},\n"
             f"desen: {json.dumps(desen, ensure_ascii=False, separators=(',', ':'))} }};\n" + motor)
    (KOK / "dil" / "en.js").write_text(cikti, encoding="utf-8")
    print(f"{len(tam)} cümle, {len(desen)} kalıp → dil/en.js")

if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
