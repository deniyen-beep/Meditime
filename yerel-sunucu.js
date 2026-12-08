// Yerel test sunucusu (Vercel bunu kullanmaz): `DEPO_BELLEK=1 GEMINI_API_KEY=... npm run dev` → http://localhost:3000
// (Canlıda Vercel kullanılır; bu dosya sadece bilgisayarında denemek için.)
import http from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import takvim from "./api/takvim.js";
import ilac from "./api/ilac.js";
import eczane from "./api/eczane.js";
import aile from "./api/aile.js";

const PORT = process.env.PORT || 3000;
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".mp3": "audio/mpeg", ".webp": "image/webp" };
const API = { takvim, ilac, eczane, aile };

http.createServer(async (req, res) => {
  const ad = (req.url.match(/^\/api\/([a-z]+)/) || [])[1], api = API[ad];
  if (api) {
    req.query = Object.fromEntries(new URL(req.url, "http://x").searchParams);
    let raw = "";
    for await (const chunk of req) raw += chunk;
    try { req.body = raw ? JSON.parse(raw) : {}; } catch { req.body = {}; }
    res.status = code => { res.statusCode = code; return res; };
    res.json = obj => { res.setHeader("Content-Type", "application/json; charset=utf-8"); res.end(JSON.stringify(obj)); };
    return api(req, res);
  }
  const path = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)).replace(/^(\.\.[/\\])+/, "");
  const file = join(process.cwd(), path.endsWith("/") ? path + "index.html" : path);
  try {
    const data = await readFile(file);
    res.writeHead(200, { "Content-Type": TYPES[extname(file)] || "application/octet-stream" });
    res.end(data);
  } catch {
    res.writeHead(404); res.end("Bulunamadı");
  }
}).listen(PORT, () => console.log(`MediTime → http://localhost:${PORT}`));
