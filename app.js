(function () {
  "use strict";
  var C = window.CATALOG, AI = window.AI;
  var ORD = ["الأول", "الثاني", "الثالث", "الرابع", "الخامس", "السادس"];
  var STATUS = { ready: "جارٍ التجهيز", analyzing: "قيد التحليل", writing: "قيد الكتابة", reviewing: "قيد المراجعة", completed: "مكتمل", failed: "فشل ويحتاج إلى إعادة المحاولة" };
  var BUSY = ["ready", "analyzing", "writing", "reviewing"];
  var WEIGHTS = { introduction: 0.08, subject: 0.2, students: 0.4, analysis: 0.12, results: 0.08, recommendations: 0.05, conclusion: 0.07 };
  var STEPS = ["النوع والعدد", "المسار والمادة", "العنوان والسؤال الرئيسي", "الأسئلة الفرعية", "الطلاب", "المشرف والمدرسة", "ورقة البيانات"];
  var T_EXPORT = {
    ar: { project: "المشروع البحثي", students: "أعضاء الفريق", supervisor: "المعلم المشرف", school: "المدرسة", admin: "الإدارة التعليمية", group: "اسم المجموعة", subject: "المادة", toc: "الفهرس", mainQ: "السؤال البحثي الرئيسي", refs: "المراجع والمصادر", year: "الصف الثاني الثانوي — نظام البكالوريا المصرية 2026/2027" },
    en: { project: "Research Project", students: "Team Members", supervisor: "Supervisor", school: "School", admin: "Educational Administration", group: "Group", subject: "Subject", toc: "Table of Contents", mainQ: "Main Research Question", refs: "References", year: "Grade 11 — Egyptian Baccalaureate 2026/2027" }
  };

  /* ---------- أدوات ---------- */
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };
  var uid = function () { return (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2); };
  var countWords = function (s) { s = (s || "").trim(); return s ? s.split(/\s+/).length : 0; };
  var $ = function (s) { return document.querySelector(s); };
  var reduced = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  function toast(msg, ok) { var t = document.createElement("div"); t.className = "toast"; t.innerHTML = (ok ? '<span class="checkmark">✓</span>' : "") + "<span>" + esc(msg) + "</span>"; document.body.appendChild(t); setTimeout(function () { t.remove(); }, 4200); }
  function confetti() {
    if (reduced) return;
    var box = document.createElement("div"); box.className = "confetti"; var cols = ["#6d4aff", "#e4439b", "#ff8a4c", "#12a89d", "#ffd166"];
    for (var i = 0; i < 36; i++) { var p = document.createElement("i"); p.style.left = Math.random() * 100 + "%"; p.style.background = cols[i % cols.length]; p.style.animationDelay = Math.random() * 0.5 + "s"; p.style.transform = "rotate(" + Math.random() * 90 + "deg)"; box.appendChild(p); }
    document.body.appendChild(box); setTimeout(function () { box.remove(); }, 2600);
  }
  function download(blob, name) { var a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000); }
  var track = function (id) { return C.TRACKS.find(function (t) { return t.id === id; }); };
  var secondLang = function (id) { return C.SECOND_LANGUAGES.find(function (l) { return l.id === id; }); };
  function subjectLabel(sid, slid) { var s = C.SUBJECTS[sid]; if (!s) return ""; var l = slid && secondLang(slid); return l ? s.name + " — " + l.name : s.name; }
  var isFour = function (v) { return (v || "").trim().split(/\s+/).filter(Boolean).length >= 4; };
  function fmtDate(d) { try { return new Date(d).toLocaleString("ar-EG"); } catch (e) { return ""; } }

  /* ---------- الثيم (Light / Dark) ---------- */
  function applyThemeUi() {
    var dark = document.documentElement.getAttribute("data-theme") === "dark";
    $("#themeIco").textContent = dark ? "☀" : "☾"; $("#themeLbl").textContent = dark ? "الوضع الفاتح" : "الوضع الداكن";
  }
  $("#themeBtn").addEventListener("click", function () {
    var root = document.documentElement, next = root.getAttribute("data-theme") === "dark" ? "light" : "dark";
    root.classList.add("theme-anim"); root.setAttribute("data-theme", next);
    try { localStorage.setItem("abhathi:theme", next); } catch (e) {}
    applyThemeUi(); setTimeout(function () { root.classList.remove("theme-anim"); }, 450);
  });
  applyThemeUi();

  /* ---------- التخزين المحلي (الأبحاث والمسودة) ---------- */
  var LEGACY_KEY = "abhathi:v1", KEY = LEGACY_KEY;
  function defaults() { return { researches: [], settings: { words: { min: 3000, target: 3500, max: 5000 }, usage: { in: 0, out: 0 } }, docs: [], draft: null }; }
  function loadStore() {
    var d = defaults();
    try {
      var s = JSON.parse(localStorage.getItem(KEY) || "null");
      if (s) {
        d.researches = s.researches || []; d.docs = s.docs || []; d.draft = s.draft || null;
        d.settings = Object.assign(d.settings, s.settings || {});
        d.settings.words = Object.assign(defaults().settings.words, d.settings.words);
        d.settings.usage = Object.assign({ in: 0, out: 0 }, d.settings.usage);
        // تنظيف بيانات الإصدارات السابقة: لا مفاتيح API في المتصفح، ولا حقل «سبب الاختيار»
        delete d.settings.apiKey; delete d.settings.model;
        d.researches.forEach(function (r) { if (r.input) delete r.input.reasons; if (r.content) delete r.content.reasons; });
        if (d.draft && d.draft.v !== 2) d.draft = null;
      }
    } catch (e) {}
    return d;
  }
  var store = loadStore();
  var storeScope = KEY;
  var preparedDocs = Object.create(null);
  var docxTimers = Object.create(null);
  var persistTimer;
  function persistNow() { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch (e) { toast("تعذّر الحفظ: مساحة المتصفح ممتلئة. صدّر نسخة احتياطية من الإعدادات."); } }
  function persist() { clearTimeout(persistTimer); persistTimer = setTimeout(persistNow, 400); }
  var byId = function (id) { return store.researches.find(function (r) { return r.id === id; }); };
  store.researches.forEach(function (r) { if (BUSY.indexOf(r.status) !== -1 || r.status === "ready") { r.status = "failed"; r.error = "انقطعت العملية (أُغلقت الصفحة). اضغط «إعادة المحاولة» للاستئناف من آخر قسم محفوظ."; } });
  persistNow();

  function meta(r) {
    var s = C.SUBJECTS[r.subjectId], l = r.secondLanguageId && secondLang(r.secondLanguageId);
    var lang = r.content.language || (l ? l.language : s ? s.language : "ar");
    if (["ar", "en", "fr", "es", "it", "de"].indexOf(lang) === -1) lang = s ? s.language : "ar";
    return { lang: lang, rtl: lang === "ar", title: r.content.title || "بحث", subjectName: subjectLabel(r.subjectId, r.secondLanguageId), t: lang === "ar" ? T_EXPORT.ar : T_EXPORT.en };
  }
  var safeName = function (r) { return (meta(r).title || "research").replace(/[\\/:*?"<>|]/g, " ").trim().slice(0, 80) || "research"; };
  var wordsOf = function (c) { return (c.sections || []).reduce(function (n, s) { return n + countWords(s.body); }, 0); };

  /* ---------- الخادم: الحالة والأسئلة ---------- */
  var srv = { aiReady: null, questions: {}, catalog:[], qLoaded: false, qError: false, words: { min: 3000, target: 3500, max: 5000 }, prices: { single:50, package:150 }, oauth:{} };
  var pay = { user:null, config:null, requests:[], msg:"", kind:"single", wallet:"orange", image:"", code:"", activationCode:"", activation:null, authMode:"login", authLoaded:false, telegram:{checked:false,verified:false,configured:false,botUsername:"",showLogin:false,loading:false,error:""} };
  async function jfetch(method, url, body) {
    try {
      var res = await fetch((window.ABHATHI_API_BASE || "") + url, { method: method, credentials: "include", headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
      var data = await res.json().catch(function () { return {}; });
      return { ok: res.ok, status: res.status, data: data };
    } catch (e) { return { ok: false, status: 0, data: { error: "تعذّر الاتصال بالخادم. شغّل الموقع عبر: node server.js" } }; }
  }
  async function loadStatus() { var r = await jfetch("GET", "/api/status"); srv.aiReady = r.ok ? !!r.data.aiReady : null; }
  async function loadSettings() { var r = await jfetch("GET", "/api/settings"); if (r.ok) { if(r.data.words)srv.words=r.data.words; srv.oauth=r.data.oauth||{}; if(route==="login")render(); } }
  async function loadPrices() { var r = await jfetch("GET","/api/prices"); if(r.ok)srv.prices=r.data; }
  async function loadTelegramStatus(){
    var result=await jfetch("GET","/api/telegram/status");
    pay.telegram.checked=true;
    pay.telegram.verified=result.ok&&!!result.data.verified;
    pay.telegram.configured=result.ok&&!!result.data.configured;
    pay.telegram.error=!result.ok?result.data.error||"تعذّر التحقق من بوابة Telegram.":!pay.telegram.configured?"تحقق Telegram غير مُعدّ على الخادم؛ لا يمكن المتابعة قبل إعداده.":"";
    if(!pay.telegram.verified){setCurrentUser(null);pay.authLoaded=true;pay.requests=[];}
    return pay.telegram.verified;
  }
  async function loadSession(){
    if(!await loadTelegramStatus())return null;
    var auth=await jfetch("GET","/api/auth/me");setCurrentUser(auth.ok?auth.data.user:null);pay.authLoaded=true;return pay.user;
  }
  async function loadPayment(){
    await loadSession();
    if(!pay.telegram.verified)return;
    var config=await jfetch("GET","/api/payment/config");if(config.ok)pay.config=config.data;
    if(pay.user){var mine=await jfetch("GET","/api/payment/requests");if(mine.ok)pay.requests=mine.data.requests||[];}
    else pay.requests=[];
  }
  async function loadQuestions() {
    var r = await jfetch("GET", "/api/questions");
    srv.qError = !r.ok;
    if (r.ok) {
      srv.questions = {};
      Object.keys(r.data.questions || {}).forEach(function (key) {
        var list = r.data.questions[key];
        srv.questions[key] = (Array.isArray(list) ? list : []).map(function (main, mi) {
          if (typeof main === "string") main = { text: main };
          if (!main || typeof main.text !== "string") return null;
          var subs = Array.isArray(main.subs) ? main.subs : [];
          return Object.assign({}, main, {
            id: main.id || "main-" + key + "-" + mi,
            subs: subs.map(function (sub, si) {
              if (typeof sub === "string") sub = { text: sub };
              return sub && typeof sub.text === "string" ? Object.assign({}, sub, { id: sub.id || "sub-" + key + "-" + mi + "-" + si }) : null;
            }).filter(Boolean)
          });
        }).filter(Boolean);
      });
      srv.catalog=Array.isArray(r.data.catalog&&r.data.catalog.titles)?r.data.catalog.titles:[];
      srv.qLoaded = true;
    }
  }
  var qKey = function (sid, slid) { return sid === C.SECOND_LANGUAGE_SUBJECT_ID ? sid + ":" + (slid || "") : sid; };
  var qList = function (sid, slid) { return srv.questions[qKey(sid, slid)] || []; };
  function titlesForSubject(trackId,sid,slid){
    var key=qKey(sid,slid),questions=qList(sid,slid);
    return srv.catalog.filter(function(title){
      return title.subjectKey===key&&(title.trackId==="all"||title.trackId===trackId)&&
        Array.isArray(title.mainQuestionIds)&&title.mainQuestionIds.some(function(id){return questions.some(function(question){return question.id===String(id)&&question.subs.length>0;});});
    });
  }
  function questionsForTitle(title,sid,slid){
    if(!title||!Array.isArray(title.mainQuestionIds))return [];
    return qList(sid,slid).filter(function(question){return title.mainQuestionIds.indexOf(question.id)!==-1;});
  }
  function subjectAvailable(sid, slid) {
    return srv.qLoaded&&titlesForSubject(W.trackId,sid,slid).length>0;
  }

  /* ---------- مسودة المعالج ---------- */
  function emptyStudents(n, prev) { var a = []; for (var i = 0; i < n; i++) a.push({ fullName: (prev && prev[i] && prev[i].fullName) || "" }); return a; }
  function initialDraft() { return { v: 2, mode: "single", studentCount: 4, trackId: "", subjectId: "", secondLanguageId: "", picks: {}, students: emptyStudents(4), supervisor: "", school: "", educationalAdministration: "", groupName: "", titles: {}, coupon: "", step: 0, tab: 0 }; }
  var W = store.draft || initialDraft();
  var wErrors = [];
  function setCurrentUser(user) {
    var nextScope = user ? "abhathi:user:" + user.id : LEGACY_KEY;
    if (storeScope !== nextScope) {
      persistNow();
      storeScope = nextScope;
      KEY = nextScope;
      store = loadStore();
      W = store.draft || initialDraft();
      wErrors = [];
      startLocked = false;
    }
    pay.user = user || null;
  }
  function saveDraft() { store.draft = W; persist(); }
  function wizardSubjects() {
    if (!W.subjectId) return [];
    if (W.mode === "package") { var tr = track(W.trackId); return tr ? tr.core.concat([W.subjectId]) : []; }
    return [W.subjectId];
  }
  function resizePicks() { Object.keys(W.picks).forEach(function (sid) { var p = W.picks[sid], a = []; for (var i = 0; i < W.studentCount; i++) a.push((p.subIds && p.subIds[i]) || ""); p.subIds = a; }); }
  function pickedTitle(sid) { var p=W.picks[sid];return p&&p.titleId?srv.catalog.find(function(title){return title.id===p.titleId&&title.subjectKey===qKey(sid,W.secondLanguageId)&&(title.trackId==="all"||title.trackId===W.trackId);}):null; }
  function pickedMain(sid) { var p=W.picks[sid],title=pickedTitle(sid);return p&&p.mainId?questionsForTitle(title,sid,W.secondLanguageId).find(function(m){return m.id===p.mainId;}):null; }
  function pickedSub(sid, i) { var m = pickedMain(sid); var id = W.picks[sid] && W.picks[sid].subIds[i]; return m && id ? m.subs.find(function (s) { return s.id === id; }) : null; }

  function validateStep(s) {
    var e = [], n = W.studentCount, subs = wizardSubjects();
    if (s === 1) {
      if (!W.trackId) e.push("اختر المسار");
      if (!W.subjectId) e.push(W.mode === "package" ? "اختر مادة التخصص" : "اختر المادة");
      if (W.subjectId === C.SECOND_LANGUAGE_SUBJECT_ID && !W.secondLanguageId) e.push("اختر اللغة الأجنبية الثانية");
      wizardSubjects().forEach(function (sid) {
        if (!subjectAvailable(sid, W.secondLanguageId)) e.push("المادة «" + subjectLabel(sid, W.secondLanguageId) + "» يتوفر لاحقًا.");
      });
    }
    if (s === 2) subs.forEach(function (sid) {
      var name = subjectLabel(sid, W.secondLanguageId), title=pickedTitle(sid),list=questionsForTitle(title,sid,W.secondLanguageId);
      if (!title) e.push("اختر عنوان بحث لمادة «"+name+"»");
      else if (!list.length) e.push("لا توجد أسئلة رئيسية مرتبطة بعنوان البحث في مادة «" + name + "».");
      else if (!pickedMain(sid)) e.push("اختر السؤال الرئيسي لمادة «" + name + "»");
    });
    if (s === 3) subs.forEach(function (sid) {
      var name = subjectLabel(sid, W.secondLanguageId), m = pickedMain(sid); if (!m) { e.push("اختر السؤال الرئيسي لمادة «" + name + "» أولًا"); return; }
      if (m.subs.length < 6) { e.push("السؤال المختار في «" + name + "» يحتاج إلى 6 أسئلة فرعية (المتاح " + m.subs.length + "). يكملها المسؤول أو اختر سؤالًا آخر."); return; }
      var used = {};
      for (var i = 0; i < n; i++) { var sb = pickedSub(sid, i); if (!sb) { e.push("«" + name + "»: اختر السؤال الفرعي للطالب " + ORD[i]); } else if (used[sb.id]) e.push("«" + name + "»: السؤال الفرعي مكرر عند الطالب " + ORD[i]); else used[sb.id] = 1; }
    });
    if (s === 4) W.students.forEach(function (st, i) { if (!isFour(st.fullName)) e.push("الطالب " + ORD[i] + ": الاسم يجب أن يكون رباعيًا"); });
    if (s === 5) {
      if ((W.supervisor || "").trim().length < 3) e.push("أدخل اسم المعلم المشرف");
      if ((W.school || "").trim().length < 2) e.push("أدخل اسم المدرسة");
      if ((W.educationalAdministration || "").trim().length < 2) e.push("أدخل الإدارة التعليمية");
    }
    return e;
  }
  function validateAll() { var e = []; [1, 2, 3, 4, 5].forEach(function (s) { e = e.concat(validateStep(s)); }); return e; }

  /* ---------- ورقة بيانات المشروع (مطابقة للنموذج المعتمد) ---------- */
  function sheetFromWizard(sid) {
    var n = W.studentCount;
    return {
      subject: subjectLabel(sid, W.secondLanguageId), title: (pickedTitle(sid) || {}).title || "", main: (pickedMain(sid) || {}).text || "",
      students: W.students.map(function (s, i) { var sb = pickedSub(sid, i); return { fullName: s.fullName, subQuestion: sb ? sb.text : "" }; }),
      supervisor: W.supervisor, school: W.school, admin: W.educationalAdministration
    };
  }
  function sheetFromResearch(r) {
    return { subject: subjectLabel(r.subjectId, r.secondLanguageId), title: r.content.title || r.input.projectTitle || "", main: r.content.mainQuestion || r.input.mainQuestion || "", students: r.input.students, supervisor: r.input.supervisor, school: r.input.school, admin: r.input.educationalAdministration };
  }
  function sheetHtml(d) {
    var n = d.students.length, cnt = n + " " + (n === 1 ? "طالب" : n === 2 ? "طالبان" : "طلاب");
    return '<div class="paper">' +
      '<div class="ph"><div>أول دفعة لنظام البكالوريا المصرية – الصف الثاني</div><div>النشاط التعليمي "المشروع البحثي"</div><div>وزارة التربية والتعليم والتعليم الفني</div></div>' +
      '<div class="pbox">يتم إدخال بيانات هذا الجزء بشكل جماعي</div>' +
      '<h3>بيانات المشروع والفريق</h3>' +
      '<div class="pr"><div class="pf" style="flex:0 0 42%"><b>المادة الدراسية:</b><span class="pv nodots">' + esc(d.subject) + '</span></div><div class="pf" style="flex:1"><b>عنوان المشروع:</b><span class="pv">' + esc(d.title) + '</span></div></div>' +
      '<div class="pr"><div class="pf" style="flex:1"><b>السؤال البحثي الرئيسي:</b><span class="pv">' + esc(d.main) + '</span></div></div>' +
      '<div class="pr"><div class="pf" style="flex:0 0 42%"><b>عدد أعضاء الفريق:</b><span class="team"><big>' + n + '</big> ' + cnt.replace(/^\d+ /, "") + '</span></div><div class="pf" style="flex:1"><b>اسم المعلم/المشرف:</b><span class="pv">' + esc(d.supervisor) + '</span></div></div>' +
      '<div class="pr"><div class="pf" style="flex:1"><b>المدرسة والإدارة التعليمية:</b><span class="pv">' + esc([d.school, d.admin].filter(Boolean).join(" – ")) + '</span></div></div>' +
      '<h3 style="margin-top:28px">توزيع الأسئلة الفرعية</h3>' +
      '<table><thead><tr><th class="c1">اسم الطالب</th><th>السؤال الفرعي</th></tr></thead><tbody>' +
      d.students.map(function (s, i) { return '<tr><td class="c1' + (s.fullName ? "" : " ph-text") + '">' + (esc(s.fullName) || "الطالب " + ORD[i] + " — بالقلم الأزرق") + "</td><td>" + esc(s.subQuestion) + "</td></tr>"; }).join("") + "</tbody></table></div>";
  }
  function printSheet(d) {
    var w = window.open("", "_blank"); if (!w) { toast("اسمح بالنوافذ المنبثقة ثم أعد المحاولة"); return; }
    w.document.open();
    w.document.write('<!doctype html><html lang="ar" dir="rtl" data-theme="light"><head><meta charset="utf-8"><title>ورقة بيانات المشروع</title><link href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800&display=swap" rel="stylesheet"><link rel="stylesheet" href="' + location.origin + '/style.css"><style>@page{size:A4;margin:12mm}body{background:#fff}.paper{box-shadow:none;max-width:none;padding:0}.paper th,.paper .pbox{-webkit-print-color-adjust:exact;print-color-adjust:exact}</style></head><body>' + sheetHtml(d) + "</body></html>");
    w.document.close();
    var go = function () { w.focus(); w.print(); };
    setTimeout(function () { try { (w.document.fonts && w.document.fonts.ready ? w.document.fonts.ready : Promise.resolve()).then(go, go); } catch (e) { go(); } }, 600);
    toast("في نافذة الطباعة اختر «حفظ كـ PDF» وحجم A4");
  }

  /* ---------- الصفحات ---------- */
  var route = "home", routeArg = "";
  var anim = "route"; // route | fwd | back | null
  function stepperHtml(cur) {
    var pct = (cur / (STEPS.length - 1)) * 100;
    return '<div class="stepper noprint"><div class="track"><div class="fill" style="width:' + Math.max(pct, 4) + '%"></div></div><ol>' +
      STEPS.map(function (n, i) { return '<li class="' + (i === cur ? "on" : i < cur ? "done" : "") + '"><span class="dot">' + (i < cur ? "✓" : i + 1) + '</span><span class="t">' + n + "</span></li>"; }).join("") + "</ol></div>";
  }
  function tabsHtml(subs, doneFn) {
    if (subs.length < 2) return "";
    return '<div class="tabs">' + subs.map(function (sid, i) { return '<button class="tab ' + (W.tab === i ? "on " : "") + (doneFn && doneFn(sid) ? "ok" : "") + '" data-act="tab" data-v="' + i + '">' + esc(subjectLabel(sid, W.secondLanguageId)) + "</button>"; }).join("") + "</div>";
  }
  var NEXT_HINT = ["اختر نوع العمل وعدد الطلاب", "اختر مسارك ومادتك", "اختر السؤال البحثي الرئيسي", "حدّد سؤالًا فرعيًا لكل طالب", "اكتب أسماء الطلاب رباعية", "أدخل بيانات المشرف والمدرسة", "راجع الورقة ثم ابدأ التوليد"];

  function pageCreate() {
    var subs = wizardSubjects(), tr = track(W.trackId), n = W.studentCount, cur = Math.min(W.tab, Math.max(subs.length - 1, 0)), sid = subs[cur];
    var h = "<div><h1>إنشاء بحث جديد</h1><p class='lead'>الخطوة " + (W.step + 1) + " من " + STEPS.length + " — " + STEPS[W.step] + ". تُحفظ بياناتك تلقائيًا حتى تكمل لاحقًا.</p></div>" + stepperHtml(W.step);
    if (srv.qError && W.step >= 2 && W.step <= 3) h += '<div class="bad">تعذّر تحميل الأسئلة من الخادم. تأكد من تشغيل الموقع عبر <code>node server.js</code> ثم أعد تحميل الصفحة.</div>';
    h += '<div class="card stepbody ' + (anim === "fwd" ? "anim-fwd" : anim === "back" ? "anim-back" : "") + '">';
    if (W.step === 0) {
      h += '<div class="grid g2"><button class="opt ' + (W.mode === "single" ? "sel" : "") + '" style="--i:0" data-act="mode" data-v="single"><b>بحث مفرد</b><small>بحث واحد في مادة واحدة تختارها.</small></button>' +
        '<button class="opt ' + (W.mode === "package" ? "sel" : "") + '" style="--i:1" data-act="mode" data-v="package"><b>باكدج أبحاث</b><small>أربعة أبحاث مستقلة: العربية والإنجليزية والتاريخ ومادة التخصص.</small></button></div>' +
        '<div class="card" style="margin:14px 0 0;padding:14px"><div class="row between"><span><b>السعر قبل الخصم:</b> ' + (W.mode === "package" ? srv.prices.package : srv.prices.single) + ' جنيهًا</span><span class="mut">السعر النهائي يُحتسب ويُتحقق منه على الخادم</span></div><div class="row" style="margin-top:8px"><input id="coupon-code" style="max-width:220px" dir="ltr" value="' + esc(W.coupon || "") + '" placeholder="كود الخصم"><button class="btn ghost sm" data-act="quote">عرض السعر بعد الخصم</button></div><div id="price-quote" class="mut" style="margin-top:8px"></div></div>' +
        '<div style="margin-top:20px"><label>عدد الطلاب</label>';
      for (var k = C.MIN_STUDENTS; k <= C.MAX_STUDENTS; k++) h += '<button class="num ' + (n === k ? "sel" : "") + '" data-act="count" data-v="' + k + '">' + k + "</button>";
      h += "</div>";
    } else if (W.step === 1) {
      h += '<div class="grid g2">' + C.TRACKS.map(function (t, i) { return '<button class="opt ' + (W.trackId === t.id ? "sel" : "") + '" style="--i:' + i + '" data-act="track" data-v="' + t.id + '"><b>' + esc(t.name) + "</b><small>" + esc(t.description) + "</small></button>"; }).join("") + "</div>";
      if (tr) {
        var ids = W.mode === "package" ? tr.specialty : tr.core.concat(tr.specialty);
        h += '<div style="margin-top:20px"><label>' + (W.mode === "package" ? "مادة التخصص (واحدة فقط)" : "المادة") + "</label>" + ids.map(function (id, i) {
          var available = subjectAvailable(id, "");
          return '<button class="chip ' + (W.subjectId === id ? "sel" : "") + '" style="--i:' + i + '" data-act="subject" data-v="' + id + '"' + (available ? "" : " disabled aria-disabled=\"true\"") + ">" + esc(C.SUBJECTS[id].name) + (available ? "" : ' <small>' + (srv.qLoaded ? "يتوفر لاحقًا" : "جارٍ التحميل…") + "</small>") + "</button>";
        }).join("") +
          (W.mode === "package" ? '<div class="mut">المواد الأساسية (العربية، الإنجليزية، التاريخ المصري) تُضاف تلقائيًا إلى الباكدج.</div>' : "") + "</div>";
      }
      if (W.mode === "package" && tr) {
        var unavailableCore = tr.core.filter(function (id) { return !subjectAvailable(id, ""); });
        if (unavailableCore.length) h += '<div class="warn">مواد الباكدج الأساسية التالية يتوفر لاحقًا: ' + unavailableCore.map(function (id) { return esc(C.SUBJECTS[id].name); }).join("، ") + ".</div>";
      }
      if (W.subjectId === C.SECOND_LANGUAGE_SUBJECT_ID) h += '<div style="margin-top:14px"><label>اللغة الأجنبية الثانية (إجباري)</label>' + C.SECOND_LANGUAGES.map(function (l) {
        var available = subjectAvailable(C.SECOND_LANGUAGE_SUBJECT_ID, l.id);
        return '<button class="chip ' + (W.secondLanguageId === l.id ? "sel" : "") + '" data-act="lang" data-v="' + l.id + '"' + (available ? "" : " disabled aria-disabled=\"true\"") + ">" + esc(l.name) + (l.needsConfirm ? ' <small>(يحتاج تأكيدًا رسميًا)</small>' : "") + (available ? "" : ' <small>يتوفر لاحقًا</small>') + "</button>";
      }).join("") + "</div>";
    } else if (W.step === 2) {
      h += tabsHtml(subs, function (s) { return !!pickedMain(s); });
      var availableTitles=titlesForSubject(W.trackId,sid,W.secondLanguageId),pick=W.picks[sid]||{},selectedTitle=pickedTitle(sid);
      if (!srv.qLoaded && !srv.qError) h += '<div class="skel" style="height:56px;margin-bottom:8px"></div><div class="skel" style="height:56px"></div>';
      else if (!availableTitles.length) h += '<div class="warn">لا توجد عناوين أبحاث متاحة لمادة «'+esc(subjectLabel(sid,W.secondLanguageId))+'» بعد. يضيفها المسؤول من لوحة التحكم.</div>';
      else {
        h+='<label>عنوان البحث — '+esc(subjectLabel(sid,W.secondLanguageId))+'</label><select data-catalog-title="'+esc(sid)+'"><option value="">اختر عنوان البحث</option>'+availableTitles.map(function(title){return '<option value="'+esc(title.id)+'"'+(pick.titleId===title.id?' selected':'')+'>'+esc(title.title)+'</option>';}).join('')+'</select>';
        if(selectedTitle){
          var list=questionsForTitle(selectedTitle,sid,W.secondLanguageId);
          if(!list.length)h+='<div class="warn">لا توجد أسئلة رئيسية مرتبطة بهذا العنوان بعد.</div>';
          else h+="<label>السؤال الرئيسي — "+esc(selectedTitle.title)+"</label>"+list.map(function(m,i){var sel=pick.mainId===m.id;return '<button class="opt q '+(sel?'sel':'')+'" style="--i:'+i+'" data-act="main" data-v="'+esc(m.id)+'" data-sid="'+esc(sid)+'"><span class="rad"></span><span><b>'+esc(m.text)+'</b><small>'+m.subs.length+' سؤال فرعي</small></span></button>';}).join('');
        }
      }
    } else if (W.step === 3) {
      h += tabsHtml(subs, function (s) { var p = W.picks[s]; return p && p.subIds.length === n && p.subIds.every(Boolean); });
      var m = pickedMain(sid);
      if (!m) h += '<div class="warn">اختر السؤال الرئيسي لهذه المادة أولًا (الخطوة السابقة).</div>';
      else {
        h += '<div class="info"><b>السؤال الرئيسي:</b> ' + esc(m.text) + "</div>";
        if (m.subs.length < 6) h += '<div class="warn">الأسئلة الفرعية المتاحة لهذا السؤال (' + m.subs.length + ") أقل من 6 أسئلة مطلوبة. يكملها المسؤول أو ارجع واختر سؤالًا رئيسيًا آخر.</div>";
        else {
          var chosen = W.picks[sid].subIds;
          h += '<p class="lead">حدّد سؤالًا فرعيًا مختلفًا لكل طالب (' + n + ' أسئلة). ستربطها بأسماء الطلاب في الخطوة التالية.</p><div class="grid">';
          for (var i = 0; i < n; i++) {
            h += '<div><label>السؤال الفرعي للطالب ' + ORD[i] + '</label><select data-pick="' + sid + "|" + i + '"><option value="">— اختر السؤال الفرعي —</option>' +
              m.subs.map(function (s) { var takenElsewhere = chosen.some(function (c, j) { return c === s.id && j !== i; }); return takenElsewhere ? "" : '<option value="' + esc(s.id) + '"' + (chosen[i] === s.id ? " selected" : "") + ">" + esc(s.text) + "</option>"; }).join("") + "</select></div>";
          }
          h += "</div>";
        }
      }
    } else if (W.step === 4) {
      h += '<p class="lead">اكتب اسم كل طالب رباعيًا؛ يرتبط تلقائيًا بالسؤال الفرعي الذي حددته له.</p>' +
        W.students.map(function (s, i) {
          var links = subs.map(function (x) { var sb = pickedSub(x, i); return sb ? '<div class="mut">' + (subs.length > 1 ? esc(subjectLabel(x, W.secondLanguageId)) + ": " : "") + esc(sb.text) + "</div>" : ""; }).join("");
          return '<div class="card" style="box-shadow:none;margin-bottom:12px;padding:16px"><b style="color:var(--p1)">الطالب ' + ORD[i] + '</b><div style="margin:8px 0"><label>الاسم رباعيًا</label><input data-bind="w:students.' + i + '.fullName" value="' + esc(s.fullName) + '"></div><div class="mut" style="font-weight:700">السؤال الفرعي المرتبط:</div>' + links + "</div>";
        }).join("");
    } else if (W.step === 5) {
      var fld = function (l, k) { return "<div><label>" + l + '</label><input data-bind="w:' + k + '" value="' + esc(W[k]) + '"></div>'; };
      h += '<div class="grid g2">' + fld("اسم المعلم المشرف", "supervisor") + fld("اسم المدرسة", "school") + fld("الإدارة التعليمية", "educationalAdministration") + fld("اسم المجموعة (اختياري)", "groupName") + '</div><div class="mut" style="margin-top:8px">اسم المجموعة اختياري ويظهر على غلاف البحث فقط، وليس في ورقة البيانات.</div>';
    } else {
      var all = validateAll();
      h += tabsHtml(subs, null) + '<div class="info noprint"><b>عنوان البحث:</b> '+esc((pickedTitle(sid)||{}).title||'')+'</div>' + sheetHtml(sheetFromWizard(sid));
      if (all.length) h += '<ul class="err noprint">' + all.map(function (e) { return "<li>" + esc(e) + "</li>"; }).join("") + "</ul>";
      if (srv.aiReady === false) h += '<div class="warn noprint">الذكاء الاصطناعي غير مُعدّ بعد. يجب على المسؤول إضافة مفتاح API من لوحة التحكم قبل بدء التوليد.</div>';
      else if (srv.aiReady === null) h += '<div class="warn noprint">تعذّر الاتصال بالخادم. شغّل الموقع عبر <code>node server.js</code>.</div>';
      h+='<div class="row noprint" style="margin-top:16px"><button class="btn ghost" data-act="print" data-sid="' + sid + '">طباعة / حفظ PDF</button><button class="btn" data-act="start" ' + (all.length || !srv.aiReady || startLocked || !pay.activationCode ? "disabled" : "") + ">ابدأ إنشاء البحث بالذكاء الاصطناعي" + (subs.length > 1 ? " (" + subs.length + " أبحاث)" : "") + "</button></div>";
    }
    if (wErrors.length) h += '<ul class="err">' + wErrors.map(function (e) { return "<li>" + esc(e) + "</li>"; }).join("") + "</ul>";
    h += '<div class="row between noprint" style="margin-top:22px"><button class="btn ghost" data-act="prev" ' + (W.step === 0 ? "disabled" : "") + ">السابق</button><span class='nextHint'>" + NEXT_HINT[W.step] + "</span>" + (W.step < STEPS.length - 1 ? '<button class="btn" data-act="next">التالي</button>' : "<span></span>") + "</div></div>";
    return h;
  }

  function progressOf(r) {
    var n = r.input.students.length, secs = r.content.sections || [], total = 1 + (secs.length || n + 6) + 2, done = 0;
    if (r.stage !== "analysis" || secs.length) done += 1;
    done += secs.filter(function (s) { return (s.body || "").trim(); }).length;
    if (r.content.references) done += 1;
    if (r.status === "completed") done = total;
    else if (r.stage === "done") done = total;
    return { done: Math.min(done, total), total: total };
  }
  function cardHtml(r, i) {
    var busy = BUSY.indexOf(r.status) !== -1, st = r.status === "completed" ? "ok" : r.status === "failed" ? "fail" : "", pr = progressOf(r);
    return '<div class="card lift" style="margin:0;--i:' + (i || 0) + '"><div class="row between"><div style="min-width:0"><div class="sec-title">' + (r.content.title ? esc(r.content.title) : '<div class="skel" style="width:160px;height:16px"></div>') + '</div><div class="mut">' + esc(subjectLabel(r.subjectId, r.secondLanguageId)) + (r.input.groupName ? " • " + esc(r.input.groupName) : "") + '</div></div><span class="badge ' + st + '">' + (busy ? '<span class="spinner"></span>' : "") + STATUS[r.status] + "</span></div>" +
      (busy ? '<div class="good generation-state" role="status" aria-live="polite"><span class="spinner" aria-hidden="true"></span><span aria-hidden="true">⬇</span> جارٍ إنشاء المحتوى وتجهيز ملف Word للتنزيل…</div><div class="progress active"><i style="width:' + Math.round(pr.done / pr.total * 100) + '%"></i></div><div class="mut">' + pr.done + " من " + pr.total + " مرحلة منجزة</div>" : "") +
      '<div class="mut" style="margin-top:6px">' + r.input.students.map(function (s) { return esc(s.fullName); }).join("، ") + "</div><div class='mut'>" + new Date(r.createdAt).toLocaleDateString("ar-EG") + " • " + wordsOf(r.content) + " كلمة</div>" +
      (r.error ? '<div class="err" style="padding:0">' + esc(r.error) + "</div>" : "") +
      '<div class="row" style="margin-top:12px"><a class="btn ghost sm" href="#/r/' + r.id + '">فتح / تعديل</a>' +
      (r.status === "failed" ? '<button class="btn sm" data-act="retry" data-id="' + r.id + '">إعادة المحاولة</button>' : "") +
      (r.status === "completed" && docxReady(r) ? '<button class="btn ghost sm" data-act="docx" data-id="' + r.id + '">Word</button><button class="btn ghost sm" data-act="pdf" data-id="' + r.id + '">PDF</button>' : "") +
      (r.downloadError ? '<div class="bad" role="alert">' + esc(r.downloadError) + "</div>" : "") +
      '<button class="btn ghost sm" data-act="sheet" data-id="' + r.id + '">ورقة البيانات</button><button class="btn ghost sm" data-act="fav" data-id="' + r.id + '">' + (r.favorite ? "★" : "☆") + '</button><button class="btn ghost sm" data-act="dup" data-id="' + r.id + '">نسخ</button><button class="btn ghost sm danger" data-act="del" data-id="' + r.id + '">حذف</button></div></div>';
  }
  function listHtml(filter, title, emptyMsg) {
    var rows = store.researches.filter(filter).sort(function (a, b) { return b.createdAt - a.createdAt; });
    var h = '<div class="row between" style="margin-bottom:20px"><div><h1 style="margin:0">' + title + '</h1></div><a class="btn" href="#/create">إنشاء بحث جديد</a></div>';
    if (!rows.length) return h + '<div class="card mut">' + emptyMsg + "</div>";
    var pk = {}, order = [], singles = [];
    rows.forEach(function (r) { if (r.packageId) { if (!pk[r.packageId]) { pk[r.packageId] = []; order.push(r.packageId); } pk[r.packageId].push(r); } else singles.push(r); });
    order.forEach(function (id) {
      var l = pk[id].sort(function (a, b) { return a.createdAt - b.createdAt; }), ok = l.some(function (r) { return r.status === "completed"; });
      h += '<div class="pkg"><div class="row between" style="margin-bottom:12px"><b>باكدج أبحاث (' + l.length + " أبحاث مستقلة)</b>" + (ok ? '<button class="btn ghost sm" data-act="zip" data-id="' + id + '">ZIP (Word)</button>' : "") + '</div><div class="grid g2 stagger">' + l.map(cardHtml).join("") + "</div></div>";
    });
    if (singles.length) h += '<div class="grid g2 stagger">' + singles.map(cardHtml).join("") + "</div>";
    return h;
  }
  function pageHome() {
    var rs = store.researches, pk = {}; rs.forEach(function (r) { if (r.packageId) pk[r.packageId] = 1; });
    var stats = [["الأبحاث", rs.length], ["الباكدجات", Object.keys(pk).length], ["أبحاث مكتملة", rs.filter(function (r) { return r.status === "completed"; }).length], ["قيد الإنشاء", rs.filter(function (r) { return BUSY.indexOf(r.status) !== -1; }).length]];
    var recent = rs.slice().sort(function (a, b) { return b.createdAt - a.createdAt; }).slice(0, 5);
    return '<div class="card hero row between"><div><h1>مرحبًا بك في أبحاثي</h1><p class="lead" style="margin:0">ابدأ مشروعك البحثي للصف الثاني الثانوي (بكالوريا 2026/2027).</p></div><a class="btn" href="#/create">إنشاء بحث جديد</a></div>' +
      '<div class="grid g4 stagger" style="margin-bottom:18px">' + stats.map(function (s, i) { return '<div class="card lift" style="margin:0;--i:' + i + '"><div class="stat">' + s[1] + '</div><div class="mut">' + s[0] + "</div></div>"; }).join("") + "</div>" +
      '<div class="card"><h2>آخر الأبحاث</h2>' + (recent.length ? recent.map(function (r) { return '<div class="row between" style="padding:8px 0;border-bottom:1px solid var(--border)"><a href="#/r/' + r.id + '">' + esc(r.content.title || "بحث قيد التجهيز") + '</a><span class="mut">' + STATUS[r.status] + "</span></div>"; }).join("") : '<div class="mut">لا توجد أبحاث بعد. ابدأ بإنشاء أول بحث.</div>') + "</div>";
  }

  function pageEditor(id) {
    var r = byId(id); if (!r) return '<div class="card">البحث غير موجود. <a href="#/mine">العودة</a></div>';
    var c = r.content, secs = c.sections || [], busy = BUSY.indexOf(r.status) !== -1, rtl = meta(r).rtl, dir = rtl ? "rtl" : "ltr", dis = busy ? "disabled" : "", pr = progressOf(r);
    var h = '<div class="card"><div class="row between"><div><div class="mut">' + STATUS[r.status] + (busy ? " — جارٍ التوليد، لا تغلق الصفحة حتى يكتمل" : "") + '</div><div class="sec-title" style="font-size:18px">' + esc(c.title || "بحث قيد التجهيز") + '</div></div><div class="row"><span id="wc" class="badge ok">' + wordsOf(c) + ' كلمة</span>' +
      (r.status === "failed" ? '<button class="btn sm" data-act="retry" data-id="' + id + '">إعادة المحاولة</button>' : "") + (!busy && secs.length ? '<button class="btn ghost sm" data-act="full" data-id="' + id + '">إعادة توليد كامل</button>' : "") +
      '<button class="btn ghost sm" data-act="sheet" data-id="' + id + '">ورقة البيانات</button>' + (secs.length && !busy && r.status === "completed" && docxReady(r) ? '<button class="btn ghost sm" data-act="docx" data-id="' + id + '">Word</button><button class="btn ghost sm" data-act="pdf" data-id="' + id + '">PDF</button>' : "") + "</div></div>" +
      (busy ? '<div class="good generation-state" role="status" aria-live="polite"><span class="spinner" aria-hidden="true"></span><span aria-hidden="true">⬇</span> جارٍ إنشاء المحتوى وتجهيز ملف Word للتنزيل…</div><div class="progress active"><i style="width:' + Math.round(pr.done / pr.total * 100) + '%"></i></div><div class="mut">' + pr.done + " من " + pr.total + " مرحلة منجزة</div>" : "") + "</div>";
    if (r.error) h += '<div class="bad">' + esc(r.error) + "</div>";
    if (r.downloadError) h += '<div class="bad" role="alert">' + esc(r.downloadError) + "</div>";
    (c.notices || []).forEach(function (n) { h += '<div class="warn">⚠ ' + esc(n) + "</div>"; });
    if (c.reviewNotes && c.reviewNotes.length) h += '<details class="card"><summary><b>ملاحظات المراجعة الآلية (' + c.reviewNotes.length + ")</b></summary><ul>" + c.reviewNotes.map(function (n) { return "<li>" + (n.sectionId ? "[" + esc(n.sectionId) + "] " : "") + esc(n.issue) + "</li>"; }).join("") + "</ul></details>";
    if (c.mainQuestion != null) h += '<div class="card"><label>السؤال البحثي الرئيسي</label><input dir="' + dir + '" ' + dis + ' data-bind="r:' + id + ':content.mainQuestion" value="' + esc(c.mainQuestion) + '"></div>';
    secs.forEach(function (s, i) {
      h += '<div class="card"><div class="row"><input style="flex:1;font-weight:800" dir="' + dir + '" ' + dis + ' data-bind="r:' + id + ":content.sections." + i + '.heading" value="' + esc(s.heading) + '"><span class="mut" id="sc' + i + '">' + countWords(s.body) + "/" + s.targetWords + "</span>" +
        (!busy ? '<button class="btn ghost sm" data-act="sec" data-id="' + id + '" data-v="' + esc(s.id) + '">إعادة توليد</button>' : "") + '</div><textarea style="margin-top:10px;min-height:160px" dir="' + dir + '" ' + dis + ' data-bind="r:' + id + ":content.sections." + i + '.body" data-sc="' + i + '" placeholder="' + (busy && !s.body ? "قيد الكتابة…" : "") + '">' + esc(s.body) + "</textarea></div>";
    });
    if (c.references) h += '<div class="card"><label>المراجع (مرجع في كل سطر)</label><textarea dir="' + dir + '" ' + dis + ' data-bind="r:' + id + ':refs">' + esc(c.references.join("\n")) + "</textarea></div>";
    return h;
  }

  function whatsappUrl(order){
    var number=pay.config&&pay.config.supportWhatsapp?pay.config.supportWhatsapp.replace(/[^\d]/g,''):'';
    if(!number)return '';
    var status='قيد المراجعة';
    var req=pay.requests.find(function(r){return r.id===order;});
    if(req)status=req.status==='accepted'?'مقبول':req.status==='rejected'?'مرفوض':'قيد المراجعة';
    var text='مرحبًا، أحتاج دعمًا في طلب الدفع رقم '+String(order||'')+'، حالة الطلب: '+status+'.';
    return 'https://wa.me/'+number+'?text='+encodeURIComponent(text);
  }
  function pageWelcome(){
    return '<section class="card auth-welcome"><img class="auth-mark" src="assets/abhathi-logo.webp.png" alt="شعار أبحاثي"><h1>مرحبًا بك في أبحاثي</h1><p class="lead">ابدأ رحلتك البحثية بإنشاء حساب طالب أو سجّل الدخول إلى حسابك.</p>' +
      (pay.msg?'<div class="info">'+esc(pay.msg)+'</div>':'')+
      '<div class="grid g2 auth-options"><a class="btn" href="#/register">إنشاء حساب جديد</a><a class="btn ghost" href="#/login">تسجيل الدخول</a></div></section>';
  }
  function pageTelegramGate(){
    var telegram=pay.telegram;
    var message=telegram.error||(telegram.showLogin&&!telegram.botUsername?"جارٍ تجهيز تسجيل الدخول الآمن عبر Telegram…":"");
    return '<section class="card auth-welcome"><img class="auth-mark" src="assets/abhathi-logo.webp.png" alt="شعار أبحاثي"><h1>هل انضممت إلى جروب أبحاثي؟</h1><p class="lead">تحقّق من عضويتك في الجروب للمتابعة إلى التسجيل أو تسجيل الدخول.</p>'+
      (message?'<div class="'+(telegram.error?'bad':'info')+'">'+esc(message)+'</div>':'')+
      '<div class="grid g2 auth-options"><button class="btn" data-act="telegram-verify" '+(telegram.loading?'disabled':'')+'>أيوه، دخلت الجروب</button><a class="btn ghost" href="https://t.me/+YCt3IUtT8eFiZGQ0" target="_blank" rel="noopener noreferrer">لا، هروح دلوقتي</a></div>'+
      (telegram.showLogin&&telegram.botUsername?'<div class="social-auth" style="margin-top:18px"><p class="mut">سجّل الدخول في نافذة Telegram الرسمية لإثبات هويتك. سيتم التحقق من عضويتك على الخادم.</p><div id="telegram-login-widget"></div></div>':'')+
      '<div class="admin-gate-entry"><p>هل أنت مسؤول الموقع؟</p><button class="btn ghost sm" data-act="admin-gate-open">دخول المسؤول</button></div>'+
      (adm.loginOpen?'<div class="admin-login-backdrop"><section class="card admin-login-dialog" role="dialog" aria-modal="true" aria-labelledby="admin-gate-title"><button class="admin-login-close" type="button" aria-label="إغلاق" data-act="admin-gate-close">×</button><h2 id="admin-gate-title">دخول المسؤول</h2><p class="mut">أدخل كلمة مرور المسؤول للمتابعة إلى لوحة التحكم.</p>'+(adm.gateMsg?'<div class="bad" role="alert">'+esc(adm.gateMsg)+'</div>':'')+'<label for="admin-gate-password">كلمة مرور المسؤول</label><input id="admin-gate-password" type="password" autocomplete="current-password" dir="ltr"><div class="row" style="margin-top:14px"><button class="btn" data-act="admin-gate-login" '+(adm.gateBusy?'disabled':'')+'>دخول المسؤول</button><button class="btn ghost" data-act="admin-gate-close">إلغاء</button></div></section></div>':'')+
      '</section>';
  }
  function mountTelegramWidget(root){
    var container=root.querySelector("#telegram-login-widget");
    if(!container||!pay.telegram.botUsername)return;
    window.onTelegramAuth=async function(identity){
      pay.telegram.loading=true;pay.telegram.error="";render();
      var result=await jfetch("POST","/api/telegram/verify",identity);
      pay.telegram.loading=false;
      if(!result.ok){
        console.warn("[telegram-auth] server verification rejected (HTTP "+result.status+")");
        pay.telegram.error=result.data.error||"تعذّر التحقق من عضوية Telegram.";
        pay.telegram.showLogin=false;render();return;
      }
      pay.telegram.verified=true;pay.telegram.checked=true;pay.telegram.showLogin=false;pay.telegram.error="";
      await loadPayment();
      await Promise.all([loadQuestions(),loadStatus(),loadPrices()]);
      if(route==="create")loadSettings();
      render();
    };
    if(container.dataset.loaded==="true")return;
    container.dataset.loaded="true";
    var widget=document.createElement("script");
    widget.async=true;widget.src="https://telegram.org/js/telegram-widget.js?22";
    widget.setAttribute("data-telegram-login",pay.telegram.botUsername);
    widget.setAttribute("data-size","large");
    widget.setAttribute("data-radius","8");
    widget.setAttribute("data-userpic","false");
    widget.setAttribute("data-request-access","write");
    widget.setAttribute("data-onauth","onTelegramAuth(user)");
    widget.onerror=function(){
      console.warn("[telegram-auth] Telegram widget script failed to load");
      pay.telegram.error="تعذّر تحميل نافذة Telegram؛ تحقق من اتصال المتصفح وإعداد الدومين لدى BotFather.";
      pay.telegram.showLogin=false;render();
    };
    container.appendChild(widget);
  }
  function oauthErrorMessage(){
    var code=new URLSearchParams(location.search).get("oauthError");
    return {
      oauth_denied:"تم إلغاء تسجيل الدخول عبر مزوّد الخدمة.",
      oauth_state:"تعذّر التحقق من محاولة تسجيل الدخول. ابدأ المحاولة من جديد.",
      oauth_conflict:"هذا البريد مرتبط بحساب موجود. سجّل الدخول بالطريقة الأصلية؛ لم يتم دمج الحسابين.",
      oauth_failed:"تعذّر تأكيد الهوية عبر مزوّد الخدمة. حاول مرة أخرى."
    }[code]||"";
  }
  function pageAuth(mode){
    var register=mode==="register";
    var h='<section class="card auth-card"><img class="auth-mark" src="assets/abhathi-logo.webp.png" alt="شعار أبحاثي"><a class="mut" href="#/welcome">← العودة</a><h1 style="margin-top:8px">'+(register?'إنشاء حساب طالب':'تسجيل الدخول')+'</h1><p class="lead">'+(register?'أدخل بيانات الطالب وولي الأمر لإنشاء الحساب.':'أدخل البريد الإلكتروني أو رقم الهاتف وكلمة المرور.')+'</p>';
    var message=pay.msg||(!register?oauthErrorMessage():"");
    h+='<div id="auth-message">'+(message?'<div class="bad">'+esc(message)+'</div>':'')+'</div>';
    if(register){
      var governorates=['القاهرة','الجيزة','الإسكندرية','القليوبية','بورسعيد','السويس','الإسماعيلية','دمياط','الدقهلية','الشرقية','كفر الشيخ','الغربية','المنوفية','البحيرة','بني سويف','الفيوم','المنيا','أسيوط','سوهاج','قنا','الأقصر','أسوان','البحر الأحمر','الوادي الجديد','مطروح','شمال سيناء','جنوب سيناء'];
      h+='<div class="grid g2"><div><label for="auth-name">الاسم بالكامل</label><input id="auth-name" autocomplete="name" maxlength="100" required></div>' +
        '<div><label for="auth-email">البريد الإلكتروني</label><input id="auth-email" type="email" inputmode="email" autocomplete="email" dir="ltr" maxlength="254" required></div>' +
        '<div><label for="auth-phone">رقم هاتف الطالب</label><input id="auth-phone" type="tel" inputmode="tel" autocomplete="tel" dir="ltr" required></div>' +
        '<div><label for="auth-parent-phone">رقم هاتف ولي الأمر</label><input id="auth-parent-phone" type="tel" inputmode="tel" autocomplete="tel" dir="ltr" required></div>' +
        '<div><label for="auth-governorate">المحافظة</label><select id="auth-governorate" required><option value="">اختر المحافظة</option>'+governorates.map(function(g){return '<option value="'+esc(g)+'">'+esc(g)+'</option>';}).join('')+'</select></div>' +
        '<div><label for="auth-password">كلمة المرور</label><input id="auth-password" type="password" autocomplete="new-password" minlength="8" required></div>' +
        '<div><label for="auth-confirm">تأكيد كلمة المرور</label><input id="auth-confirm" type="password" autocomplete="new-password" minlength="8" required></div></div>' +
        '<button class="btn" style="margin-top:16px" data-act="auth-register">إنشاء الحساب</button><p class="mut">لديك حساب؟ <a href="#/login">تسجيل الدخول</a></p>';
    }else{
      h+='<div class="grid g2"><div><label for="auth-identifier">البريد الإلكتروني أو رقم الهاتف</label><input id="auth-identifier" type="text" autocomplete="username" dir="ltr" maxlength="254" required></div>' +
        '<div><label for="auth-password">كلمة المرور</label><input id="auth-password" type="password" autocomplete="current-password" required></div></div>' +
        '<button class="btn" style="margin-top:16px" data-act="auth-login">تسجيل الدخول</button><p class="mut">ليس لديك حساب؟ <a href="#/register">إنشاء حساب جديد</a></p>';
      h+='<div class="social-auth"><div class="mut">أو تابع باستخدام</div><div class="grid g3">';
      [['google','Google'],['facebook','Facebook'],['github','GitHub']].forEach(function(item){
        h+=srv.oauth[item[0]]?'<a class="btn social social-'+item[0]+'" href="'+esc((window.ABHATHI_API_BASE||"")+'/api/auth/oauth/'+item[0])+'">Continue with '+item[1]+'</a>':'<button class="btn social unavailable" type="button" disabled title="يجب إعداد Client ID وClient Secret على الخادم">Continue with '+item[1]+' — غير مُعدّ</button>';
      });
      h+='</div></div>';
    }
    return h+'</section>';
  }
  function pagePayment(){
    if(!pay.config)return '<h1>الشراء والتفعيل</h1><div class="card"><div class="skel" style="height:60px"></div></div>';
    if(!pay.user)return '<h1>الشراء والتفعيل</h1><div class="card">سجّل الدخول للوصول إلى الشراء والتفعيل.</div>';
    var h='<h1>الشراء والتفعيل</h1>';
      h+='<div class="card"><h2>إنشاء طلب شراء</h2>';
      h+='<div class="tabs"><button class="tab '+(pay.kind==='single'?'on':'')+'" data-act="pay-kind" data-v="single">بحث فردي — '+esc(pay.config.prices.single)+' جنيه</button><button class="tab '+(pay.kind==='package'?'on':'')+'" data-act="pay-kind" data-v="package">باكدج — '+esc(pay.config.prices.package)+' جنيه</button></div>';
      h+='<div class="grid g2"><div><label>الاسم على الطلب</label><input id="pay-name" value="'+esc(pay.user.name)+'"></div><div><label>رقم الهاتف المحوّل منه</label><input id="pay-phone" dir="ltr" inputmode="tel" placeholder="01xxxxxxxxx"></div><div><label>رقم العملية إن توفر</label><input id="pay-operation" dir="ltr"></div><div><label>نوع المحفظة</label><select id="pay-wallet"><option value="orange" '+(pay.wallet==='orange'?'selected':'')+'>Orange Cash</option><option value="vodafone" '+(pay.wallet==='vodafone'?'selected':'')+'>Vodafone Cash</option></select></div></div>';
      var wc=pay.config.wallets[pay.wallet];
      h+='<div class="info" style="margin-top:14px"><b>'+esc(pay.wallet==='orange'?'Orange Cash':'Vodafone Cash')+'</b><br><b>اسم المحفظة:</b> '+esc(wc.name||'لم يُضبط بعد')+'<br><b>رقم التحويل:</b> <span dir="ltr">'+esc(wc.number||'لم يُضبط بعد')+'</span>';
      if(wc.number)h+=' <button class="btn ghost sm" data-act="copy-wallet" data-v="'+esc(wc.number)+'">نسخ الرقم</button>';
      h+='<br><b>المبلغ المطلوب:</b> '+esc(pay.kind==='package'?pay.config.prices.package:pay.config.prices.single)+' جنيهًا<br>'+esc(wc.description||pay.config.instructions)+'</div>';
      h+='<label>صورة إثبات التحويل (JPG أو PNG أو WEBP، 10 كيلوبايت–8 ميجابايت)</label><input type="file" id="pay-image" accept="image/jpeg,image/png,image/webp"><div class="row" style="margin-top:12px"><button class="btn" data-act="pay-submit" '+(!pay.image?'disabled':'')+'>إرسال إثبات التحويل للمراجعة</button></div></div>';
      h+='<div class="card"><h2>تفعيل كود الشراء</h2><div class="grid g2"><div><label>الكود</label><input id="activate-code" dir="ltr" maxlength="6" placeholder="مثال: AB12CD"></div><div style="align-self:end"><button class="btn" data-act="activate-code">تفعيل الكود</button></div></div>';
      if(pay.activation)h+='<div class="good">الكود مفعّل — النوع: '+(pay.activation.kind==='package'?'باكدج (4 أبحاث)':'فردي (بحث واحد)')+' — المتبقي: '+pay.activation.remaining+'</div>';
      h+='</div>';
      h+='<div class="card"><h2>طلبات الدفع</h2>';
      if(!pay.requests.length)h+='<div class="mut">لا توجد طلبات دفع بعد.</div>';
      else h+=pay.requests.map(function(r){
        var status=r.status==='accepted'?'مقبول':r.status==='rejected'?'مرفوض':'قيد المراجعة';
        var cls=r.status==='accepted'?'good':r.status==='rejected'?'bad':'warn';
        var x='<div class="'+cls+'" style="margin-bottom:10px"><b>'+esc(r.id)+'</b> — '+esc(status)+' — '+esc(r.kind==='package'?'باكدج':'فردي')+' — '+esc(r.amount)+' جنيهًا';
        if(r.status==='rejected'&&r.rejectionReason)x+='<br>سبب الرفض: '+esc(r.rejectionReason);
        if(r.status==='accepted'&&r.code)x+='<br><b>كود التفعيل:</b> <span dir="ltr">'+esc(r.code)+'</span> — المتبقي: '+esc(r.remaining);
        var wu=whatsappUrl(r.id);if(wu)x+='<br><a class="btn ghost sm" target="_blank" rel="noopener noreferrer" href="'+esc(wu)+'">تواصل معنا عبر واتساب</a>';
        return x+'</div>';
      }).join('');
      h+='</div>';
    if(pay.msg)h+='<div class="info">'+esc(pay.msg)+'</div>';
    return h;
  }
  function pageSettings() {
    var s = store.settings;
    var passwordSettings=pay.user&&pay.user.hasPassword?
      '<div class="card"><h2>تغيير كلمة المرور</h2><div class="grid g3"><div><label for="current-password">كلمة المرور الحالية</label><input id="current-password" type="password" autocomplete="current-password"></div><div><label for="new-password">كلمة المرور الجديدة</label><input id="new-password" type="password" autocomplete="new-password" minlength="8"></div><div><label for="confirm-password">تأكيد كلمة المرور الجديدة</label><input id="confirm-password" type="password" autocomplete="new-password" minlength="8"></div></div><button class="btn" style="margin-top:12px" data-act="change-password">تغيير كلمة المرور</button></div>':
      '<div class="card"><h2>كلمة المرور</h2><p class="mut">هذا الحساب يستخدم تسجيل الدخول الاجتماعي ولا يحتوي على كلمة مرور محلية.</p></div>';
    return "<h1>الإعدادات</h1><p class='lead'>إعدادات هذا المتصفح. مفتاح الذكاء الاصطناعي يديره المسؤول مركزيًا ولا يُطلب منك.</p>" +
      (pay.msg?'<div class="info">'+esc(pay.msg)+'</div>':'')+passwordSettings+
      '<div class="card"><h2>الذكاء الاصطناعي</h2><div class="row"><span class="statusdot ' + (srv.aiReady ? "on" : "off") + '"></span><span>' + (srv.aiReady ? "جاهز للاستخدام" : srv.aiReady === false ? "غير مُعدّ — تواصل مع المسؤول" : "تعذّر الاتصال بالخادم") + '</span></div><div class="mut" style="margin-top:8px">استهلاك هذا المتصفح: ' + s.usage.in + " رمز إدخال • " + s.usage.out + " رمز إخراج</div></div>" +
      '<div class="card"><h2>حدود الكلمات</h2><div class="mut" style="margin-bottom:10px">النطاق 3000–5000 للتقرير الكامل افتراضي من طلبك وليس شرطًا رسميًا مؤكدًا؛ عدّله حسب الدليل المعتمد. كل بحث في الباكدج له عدّاده المستقل.</div><div class="grid g3"><div><label>الأدنى</label><input type="number" data-bind="s:words.min" value="' + s.words.min + '"></div><div><label>المستهدف</label><input type="number" data-bind="s:words.target" value="' + s.words.target + '"></div><div><label>الأقصى</label><input type="number" data-bind="s:words.max" value="' + s.words.max + '"></div></div></div>' +
      '<div class="card"><h2>الأدلة الرسمية</h2><div class="info">ارفع ملف نصي (TXT/MD) أو الصق نص الدليل الرسمي ليستند إليه التوليد. لملفات PDF/Word انسخ النص منها والصقه هنا.</div>' +
      '<input type="file" id="docfile" accept=".txt,.md"><textarea id="doctext" style="margin-top:10px;min-height:90px" placeholder="أو الصق نص الدليل هنا"></textarea><div class="row" style="margin-top:10px"><input id="doctitle" placeholder="عنوان الدليل" style="max-width:300px"><button class="btn" data-act="adddoc">إضافة</button></div>' +
      (store.docs.length ? "<ul>" + store.docs.map(function (d) { return "<li>" + esc(d.title) + ' <span class="mut">(' + d.chunks.length + ' مقطع)</span> <button class="btn ghost sm danger" data-act="deldoc" data-id="' + d.id + '">حذف</button></li>'; }).join("") + "</ul>" : '<div class="mut" style="margin-top:10px">لا توجد أدلة مرفوعة — سيُعرض تنبيه في كل بحث بأن محتواه غير مستند إلى دليل رسمي.</div>') + "</div>" +
      '<div class="card"><h2>نسخة احتياطية</h2><div class="mut" style="margin-bottom:10px">أبحاثك محفوظة في هذا المتصفح. صدّر نسخة احتياطية دوريًا.</div><div class="row"><button class="btn ghost" data-act="backup">تصدير</button><label class="btn ghost" style="margin:0;display:inline-block;cursor:pointer">استيراد<input type="file" id="restore" accept=".json" style="display:none"></label><button class="btn ghost danger" data-act="wipe">مسح كل البيانات</button></div></div>';
  }
  function pageHelp() {
    return '<h1>الدعم والمساعدة</h1><div class="card"><h2>كيف تبدأ؟</h2><ol><li>من «إنشاء بحث جديد» اختر مفردًا أو باكدج وعدد الطلاب.</li><li>اختر المسار والمادة، ثم السؤال الرئيسي، ثم سؤالًا فرعيًا لكل طالب.</li><li>اكتب أسماء الطلاب وبيانات المشرف والمدرسة وراجع ورقة البيانات.</li><li>ابدأ التوليد وتابع التقدم في «أبحاثي»، ثم عدّل وحمّل Word أو PDF.</li></ol></div>' +
      '<div class="card"><h2>تنبيهات مهمة</h2><ul><li>هذه الأداة لا تمثل الوزارة، والأبحاث الناتجة ليست معتمدة منها ولا تضمن درجة.</li><li>الأسئلة الرئيسية والفرعية يضيفها المسؤول؛ إن لم تجد أسئلة لمادتك فلم تُضف بعد.</li><li>المراجع يقترحها النموذج ولا يتحقق منها آليًا؛ تأكد منها قبل التسليم.</li><li>مراجعة المعلم المشرف وفهم الطلاب للمحتوى أساسيان؛ اعتبر الناتج مسودة.</li><li>ملف PDF يُنشأ من نافذة الطباعة: اختر «حفظ كـ PDF» وحجم A4.</li></ul></div>';
  }

  /* ---------- لوحة المسؤول ---------- */
  var adm = { me: null, ai: null, qKey: "arabic", msg: "", testing: false, impOpen: false, prices: { single:50, package:150 }, coupons: [], paymentSettings:null, paymentRequests:[], paymentStats:null, reconciliations:[], researchCatalog:{titles:[]}, selectedTitleId:"", catalogSearch:"", titleDraft:null, freeResearches:[], freeDraft:null, selectedFreeId:"", freeEdit:null, loginOpen:false, gateMsg:"", gateBusy:false };
  function blankTitleDraft(){return {id:"",trackId:"all",subjectKey:"arabic",title:""};}
  function blankFreeDraft(){return {trackId:C.TRACKS[0].id,subjectKey:"arabic",titleId:"",title:"",mainQuestionId:"",mainQuestion:"",subQuestions:[""],targetWords:3500};}
  async function loadAdmin() {
    var me = await jfetch("GET", "/api/admin/me"); adm.me = me.ok ? !!me.data.admin : null;
    if (adm.me) {
      var a = await jfetch("GET", "/api/admin/ai"); adm.ai = a.ok ? a.data : null;
      var p = await jfetch("GET","/api/admin/prices"); if(p.ok)adm.prices=p.data;
      var cp=await jfetch("GET","/api/admin/coupons"); if(cp.ok)adm.coupons=cp.data.coupons||[];
      var ps=await jfetch("GET","/api/admin/payment/settings");if(ps.ok)adm.paymentSettings=ps.data;
      var pm=await jfetch("GET","/api/admin/payment/requests");if(pm.ok){adm.paymentRequests=pm.data.requests||[];adm.paymentStats=pm.data.stats||null;}
      var rc=await jfetch("GET","/api/admin/research/reconciliations");if(rc.ok)adm.reconciliations=rc.data.reconciliations||[];
      await loadQuestions();
      var catalog=await jfetch("GET","/api/admin/research-catalog");if(catalog.ok)adm.researchCatalog=catalog.data.catalog||{titles:[]};
      var free=await jfetch("GET","/api/admin/free-research");if(free.ok)adm.freeResearches=free.data.researches||[];
      if(!adm.titleDraft)adm.titleDraft=blankTitleDraft();
      if(!adm.selectedTitleId||!adm.researchCatalog.titles.some(function(item){return item.id===adm.selectedTitleId;}))adm.selectedTitleId=(adm.researchCatalog.titles[0]||{}).id||"";
      if(!adm.freeDraft)adm.freeDraft=blankFreeDraft();
    }
    if (route === "admin") render();
  }
  async function refreshAdminAccess(){
    var access=await jfetch("GET","/api/admin/me");
    adm.me=access.ok&&!!access.data.admin;
    if(route!=="admin")render();
  }
  function allQKeys() {
    var out = []; Object.keys(C.SUBJECTS).forEach(function (id) { if (id === C.SECOND_LANGUAGE_SUBJECT_ID) C.SECOND_LANGUAGES.forEach(function (l) { out.push({ key: id + ":" + l.id, label: "اللغة الأجنبية الثانية — " + l.name }); }); else out.push({ key: id, label: C.SUBJECTS[id].name }); });
    return out;
  }
  function subjectKeysForTrack(trackId){
    var keys=allQKeys();
    if(trackId==="all")return keys;
    var selectedTrack=track(trackId);
    if(!selectedTrack)return [];
    return keys.filter(function(item){
      if(item.key.indexOf("second_language:")===0)return selectedTrack.id==="arts";
      return selectedTrack.core.concat(selectedTrack.specialty).indexOf(item.key)!==-1;
    });
  }
  function catalogTitle(id){return (adm.researchCatalog.titles||[]).find(function(item){return item.id===id;})||null;}
  function relatedQuestions(title){
    return title&&Array.isArray(title.mainQuestionIds)?(srv.questions[title.subjectKey]||[]).filter(function(item){return title.mainQuestionIds.map(String).indexOf(String(item.id))!==-1;}):[];
  }
  function updateResearchCatalog(){
    return jfetch("GET","/api/admin/research-catalog").then(function(response){if(response.ok){adm.researchCatalog=response.data.catalog||{titles:[]};srv.questions=response.data.questions||srv.questions;}});
  }
  function renderResearchCatalogAdmin(){
    var draft=adm.titleDraft||blankTitleDraft(),titles=adm.researchCatalog.titles||[],keys=subjectKeysForTrack(draft.trackId);
    if(!keys.some(function(item){return item.key===draft.subjectKey;}))draft.subjectKey=(keys[0]||{}).key||"";
    var query=(adm.catalogSearch||"").trim().toLocaleLowerCase();
    var shown=titles.filter(function(item){return !query||item.title.toLocaleLowerCase().indexOf(query)!==-1;});
    var trackOptions='<option value="all"'+(draft.trackId==="all"?' selected':'')+'>كل المسارات</option>'+C.TRACKS.map(function(item){return '<option value="'+esc(item.id)+'"'+(draft.trackId===item.id?' selected':'')+'>'+esc(item.name)+'</option>';}).join('');
    var subjectOptions=keys.map(function(item){return '<option value="'+esc(item.key)+'"'+(draft.subjectKey===item.key?' selected':'')+'>'+esc(item.label)+'</option>';}).join('');
    var h='<div class="card"><h2>إدارة عناوين الأبحاث</h2><p class="lead">العنوان مرتبط بمسار ومادة، والأسئلة الرئيسية والفرعية تدار تحت العنوان المختار.</p>'+
      '<div class="grid g3"><div><label>المسار الدراسي</label><select id="adm-catalog-track">'+trackOptions+'</select></div><div><label>المادة</label><select id="adm-catalog-subject">'+subjectOptions+'</select></div><div><label>عنوان البحث</label><input id="adm-catalog-title" data-catalog-draft="title" maxlength="3000" value="'+esc(draft.title)+'"></div></div>'+
      '<div class="row" style="margin-top:10px"><button class="btn" data-act="adm-catalog-save">'+(draft.id?'حفظ تعديل العنوان':'إضافة عنوان بحث')+'</button>'+(draft.id?'<button class="btn ghost" data-act="adm-catalog-cancel">إلغاء التعديل</button>':'')+'</div>'+
      '<div class="grid g2" style="margin-top:16px"><div><label>بحث في العناوين</label><input id="adm-catalog-search" value="'+esc(adm.catalogSearch||'')+'" placeholder="اكتب جزءًا من العنوان"></div><div><label>العنوان لإدارة أسئلته</label><select id="adm-related-title"><option value="">اختر عنوانًا</option>'+titles.map(function(item){return '<option value="'+esc(item.id)+'"'+(adm.selectedTitleId===item.id?' selected':'')+'>'+esc(item.title)+' — '+esc((item.trackId==='all'?'كل المسارات':(track(item.trackId)||{}).name||item.trackId))+'</option>';}).join('')+'</select></div></div>'+
      (shown.length?'<div style="margin-top:12px">'+shown.map(function(item){var trackName=item.trackId==='all'?'كل المسارات':(track(item.trackId)||{}).name||item.trackId;var subject=(allQKeys().find(function(key){return key.key===item.subjectKey;})||{}).label||item.subjectKey;var count=(item.mainQuestionIds||[]).length;return '<div class="row between" style="padding:10px 0;border-bottom:1px solid var(--border)"><div><b>'+esc(item.title)+'</b><div class="mut">'+esc(trackName)+' • '+esc(subject)+' • '+count+' سؤال رئيسي</div></div><div class="row"><button class="btn ghost sm" data-act="adm-select-title" data-v="'+esc(item.id)+'">الأسئلة</button><button class="btn ghost sm" data-act="adm-catalog-edit" data-v="'+esc(item.id)+'">تعديل</button><button class="btn ghost sm danger" data-act="adm-catalog-delete" data-v="'+esc(item.id)+'">حذف</button></div></div>';}).join('')+'</div>':'<div class="mut" style="margin-top:12px">لا توجد عناوين مطابقة.</div>')+
      '</div>';
    var selected=catalogTitle(adm.selectedTitleId);
    h+='<div class="card"><h2>إدارة الأسئلة الرئيسية</h2>';
    if(!selected)h+='<div class="mut">اختر عنوانًا لإضافة الأسئلة الرئيسية والفرعية المرتبطة به.</div>';
    else{
      var questions=relatedQuestions(selected);
      h+='<div class="info"><b>'+esc(selected.title)+'</b><br>'+esc((allQKeys().find(function(key){return key.key===selected.subjectKey;})||{}).label||selected.subjectKey)+'</div>';
      if(questions.length)h+=questions.map(function(question){return '<div class="card" style="box-shadow:none;padding:14px;margin:10px 0"><div class="row"><input style="flex:1;font-weight:700" data-linked-main="'+esc(question.id)+'" value="'+esc(question.text)+'"><button class="btn ghost sm" data-act="adm-linked-save" data-v="'+esc(question.id)+'">حفظ التعديلات</button><button class="btn ghost sm danger" data-act="adm-linked-delete-main" data-v="'+esc(question.id)+'">إزالة من العنوان</button></div><div style="margin:10px 0 0;padding-right:18px">'+question.subs.map(function(sub){return '<div class="row" style="margin-bottom:6px"><input style="flex:1" data-linked-sub="'+esc(question.id)+'|'+esc(sub.id)+'" value="'+esc(sub.text)+'"><button class="btn ghost sm danger" data-act="adm-linked-delete-sub" data-v="'+esc(question.id)+'|'+esc(sub.id)+'">×</button></div>';}).join('')+'<div class="row"><input style="flex:1" id="adm-linked-newsub-'+esc(question.id)+'" placeholder="إضافة سؤال فرعي لهذا السؤال"><button class="btn ghost sm" data-act="adm-linked-add-sub" data-v="'+esc(question.id)+'">إضافة</button></div></div></div>';}).join('');
      else h+='<div class="warn">لا توجد أسئلة رئيسية مرتبطة بهذا العنوان بعد.</div>';
      h+='<div class="row" style="margin-top:12px"><input style="flex:1" id="adm-linked-newmain" placeholder="سؤال رئيسي جديد لهذا العنوان"><button class="btn" data-act="adm-linked-add-main">إضافة سؤال رئيسي</button></div>';
    }
    return h+'</div>';
  }
  function renderFreeEditAdmin(){
    var edit=adm.freeEdit;if(!edit)return '';
    return '<div class="card"><h3>تعديل البحث المجاني</h3><div class="grid g2"><div><label>العنوان</label><input data-free-edit="title" value="'+esc(edit.title)+'"></div><div><label>السؤال الرئيسي</label><input data-free-edit="mainQuestion" value="'+esc(edit.mainQuestion)+'"></div><div><label>عدد الكلمات المستهدف</label><input type="number" min="200" max="10000" data-free-edit="targetWords" value="'+esc(edit.targetWords)+'"></div></div>'+
      '<label>الأسئلة الفرعية</label>'+edit.subQuestions.map(function(question,index){return '<div class="row"><input style="flex:1" data-free-edit-sub="'+index+'" value="'+esc(question)+'"><button class="btn ghost sm danger" data-act="adm-free-edit-del-sub" data-v="'+index+'">حذف</button></div>';}).join('')+
      '<button class="btn ghost sm" data-act="adm-free-edit-add-sub">إضافة سؤال فرعي</button>'+
      edit.sections.map(function(section,index){return '<div class="card" style="box-shadow:none"><label>عنوان القسم</label><input data-free-edit-heading="'+index+'" value="'+esc(section.heading)+'"><label>محتوى القسم</label><textarea data-free-edit-body="'+index+'" style="min-height:180px">'+esc(section.body)+'</textarea></div>';}).join('')+
      '<div class="row"><button class="btn" data-act="adm-free-save-edit">حفظ التعديلات</button><button class="btn ghost" data-act="adm-free-cancel-edit">إغلاق</button></div></div>';
  }
  function renderFreeResearchAdmin(){
    var draft=adm.freeDraft||blankFreeDraft(),subjects=subjectKeysForTrack(draft.trackId);
    if(!subjects.some(function(item){return item.key===draft.subjectKey;})){draft.subjectKey=(subjects[0]||{}).key||"";draft.titleId="";draft.mainQuestionId="";}
    var titles=(adm.researchCatalog.titles||[]).filter(function(item){return item.subjectKey===draft.subjectKey&&(item.trackId==="all"||item.trackId===draft.trackId);});
    var selectedTitle=titles.find(function(item){return item.id===draft.titleId;});
    var mainQuestions=selectedTitle?relatedQuestions(selectedTitle):[];
    var trackOptions=C.TRACKS.map(function(item){return '<option value="'+esc(item.id)+'"'+(draft.trackId===item.id?' selected':'')+'>'+esc(item.name)+'</option>';}).join('');
    var subjectOptions=subjects.map(function(item){return '<option value="'+esc(item.key)+'"'+(draft.subjectKey===item.key?' selected':'')+'>'+esc(item.label)+'</option>';}).join('');
    var recordList=adm.freeResearches.length?adm.freeResearches.map(function(record){return '<div class="row between" style="padding:10px 0;border-bottom:1px solid var(--border)"><div><b>'+esc(record.content.title)+'</b><div class="mut">'+esc((allQKeys().find(function(item){return item.key===record.subjectKey;})||{}).label||record.subjectKey)+' • '+esc(record.wordCount||0)+' كلمة • '+esc(fmtDate(record.createdAt))+'</div></div><div class="row"><button class="btn ghost sm" data-act="adm-free-docx" data-v="'+esc(record.id)+'">Word</button><button class="btn ghost sm" data-act="adm-free-edit" data-v="'+esc(record.id)+'">تعديل</button><button class="btn ghost sm" data-act="adm-free-regenerate" data-v="'+esc(record.id)+'">إعادة توليد</button><button class="btn ghost sm danger" data-act="adm-free-delete" data-v="'+esc(record.id)+'">حذف</button></div></div>';}).join(''):'<div class="mut">لا توجد أبحاث مجانية محفوظة.</div>';
    return '<div class="card"><h2>أبحاثي المجانية</h2><p class="lead">بحث خاص بالمسؤول؛ لا يستخدم تصاريح الطلاب أو أكواد التفعيل أو أرصدتهم.</p>'+
      (adm.ai&&adm.ai.hasKey?'':'<div class="warn">أضف مفتاح مزوّد الذكاء الاصطناعي من إعدادات المسؤول قبل إنشاء البحث.</div>')+
      '<div class="grid g2"><div><label>المسار الدراسي</label><select id="adm-free-track">'+trackOptions+'</select></div><div><label>المادة</label><select id="adm-free-subject">'+subjectOptions+'</select></div>'+
      '<div><label>عنوان من العناوين أو مخصص</label><select id="adm-free-title-select"><option value="">عنوان مخصص</option>'+titles.map(function(item){return '<option value="'+esc(item.id)+'"'+(draft.titleId===item.id?' selected':'')+'>'+esc(item.title)+'</option>';}).join('')+'</select><input id="adm-free-title" data-free-draft="title" value="'+esc(draft.title)+'" placeholder="اكتب عنوانًا مخصصًا"></div>'+
      '<div><label>سؤال رئيسي مرتبط أو مخصص</label><select id="adm-free-main-select"><option value="">سؤال رئيسي مخصص</option>'+mainQuestions.map(function(item){return '<option value="'+esc(item.id)+'"'+(draft.mainQuestionId===item.id?' selected':'')+'>'+esc(item.text)+'</option>';}).join('')+'</select><input id="adm-free-main" data-free-draft="mainQuestion" value="'+esc(draft.mainQuestion)+'" placeholder="اكتب السؤال الرئيسي"></div>'+
      '<div><label>عدد الكلمات المطلوبة</label><input type="number" id="adm-free-words" data-free-draft="targetWords" min="200" max="10000" value="'+esc(draft.targetWords)+'"></div></div>'+
      '<label>الأسئلة الفرعية</label>'+draft.subQuestions.map(function(question,index){return '<div class="row"><input style="flex:1" data-free-draft-sub="'+index+'" value="'+esc(question)+'" placeholder="السؤال الفرعي '+(index+1)+'"><button class="btn ghost sm danger" data-act="adm-free-del-sub" data-v="'+index+'">حذف</button></div>';}).join('')+
      '<button class="btn ghost sm" data-act="adm-free-add-sub">إضافة سؤال فرعي</button><div class="row" style="margin-top:12px"><button class="btn" data-act="adm-free-create">إنشاء بحث مجاني</button></div><hr style="border:0;border-top:1px solid var(--border);margin:18px 0">'+
      '<h3>الأبحاث السابقة</h3>'+recordList+renderFreeEditAdmin()+'</div>';
  }
  function pageAdmin() {
    if (adm.me === null && !adm.msg) return '<h1>لوحة المسؤول</h1><div class="card"><div class="skel" style="width:60%"></div></div>';
    if (!adm.me) return '<h1>لوحة المسؤول</h1><div class="card" style="max-width:420px"><h2>تسجيل دخول المسؤول</h2>' + (adm.msg ? '<div class="bad">' + esc(adm.msg) + "</div>" : "") + '<label>كلمة المرور</label><input type="password" id="adm-pw" autocomplete="current-password" dir="ltr"><div class="row" style="margin-top:12px"><button class="btn" data-act="adm-login">دخول</button></div><div class="mut" style="margin-top:10px">كلمة المرور تظهر في نافذة الخادم عند أول تشغيل، أو تحدّدها بالمتغير ADMIN_PASSWORD.</div></div>';
    var a = adm.ai || {}, t = a.lastTest, st, stText;
    if (!a.hasKey) { st = "off"; stText = "لا يوجد مفتاح"; } else if (!t) { st = ""; stText = "مفتاح محفوظ — لم يُختبر بعد"; } else if (t.ok) { st = "on"; stText = "متصل"; } else { st = "off"; stText = "غير متصل"; }
    var keys = allQKeys(), list = srv.questions[adm.qKey] || [];
    var h = '<div class="row between"><h1>لوحة المسؤول</h1><button class="btn ghost sm" data-act="adm-logout">تسجيل الخروج</button></div>' + (adm.msg ? '<div class="info">' + esc(adm.msg) + "</div>" : "") +
      '<div class="card"><h2>AI Configuration — إعدادات الذكاء الاصطناعي</h2><div class="row" style="margin-bottom:12px"><span class="statusdot ' + st + '"></span><b>' + stText + '</b>' + (t ? '<span class="mut">آخر اختبار: ' + esc(fmtDate(t.at)) + " — " + esc(t.message) + "</span>" : "") + "</div>" +
      '<div class="grid g3"><div><label>مزوّد الذكاء الاصطناعي</label><select id="adm-provider"><option value="anthropic"' + (a.provider === "anthropic" ? " selected" : "") + '>Anthropic (Claude)</option><option value="openai"' + (a.provider === "openai" ? " selected" : "") + '>OpenAI</option><option value="gemini"' + (a.provider === "gemini" ? " selected" : "") + '>Google Gemini</option></select></div><div><label>النموذج</label><input id="adm-model" dir="ltr" value="' + esc(a.model || "") + '"></div><div><label>أقصى رموز للاستجابة</label><input id="adm-max" type="number" min="500" max="8000" value="' + esc(a.maxTokens || 4000) + '"></div></div>' +
      '<div class="row" style="margin:12px 0"><button class="btn ghost" data-act="adm-saveai">حفظ إعدادات النموذج</button></div>' +
      '<div class="info">المفتاح ' + (a.hasKey ? "محفوظ على الخادم (المصدر: " + (a.keySource === "env" ? "متغير بيئة" : "لوحة المسؤول") + ") ولا يُعرض في أي مكان." : "غير مُضاف بعد.") + " يُرسل إلى الخادم مرة واحدة فقط عند الحفظ ولا يعود للمتصفح أبدًا.</div>" +
      '<label>' + (a.hasKey ? "استبدال المفتاح" : "مفتاح API") + '</label><input type="password" id="adm-key" dir="ltr" autocomplete="new-password" placeholder="مفتاح المزوّد المختار">' +
      '<div class="row" style="margin-top:12px"><button class="btn" data-act="adm-savekey">' + (a.hasKey ? "تحديث المفتاح" : "حفظ المفتاح") + '</button><button class="btn ghost" data-act="adm-test" ' + (a.hasKey && !adm.testing ? "" : "disabled") + ">" + (adm.testing ? '<span class="spinner"></span> جارٍ الاختبار…' : "اختبار الاتصال") + '</button><button class="btn ghost danger" data-act="adm-delkey" ' + (a.keySource === "admin" ? "" : "disabled") + ">حذف المفتاح</button></div>" +
      '<div class="mut" style="margin-top:12px">استهلاك كل المستخدمين: ' + ((a.usage && a.usage.calls) || 0) + " طلب • " + ((a.usage && a.usage.inputTokens) || 0) + " رمز إدخال • " + ((a.usage && a.usage.outputTokens) || 0) + " رمز إخراج</div>" +
      ((a.errors && a.errors.length) ? '<details style="margin-top:10px"><summary class="mut">آخر الأخطاء (' + a.errors.length + ")</summary><ul class='mut'>" + a.errors.slice(0, 10).map(function (e) { return "<li>" + esc(fmtDate(e.at)) + " [" + esc(e.scope) + "] " + esc(e.message) + "</li>"; }).join("") + "</ul></details>" : "") + "</div>";
    h += '<div class="card"><h2>إدارة الأسئلة</h2><p class="lead">الأسئلة محفوظة في ملف مستقل على الخادم (data/questions.json). لا يظهر للمستخدمين إلا ما تضيفه هنا. كل سؤال فرعي مرتبط بسؤاله الرئيسي.</p>' +
      '<div class="grid g2"><div><label>المادة</label><select id="adm-qkey">' + keys.map(function (k) { return '<option value="' + k.key + '"' + (k.key === adm.qKey ? " selected" : "") + ">" + esc(k.label) + "</option>"; }).join("") + '</select></div></div>' +
      '<div style="margin-top:14px">' + (list.length ? list.map(function (m, mi) {
        return '<div class="card" style="box-shadow:none;padding:14px;margin-bottom:10px"><div class="row"><span class="mut">س' + (mi + 1) + "</span>" + '<input style="flex:1;font-weight:700" data-adm="m|' + mi + '" value="' + esc(m.text) + '"><button class="btn ghost sm danger" data-act="adm-delm" data-v="' + mi + '">حذف</button></div>' +
          '<div style="margin:10px 0 0 0;padding-right:18px">' + m.subs.map(function (s, si) { return '<div class="row" style="margin-bottom:6px"><span class="mut">' + (si + 1) + '.</span><input style="flex:1" data-adm="s|' + mi + "|" + si + '" value="' + esc(s.text) + '"><button class="btn ghost sm danger" data-act="adm-dels" data-v="' + mi + "|" + si + '">×</button></div>'; }).join("") +
          '<div class="row"><input style="flex:1" id="adm-newsub-' + mi + '" placeholder="إضافة سؤال فرعي لهذا السؤال"><button class="btn ghost sm" data-act="adm-adds" data-v="' + mi + '">إضافة</button></div></div><div class="mut" style="margin-top:6px">' + m.subs.length + " سؤال فرعي</div></div>";
      }).join("") : '<div class="warn">لا توجد أسئلة لهذه المادة بعد.</div>') + "</div>" +
      '<div class="row" style="margin-top:6px"><input style="flex:1" id="adm-newmain" placeholder="سؤال رئيسي جديد"><button class="btn" data-act="adm-addm">إضافة سؤال رئيسي</button></div>' +
      '<details style="margin-top:16px"' + (adm.impOpen ? ' open' : '') + '><summary><b>استيراد دفعة من الأسئلة</b></summary><div class="mut" style="margin:8px 0">اكتب كل سؤال رئيسي في سطر يبدأ بـ <b>#</b> وتحته أسئلته الفرعية في أسطر تبدأ بـ <b>-</b>.</div><textarea id="adm-import" style="min-height:140px" dir="rtl" placeholder="# السؤال الرئيسي الأول&#10;- سؤال فرعي 1&#10;- سؤال فرعي 2&#10;# السؤال الرئيسي الثاني&#10;- ..."></textarea><div class="row" style="margin-top:8px"><button class="btn ghost" data-act="adm-import" data-v="append">إضافة إلى الموجود</button><button class="btn ghost danger" data-act="adm-import" data-v="replace">استبدال كل أسئلة هذه المادة</button></div></details></div>';
    h+=renderResearchCatalogAdmin();
    h += '<div class="card"><h2>إدارة الأسعار والأكواد</h2><div class="grid g2"><div><label>سعر الفردي (جنيه)</label><input id="adm-price-single" type="number" min="0" value="' + esc(adm.prices.single) + '"></div><div><label>سعر الباكدج (جنيه)</label><input id="adm-price-package" type="number" min="0" value="' + esc(adm.prices.package) + '"></div></div><div class="row" style="margin-top:10px"><button class="btn" data-act="adm-save-prices">حفظ الأسعار</button></div>' +
      '<hr style="border:0;border-top:1px solid var(--border);margin:18px 0"><div class="grid g4"><div><label>الكود</label><input id="adm-coupon-code" dir="ltr" placeholder="مثال: STUDENT15"></div><div><label>النوع</label><select id="adm-coupon-kind"><option value="single">فردي</option><option value="package">باكدج</option></select></div><div><label>قيمة الخصم</label><input id="adm-coupon-amount" type="number" min="0"></div><div><label>حد الاستخدام</label><input id="adm-coupon-limit" type="number" min="1" value="1000"></div></div><div class="row" style="margin-top:10px"><button class="btn ghost" data-act="adm-add-coupon">إضافة كود</button></div>' +
      (adm.coupons.length ? '<div style="margin-top:14px">' + adm.coupons.map(function(c){return '<div class="row between" style="padding:8px 0;border-bottom:1px solid var(--border)"><b dir="ltr">' + esc(c.code) + '</b><span class="mut">' + (c.kind==="package"?"باكدج":"فردي") + ' — خصم ' + esc(c.amount) + ' جنيه — ' + esc(c.uses||0) + '/' + esc(c.usageLimit) + '</span><button class="btn ghost sm' + (c.active?"":" danger") + '" data-act="adm-toggle-coupon" data-v="' + esc(c.id) + '">' + (c.active?'إيقاف':'تفعيل') + '</button></div>';}).join("") + "</div>" : "") + "</div>";
    var ps=adm.paymentSettings||{};
    h+='<div class="card"><h2>إعدادات الدفع اليدوي والمحفظة والدعم</h2><div class="grid g2"><div><label>سعر الفردي المعتمد (جنيه)</label><input id="adm-pay-single" type="number" min="0" value="'+esc(ps.singlePrice!=null?ps.singlePrice:50)+'"></div><div><label>سعر الباكدج المعتمد (جنيه)</label><input id="adm-pay-package" type="number" min="0" value="'+esc(ps.packagePrice!=null?ps.packagePrice:150)+'"></div><div><label>اسم محفظة Orange Cash</label><input id="adm-orange-name" value="'+esc(ps.orangeName||'')+'"></div><div><label>رقم Orange Cash</label><input id="adm-orange-number" dir="ltr" value="'+esc(ps.orangeNumber||'')+'"></div><div><label>اسم محفظة Vodafone Cash</label><input id="adm-vodafone-name" value="'+esc(ps.vodafoneName||'')+'"></div><div><label>رقم Vodafone Cash</label><input id="adm-vodafone-number" dir="ltr" value="'+esc(ps.vodafoneNumber||'')+'"></div><div><label>رقم واتساب الدعم</label><input id="adm-support-whatsapp" dir="ltr" value="'+esc(ps.supportWhatsapp||'')+'"></div></div><label style="margin-top:12px">تعليمات الدفع العامة</label><textarea id="adm-pay-instructions">'+esc(ps.instructions||'')+'</textarea><label>تعليمات Orange Cash</label><textarea id="adm-orange-instructions">'+esc(ps.orangeInstructions||'')+'</textarea><label>تعليمات Vodafone Cash</label><textarea id="adm-vodafone-instructions">'+esc(ps.vodafoneInstructions||'')+'</textarea><div class="row" style="margin-top:10px"><button class="btn" data-act="adm-save-payment-settings">حفظ إعدادات الدفع</button></div></div>';
    var st=adm.paymentStats||{total:0,pending:0,accepted:0,rejected:0,confirmedAmount:0,soldResearches:0,issuedCodes:0,remainingPackageResearches:0};
    h+='<div class="card"><h2>طلبات الدفع وإحصاءات التفعيل</h2><div class="grid g4"><div><div class="stat">'+st.total+'</div><div class="mut">إجمالي الطلبات</div></div><div><div class="stat">'+st.pending+'</div><div class="mut">قيد المراجعة</div></div><div><div class="stat">'+st.accepted+'</div><div class="mut">مقبولة</div></div><div><div class="stat">'+st.rejected+'</div><div class="mut">مرفوضة</div></div></div><div class="grid g4" style="margin-top:10px"><div><div class="stat">'+st.confirmedAmount+'</div><div class="mut">المبالغ المؤكدة (جنيه)</div></div><div><div class="stat">'+st.soldResearches+'</div><div class="mut">الأبحاث المباعة</div></div><div><div class="stat">'+st.issuedCodes+'</div><div class="mut">أكواد التفعيل الصادرة</div></div><div><div class="stat">'+st.remainingPackageResearches+'</div><div class="mut">أبحاث باكدج متبقية</div></div></div>';
    if(!adm.paymentRequests.length)h+='<div class="mut" style="margin-top:14px">لا توجد طلبات دفع.</div>';
    else h+='<div style="margin-top:14px">'+adm.paymentRequests.map(function(r){
      var status=r.status==='accepted'?'مقبول':r.status==='rejected'?'مرفوض':'قيد المراجعة';
      var cls=r.status==='accepted'?'good':r.status==='rejected'?'bad':'warn';
      var x='<div class="'+cls+'" style="margin-bottom:12px"><div class="row between"><b>'+esc(r.id)+' — '+esc(status)+'</b><span class="mut">'+esc(fmtDate(r.createdAt))+'</span></div><div>الطالب والحساب: '+esc(r.accountName||r.name)+' <span dir="ltr">'+esc(r.accountEmail||'')+'</span></div><div>الشراء: '+(r.kind==='package'?'باكدج':'فردي')+' — المبلغ: '+esc(r.amount)+' جنيه — المحفظة: '+esc(r.wallet)+' — رقم المحوّل: <span dir="ltr">'+esc(r.phone)+'</span> — رقم العملية: <span dir="ltr">'+esc(r.operationNumber||'-')+'</span></div><a class="btn ghost sm" target="_blank" rel="noopener noreferrer" href="'+esc(window.ABHATHI_API_BASE||"")+'/api/admin/payment/requests/'+encodeURIComponent(r.id)+'/proof">عرض صورة الإثبات</a>';
      if(r.status==='accepted'&&r.code)x+='<div><b>كود التفعيل:</b> <span dir="ltr">'+esc(r.code)+'</span> — المتبقي: '+esc(r.codeRemaining)+'</div>';
      if(r.status==='rejected'&&r.rejectionReason)x+='<div>سبب الرفض: '+esc(r.rejectionReason)+'</div>';
      if(r.status==='pending')x+='<div class="row" style="margin-top:8px"><button class="btn" data-act="adm-payment-accept" data-v="'+esc(r.id)+'">قبول الدفع</button><button class="btn ghost danger" data-act="adm-payment-reject" data-v="'+esc(r.id)+'">رفض الدفع</button></div>';
      return x+'</div>';
    }).join('')+'</div>';
    h+='</div>';
    h+='<div class="card"><h2>طلبات توليد تحتاج إلى مراجعة</h2><div class="warn">لا تُحرر الحجوزات المعلّقة تلقائيًا. راجع سجلات المزوّد وتحقق مما إذا كان البحث قد اكتمل قبل اختيار القرار.</div>';
    if(!adm.reconciliations.length)h+='<div class="mut" style="margin-top:12px">لا توجد طلبات بانتظار المراجعة.</div>';
    else h+='<div style="margin-top:12px">'+adm.reconciliations.map(function(r){
      return '<div class="bad" style="margin-bottom:12px"><div><b>'+esc(r.id)+' — '+esc(r.userName||r.userEmail||"طالب")+'</b></div><div>بحث '+esc(r.researchId)+' — '+(r.kind==='package'?'باكدج':'فردي')+' — دفعة '+esc(r.paymentId||'-')+'</div><div>محاولات AI: '+esc(r.aiCalls)+' — '+esc(fmtDate(r.createdAt))+'</div><div class="mut">'+(r.providerCalls||[]).map(function(c){return esc(c.status)+' ('+esc(fmtDate(c.startedAt))+')';}).join('، ')+'</div><div class="row" style="margin-top:8px"><button class="btn" data-act="adm-reconcile-charge" data-v="'+esc(r.id)+'">تأكيد اكتمال البحث وخصم الوحدة</button><button class="btn ghost danger" data-act="adm-reconcile-release" data-v="'+esc(r.id)+'">تأكيد عدم الاكتمال وإتاحة الوحدة</button></div></div>';
    }).join('')+'</div>';
    h+='</div>';
    h+=renderFreeResearchAdmin();
    return h;
  }
  async function saveQList(list) {
    var url = "/api/admin/questions/" + encodeURIComponent(adm.qKey);
    var r = await jfetch("PUT", url, { list: list });
    if (!r.ok && r.status === 409 && confirm((r.data.error || "تم اكتشاف حذف أسئلة.") + "\nهل تريد تأكيد الحذف؟")) r = await jfetch("PUT", url, { list: list, confirmDeletion: true });
    if (r.ok) { srv.questions[adm.qKey] = r.data.list; adm.msg = "تم حفظ الأسئلة."; } else adm.msg = r.data.error || "تعذّر الحفظ";
    render();
  }
  async function saveLinkedQuestion(questionId,subOverride){
    var title=catalogTitle(adm.selectedTitleId);if(!title)return;
    var question=relatedQuestions(title).find(function(item){return String(item.id)===String(questionId);});if(!question)return;
    var mainInput=Array.prototype.slice.call(document.querySelectorAll("[data-linked-main]")).find(function(input){return input.dataset.linkedMain===String(questionId);});
    var subs=subOverride||Array.prototype.slice.call(document.querySelectorAll("[data-linked-sub]")).filter(function(input){return input.dataset.linkedSub.split("|")[0]===String(questionId);}).map(function(input){var parts=input.dataset.linkedSub.split("|");return {id:parts[1],text:input.value.trim()};});
    if(!mainInput||mainInput.value.trim().length<5||subs.some(function(item){return item.text.length<3;})){toast("تحقق من السؤال الرئيسي والأسئلة الفرعية.");return;}
    var response=await jfetch("PUT","/api/admin/research-questions/"+encodeURIComponent(title.subjectKey)+"/"+encodeURIComponent(questionId),{text:mainInput.value.trim(),subs:subs});
    if(!response.ok){toast(response.data.error||"تعذّر حفظ السؤال.");return;}
    await loadQuestions();await updateResearchCatalog();render();toast("تم حفظ السؤال الرئيسي والفرعي.",true);
  }
  async function refreshAdminCatalog(){await updateResearchCatalog();await loadQuestions();render();}
  function freeResearchDocx(record){
    var research={subjectId:record.subjectId,secondLanguageId:record.secondLanguageId||"",content:record.content,input:{students:[{fullName:"المسؤول",subQuestion:""}],mainQuestion:record.input.mainQuestion,school:"",educationalAdministration:"",supervisor:"",groupName:""}};
    var blob=new Blob([window.buildDocx(research,meta(research))],{type:"application/vnd.openxmlformats-officedocument.wordprocessingml.document"});
    download(blob,safeName(research)+".docx");
  }
  function parseImport(text) {
    var out = [], cur = null, bad = [];
    text.split(/\r?\n/).forEach(function (ln, i) {
      var t = ln.trim(); if (!t) return;
      if (t[0] === "#") { cur = { text: t.replace(/^#+\s*/, ""), subs: [] }; out.push(cur); }
      else if (/^[-•*]/.test(t)) { if (!cur) bad.push(i + 1); else cur.subs.push({ text: t.replace(/^[-•*]\s*/, "") }); }
      else bad.push(i + 1);
    });
    return { list: out, bad: bad };
  }

  function passwordEyeIcon(visible){
    return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"></path><circle cx="12" cy="12" r="3"></circle>'+(visible?'<path d="m3 3 18 18"></path>':'')+'</svg>';
  }
  function enhancePasswordInputs(root){
    root.querySelectorAll('input[type="password"]').forEach(function(input){
      if(input.parentElement.classList.contains("password-field"))return;
      var field=document.createElement("span");
      field.className="password-field";
      input.parentNode.insertBefore(field,input);
      field.appendChild(input);
      var toggle=document.createElement("button");
      toggle.type="button";toggle.className="password-toggle";toggle.dataset.act="toggle-password";
      toggle.setAttribute("aria-label","إظهار كلمة المرور");toggle.setAttribute("aria-pressed","false");
      toggle.innerHTML=passwordEyeIcon(false);
      field.appendChild(toggle);
    });
  }

  /* ---------- العرض ---------- */
  function render() {
    var hash = location.hash.replace(/^#\/?/, ""), parts = hash.split("/");
    route = parts[0] || "home"; routeArg = parts[1] || "";
    var y = window.scrollY, h, view = $("#view");
    if(route==="admin")h=pageAdmin();
    else if(!pay.telegram.checked)h='<div class="card"><span class="spinner"></span> جارٍ التحقق من بوابة Telegram…</div>';
    else if(!pay.telegram.verified)h=pageTelegramGate();
    else if(!pay.authLoaded)h='<div class="card"><span class="spinner"></span> جارٍ التحقق من جلسة الدخول…</div>';
    else if(!pay.user){
      if(["welcome","login","register"].indexOf(route)===-1){route="welcome";location.hash="#/welcome";}
      h=route==="login"?pageAuth("login"):route==="register"?pageAuth("register"):pageWelcome();
    }else{
      if(["welcome","login","register"].indexOf(route)!==-1){route="home";location.hash="#/";}
      if (route === "create") h = pageCreate();
      else if (route === "payment") h = pagePayment();
      else if (route === "mine") h = listHtml(function () { return true; }, "أبحاثي", "لا توجد أبحاث بعد.");
      else if (route === "fav") h = listHtml(function (r) { return r.favorite; }, "المفضلة", "لم تضف أي بحث إلى المفضلة بعد.");
      else if (route === "r") h = pageEditor(routeArg);
      else if (route === "settings") h = pageSettings();
      else if (route === "help") h = pageHelp();
      else { route = "home"; h = pageHome(); }
      h='<div class="account-bar"><span>مرحبًا، '+esc(pay.user.name)+'</span><button class="btn ghost sm" data-act="auth-logout">تسجيل الخروج</button></div>'+h;
    }
    view.className = "wrap" + (anim === "route" ? " anim-route" : anim === "fwd" || anim === "back" ? " anim-step" : "");
    view.innerHTML = h;
    mountTelegramWidget(view);
    enhancePasswordInputs(view);
    anim = null;
    document.querySelectorAll("#nav a").forEach(function (a) {
      a.classList.toggle("on", a.dataset.r === route || (route === "r" && a.dataset.r === "mine"));
      a.hidden=a.dataset.r==="admin"?adm.me!==true:!pay.user||!pay.telegram.verified||!pay.authLoaded;
    });
    var sidebar=document.querySelector(".app > aside");
    if(sidebar)sidebar.hidden=!(pay.user&&pay.telegram.verified&&pay.authLoaded)&&adm.me!==true;
    if (!(view.className.indexOf("anim-route") !== -1)) window.scrollTo(0, y);
  }
  function notify() { persist(); if (route === "mine" || route === "fav" || route === "home" || route === "r") render(); }

  /* ---------- محرك التوليد ---------- */
  var running = {}, startLocked = false;
  function buildSkeleton(r, plan) {
    var T = srv.words.target || store.settings.words.target, n = r.input.students.length;
    var sec = function (kind, w, extra) { extra = extra || {}; return Object.assign({ id: extra.studentIndex != null ? "student-" + extra.studentIndex : kind, kind: kind, heading: (plan.headings && plan.headings[kind]) || kind, body: "", targetWords: Math.round(T * w) }, extra); };
    var list = [sec("introduction", WEIGHTS.introduction), sec("subject", WEIGHTS.subject)];
    for (var i = 0; i < n; i++) { var p = (plan.students || []).find(function (x) { return x.studentIndex === i; }); list.push(sec("student", WEIGHTS.students / n, { studentIndex: i, heading: (p && p.heading) || "مساهمة الطالب " + ORD[i], focus: (p && p.focus) || r.input.students[i].subQuestion })); }
    return list.concat([sec("analysis", WEIGHTS.analysis), sec("results", WEIGHTS.results), sec("recommendations", WEIGHTS.recommendations), sec("conclusion", WEIGHTS.conclusion)]);
  }
  async function runResearch(id) {
    if (running[id]) return false; running[id] = true;
    var r = byId(id), permit = null, permitFinished = false;
    try {
      if (!pay.user) await loadPayment();
      if (!pay.user) throw new Error("سجّل الدخول إلى حساب الطالب قبل إنشاء البحث.");
      if (!pay.activationCode) throw new Error("فعّل كود شراء صالحًا من صفحة الدفع قبل إنشاء البحث.");
      if (!r.generationAttempt) r.generationAttempt = uid();
      persistNow();
      var started = await jfetch("POST", "/api/research/permits", {
        code: pay.activationCode,
        requestId: r.generationAttempt,
        kind: r.input.mode === "package" ? "package" : "single"
      });
      if (!started.ok) {
        if (started.status) r.generationAttempt = null;
        throw new Error(started.data.error || "تعذّر حجز رصيد البحث.");
      }
      permit = { token: started.data.permit, researchId: started.data.researchId };
      if (started.data.status === "completed") {
        if (!prepareDocx(r)) throw new Error(r.downloadError);
        r.status = "completed";
        permitFinished = true;
        return true;
      }
      r.error = null;
      var s = store.settings, subj = C.SUBJECTS[r.subjectId], lang = r.secondLanguageId && secondLang(r.secondLanguageId);
      var ctx = { subjectId: r.subjectId, lang: lang ? lang.language : subj.language, subjectName: subjectLabel(r.subjectId, r.secondLanguageId) };
      var system = AI.baseSystem(ctx), c = r.content, students = r.input.students;
      c.language = ctx.lang; c.notices = c.notices || [];
      var call = function (user, max) { return AI.callModel(system, user, max, function (i, o) { s.usage.in += i; s.usage.out += o; }, permit); };

      if (r.stage === "analysis") {
        r.status = "analyzing"; notify();
        var off = AI.retrieve(store.docs, ctx.subjectName + " " + (r.input.mainQuestion || "") + " مشروع بحثي", 5);
        c.officialGrounded = off.length > 0;
        if (!off.length) c.notices.push("لم يُعثر على نص ذي صلة في الأدلة الرسمية المرفوعة؛ الهيكل والمحتوى اقتراحات من الذكاء الاصطناعي وليست متطلبات رسمية. راجعها مع معلمك.");
        var needMain = !(r.input.mainQuestion || "").trim();
        var user = (off.length ? "مقتطفات من الدليل الرسمي (التزم بها):\n" + off.join("\n---\n") + "\n\n" : "") +
          "بيانات المشروع (السؤال الرئيسي والأسئلة الفرعية معتمدة ولا تغيّرها):\n- السؤال الرئيسي المعتمد: " + (r.input.mainQuestion || "(غير محدد — اقترح سؤالًا مناسبًا)") + "\n- العنوان المقترح: " + (r.input.projectTitle || "(لم يُحدَّد — اقترح عنوانًا)") + "\n- السؤال الفرعي لكل طالب:\n" +
          students.map(function (st, i) { return "  " + i + ": " + st.subQuestion; }).join("\n") +
          "\n\nأعِد JSON فقط بهذا الشكل (لغة القيم: " + ctx.lang + "):\n{\"title\":\"\"" + (needMain ? ",\"mainQuestion\":\"\"" : "") + ",\"headings\":{\"introduction\":\"\",\"subject\":\"\",\"analysis\":\"\",\"results\":\"\",\"recommendations\":\"\",\"conclusion\":\"\"},\"students\":[{\"studentIndex\":0,\"heading\":\"\",\"focus\":\"ما الجانب الذي يغطيه هذا الطالب دون تكرار غيره\"}]}";
        var plan = AI.parseJson(await call(user, 2500));
        c.title = (r.input.projectTitle || "").trim() || plan.title;
        c.mainQuestion = (r.input.mainQuestion || "").trim() || plan.mainQuestion;
        c.sections = buildSkeleton(r, plan); r.stage = "writing"; notify();
      }
      if (r.stage === "writing") {
        r.status = "writing"; notify();
        var off2 = AI.retrieve(store.docs, ctx.subjectName + " " + (c.mainQuestion || ""), 4);
        for (var k = 0; k < c.sections.length; k++) {
          var sec = c.sections[k]; if ((sec.body || "").trim()) continue;
          var written = c.sections.filter(function (x) { return (x.body || "").trim(); }).map(function (x) { return "- " + x.heading + ": " + x.body.slice(0, 220).replace(/\s+/g, " ") + "…"; }).join("\n");
          var who = sec.kind === "student" ? "هذا قسم مساهمة الطالب (" + students[sec.studentIndex].fullName + ") ويجيب عن سؤاله الفرعي: «" + students[sec.studentIndex].subQuestion + "». التركيز: " + sec.focus + ". اربطه في آخره بالسؤال الرئيسي." : "";
          var u = "عنوان البحث: " + c.title + "\nالسؤال الرئيسي: " + c.mainQuestion + (off2.length ? "\n\nمقتطفات رسمية للاستئناس:\n" + off2.join("\n---\n") + "\n" : "") +
            "\nأقسام كُتبت سابقًا (لا تكرر أفكارها):\n" + (written || "(لا شيء بعد)") + "\n\nاكتب الآن نص القسم: «" + sec.heading + "» (نوعه: " + sec.kind + "). " + who + "\nالطول المستهدف: نحو " + sec.targetWords + " كلمة. اكتب فقرات نثرية مفصولة بسطر فارغ، بلا عناوين ولا ترقيم ولا Markdown، ولا تكتب عنوان القسم نفسه.";
          sec.body = await call(u, Math.min(4000, Math.max(600, sec.targetWords * 4))); notify();
        }
        var currentWords = wordsOf(c);
        var minWords = srv.words.min || store.settings.words.min;
        var targetWords = srv.words.target || store.settings.words.target;
        var maxWords = srv.words.max || store.settings.words.max;
        if (currentWords < minWords) {
          var missing = Math.max(200, targetWords - currentWords);
          var add = await call("أكمل البحث دون تكرار أي فقرة أو فكرة سابقة. أضف شرحًا وتحليلًا مترابطًا حتى يصل إجمالي المحتوى العلمي إلى نحو " + targetWords + " كلمة، وليس أقل من " + minWords + " كلمة. لا تعد العناوين ولا ورقة البيانات ولا الفهرس ولا المصادر.\nالسؤال الرئيسي: " + c.mainQuestion + "\nنص أقرب الأقسام ختامًا:\n" + c.sections.map(function(x){return x.body.slice(-300);}).join("\n"), Math.min(8000, missing * 4));
          var conclusion = c.sections.find(function(x){return x.kind === "conclusion";});
          if (conclusion) conclusion.body = (conclusion.body || "").trim() + "\n\n" + add.trim();
        }
        c.wordCount = wordsOf(c);
        if (c.wordCount > maxWords) c.wordCount = maxWords;
        r.stage = "references"; notify();
      }
      if (r.stage === "references") {
        if (!Array.isArray(c.references)) c.references = [];
        var msg = "لم يُنشئ النظام مراجع تلقائيًا. أضف المصادر التي تحققت منها يدويًا قبل التسليم.";
        if (c.notices.indexOf(msg) === -1) c.notices.push(msg);
        r.stage = "review"; notify();
      }
      if (r.stage === "review") {
        r.status = "reviewing"; notify();
        var digest = c.sections.map(function (x) { return "[" + x.id + "] " + x.heading + "\n" + x.body.slice(0, 700); }).join("\n\n");
        try {
          c.reviewNotes = AI.parseJson(await call("راجع هذا البحث لغويًا وعلميًا واكشف: تكرار الأفكار بين الأقسام، أخطاء لغوية واضحة، ادعاءات تحتاج توثيقًا، وانحراف عن السؤال الرئيسي («" + c.mainQuestion + "»).\n" + digest + "\n\nأعد JSON: [{\"sectionId\":\"\",\"issue\":\"\"}] ، وإن لم تجد مشكلات فأعد [].", 1500));
        } catch (e) {
          c.reviewNotes = [];
          var reviewNotice = "لم تكتمل المراجعة الآلية بسبب تعذّر تحليل استجابتها؛ راجع البحث يدويًا.";
          if (c.notices.indexOf(reviewNotice) === -1) c.notices.push(reviewNotice);
        }
        r.stage = "done";
      }
      if (r.stage === "done") {
        if (!prepareDocx(r)) throw new Error(r.downloadError);
        var completed = await jfetch("POST", "/api/research/permits/finish", { permit: permit.token, researchId: permit.researchId, outcome: "complete" });
        if (!completed.ok) throw new Error(completed.data.error || "تعذّر تأكيد اكتمال البحث.");
        if (pay.activation) pay.activation.remaining = completed.data.remaining;
        permitFinished = true;
        r.status="completed";
      }
      return r.status === "completed";
    } catch (e) {
      if (permit && !permitFinished) {
        var cancelled = await jfetch("POST", "/api/research/permits/finish", { permit: permit.token, researchId: permit.researchId, outcome: "cancel" });
        if (cancelled.ok) {
          if (pay.activation) pay.activation.remaining = cancelled.data.remaining;
          r.generationAttempt = null;
        } else if (cancelled.status === 409 && cancelled.data.error) r.error = cancelled.data.error;
      }
      r.status = "failed"; r.error = (e && e.message) || String(e); return false;
    }
    finally { delete running[id]; persistNow(); notify(); }
  }
  async function runMany(ids) {
    var okCount = 0;
    for (var i = 0; i < ids.length; i++) if (await runResearch(ids[i])) okCount++;
    if (okCount) { toast(okCount > 1 ? "اكتمل إنشاء " + okCount + " أبحاث" : "اكتمل إنشاء البحث", true); confetti(); }
  }
  async function runOne(id) { var ok = await runResearch(id); if (ok) { toast("اكتمل البحث", true); confetti(); } }

  function startFromWizard() {
    if (startLocked) return;
    var e = validateAll(); if (e.length) { wErrors = e; render(); return; }
    startLocked = true;
    var startButton = document.querySelector('[data-act="start"]');
    if (startButton) { startButton.disabled = true; startButton.textContent = "جارٍ بدء الإنشاء…"; }
    var pk = W.mode === "package" ? uid() : null, subs = wizardSubjects(), ids = [];
    subs.forEach(function (sid) {
      var m = pickedMain(sid), id = uid(); ids.push(id);
      var input = {
        mode: W.mode, studentCount: W.studentCount, trackId: W.trackId, subjectId: sid, secondLanguageId: sid === C.SECOND_LANGUAGE_SUBJECT_ID ? W.secondLanguageId : "",
        mainQuestionId: m.id, mainQuestion: m.text, projectTitle: (pickedTitle(sid)||{}).title||"",
        students: W.students.map(function (st, i) { var sb = pickedSub(sid, i); return { fullName: st.fullName.trim(), subQuestion: sb.text, subQuestionId: sb.id }; }),
        supervisor: W.supervisor.trim(), school: W.school.trim(), educationalAdministration: W.educationalAdministration.trim(), groupName: (W.groupName || "").trim()
      };
      store.researches.push({ id: id, packageId: pk, subjectId: sid, secondLanguageId: input.secondLanguageId, status: "ready", stage: "analysis", input: input, content: {}, favorite: false, error: null, createdAt: Date.now() });
    });
    W = initialDraft(); store.draft = null; persistNow(); anim = "route"; location.hash = "#/mine"; runMany(ids);
  }

  /* ---------- التصدير ---------- */
  function prepareDocx(r) {
    if (preparedDocs[r.id]) return true;
    try {
      var bytes = window.buildDocx(r, meta(r));
      if (!(bytes instanceof Uint8Array) || bytes.length < 100 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new Error("ملف DOCX غير صالح.");
      preparedDocs[r.id] = new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
      r.downloadError = null;
      return true;
    } catch (e) {
      delete preparedDocs[r.id];
      r.downloadError = "تعذّر تجهيز ملف Word: " + ((e && e.message) || "خطأ غير معروف");
      return false;
    }
  }
  function docxReady(r) { return r.status === "completed" && !docxTimers[r.id] && prepareDocx(r); }
  function scheduleDocx(r) {
    delete preparedDocs[r.id];
    if (docxTimers[r.id]) clearTimeout(docxTimers[r.id]);
    var buttons = Array.from(document.querySelectorAll('[data-act="docx"]')).filter(function (button) { return button.dataset.id === r.id; });
    buttons.forEach(function (button) { button.disabled = true; button.textContent = "جارٍ تجهيز Word…"; });
    docxTimers[r.id] = setTimeout(function () {
      delete docxTimers[r.id];
      var ready = prepareDocx(r);
      buttons.forEach(function (button) {
        button.disabled = !ready;
        button.textContent = ready ? "Word" : "إعادة تجهيز Word";
        if (!ready) button.title = r.downloadError;
      });
      if (!ready) toast(r.downloadError);
      persist();
      if (route === "r" && routeArg === r.id && !document.querySelector('[data-act="docx"]')) render();
    }, 450);
  }
  function exportDocx(r) {
    if (!docxReady(r)) { toast(r.downloadError || "ملف Word غير جاهز للتنزيل."); return; }
    download(preparedDocs[r.id], safeName(r) + ".docx");
  }
  function buildPrintHtml(r) {
    var m = meta(r), c = r.content, st = r.input.students, secs = c.sections || [], t = m.t;
    var paras = function (b) { return (b || "").split(/\n{2,}/).map(function (p) { return p.trim(); }).filter(Boolean).map(function (p) { return "<p>" + esc(p) + "</p>"; }).join(""); };
    var toc = secs.map(function (s, i) { return '<li><a href="#s' + i + '">' + esc(s.heading) + "</a></li>"; }).join("") + (c.references && c.references.length ? '<li><a href="#refs">' + esc(t.refs) + "</a></li>" : "");
    return '<!doctype html><html lang="' + m.lang + '" dir="' + (m.rtl ? "rtl" : "ltr") + '"><head><meta charset="utf-8"><title>' + esc(m.title) + '</title><link href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;700&display=swap" rel="stylesheet"><style>' +
      "@page{size:A4;margin:22mm 18mm;@bottom-center{content:counter(page)}}body{font-family:'Cairo','Noto Naskh Arabic','Segoe UI',Tahoma,Arial,sans-serif;font-size:13pt;line-height:1.9;color:#1e293b}" +
      ".cover{page-break-after:always;text-align:center;padding-top:30mm}.cover h1{font-size:30pt;margin:16mm 0}.meta{display:inline-block;min-width:60%;text-align:" + (m.rtl ? "right" : "left") + ";margin-top:14mm}" +
      ".toc{page-break-after:always}h2{font-size:18pt;color:#4b2bd6;margin-top:10mm;break-after:avoid}p{margin:0 0 4mm;text-align:justify}.q{font-weight:700}.stu{font-weight:700;color:#475569}.keep{break-inside:avoid}</style></head><body>" +
      '<section class="cover"><div>' + esc(t.year) + "</div><div>" + esc(t.project) + "</div><h1>" + esc(m.title) + "</h1><div>" + esc(t.subject) + ": " + esc(m.subjectName) + "</div>" + ((r.input.groupName || "").trim() ? "<div>" + esc(t.group) + ": " + esc(r.input.groupName) + "</div>" : "") +
      '<div class="meta"><b>' + esc(t.students) + ":</b><ol>" + st.map(function (s) { return "<li>" + esc(s.fullName) + "</li>"; }).join("") + "</ol><div>" + esc(t.supervisor) + ": " + esc(r.input.supervisor) + "</div><div>" + esc(t.school) + ": " + esc(r.input.school) + "</div><div>" + esc(t.admin) + ": " + esc(r.input.educationalAdministration) + "</div></div></section>" +
      '<section class="toc"><h2>' + esc(t.toc) + "</h2><ol>" + toc + "</ol></section>" + (c.mainQuestion ? '<p class="q">' + esc(t.mainQ) + ": " + esc(c.mainQuestion) + "</p>" : "") +
      secs.map(function (s, i) { return '<h2 id="s' + i + '">' + esc(s.heading) + "</h2>" + (s.kind === "student" && st[s.studentIndex] ? '<p class="stu">' + esc(st[s.studentIndex].fullName) + " — " + esc(st[s.studentIndex].subQuestion) + "</p>" : "") + paras(s.body); }).join("") +
      (c.references && c.references.length ? '<h2 id="refs">' + esc(t.refs) + '</h2><ol class="keep">' + c.references.map(function (x) { return "<li>" + esc(x) + "</li>"; }).join("") + "</ol>" : "") + "</body></html>";
  }
  function exportPdf(r) {
    var w = window.open("", "_blank"); if (!w) { toast("اسمح بالنوافذ المنبثقة ثم أعد المحاولة"); return; }
    w.document.open(); w.document.write(buildPrintHtml(r)); w.document.close();
    var go = function () { w.focus(); w.print(); };
    setTimeout(function () { try { (w.document.fonts && w.document.fonts.ready ? w.document.fonts.ready : Promise.resolve()).then(go, go); } catch (e) { go(); } }, 500);
    toast("في نافذة الطباعة اختر «حفظ كـ PDF» وحجم A4");
  }
  function exportZip(pkgId) {
    var rs = store.researches.filter(function (r) { return r.packageId === pkgId && r.status === "completed"; });
    if (!rs.length) return toast("لا توجد أبحاث مكتملة");
    var files = rs.map(function (r, i) { return { name: (i + 1) + "-" + safeName(r) + ".docx", data: window.buildDocx(r, meta(r)) }; });
    download(new Blob([window.makeZip(files)], { type: "application/zip" }), "package.zip");
  }

  /* ---------- الأحداث ---------- */
  function setPath(obj, path, val) { var p = path.split("."), o = obj; for (var i = 0; i < p.length - 1; i++) { if (o[p[i]] == null) o[p[i]] = {}; o = o[p[i]]; } o[p[p.length - 1]] = val; }
  function safeBackup(data) {
    var validId = function (id) { return typeof id === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(id); };
    var text = function (value) { return typeof value === "string" ? value : ""; };
    if (!data || typeof data !== "object" || Array.isArray(data) || !Array.isArray(data.researches) || !Array.isArray(data.docs) || data.researches.length > 500 || data.docs.length > 100) throw new Error("بنية النسخة الاحتياطية غير صالحة.");
    var researches = data.researches.map(function (r) {
      if (!r || typeof r !== "object" || Array.isArray(r) || !C.SUBJECTS[r.subjectId] || !r.input || typeof r.input !== "object" || !r.content || typeof r.content !== "object" || !Array.isArray(r.input.students)) throw new Error("تحتوي النسخة على بحث غير صالح.");
      if (!r.input.students.every(function (s) { return s && typeof s === "object" && typeof s.fullName === "string" && typeof s.subQuestion === "string"; })) throw new Error("بيانات الطلاب في النسخة غير صالحة.");
      var sections = r.content.sections == null ? [] : r.content.sections;
      if (!Array.isArray(sections) || !sections.every(function (s) { return s && typeof s === "object" && typeof s.heading === "string" && typeof s.body === "string"; })) throw new Error("أقسام أحد الأبحاث غير صالحة.");
      if (r.content.references != null && (!Array.isArray(r.content.references) || !r.content.references.every(function (x) { return typeof x === "string"; }))) throw new Error("مراجع أحد الأبحاث غير صالحة.");
      var input = {
        mode: text(r.input.mode), studentCount: Number(r.input.studentCount) || r.input.students.length,
        trackId: text(r.input.trackId), subjectId: r.subjectId,
        secondLanguageId: text(r.input.secondLanguageId), mainQuestionId: text(r.input.mainQuestionId),
        mainQuestion: text(r.input.mainQuestion), projectTitle: text(r.input.projectTitle),
        students: r.input.students.map(function (s) { return { fullName: s.fullName, subQuestion: s.subQuestion, subQuestionId: text(s.subQuestionId) }; }),
        supervisor: text(r.input.supervisor), school: text(r.input.school),
        educationalAdministration: text(r.input.educationalAdministration), groupName: text(r.input.groupName)
      };
      var content = {
        title: text(r.content.title), language: text(r.content.language), mainQuestion: text(r.content.mainQuestion),
        officialGrounded: !!r.content.officialGrounded,
        sections: sections.map(function (s, i) { return { id: validId(s.id) ? s.id : "section-" + i, kind: typeof s.kind === "string" ? s.kind : "subject", heading: s.heading, body: s.body, targetWords: Number(s.targetWords) || 0, studentIndex: Number.isInteger(s.studentIndex) ? s.studentIndex : null, focus: typeof s.focus === "string" ? s.focus : "" }; }),
        references: Array.isArray(r.content.references) ? r.content.references.slice() : [],
        notices: Array.isArray(r.content.notices) ? r.content.notices.filter(function (x) { return typeof x === "string"; }) : [],
        reviewNotes: Array.isArray(r.content.reviewNotes) ? r.content.reviewNotes.filter(function (x) { return x && typeof x.issue === "string"; }).map(function (x) { return { sectionId: typeof x.sectionId === "string" ? x.sectionId : "", issue: x.issue }; }) : []
      };
      var status = ["ready", "analyzing", "writing", "reviewing", "completed", "failed"].indexOf(r.status) === -1 ? "failed" : r.status;
      var result = {
        id: validId(r.id) ? r.id : uid(), packageId: validId(r.packageId) ? r.packageId : null,
        subjectId: r.subjectId,
        secondLanguageId: C.SECOND_LANGUAGES.some(function (l) { return l.id === r.secondLanguageId; }) && r.subjectId === C.SECOND_LANGUAGE_SUBJECT_ID ? r.secondLanguageId : "",
        status: BUSY.indexOf(status) !== -1 ? "failed" : status,
        stage: ["analysis", "writing", "references", "review", "done"].indexOf(r.stage) !== -1 ? r.stage : "analysis",
        input: input, content: content, favorite: !!r.favorite,
        error: BUSY.indexOf(status) !== -1 ? "انقطعت العملية قبل اكتمال النسخة الاحتياطية؛ أعد المحاولة." : (typeof r.error === "string" ? r.error : null),
        createdAt: Number.isFinite(Number(r.createdAt)) ? Number(r.createdAt) : Date.now()
      };
      return result;
    });
    var docs = data.docs.map(function (d) {
      if (!d || typeof d !== "object" || !Array.isArray(d.chunks) || !d.chunks.every(function (x) { return typeof x === "string"; })) throw new Error("يحتوي ملف الأدلة على بيانات غير صالحة.");
      return { id: validId(d.id) ? d.id : uid(), title: typeof d.title === "string" ? d.title : "دليل", chunks: d.chunks.slice() };
    });
    return { researches: researches, docs: docs };
  }
  function mergeBackup(imported) {
    var researchIds = new Set(store.researches.map(function (r) { return r.id; }));
    var packageIds = new Set(store.researches.map(function (r) { return r.packageId; }).filter(Boolean)), packageMap = Object.create(null);
    imported.researches.forEach(function (r) {
      if (researchIds.has(r.id)) r.id = uid();
      researchIds.add(r.id);
      if (r.packageId) {
        var old = r.packageId;
        if (!packageMap[old] && packageIds.has(old)) packageMap[old] = uid();
        if (packageMap[old]) r.packageId = packageMap[old];
        packageIds.add(r.packageId);
      }
    });
    var docIds = new Set(store.docs.map(function (d) { return d.id; }));
    imported.docs.forEach(function (d) { if (docIds.has(d.id)) d.id = uid(); docIds.add(d.id); });
    store.researches = store.researches.concat(imported.researches);
    store.docs = store.docs.concat(imported.docs);
  }
  document.addEventListener("input", function (ev) {
    var el = ev.target, data=el.dataset||{}, b = data.bind;
    if(data.freeDraft!==undefined){
      var draftValue=el.type==="number"?Number(el.value):el.value;
      adm.freeDraft[data.freeDraft]=draftValue;
      if(data.freeDraft==="title"&&catalogTitle(adm.freeDraft.titleId)&&adm.freeDraft.title!==catalogTitle(adm.freeDraft.titleId).title){adm.freeDraft.titleId="";adm.freeDraft.mainQuestionId="";}
      if(data.freeDraft==="mainQuestion"&&adm.freeDraft.mainQuestionId)adm.freeDraft.mainQuestionId="";
      return;
    }
    if(data.freeDraftSub!==undefined){adm.freeDraft.subQuestions[Number(data.freeDraftSub)]=el.value;return;}
    if(data.freeEdit!==undefined){adm.freeEdit[data.freeEdit]=el.type==="number"?Number(el.value):el.value;return;}
    if(data.freeEditSub!==undefined){adm.freeEdit.subQuestions[Number(data.freeEditSub)]=el.value;return;}
    if(data.freeEditHeading!==undefined){adm.freeEdit.sections[Number(data.freeEditHeading)].heading=el.value;return;}
    if(data.freeEditBody!==undefined){adm.freeEdit.sections[Number(data.freeEditBody)].body=el.value;return;}
    if(data.catalogDraft!==undefined){adm.titleDraft[data.catalogDraft]=el.value;return;}
    if (!b) return;
    var parts = b.split(":"), kind = parts[0], v = el.type === "number" ? Number(el.value) : el.value;
    if (kind === "w") { setPath(W, parts[1], v); saveDraft(); }
    else if (kind === "s") { setPath(store.settings, parts[1], v); persist(); }
    else if (kind === "r") {
      var r = byId(parts[1]); if (!r) return;
      if (parts[2] === "refs") r.content.references = v.split("\n").map(function (x) { return x.trim(); }).filter(Boolean); else setPath(r, parts[2], v);
      if (r.status === "completed") scheduleDocx(r);
      if (el.dataset.sc != null) { var i = Number(el.dataset.sc), sc = document.getElementById("sc" + i); if (sc) sc.textContent = countWords(v) + "/" + r.content.sections[i].targetWords; }
      var wc = document.getElementById("wc"); if (wc) wc.textContent = wordsOf(r.content) + " كلمة";
      persist();
    }
  });
  document.addEventListener("change", function (ev) {
    var el = ev.target;
    if(el.id==="adm-catalog-track"){
      adm.titleDraft.trackId=el.value;
      var catalogSubjects=subjectKeysForTrack(el.value);if(!catalogSubjects.some(function(item){return item.key===adm.titleDraft.subjectKey;}))adm.titleDraft.subjectKey=(catalogSubjects[0]||{}).key||"";
      render();return;
    }
    if(el.id==="adm-catalog-subject"){adm.titleDraft.subjectKey=el.value;render();return;}
    if(el.id==="adm-catalog-search"){adm.catalogSearch=el.value;render();return;}
    if(el.id==="adm-related-title"){adm.selectedTitleId=el.value;render();return;}
    if(el.id==="adm-free-track"){
      adm.freeDraft.trackId=el.value;var freeSubjects=subjectKeysForTrack(el.value);
      if(!freeSubjects.some(function(item){return item.key===adm.freeDraft.subjectKey;}))adm.freeDraft.subjectKey=(freeSubjects[0]||{}).key||"";
      adm.freeDraft.titleId="";adm.freeDraft.mainQuestionId="";adm.freeDraft.title="";adm.freeDraft.mainQuestion="";render();return;
    }
    if(el.id==="adm-free-subject"){adm.freeDraft.subjectKey=el.value;adm.freeDraft.titleId="";adm.freeDraft.mainQuestionId="";adm.freeDraft.title="";adm.freeDraft.mainQuestion="";render();return;}
    if(el.id==="adm-free-title-select"){
      var chosenTitle=catalogTitle(el.value);adm.freeDraft.titleId=chosenTitle?chosenTitle.id:"";adm.freeDraft.mainQuestionId="";
      adm.freeDraft.title=chosenTitle?chosenTitle.title:"";adm.freeDraft.mainQuestion="";render();return;
    }
    if(el.id==="adm-free-main-select"){
      var chosenQuestion=relatedQuestions(catalogTitle(adm.freeDraft.titleId)).find(function(item){return item.id===el.value;});
      adm.freeDraft.mainQuestionId=chosenQuestion?chosenQuestion.id:"";adm.freeDraft.mainQuestion=chosenQuestion?chosenQuestion.text:"";
      if(chosenQuestion&&chosenQuestion.subs.length)adm.freeDraft.subQuestions=chosenQuestion.subs.map(function(item){return item.text;});
      render();return;
    }
    if(el.id==="pay-image"){
      var pf=el.files&&el.files[0];if(!pf)return;
      if(pf.size<10*1024||pf.size>8*1024*1024){pay.msg="حجم الصورة غير صالح.";pay.image="";render();return;}
      if(!/^image\/(jpeg|png|webp)$/.test(pf.type)){pay.msg="نوع الصورة غير مدعوم.";pay.image="";render();return;}
      var pr=new FileReader();pr.onload=function(){pay.image=String(pr.result||"");pay.msg="تم تجهيز صورة الإثبات.";render();};pr.readAsDataURL(pf);
    }
    if (el.id === "restore") {
      var f = el.files[0]; if (!f) return;
      if (f.size > 5 * 1024 * 1024) { toast("حجم النسخة الاحتياطية أكبر من 5 ميجابايت."); el.value = ""; return; }
      var rd = new FileReader();
      rd.onload = function () {
        try {
          var imported = safeBackup(JSON.parse(rd.result));
          mergeBackup(imported); persistNow();
          toast("تم دمج " + imported.researches.length + " بحث و" + imported.docs.length + " دليل مع البيانات الحالية.", true);
          render();
        } catch (e) { toast((e && e.message) || "ملف غير صالح"); }
      };
      rd.onerror = function () { toast("تعذّرت قراءة ملف النسخة الاحتياطية."); };
      rd.readAsText(f);
    }
    if (el.id === "docfile") { var f2 = el.files[0]; if (!f2) return; var rd2 = new FileReader(); rd2.onload = function () { $("#doctext").value = rd2.result; if (!$("#doctitle").value) $("#doctitle").value = f2.name; }; rd2.readAsText(f2); }
    if (el.dataset && el.dataset.pick) { var pp = el.dataset.pick.split("|"), sid = pp[0], i = Number(pp[1]); if (W.picks[sid]) { W.picks[sid].subIds[i] = el.value; saveDraft(); render(); } }
    if(el.dataset&&el.dataset.catalogTitle!==undefined){
      var catalogSid=el.dataset.catalogTitle,selected=el.value;
      W.picks[catalogSid]={titleId:selected,mainId:"",subIds:Array.from({length:W.studentCount},function(){return "";})};
      saveDraft();render();return;
    }
    if (el.id === "adm-qkey") { adm.qKey = el.value; adm.msg = ""; loadQuestions().then(render); return; }
    if (el.dataset && el.dataset.adm) {
      var a = el.dataset.adm.split("|"), list = JSON.parse(JSON.stringify(srv.questions[adm.qKey] || [])), val = el.value.trim();
      if (!val) { toast("لا يمكن ترك السؤال فارغًا"); render(); return; }
      if (a[0] === "m") list[Number(a[1])].text = val; else list[Number(a[1])].subs[Number(a[2])].text = val;
      saveQList(list);
    }
  });
  document.addEventListener("click", async function (ev) {
    var el = ev.target.closest("[data-act]"); if (!el) return;
    var act = el.dataset.act, v = el.dataset.v, id = el.dataset.id, r = id && byId(id), rerender = true;
    var qlist = function () { return JSON.parse(JSON.stringify(srv.questions[adm.qKey] || [])); };
    if(act==="toggle-password"){
      var field=el.closest(".password-field"),input=field&&field.querySelector("input");
      if(input){
        var visible=input.type==="password";input.type=visible?"text":"password";
        el.setAttribute("aria-label",visible?"إخفاء كلمة المرور":"إظهار كلمة المرور");
        el.setAttribute("aria-pressed",String(visible));el.innerHTML=passwordEyeIcon(visible);
      }
      return;
    }
    if(act==="admin-gate-open"){
      adm.loginOpen=true;adm.gateMsg="";render();
      var adminGatePassword=$("#admin-gate-password");if(adminGatePassword)adminGatePassword.focus();
      return;
    }
    if(act==="admin-gate-close"){
      adm.loginOpen=false;adm.gateMsg="";adm.gateBusy=false;render();return;
    }
    if(act==="admin-gate-login"){
      if(adm.gateBusy)return;
      adm.gateBusy=true;el.disabled=true;el.textContent="جارٍ التحقق…";
      var adminGateLogin=await jfetch("POST","/api/admin/login",{password:$("#admin-gate-password").value});
      adm.gateBusy=false;
      if(adminGateLogin.ok){
        adm.loginOpen=false;adm.gateMsg="";adm.msg="";adm.me=null;
        location.hash="#/admin";
        return;
      }
      adm.gateMsg=adminGateLogin.status===401?"كلمة المرور غير صحيحة":adminGateLogin.data.error||"تعذّر تسجيل دخول المسؤول.";
      render();return;
    }
    if (act === "mode") { W.mode = v; W.subjectId = ""; W.secondLanguageId = ""; W.picks = {}; }
    else if(act==="telegram-verify"){
      if(pay.telegram.loading)return;
      pay.telegram.loading=true;pay.telegram.error="";render();
      var telegramConfig=await jfetch("GET","/api/telegram/config");
      pay.telegram.loading=false;
      if(!telegramConfig.ok||!telegramConfig.data.configured||!telegramConfig.data.botUsername){
        console.warn("[telegram-auth] server setup rejected before widget load (HTTP "+telegramConfig.status+")");
        pay.telegram.error=telegramConfig.data.error||"تعذّر تجهيز تسجيل الدخول الآمن عبر Telegram.";
        pay.telegram.showLogin=false;
      }else{
        pay.telegram.configured=true;pay.telegram.botUsername=telegramConfig.data.botUsername;pay.telegram.showLogin=true;
      }
    }
    else if (act === "count") { W.studentCount = Number(v); W.students = emptyStudents(W.studentCount, W.students); resizePicks(); }
    else if (act === "track") { W.trackId = v; W.subjectId = ""; W.secondLanguageId = ""; W.picks = {}; }
    else if (act === "subject") { W.subjectId = v; W.secondLanguageId = ""; W.picks = {}; }
    else if (act === "lang") { W.secondLanguageId = v; W.picks = {}; }
    else if (act === "tab") W.tab = Number(v);
    else if (act === "main") { var sid0 = el.dataset.sid, a0 = []; for (var q0 = 0; q0 < W.studentCount; q0++) a0.push(""); if (!W.picks[sid0] || W.picks[sid0].mainId !== v) W.picks[sid0] = { titleId: pickedTitle(sid0) ? pickedTitle(sid0).id : "", mainId: v, subIds: a0 }; }
    else if (act === "next") { wErrors = validateStep(W.step); if (!wErrors.length) { W.step++; W.tab = 0; anim = "fwd"; if (W.step === 6) Promise.all([loadStatus(), loadPayment()]).then(function () { if (route === "create") render(); }); } }
    else if (act === "prev") { wErrors = []; W.step = Math.max(0, W.step - 1); W.tab = 0; anim = "back"; }
    else if (act === "print") { var s0 = el.dataset.sid; printSheet(sheetFromWizard(s0)); rerender = false; }
    else if (act === "start") { startFromWizard(); rerender = false; }
    else if (act === "retry" && r) { runOne(id); rerender = false; }
    else if (act === "full" && r) { if (!confirm("سيُعاد توليد البحث بالكامل وتُفقد تعديلاتك. متابعة؟")) return; delete preparedDocs[id]; r.content = {}; r.stage = "analysis"; r.status = "ready"; runOne(id); rerender = false; }
    else if (act === "sec" && r) { var sc = r.content.sections.find(function (x) { return x.id === v; }); if (sc) { delete preparedDocs[id]; sc.body = ""; r.stage = "writing"; r.status = "ready"; runOne(id); } rerender = false; }
    else if (act === "docx" && r) { exportDocx(r); rerender = false; }
    else if (act === "pdf" && r) { exportPdf(r); rerender = false; }
    else if (act === "sheet" && r) { printSheet(sheetFromResearch(r)); rerender = false; }
    else if (act === "zip") { exportZip(id); rerender = false; }
    else if (act === "fav" && r) { r.favorite = !r.favorite; persist(); }
    else if (act === "dup" && r) { var c2 = JSON.parse(JSON.stringify(r)); c2.id = uid(); c2.packageId = null; c2.createdAt = Date.now(); if (BUSY.indexOf(c2.status) !== -1) c2.status = "failed"; store.researches.push(c2); persist(); toast("تم النسخ", true); }
    else if (act === "del" && r) { if (!confirm("هل تريد حذف هذا البحث نهائيًا؟")) return; store.researches = store.researches.filter(function (x) { return x.id !== id; }); persist(); if (route === "r") { anim = "route"; location.hash = "#/mine"; return; } }
    else if (act === "adddoc") { var txt = $("#doctext").value.trim(); if (txt.length < 200) return toast("النص قصير جدًا"); store.docs.push({ id: uid(), title: $("#doctitle").value.trim() || "دليل", chunks: AI.chunkText(txt) }); persistNow(); toast("تمت الإضافة", true); }
    else if (act === "deldoc") { store.docs = store.docs.filter(function (d) { return d.id !== id; }); persist(); }
    else if (act === "backup") { download(new Blob([JSON.stringify({ researches: store.researches, docs: store.docs }, null, 1)], { type: "application/json" }), "abhathi-backup.json"); rerender = false; }
    else if (act === "wipe") { if (!confirm("سيُمسح كل شيء من هذا المتصفح. متابعة؟")) return; localStorage.removeItem(KEY); location.reload(); return; }
    else if (act === "quote") {
      W.coupon = $("#coupon-code").value.trim();
      var qr = await jfetch("POST","/api/pricing/quote",{mode:W.mode,coupon:W.coupon});
      var qel=$("#price-quote");
      if(qel) qel.innerHTML=qr.ok ? "السعر قبل الخصم: <b>"+qr.data.gross+" جنيهًا</b> — الخصم: <b>"+qr.data.discount+" جنيهًا</b> — السعر بعد الخصم: <b>"+qr.data.final+" جنيهًا</b>" : '<span class="bad">'+esc(qr.data.error||"تعذر التحقق من الكود")+"</span>";
      rerender=false;
    }
    else if(act==="auth-register"){
      var rr=await jfetch("POST","/api/auth/register",{
        name:$("#auth-name").value,email:$("#auth-email").value,phone:$("#auth-phone").value,parentPhone:$("#auth-parent-phone").value,
        governorate:$("#auth-governorate").value,password:$("#auth-password").value,confirmPassword:$("#auth-confirm").value
      });
      if(rr.ok){
        setCurrentUser(rr.data.user);pay.msg="";pay.authLoaded=true;await loadPayment();location.hash="#/";
        render();
      }else{
        pay.msg=rr.data.error||"تعذّر إنشاء الحساب.";
        var registerMessage=$("#auth-message");if(registerMessage)registerMessage.innerHTML='<div class="bad">'+esc(pay.msg)+'</div>';
      }
      rerender=false;
    }
    else if(act==="auth-login"){
      var lr=await jfetch("POST","/api/auth/login",{identifier:$("#auth-identifier").value,password:$("#auth-password").value});
      if(lr.ok){
        setCurrentUser(lr.data.user);pay.msg="";pay.authLoaded=true;await loadPayment();location.hash="#/";
        render();
      }else{
        pay.msg=lr.data.error||"تعذّر تسجيل الدخول.";
        var loginMessage=$("#auth-message");if(loginMessage)loginMessage.innerHTML='<div class="bad">'+esc(pay.msg)+'</div>';
      }
      rerender=false;
    }
    else if(act==="change-password"){
      var changed=await jfetch("POST","/api/auth/password/change",{
        currentPassword:$("#current-password").value,newPassword:$("#new-password").value,confirmPassword:$("#confirm-password").value
      });
      pay.msg=changed.ok?"تم تغيير كلمة المرور بنجاح.":changed.data.error||"تعذّر تغيير كلمة المرور.";
      rerender=true;
    }
    else if(act==="auth-logout"){
      await jfetch("POST","/api/auth/logout");setCurrentUser(null);pay.authLoaded=true;pay.requests=[];pay.activation=null;pay.activationCode="";pay.msg="تم تسجيل الخروج.";location.hash="#/welcome";render();rerender=false;
    }
    else if(act==="pay-kind"){pay.kind=v;pay.image=pay.image||"";rerender=false;}
    else if(act==="copy-wallet"){
      try{await navigator.clipboard.writeText(v);pay.msg="تم نسخ رقم المحفظة."; }catch{pay.msg="تعذّر النسخ تلقائيًا؛ انسخ الرقم يدويًا."; }
      rerender=false;
    }
    else if(act==="pay-submit"){
      if(!pay.image){pay.msg="اختر صورة إثبات التحويل أولًا.";rerender=false;}
      else{
        var ps=await jfetch("POST","/api/payment/requests",{requestId:uid(),name:$("#pay-name").value,phone:$("#pay-phone").value,operationNumber:$("#pay-operation").value,wallet:$("#pay-wallet").value,kind:pay.kind,image:pay.image});
        if(ps.ok){pay.msg="تم إرسال الطلب للمراجعة. لن يتم تفعيل البحث قبل قبول الطلب.";pay.image="";await loadPayment();}else pay.msg=ps.data.error||"تعذّر إرسال الطلب.";
        rerender=false;
      }
    }
    else if(act==="activate-code"){
      var ar=await jfetch("POST","/api/payment/codes/activate",{code:$("#activate-code").value});
      if(ar.ok){pay.activationCode=$("#activate-code").value;pay.activation={kind:ar.data.kind,remaining:ar.data.remaining,status:"active"};pay.msg="تم تفعيل الكود بنجاح."; }else {pay.activationCode="";pay.activation=null;pay.msg=ar.data.error||"تعذّر تفعيل الكود."; }
      rerender=false;
    }
    /* ----- المسؤول ----- */
    else if (act === "adm-login") { var lr = await jfetch("POST", "/api/admin/login", { password: $("#adm-pw").value }); adm.msg = lr.ok ? "" : lr.data.error; if (lr.ok) { await loadAdmin(); return; } adm.me = false; }
    else if (act === "adm-logout") { await jfetch("POST", "/api/admin/logout"); adm = { me: false, ai: null, qKey: adm.qKey, msg: "", testing: false, impOpen: false }; }
    else if(act==="adm-catalog-save"){
      var titleDraft=adm.titleDraft||blankTitleDraft(),titlePayload={trackId:$("#adm-catalog-track").value,subjectKey:$("#adm-catalog-subject").value,title:$("#adm-catalog-title").value.trim()};
      var titleResponse=titleDraft.id?await jfetch("PUT","/api/admin/research-titles/"+encodeURIComponent(titleDraft.id),titlePayload):await jfetch("POST","/api/admin/research-titles",titlePayload);
      if(!titleResponse.ok){toast(titleResponse.data.error||"تعذّر حفظ العنوان.");return;}
      adm.selectedTitleId=titleResponse.data.title.id;adm.titleDraft=blankTitleDraft();adm.catalogSearch="";
      await loadAdmin();return;
    }
    else if(act==="adm-catalog-cancel"){adm.titleDraft=blankTitleDraft();render();return;}
    else if(act==="adm-select-title"){adm.selectedTitleId=v;render();return;}
    else if(act==="adm-catalog-edit"){
      var editTitle=catalogTitle(v);if(editTitle)adm.titleDraft={id:editTitle.id,trackId:editTitle.trackId,subjectKey:editTitle.subjectKey,title:editTitle.title};
      render();return;
    }
    else if(act==="adm-catalog-delete"){
      if(!confirm("سيُحذف هذا العنوان وروابطه، وقد تُحذف الأسئلة التي لا ترتبط بعنوان آخر. متابعة؟"))return;
      var deleteTitle=await jfetch("DELETE","/api/admin/research-titles/"+encodeURIComponent(v),{confirmDeletion:true});
      if(!deleteTitle.ok){toast(deleteTitle.data.error||"تعذّر حذف العنوان.");return;}
      if(adm.selectedTitleId===v)adm.selectedTitleId="";
      if(adm.titleDraft&&adm.titleDraft.id===v)adm.titleDraft=blankTitleDraft();
      await loadAdmin();return;
    }
    else if(act==="adm-linked-add-main"){
      var newMain=$("#adm-linked-newmain").value.trim(),selectedCatalogTitle=catalogTitle(adm.selectedTitleId);
      if(!selectedCatalogTitle||newMain.length<5)return toast("أدخل سؤالًا رئيسيًا صالحًا.");
      var addMain=await jfetch("POST","/api/admin/research-titles/"+encodeURIComponent(selectedCatalogTitle.id)+"/questions",{text:newMain});
      if(!addMain.ok){toast(addMain.data.error||"تعذّرت إضافة السؤال.");return;}
      await loadAdmin();return;
    }
    else if(act==="adm-linked-save"){await saveLinkedQuestion(v);return;}
    else if(act==="adm-linked-add-sub"){
      var addSubInput=document.getElementById("adm-linked-newsub-"+v),addSubText=addSubInput&&addSubInput.value.trim();
      if(!addSubText||addSubText.length<3)return toast("أدخل سؤالًا فرعيًا صالحًا.");
      var currentLinked=relatedQuestions(catalogTitle(adm.selectedTitleId)).find(function(item){return String(item.id)===String(v);});
      if(!currentLinked)return;
      var linkedSubs=Array.prototype.slice.call(document.querySelectorAll("[data-linked-sub]")).filter(function(input){return input.dataset.linkedSub.split("|")[0]===String(v);}).map(function(input){var parts=input.dataset.linkedSub.split("|");return {id:parts[1],text:input.value.trim()};});
      linkedSubs.push({id:uid(),text:addSubText});await saveLinkedQuestion(v,linkedSubs);return;
    }
    else if(act==="adm-linked-delete-sub"){
      var deleteSubParts=v.split("|"),linkedToEdit=relatedQuestions(catalogTitle(adm.selectedTitleId)).find(function(item){return String(item.id)===deleteSubParts[0];});
      if(!linkedToEdit)return;
      var remainingSubs=Array.prototype.slice.call(document.querySelectorAll("[data-linked-sub]")).filter(function(input){var parts=input.dataset.linkedSub.split("|");return parts[0]===deleteSubParts[0]&&parts[1]!==deleteSubParts[1];}).map(function(input){var parts=input.dataset.linkedSub.split("|");return {id:parts[1],text:input.value.trim()};});
      await saveLinkedQuestion(deleteSubParts[0],remainingSubs);return;
    }
    else if(act==="adm-linked-delete-main"){
      var linkedTitle=catalogTitle(adm.selectedTitleId);if(!linkedTitle)return;
      if(!confirm("سيُزال السؤال وأسئلته الفرعية من هذا العنوان فقط. متابعة؟"))return;
      var unlink=await jfetch("DELETE","/api/admin/research-titles/"+encodeURIComponent(linkedTitle.id)+"/questions/"+encodeURIComponent(v));
      if(!unlink.ok){toast(unlink.data.error||"تعذّر إزالة السؤال.");return;}
      await loadAdmin();return;
    }
    else if(act==="adm-free-add-sub"){adm.freeDraft.subQuestions.push("");render();return;}
    else if(act==="adm-free-del-sub"){adm.freeDraft.subQuestions.splice(Number(v),1);render();return;}
    else if(act==="adm-free-create"){
      var freeInput={trackId:adm.freeDraft.trackId,subjectKey:adm.freeDraft.subjectKey,titleId:adm.freeDraft.titleId,mainQuestionId:adm.freeDraft.mainQuestionId,title:adm.freeDraft.title,mainQuestion:adm.freeDraft.mainQuestion,subQuestions:adm.freeDraft.subQuestions.map(function(item){return item.trim();}).filter(Boolean),targetWords:Number(adm.freeDraft.targetWords)};
      var freeCreate=await jfetch("POST","/api/admin/free-research/generate",freeInput);
      if(!freeCreate.ok){toast(freeCreate.data.error||"تعذّر إنشاء البحث المجاني.");return;}
      adm.selectedFreeId=freeCreate.data.research.id;adm.freeDraft=blankFreeDraft();await loadAdmin();toast("تم إنشاء البحث المجاني وحفظه.",true);return;
    }
    else if(act==="adm-free-edit"){
      var recordToEdit=adm.freeResearches.find(function(item){return item.id===v;});if(!recordToEdit)return;
      adm.selectedFreeId=v;adm.freeEdit={id:v,title:recordToEdit.content.title,mainQuestion:recordToEdit.content.mainQuestion||recordToEdit.input.mainQuestion,targetWords:recordToEdit.input.targetWords,subQuestions:(recordToEdit.input.subQuestions||[]).slice(),sections:(recordToEdit.content.sections||[]).map(function(item){return {heading:item.heading,body:item.body};})};
      render();return;
    }
    else if(act==="adm-free-save-edit"){
      if(!adm.freeEdit)return;
      var editFree=await jfetch("PUT","/api/admin/free-research/"+encodeURIComponent(adm.freeEdit.id),{title:adm.freeEdit.title,mainQuestion:adm.freeEdit.mainQuestion,targetWords:Number(adm.freeEdit.targetWords),subQuestions:adm.freeEdit.subQuestions.map(function(item){return item.trim();}).filter(Boolean),sections:adm.freeEdit.sections});
      if(!editFree.ok){toast(editFree.data.error||"تعذّر حفظ التعديل.");return;}
      adm.freeEdit=null;await loadAdmin();toast("تم حفظ البحث المعدّل.",true);return;
    }
    else if(act==="adm-free-cancel-edit"){adm.freeEdit=null;render();return;}
    else if(act==="adm-free-edit-add-sub"){adm.freeEdit.subQuestions.push("");render();return;}
    else if(act==="adm-free-edit-del-sub"){adm.freeEdit.subQuestions.splice(Number(v),1);render();return;}
    else if(act==="adm-free-docx"){
      var freeDoc=adm.freeResearches.find(function(item){return item.id===v;});if(freeDoc)freeResearchDocx(freeDoc);rerender=false;
    }
    else if(act==="adm-free-regenerate"){
      if(!confirm("سيُعاد إنشاء محتوى البحث باستخدام إعدادات الذكاء الاصطناعي الحالية. متابعة؟"))return;
      var regenerate=await jfetch("POST","/api/admin/free-research/"+encodeURIComponent(v)+"/regenerate");
      if(!regenerate.ok){toast(regenerate.data.error||"تعذّرت إعادة التوليد.");return;}
      await loadAdmin();toast("تمت إعادة توليد البحث.",true);return;
    }
    else if(act==="adm-free-delete"){
      if(!confirm("هل تريد حذف هذا البحث المجاني نهائيًا؟"))return;
      var deleteFree=await jfetch("DELETE","/api/admin/free-research/"+encodeURIComponent(v));
      if(!deleteFree.ok){toast(deleteFree.data.error||"تعذّر حذف البحث.");return;}
      await loadAdmin();return;
    }
    else if(act==="adm-save-payment-settings"){
      var psr=await jfetch("PUT","/api/admin/payment/settings",{singlePrice:Number($("#adm-pay-single").value),packagePrice:Number($("#adm-pay-package").value),orangeName:$("#adm-orange-name").value,orangeNumber:$("#adm-orange-number").value,orangeInstructions:$("#adm-orange-instructions").value,vodafoneName:$("#adm-vodafone-name").value,vodafoneNumber:$("#adm-vodafone-number").value,vodafoneInstructions:$("#adm-vodafone-instructions").value,supportWhatsapp:$("#adm-support-whatsapp").value,instructions:$("#adm-pay-instructions").value});
      adm.msg=psr.ok?"تم حفظ إعدادات الدفع.":psr.data.error||"تعذّر حفظ إعدادات الدفع.";await loadAdmin();return;
    }
    else if(act==="adm-payment-accept"){
      if(!confirm("هل أكدت وصول المبلغ فعليًا إلى المحفظة؟"))return;
      var arq=await jfetch("POST","/api/admin/payment/requests/"+encodeURIComponent(v)+"/accept");
      adm.msg=arq.ok?(arq.data.already?"الطلب مقبول بالفعل.":"تم قبول الدفع وإصدار الكود: "+(arq.data.code||"")):arq.data.error||"تعذّر قبول الطلب.";
      await loadAdmin();return;
    }
    else if(act==="adm-payment-reject"){
      var reason=prompt("اكتب سبب رفض طلب الدفع:");
      if(reason===null)return;
      var rrq=await jfetch("POST","/api/admin/payment/requests/"+encodeURIComponent(v)+"/reject",{reason:reason});
      adm.msg=rrq.ok?"تم رفض الطلب وإرسال السبب للطالب.":rrq.data.error||"تعذّر رفض الطلب.";await loadAdmin();return;
    }
    else if(act==="adm-reconcile-charge"||act==="adm-reconcile-release"){
      var decision=act==="adm-reconcile-charge"?"charge":"release";
      var confirmation=decision==="charge"?"هل تحققت من سجلات المزوّد ومن اكتمال البحث فعليًا؟ سيُخصم رصيد واحد.":"هل تحققت من عدم اكتمال البحث؟ سيُحرر الحجز ويستطيع الطالب المحاولة مجددًا.";
      if(!confirm(confirmation))return;
      var reviewReason=prompt("اكتب سبب المراجعة وما الذي تحققت منه:");
      if(reviewReason===null)return;
      var reconciliation=await jfetch("POST","/api/admin/research/permits/"+encodeURIComponent(v)+"/reconcile",{decision:decision,reason:reviewReason});
      adm.msg=reconciliation.ok?(decision==="charge"?"تم تأكيد البحث وخصم الوحدة.":"تم إلغاء الحجز وإتاحة الوحدة."):reconciliation.data.error||"تعذّرت مراجعة الطلب.";
      await loadAdmin();return;
    }
    else if (act === "adm-saveai") { var sr = await jfetch("PUT", "/api/admin/ai", { provider: $("#adm-provider").value, model: $("#adm-model").value, maxTokens: Number($("#adm-max").value) }); adm.msg = sr.ok ? "تم حفظ إعدادات النموذج." : sr.data.error; await loadAdmin(); return; }
    else if(act==="adm-save-prices"){var pr=await jfetch("PUT","/api/admin/prices",{single:Number($("#adm-price-single").value),package:Number($("#adm-price-package").value)});adm.msg=pr.ok?"تم حفظ الأسعار الجديدة.":pr.data.error;await loadAdmin();return;}
    else if(act==="adm-add-coupon"){var ar=await jfetch("POST","/api/admin/coupons",{code:$("#adm-coupon-code").value,kind:$("#adm-coupon-kind").value,amount:Number($("#adm-coupon-amount").value),usageLimit:Number($("#adm-coupon-limit").value),active:true});adm.msg=ar.ok?"تم إضافة كود الخصم.":ar.data.error;await loadAdmin();return;}
    else if(act==="adm-toggle-coupon"){var cp=adm.coupons.find(function(c){return c.id===v;});if(cp){var ur=await jfetch("PUT","/api/admin/coupons/"+encodeURIComponent(v),{kind:cp.kind,amount:cp.amount,usageLimit:cp.usageLimit,start:cp.start||"",end:cp.end||"",active:!cp.active});adm.msg=ur.ok?(cp.active?"تم إيقاف الكود.":"تم تفعيل الكود."):ur.data.error;await loadAdmin();return;}}
    else if (act === "adm-savekey") {
      var kv = $("#adm-key").value.trim(); if (!kv) { toast("أدخل المفتاح أولًا"); return; }
      var kr = await jfetch("PUT", "/api/admin/ai", { apiKey: kv }); $("#adm-key").value = "";
      if (!kr.ok) adm.msg = kr.data.error; else { adm.msg = "تم حفظ المفتاح على الخادم. جارٍ اختبار الاتصال…"; adm.testing = true; await loadAdmin(); var tr0 = await jfetch("POST", "/api/admin/ai/test"); adm.testing = false; adm.msg = tr0.data.ok ? "تم حفظ المفتاح والاتصال يعمل." : "تم حفظ المفتاح لكن الاتصال فشل: " + (tr0.data.message || ""); }
      await loadAdmin(); loadStatus(); return;
    }
    else if (act === "adm-test") { adm.testing = true; render(); var tr = await jfetch("POST", "/api/admin/ai/test"); adm.testing = false; adm.msg = tr.ok ? (tr.data.ok ? "الاتصال يعمل." : "فشل الاتصال: " + tr.data.message) : tr.data.error; await loadAdmin(); loadStatus(); return; }
    else if (act === "adm-delkey") { if (!confirm("سيُحذف المفتاح من الخادم وتتوقف كل عمليات التوليد حتى تضيف مفتاحًا جديدًا. متابعة؟")) return; await jfetch("DELETE", "/api/admin/ai/key"); adm.msg = "تم حذف المفتاح."; await loadAdmin(); loadStatus(); return; }
    else if (act === "adm-addm") { var nm = $("#adm-newmain").value.trim(); if (!nm) return toast("اكتب السؤال أولًا"); var l1 = qlist(); l1.push({ text: nm, subs: [] }); saveQList(l1); return; }
    else if (act === "adm-delm") { if (!confirm("حذف السؤال الرئيسي وكل أسئلته الفرعية؟")) return; var l2 = qlist(); l2.splice(Number(v), 1); saveQList(l2); return; }
    else if (act === "adm-adds") { var inp = $("#adm-newsub-" + v), tv = inp.value.trim(); if (!tv) return toast("اكتب السؤال الفرعي أولًا"); var l3 = qlist(); l3[Number(v)].subs.push({ text: tv }); saveQList(l3); return; }
    else if (act === "adm-dels") { var pp = v.split("|"), l4 = qlist(); l4[Number(pp[0])].subs.splice(Number(pp[1]), 1); saveQList(l4); return; }
    else if (act === "adm-import") {
      adm.impOpen = true; var pi = parseImport($("#adm-import").value);
      if (pi.bad.length) { adm.msg = "أسطر غير مفهومة رقم: " + pi.bad.join("، ") + " — ابدأ السؤال الرئيسي بـ # والفرعي بـ -"; render(); return; }
      if (!pi.list.length) return toast("لا يوجد ما يُستورد");
      if (v === "replace" && !confirm("سيُستبدل كل ما في هذه المادة. متابعة؟")) return;
      saveQList(v === "replace" ? pi.list : qlist().concat(pi.list)); return;
    }
    else rerender = false;
    if (["mode", "count", "track", "subject", "lang", "next", "prev", "tab", "main"].indexOf(act) !== -1) saveDraft();
    if (rerender) render();
  });
  window.addEventListener("hashchange", function () {
    wErrors = []; anim = "route"; window.scrollTo(0, 0);
    var h = location.hash.replace(/^#\/?/, "").split("/")[0];
    if (h === "create") { startLocked = false; pay.authLoaded=false; loadStatus().then(function () { if (route === "create") render(); }); loadSettings(); loadPrices(); loadPayment().then(function () { if (route === "create"&&pay.telegram.verified)loadQuestions().then(render);render(); }); }
    if (h === "payment") { pay.authLoaded=false; loadPayment().then(function () { if (route === "payment") render(); }); }
    if (h === "admin") loadAdmin();
    else refreshAdminAccess();
    if (h === "settings") loadStatus().then(function () { if (route === "settings") render(); });
    if (["admin","create","payment","login","register","welcome"].indexOf(h)===-1) {
      pay.authLoaded=false;
      loadSession().then(function(){if(route===(h||"home"))render();});
    }
    render();
  });
  window.addEventListener("beforeunload", persistNow);
  window.__abhathi = { store: store, srv: srv, runResearch: runResearch, startFromWizard: startFromWizard, getW: function () { return W; }, buildPrintHtml: buildPrintHtml, validateAll: validateAll, sheetHtml: sheetHtml };
  // بدء التشغيل
  render(); loadStatus(); loadSettings(); loadPrices();
  var h0 = location.hash.replace(/^#\/?/, "").split("/")[0];
  if(h0==="admin")loadAdmin();
  else refreshAdminAccess();
  if(h0==="create"){loadStatus();loadSettings();loadPrices();}
  loadPayment().then(function(){if(route==="create"&&pay.telegram.verified)loadQuestions();render();});
})();
