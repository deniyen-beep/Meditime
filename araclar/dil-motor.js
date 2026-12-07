// ---- Çeviri motoru ----
// Uygulama Türkçe yazılır; İngilizce seçiliyse ekrana gelen her yazı burada sözlükten çevrilir.
// Sözlükte tam karşılığı olan cümleler doğrudan, içinde sayı/saat/ad olanlar kalıpla çevrilir.
(() => {
  const { tam, desen } = window.CEVIRI;
  const kaliplar = desen.map(([re, en, ipucu]) => [new RegExp(re), en, ipucu]);
  const hafiza = new Map();
  const HARF = /[A-Za-zÇĞİÖŞÜçğıöşü]/;
  function bul(t) {
    if (Object.prototype.hasOwnProperty.call(tam, t)) return tam[t];
    if (hafiza.has(t)) return hafiza.get(t);
    let sonuc = null;
    for (const [re, en, ipucu] of kaliplar) {
      if (ipucu && !t.includes(ipucu)) continue;
      const m = t.match(re);
      if (!m) continue;
      // Kalıp, " · " ile birleştirilmiş birkaç yazıyı tek değişken gibi yutmasın
      if (!re.source.includes("·") && m.slice(1).some(x => x.includes(" · "))) continue;
      const g = m.slice(1).map(x => { const y = HARF.test(x) ? bul(x) : null; return y == null ? x : y; });
      let i = 0;
      sonuc = en.replace(/\{(\d*)\}/g, (_, n) => g[n === "" ? i++ : +n] ?? "");
      break;
    }
    // "Kadın · 64 yaş · 165 cm" gibi birleştirilmiş yazılar: parça parça çevir
    if (sonuc == null && t.includes(" · ")) {
      const p = t.split(" · "), c = p.map(x => bul(x) ?? x);
      if (c.some((x, i) => x !== p[i])) sonuc = c.join(" · ");
    }
    if (hafiza.size > 5000) hafiza.clear();
    hafiza.set(t, sonuc);
    return sonuc;
  }
  function cevir(s) {
    if (s == null) return s;
    s = String(s);
    const yz = s.match(/^(\s*)%\s?(\d+(?:[.,]\d+)?)(\s*)$/);
    if (yz) return yz[1] + yz[2] + "%" + yz[3];
    if (!HARF.test(s)) return s;
    const m = s.match(/^(\s*)([\s\S]*?)(\s*)$/), t = m[2].replace(/\s+/g, " ");
    const yuzde = t.match(/^%\s?(\d+(?:[.,]\d+)?)$/);
    if (yuzde) return m[1] + yuzde[1] + "%" + m[3];
    const r = bul(t);
    return r == null ? s : m[1] + r + m[3];
  }
  window.cevir = cevir;

  const ATLA = new Set(["SCRIPT", "STYLE", "TEXTAREA", "INPUT", "SELECT", "OPTION"]);
  const NITELIK = ["placeholder", "aria-label", "title", "alt"];
  // Çevirdiğimiz yazıyı bir daha çevirmeyelim ("Sa" → "Sat" → ... gibi zincirleri önler)
  const bizim = new WeakMap();
  function metin(n) {
    const p = n.parentNode;
    if (!p || ATLA.has(p.nodeName) || (p.closest && p.closest("[data-cevirme]"))) return;
    if (bizim.get(n) === n.nodeValue) return;
    const y = cevir(n.nodeValue);
    if (y !== n.nodeValue) { n.nodeValue = y; bizim.set(n, y); }
  }
  function nitelik(el) {
    let b = bizim.get(el);
    for (const a of NITELIK) {
      const v = el.getAttribute(a);
      if (!v || (b && b[a] === v)) continue;
      const y = cevir(v);
      if (y !== v) { el.setAttribute(a, y); if (!b) bizim.set(el, b = {}); b[a] = y; }
    }
  }
  function agac(kok) {
    if (kok.nodeType === 3) return metin(kok);
    if (kok.nodeType !== 1 || ATLA.has(kok.nodeName) && kok.nodeName !== "SELECT") {
      if (kok.nodeType === 1) nitelik(kok);
      return;
    }
    nitelik(kok);
    if (kok.nodeName === "SELECT") { for (const o of kok.options) { const y = cevir(o.text); if (y !== o.text) o.text = y; } return; }
    const w = document.createTreeWalker(kok, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      if (n.nodeType === 3) metin(n);
      else { nitelik(n); if (n.nodeName === "SELECT") for (const o of n.options) { const y = cevir(o.text); if (y !== o.text) o.text = y; } }
    }
  }
  new MutationObserver(kayitlar => {
    for (const k of kayitlar) {
      if (k.type === "childList" && k.target.nodeType === 1 && k.target.nodeName === "TITLE") continue;
      if (k.type === "childList") k.addedNodes.forEach(agac);
      else if (k.type === "characterData") metin(k.target);
      else if (k.type === "attributes" && k.target.nodeType === 1) nitelik(k.target);
    }
  }).observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: NITELIK });

  // Açılan pencereler (onay, soru, uyarı) ve sayfa başlığı
  const onayla = window.confirm.bind(window), sor = window.prompt.bind(window), uyar = window.alert.bind(window);
  window.confirm = m => onayla(cevir(m));
  window.prompt = (m, v) => sor(cevir(m), v);
  window.alert = m => uyar(cevir(m));
  document.title = "MediTime · Never Forget Your Medicines";
})();
