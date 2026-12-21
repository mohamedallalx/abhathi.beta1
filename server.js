#!/usr/bin/env node
/**
 * خادم «أبحاثي» — بلا أي اعتماديات (Node 18+ فقط).
 *  - يقدّم ملفات الواجهة الموجودة في جذر المستودع بقائمة سماح محددة.
 *  - يحفظ مفتاح API على الخادم فقط ويمرّر طلبات الذكاء الاصطناعي عبر /api/ai (المفتاح لا يصل للمتصفح أبدًا).
 *  - قاعدة الأسئلة (data/questions.json) مستقلة عن كود الواجهة وتُدار من لوحة المسؤول.
 *
 * متغيرات البيئة (كلها اختيارية):
 *   PORT, DATA_DIR, ADMIN_PASSWORD, ANTHROPIC_API_KEY (احتياطي إن لم يُدخل المسؤول مفتاحًا), ANTHROPIC_BASE_URL
 */
"use strict";
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, "data"));
const PUBLIC_DIR = __dirname;
const STATIC_FILES = new Set(["index.html", "style.css", "app.js", "ai.js", "catalog.js", "docx.js", "zip.js", "config.js"]);
const UPSTREAM = (process.env.ANTHROPIC_BASE_URL || "https://api.anthropic.com").replace(/\/$/, "");
fs.mkdirSync(DATA_DIR, { recursive: true });

/* ---------- تخزين JSON آمن ---------- */
const file = (n) => path.join(DATA_DIR, n);
function readJson(name, fallback) {
  try { return JSON.parse(fs.readFileSync(file(name), "utf8")); } catch (e) { return fallback; }
}
function writeJson(name, obj, mode) {
  const tmp = file(name + "." + process.pid + ".tmp");
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), { mode: mode || 0o644 });
  fs.renameSync(tmp, file(name));
}

/* ---------- الإعدادات (المفتاح هنا فقط) ---------- */
const DEFAULT_CFG = { provider: "anthropic", model: "claude-sonnet-5-5", maxTokens: 4000, apiKey: "", lastTest: null, usage: { calls: 0, inputTokens: 0, outputTokens: 0 } };
let cfg = Object.assign({}, DEFAULT_CFG, readJson("config.json", {}));
cfg.usage = Object.assign({}, DEFAULT_CFG.usage, cfg.usage);
const saveCfg = () => writeJson("config.json", cfg, 0o600);
const activeKey = () => cfg.apiKey || process.env.ANTHROPIC_API_KEY || "";
const keySource = () => (cfg.apiKey ? "admin" : process.env.ANTHROPIC_API_KEY ? "env" : "none");

/* ---------- كلمة مرور المسؤول (تُخزَّن مجزّأة فقط) ---------- */
function hashPw(pw, salt) { return crypto.scryptSync(pw, salt, 64).toString("hex"); }
let admin = readJson("admin.json", null);
if (process.env.ADMIN_PASSWORD) {
  const salt = crypto.randomBytes(16).toString("hex");
  admin = { salt, hash: hashPw(process.env.ADMIN_PASSWORD, salt), fromEnv: true };
} else if (!admin) {
  const pw = crypto.randomBytes(9).toString("base64url");
  const salt = crypto.randomBytes(16).toString("hex");
  admin = { salt, hash: hashPw(pw, salt) };
  writeJson("admin.json", admin, 0o600);
  console.log("\n==============================================");
  console.log(" ADMIN PASSWORD (shown once only / تظهر مرة واحدة فقط): " + pw);
  console.log(" لتحديدها بنفسك شغّل الخادم مع ADMIN_PASSWORD=...");
  console.log("==============================================\n");
}
const checkPw = (pw) => {
  const a = Buffer.from(hashPw(String(pw || ""), admin.salt), "hex"), b = Buffer.from(admin.hash, "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

/* ---------- الجلسات والحدود ---------- */
const sessions = new Map(); // token -> expiry
const SESSION_MS = 8 * 3600 * 1000;
const buckets = new Map();
function limited(key, max, windowMs) {
  const now = Date.now(), arr = (buckets.get(key) || []).filter((t) => now - t < windowMs);
  if (arr.length >= max) { buckets.set(key, arr); return true; }
  arr.push(now); buckets.set(key, arr); return false;
}
setInterval(() => { const n = Date.now(); sessions.forEach((v, k) => { if (v < n) sessions.delete(k); }); buckets.forEach((v, k) => { if (!v.length || n - v[v.length - 1] > 3600e3) buckets.delete(k); }); }, 600e3).unref();

const parseCookies = (req) => Object.fromEntries((req.headers.cookie || "").split(";").map((c) => c.trim().split("=")).filter((p) => p[0]).map((p) => [p[0], decodeURIComponent(p[1] || "")]));
const isAdmin = (req) => { const t = parseCookies(req).abh_admin; const e = t && sessions.get(t); return !!(e && e > Date.now()); };
const clientIp = (req) => req.socket.remoteAddress || "local";

/* ---------- قاعدة الأسئلة ---------- */
// الشكل: { "<subjectId>" أو "second_language:<lang>": [ { id, text, subs: [ { id, text } ] } ] }
const newId = () => crypto.randomBytes(6).toString("hex");
function cleanQuestions(list) {
  if (!Array.isArray(list)) throw new Error("صيغة غير صالحة");
  const seen = new Set();
  return list.map((m) => {
    const text = String((m && m.text) || "").trim();
    if (!text) return null;
    const id = m.id && !seen.has(m.id) ? String(m.id) : newId(); seen.add(id);
    const sseen = new Set();
    const subs = (Array.isArray(m.subs) ? m.subs : []).map((s) => {
      const st = String((s && s.text) || "").trim(); if (!st) return null;
      const sid = s.id && !sseen.has(s.id) ? String(s.id) : newId(); sseen.add(sid);
      return { id: sid, text: st.slice(0, 600) };
    }).filter(Boolean);
    return { id, text: text.slice(0, 600), subs };
  }).filter(Boolean);
}
function loadQuestions() {
  let seeded = {};
  try {
    seeded = JSON.parse(fs.readFileSync(path.join(__dirname, "seed", "questions.json"), "utf8"));
  } catch (e) {}
  const saved = readJson("questions.json", {});
  return Object.assign({}, seeded, saved && typeof saved === "object" ? saved : {});
}
const VALID_KEY = /^[a-z_]{2,30}(:[a-z]{2})?$/;

/* ---------- مساعدات HTTP ---------- */
const MIME = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon" };
function send(res, status, body, headers) {
  const h = Object.assign({ "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Cache-Control": "no-store" }, headers || {});
  if (typeof body === "object" && !Buffer.isBuffer(body)) { h["Content-Type"] = "application/json; charset=utf-8"; body = JSON.stringify(body); }
  res.writeHead(status, h); res.end(body);
}
function readBody(req, max) {
  return new Promise((resolve, reject) => {
    let n = 0; const chunks = [];
    req.on("data", (c) => { n += c.length; if (n > max) { reject(Object.assign(new Error("الطلب كبير جدًا"), { status: 413 })); req.destroy(); } else chunks.push(c); });
    req.on("end", () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {}); } catch (e) { reject(Object.assign(new Error("JSON غير صالح"), { status: 400 })); } });
    req.on("error", reject);
  });
}
const APP_ORIGINS = new Set((process.env.APP_ORIGINS || "").split(",").map((x) => x.trim()).filter(Boolean));
function allowedOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return false;
  if (APP_ORIGINS.has(origin)) return true;
  try { return new URL(origin).host === req.headers.host; } catch (e) { return false; }
}
function corsHeaders(req) {
  const origin = req.headers.origin;
  if (!origin || !allowedOrigin(req)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Credentials": "true",
    "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Vary": "Origin"
  };
}
const scrub = (s) => { let t = String(s == null ? "" : s); const k = activeKey(); if (k) t = t.split(k).join("[مخفي]"); return t.replace(/sk-ant-[A-Za-z0-9_\-]+/g, "[مخفي]"); };

/* ---------- الاتصال بالمزوّد ---------- */
async function callProvider(body) {
  const key = activeKey();
  if (!key) { const e = new Error("الذكاء الاصطناعي غير مُعدّ بعد. يجب على المسؤول إضافة مفتاح API من لوحة التحكم."); e.status = 503; throw e; }
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 120000);
  let res;
  try {
    res = await fetch(UPSTREAM + "/v1/messages", {
      method: "POST", signal: ctl.signal,
      headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
      body: JSON.stringify(body)
    });
  } catch (e) { const er = new Error(e && e.name === "AbortError" ? "انتهت مهلة الاتصال بخدمة الذكاء الاصطناعي." : "تعذّر الوصول إلى خدمة الذكاء الاصطناعي."); er.status = 502; throw er; }
  finally { clearTimeout(timer); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    let m = "خطأ من خدمة الذكاء الاصطناعي (" + res.status + ").";
    if (res.status === 401) m = "مفتاح API غير صحيح أو منتهي الصلاحية. حدّثه من لوحة المسؤول.";
    else if (res.status === 403) m = "المفتاح لا يملك صلاحية استخدام هذا النموذج.";
    else if (res.status === 404) m = "النموذج المحدد غير موجود. راجع اسم النموذج في الإعدادات.";
    else if (res.status === 429) m = "تجاوزت حدّ الاستخدام لدى المزوّد. أعد المحاولة بعد قليل.";
    else if (res.status === 529 || res.status >= 500) m = "خدمة الذكاء الاصطناعي مشغولة حاليًا.";
    else if (res.status === 400 && data.error && data.error.message) m += " " + scrub(data.error.message).slice(0, 200);
    const e = new Error(m); e.status = res.status === 401 || res.status === 403 ? 502 : res.status === 429 ? 429 : 502; e.upstream = res.status; throw e;
  }
  if (data.usage) { cfg.usage.calls++; cfg.usage.inputTokens += data.usage.input_tokens || 0; cfg.usage.outputTokens += data.usage.output_tokens || 0; saveCfg(); }
  return data;
}

const errorLog = [];
const logErr = (scope, e) => { errorLog.unshift({ at: new Date().toISOString(), scope, message: scrub(e && e.message) }); errorLog.length = Math.min(errorLog.length, 30); };

/* ---------- المسارات ---------- */
async function api(req, res, url) {
  const p = url.pathname, m = req.method;
  const origin = req.headers.origin;
  if (origin && !allowedOrigin(req)) return send(res, 403, { error: "مصدر غير مسموح" });
  if (m !== "GET" && !origin) return send(res, 403, { error: "يجب إرسال الطلب من الموقع المسموح" });
  const ch = corsHeaders(req);
  Object.keys(ch).forEach((k) => res.setHeader(k, ch[k]));
  if (m === "OPTIONS") return send(res, 204, "");


  if (p === "/api/status" && m === "GET") return send(res, 200, { aiReady: !!activeKey() }); // لا يُرجع أي جزء من المفتاح
  if (p === "/api/questions" && m === "GET") return send(res, 200, { questions: loadQuestions() });

  if (p === "/api/ai" && m === "POST") {
    if (limited("ai:" + clientIp(req), 90, 60e3)) return send(res, 429, { error: "طلبات كثيرة، حاول بعد قليل." });
    const b = await readBody(req, 300 * 1024);
    const system = String(b.system || "").slice(0, 20000), user = String(b.user || "").slice(0, 60000);
    if (!user) return send(res, 400, { error: "الطلب فارغ" });
    const max = Math.max(100, Math.min(Number(b.maxTokens) || cfg.maxTokens, 8000));
    try {
      const d = await callProvider({ model: cfg.model, max_tokens: max, system, messages: [{ role: "user", content: user }] });
      const text = (d.content || []).map((x) => (x.type === "text" ? x.text : "")).join("").trim();
      return send(res, 200, { text, usage: { input: (d.usage && d.usage.input_tokens) || 0, output: (d.usage && d.usage.output_tokens) || 0 } });
    } catch (e) { logErr("ai", e); return send(res, e.status || 502, { error: scrub(e.message) }); }
  }

  /* ----- المسؤول ----- */
  if (p === "/api/admin/login" && m === "POST") {
    if (limited("login:" + clientIp(req), 6, 600e3)) return send(res, 429, { error: "محاولات كثيرة، حاول بعد 10 دقائق." });
    const b = await readBody(req, 4096);
    if (!checkPw(b.password)) return send(res, 401, { error: "كلمة المرور غير صحيحة" });
    const t = crypto.randomBytes(32).toString("hex"); sessions.set(t, Date.now() + SESSION_MS);
    return send(res, 200, { ok: true }, { "Set-Cookie": "abh_admin=" + t + "; HttpOnly; SameSite=" + ((req.headers["x-forwarded-proto"] === "https" || req.socket.encrypted) ? "None; Secure" : "Lax") + "; Path=/; Max-Age=" + SESSION_MS / 1000 });
  }
  if (p === "/api/admin/logout" && m === "POST") {
    const t = parseCookies(req).abh_admin; if (t) sessions.delete(t);
    return send(res, 200, { ok: true }, { "Set-Cookie": "abh_admin=; HttpOnly; SameSite=" + ((req.headers["x-forwarded-proto"] === "https" || req.socket.encrypted) ? "None; Secure" : "Lax") + "; Path=/; Max-Age=0" });
  }
  if (p === "/api/admin/me" && m === "GET") return send(res, 200, { admin: isAdmin(req) });

  if (p.startsWith("/api/admin/")) {
    if (!isAdmin(req)) return send(res, 401, { error: "يلزم تسجيل دخول المسؤول" });

    if (p === "/api/admin/ai" && m === "GET") return send(res, 200, { provider: cfg.provider, model: cfg.model, maxTokens: cfg.maxTokens, hasKey: !!activeKey(), keySource: keySource(), lastTest: cfg.lastTest, usage: cfg.usage, errors: errorLog });
    if (p === "/api/admin/ai" && m === "PUT") {
      const b = await readBody(req, 8192);
      if (b.provider !== undefined) { if (b.provider !== "anthropic") return send(res, 400, { error: "المزوّد غير مدعوم" }); cfg.provider = b.provider; }
      if (b.model !== undefined) { const mo = String(b.model).trim(); if (!/^[\w.\-:]{3,80}$/.test(mo)) return send(res, 400, { error: "اسم النموذج غير صالح" }); cfg.model = mo; }
      if (b.maxTokens !== undefined) { const n = Number(b.maxTokens); if (!Number.isInteger(n) || n < 500 || n > 8000) return send(res, 400, { error: "الحد الأقصى للرموز بين 500 و8000" }); cfg.maxTokens = n; }
      if (b.apiKey !== undefined) {
        const k = String(b.apiKey).trim();
        if (k.length < 20 || /\s/.test(k)) return send(res, 400, { error: "المفتاح يبدو غير صالح" });
        cfg.apiKey = k; cfg.lastTest = null;
      }
      saveCfg(); return send(res, 200, { ok: true });
    }
    if (p === "/api/admin/ai/key" && m === "DELETE") { cfg.apiKey = ""; cfg.lastTest = null; saveCfg(); return send(res, 200, { ok: true, hasKey: !!activeKey(), keySource: keySource() }); }
    if (p === "/api/admin/ai/test" && m === "POST") {
      let r;
      try { await callProvider({ model: cfg.model, max_tokens: 16, messages: [{ role: "user", content: "ping" }] }); r = { ok: true, at: new Date().toISOString(), message: "الاتصال يعمل." }; }
      catch (e) { r = { ok: false, at: new Date().toISOString(), message: scrub(e.message) }; logErr("test", e); }
      cfg.lastTest = r; saveCfg(); return send(res, 200, r);
    }
    const qm = p.match(/^\/api\/admin\/questions\/([^/]+)$/);
    if (qm && m === "PUT") {
      const key = decodeURIComponent(qm[1]); if (!VALID_KEY.test(key)) return send(res, 400, { error: "مفتاح المادة غير صالح" });
      const b = await readBody(req, 1024 * 1024);
      let list; try { list = cleanQuestions(b.list); } catch (e) { return send(res, 400, { error: e.message }); }
      const all = loadQuestions(); all[key] = list; writeJson("questions.json", all);
      return send(res, 200, { ok: true, list });
    }
    return send(res, 404, { error: "غير موجود" });
  }
  return send(res, 404, { error: "غير موجود" });
}

/* ---------- الملفات الثابتة ---------- */
function serveStatic(req, res, url) {
  let rel;
  try { rel = decodeURIComponent(url.pathname); } catch (e) { return send(res, 400, "Bad request", { "Content-Type": "text/plain" }); }
  if (rel === "/") rel = "/index.html";
  const name = rel.replace(/^\\/+/, "");
  if (name.includes("/") || !STATIC_FILES.has(name)) return send(res, 404, "Not found", { "Content-Type": "text/plain" });
  const full = path.join(PUBLIC_DIR, name);
  fs.readFile(full, (err, buf) => {
    if (err) return send(res, 404, "Not found", { "Content-Type": "text/plain" });
    send(res, 200, buf, { "Content-Type": MIME[path.extname(full)] || "application/octet-stream", "Cache-Control": "no-cache" });
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://" + (req.headers.host || "localhost"));
    if (url.pathname.startsWith("/api/")) return await api(req, res, url);
    if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, "Method not allowed", { "Content-Type": "text/plain" });
    serveStatic(req, res, url);
  } catch (e) {
    if (e.status) return send(res, e.status, { error: e.message });
    logErr("server", e); send(res, 500, { error: "حدث خطأ في الخادم" });
  }
});
server.listen(PORT, "0.0.0.0", () => {
  console.log("Abhathi is running at http://localhost:" + PORT + "  (keep this window open)");
  console.log("AI key: " + (activeKey() ? "set (" + keySource() + ")" : "NOT SET - add it at http://localhost:" + PORT + "/#/admin"));
});
