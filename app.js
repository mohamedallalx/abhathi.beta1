(function () {
  "use strict";
  var C = window.CATALOG, AI = window.AI;
  var ORD = ["الأول", "الثاني", "الثالث", "الرابع", "الخامس", "السادس"];
  var STATUS = { ready: "جاهز", analyzing: "قيد التحليل", writing: "قيد الكتابة", reviewing: "قيد المراجعة", completed: "مكتمل", failed: "فشل ويحتاج إلى إعادة المحاولة" };
  var BUSY = ["analyzing", "writing", "reviewing"];
  var WEIGHTS = { introduction: 0.08, subject: 0.2, students: 0.4, analysis: 0.12, results: 0.08, recommendations: 0.05, conclusion: 0.07 };
  var STEPS = ["النوع والعدد", "المسار والمادة", "السؤال الرئيسي", "الأسئلة الفرعية", "الطلاب", "المشرف والمدرسة", "ورقة البيانات"];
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
  var KEY = "abhathi:v1";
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
  var persistTimer;
  function persistNow() { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch (e) { toast("تعذّر الحفظ: مساحة المتصفح ممتلئة. صدّر نسخة احتياطية من الإعدادات."); } }
  function persist() { clearTimeout(persistTimer); persistTimer = setTimeout(persistNow, 400); }
  var byId = function (id) { return store.researches.find(function (r) { return r.id === id; }); };
  store.researches.forEach(function (r) { if (BUSY.indexOf(r.status) !== -1 || r.status === "ready") { r.status = "failed"; r.error = "انقطعت العملية (أُغلقت الصفحة). اضغط «إعادة المحاولة» للاستئناف من آخر قسم محفوظ."; } });
  persistNow();

  function meta(r) {
    var s = C.SUBJECTS[r.subjectId], l = r.secondLanguageId && secondLang(r.secondLanguageId);
    var lang = r.content.language || (l ? l.language : s ? s.language : "ar");
    return { lang: lang, rtl: lang === "ar", title: r.content.title || "بحث", subjectName: subjectLabel(r.subjectId, r.secondLanguageId), t: lang === "ar" ? T_EXPORT.ar : T_EXPORT.en };
  }
  var safeName = function (r) { return (meta(r).title || "research").replace(/[\\/:*?"<>|]/g, " ").trim().slice(0, 80) || "research"; };
  var wordsOf = function (c) { return (c.sections || []).reduce(function (n, s) { return n + countWords(s.body); }, 0); };

  /* ---------- الخادم: الحالة والأسئلة ---------- */
  var srv = { aiReady: null, questions: {}, qLoaded: false, qError: false };
  async function jfetch(method, url, body) {
    try {
      var res = await fetch((window.ABHATHI_API_BASE || "") + url, { method: method, credentials: "include", headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
      var data = await res.json().catch(function () { return {}; });
      return { ok: res.ok, status: res.status, data: data };
    } catch (e) { return { ok: false, status: 0, data: { error: "تعذّر الاتصال بالخادم. شغّل الموقع عبر: node server.js" } }; }
  }
  async function loadStatus() { var r = await jfetch("GET", "/api/status"); srv.aiReady = r.ok ? !!r.data.aiReady : null; }
  async function loadQuestions() {
    var r = await jfetch("GET", "/api/questions");
    srv.qError = !r.ok; if (r.ok) { srv.questions = r.data.questions || {}; srv.qLoaded = true; }
  }
  var qKey = function (sid, slid) { return sid === C.SECOND_LANGUAGE_SUBJECT_ID ? sid + ":" + (slid || "") : sid; };
  var qList = function (sid, slid) { return srv.questions[qKey(sid, slid)] || []; };

  /* ---------- مسودة المعالج ---------- */
  function emptyStudents(n, prev) { var a = []; for (var i = 0; i < n; i++) a.push({ fullName: (prev && prev[i] && prev[i].fullName) || "" }); return a; }
  function initialDraft() { return { v: 2, mode: "single", studentCount: 4, trackId: "", subjectId: "", secondLanguageId: "", picks: {}, students: emptyStudents(4), supervisor: "", school: "", educationalAdministration: "", groupName: "", titles: {}, step: 0, tab: 0 }; }
  var W = store.draft || initialDraft();
  var wErrors = [];
  function saveDraft() { store.draft = W; persist(); }
  function wizardSubjects() {
    if (!W.subjectId) return [];
    if (W.mode === "package") { var tr = track(W.trackId); return tr ? tr.core.concat([W.subjectId]) : []; }
    return [W.subjectId];
  }
  function resizePicks() { Object.keys(W.picks).forEach(function (sid) { var p = W.picks[sid], a = []; for (var i = 0; i < W.studentCount; i++) a.push((p.subIds && p.subIds[i]) || ""); p.subIds = a; }); }
  function pickedMain(sid) { var p = W.picks[sid]; return p && p.mainId ? qList(sid, W.secondLanguageId).find(function (m) { return m.id === p.mainId; }) : null; }
  function pickedSub(sid, i) { var m = pickedMain(sid); var id = W.picks[sid] && W.picks[sid].subIds[i]; return m && id ? m.subs.find(function (s) { return s.id === id; }) : null; }

  function validateStep(s) {
    var e = [], n = W.studentCount, subs = wizardSubjects();
    if (s === 1) {
      if (!W.trackId) e.push("اختر المسار");
      if (!W.subjectId) e.push(W.mode === "package" ? "اختر مادة التخصص" : "اختر المادة");
      if (W.subjectId === C.SECOND_LANGUAGE_SUBJECT_ID && !W.secondLanguageId) e.push("اختر اللغة الأجنبية الثانية");
    }
    if (s === 2) subs.forEach(function (sid) {
      var name = subjectLabel(sid, W.secondLanguageId), list = qList(sid, W.secondLanguageId);
      if (!list.length) e.push("لا توجد أسئلة رئيسية متاحة لمادة «" + name + "» بعد. يضيفها المسؤول من لوحة التحكم.");
      else if (!pickedMain(sid)) e.push("اختر السؤال الرئيسي لمادة «" + name + "»");
    });
    if (s === 3) subs.forEach(function (sid) {
      var name = subjectLabel(sid, W.secondLanguageId), m = pickedMain(sid); if (!m) { e.push("اختر السؤال الرئيسي لمادة «" + name + "» أولًا"); return; }
      if (m.subs.length < n) { e.push("الأسئلة الفرعية المتاحة للسؤال المختار في «" + name + "» (" + m.subs.length + ") أقل من عدد الطلاب (" + n + "). يكملها المسؤول أو اختر سؤالًا رئيسيًا آخر."); return; }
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
      subject: subjectLabel(sid, W.secondLanguageId), title: (W.titles[sid] || "").trim(), main: (pickedMain(sid) || {}).text || "",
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
        '<div style="margin-top:20px"><label>عدد الطلاب</label>';
      for (var k = C.MIN_STUDENTS; k <= C.MAX_STUDENTS; k++) h += '<button class="num ' + (n === k ? "sel" : "") + '" data-act="count" data-v="' + k + '">' + k + "</button>";
      h += "</div>";
    } else if (W.step === 1) {
      h += '<div class="grid g2">' + C.TRACKS.map(function (t, i) { return '<button class="opt ' + (W.trackId === t.id ? "sel" : "") + '" style="--i:' + i + '" data-act="track" data-v="' + t.id + '"><b>' + esc(t.name) + "</b><small>" + esc(t.description) + "</small></button>"; }).join("") + "</div>";
      if (tr) {
        var ids = W.mode === "package" ? tr.specialty : tr.core.concat(tr.specialty);
        h += '<div style="margin-top:20px"><label>' + (W.mode === "package" ? "مادة التخصص (واحدة فقط)" : "المادة") + "</label>" + ids.map(function (id, i) { return '<button class="chip ' + (W.subjectId === id ? "sel" : "") + '" style="--i:' + i + '" data-act="subject" data-v="' + id + '">' + esc(C.SUBJECTS[id].name) + "</button>"; }).join("") +
          (W.mode === "package" ? '<div class="mut">المواد الأساسية (العربية، الإنجليزية، التاريخ المصري) تُضاف تلقائيًا إلى الباكدج.</div>' : "") + "</div>";
      }
      if (W.subjectId === C.SECOND_LANGUAGE_SUBJECT_ID) h += '<div style="margin-top:14px"><label>اللغة الأجنبية الثانية (إجباري)</label>' + C.SECOND_LANGUAGES.map(function (l) { return '<button class="chip ' + (W.secondLanguageId === l.id ? "sel" : "") + '" data-act="lang" data-v="' + l.id + '">' + l.name + (l.needsConfirm ? ' <small>(يحتاج تأكيدًا رسميًا)</small>' : "") + "</button>"; }).join("") + "</div>";
    } else if (W.step === 2) {
      h += tabsHtml(subs, function (s) { return !!pickedMain(s); });
      var list = qList(sid, W.secondLanguageId);
      if (!srv.qLoaded && !srv.qError) h += '<div class="skel" style="height:56px;margin-bottom:8px"></div><div class="skel" style="height:56px"></div>';
      else if (!list.length) h += '<div class="warn">لم تتوفر أسئلة رئيسية لمادة «' + esc(subjectLabel(sid, W.secondLanguageId)) + '» بعد. يضيفها المسؤول من لوحة التحكم، ولا يمكن إنشاء البحث قبل ذلك.</div>';
      else h += "<label>اختر سؤالًا رئيسيًا واحدًا لمادة «" + esc(subjectLabel(sid, W.secondLanguageId)) + "»</label>" + list.map(function (m, i) { var sel = W.picks[sid] && W.picks[sid].mainId === m.id; return '<button class="opt q ' + (sel ? "sel" : "") + '" style="--i:' + i + '" data-act="main" data-v="' + esc(m.id) + '" data-sid="' + sid + '"><span class="rad"></span><span><b>' + esc(m.text) + "</b><small>" + m.subs.length + " سؤال فرعي</small></span></button>"; }).join("");
    } else if (W.step === 3) {
      h += tabsHtml(subs, function (s) { var p = W.picks[s]; return p && p.subIds.length === n && p.subIds.every(Boolean); });
      var m = pickedMain(sid);
      if (!m) h += '<div class="warn">اختر السؤال الرئيسي لهذه المادة أولًا (الخطوة السابقة).</div>';
      else {
        h += '<div class="info"><b>السؤال الرئيسي:</b> ' + esc(m.text) + "</div>";
        if (m.subs.length < n) h += '<div class="warn">الأسئلة الفرعية المتاحة لهذا السؤال (' + m.subs.length + ") أقل من عدد الطلاب (" + n + "). يكملها المسؤول من لوحة التحكم، أو ارجع واختر سؤالًا رئيسيًا آخر.</div>";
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
      h += tabsHtml(subs, null) + '<div class="noprint" style="margin-bottom:14px"><label>عنوان المشروع (اختياري — يقترحه الذكاء الاصطناعي إن تُرك فارغًا)</label><input data-bind="w:titles.' + sid + '" value="' + esc(W.titles[sid] || "") + '"></div>' + sheetHtml(sheetFromWizard(sid));
      if (all.length) h += '<ul class="err noprint">' + all.map(function (e) { return "<li>" + esc(e) + "</li>"; }).join("") + "</ul>";
      if (srv.aiReady === false) h += '<div class="warn noprint">الذكاء الاصطناعي غير مُعدّ بعد. يجب على المسؤول إضافة مفتاح API من لوحة التحكم قبل بدء التوليد.</div>';
      else if (srv.aiReady === null) h += '<div class="warn noprint">تعذّر الاتصال بالخادم. شغّل الموقع عبر <code>node server.js</code>.</div>';
      h += '<div class="row noprint" style="margin-top:16px"><button class="btn ghost" data-act="print" data-sid="' + sid + '">طباعة / حفظ PDF</button><button class="btn" data-act="start" ' + (all.length || !srv.aiReady ? "disabled" : "") + ">ابدأ إنشاء البحث بالذكاء الاصطناعي" + (subs.length > 1 ? " (" + subs.length + " أبحاث)" : "") + "</button></div>";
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
      (busy || r.status === "ready" ? '<div class="progress active"><i style="width:' + Math.round(pr.done / pr.total * 100) + '%"></i></div><div class="mut">' + pr.done + " من " + pr.total + " مرحلة منجزة</div>" : "") +
      '<div class="mut" style="margin-top:6px">' + r.input.students.map(function (s) { return esc(s.fullName); }).join("، ") + "</div><div class='mut'>" + new Date(r.createdAt).toLocaleDateString("ar-EG") + " • " + wordsOf(r.content) + " كلمة</div>" +
      (r.error ? '<div class="err" style="padding:0">' + esc(r.error) + "</div>" : "") +
      '<div class="row" style="margin-top:12px"><a class="btn ghost sm" href="#/r/' + r.id + '">فتح / تعديل</a>' +
      (r.status === "failed" ? '<button class="btn sm" data-act="retry" data-id="' + r.id + '">إعادة المحاولة</button>' : "") +
      (r.status === "completed" ? '<button class="btn ghost sm" data-act="docx" data-id="' + r.id + '">Word</button><button class="btn ghost sm" data-act="pdf" data-id="' + r.id + '">PDF</button>' : "") +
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
      '<button class="btn ghost sm" data-act="sheet" data-id="' + id + '">ورقة البيانات</button>' + (secs.length && !busy ? '<button class="btn ghost sm" data-act="docx" data-id="' + id + '">Word</button><button class="btn ghost sm" data-act="pdf" data-id="' + id + '">PDF</button>' : "") + "</div></div>" +
      (busy || r.status === "ready" ? '<div class="progress active"><i style="width:' + Math.round(pr.done / pr.total * 100) + '%"></i></div><div class="mut">' + pr.done + " من " + pr.total + " مرحلة منجزة</div>" : "") + "</div>";
    if (r.error) h += '<div class="bad">' + esc(r.error) + "</div>";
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

  function pageSettings() {
    var s = store.settings;
    return "<h1>الإعدادات</h1><p class='lead'>إعدادات هذا المتصفح. مفتاح الذكاء الاصطناعي يديره المسؤول مركزيًا ولا يُطلب منك.</p>" +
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
  var adm = { me: null, ai: null, qKey: "arabic", msg: "", testing: false, impOpen: false };
  async function loadAdmin() {
    var me = await jfetch("GET", "/api/admin/me"); adm.me = me.ok ? !!me.data.admin : null;
    if (adm.me) { var a = await jfetch("GET", "/api/admin/ai"); adm.ai = a.ok ? a.data : null; await loadQuestions(); }
    if (route === "admin") render();
  }
  function allQKeys() {
    var out = []; Object.keys(C.SUBJECTS).forEach(function (id) { if (id === C.SECOND_LANGUAGE_SUBJECT_ID) C.SECOND_LANGUAGES.forEach(function (l) { out.push({ key: id + ":" + l.id, label: "اللغة الأجنبية الثانية — " + l.name }); }); else out.push({ key: id, label: C.SUBJECTS[id].name }); });
    return out;
  }
  function pageAdmin() {
    if (adm.me === null && !adm.msg) return '<h1>لوحة المسؤول</h1><div class="card"><div class="skel" style="width:60%"></div></div>';
    if (!adm.me) return '<h1>لوحة المسؤول</h1><div class="card" style="max-width:420px"><h2>تسجيل دخول المسؤول</h2>' + (adm.msg ? '<div class="bad">' + esc(adm.msg) + "</div>" : "") + '<label>كلمة المرور</label><input type="password" id="adm-pw" autocomplete="current-password" dir="ltr"><div class="row" style="margin-top:12px"><button class="btn" data-act="adm-login">دخول</button></div><div class="mut" style="margin-top:10px">كلمة المرور تظهر في نافذة الخادم عند أول تشغيل، أو تحدّدها بالمتغير ADMIN_PASSWORD.</div></div>';
    var a = adm.ai || {}, t = a.lastTest, st, stText;
    if (!a.hasKey) { st = "off"; stText = "لا يوجد مفتاح"; } else if (!t) { st = ""; stText = "مفتاح محفوظ — لم يُختبر بعد"; } else if (t.ok) { st = "on"; stText = "متصل"; } else { st = "off"; stText = "غير متصل"; }
    var keys = allQKeys(), list = srv.questions[adm.qKey] || [];
    var h = '<div class="row between"><h1>لوحة المسؤول</h1><button class="btn ghost sm" data-act="adm-logout">تسجيل الخروج</button></div>' + (adm.msg ? '<div class="info">' + esc(adm.msg) + "</div>" : "") +
      '<div class="card"><h2>AI Configuration — إعدادات الذكاء الاصطناعي</h2><div class="row" style="margin-bottom:12px"><span class="statusdot ' + st + '"></span><b>' + stText + '</b>' + (t ? '<span class="mut">آخر اختبار: ' + esc(fmtDate(t.at)) + " — " + esc(t.message) + "</span>" : "") + "</div>" +
      '<div class="grid g3"><div><label>مزوّد الذكاء الاصطناعي</label><select id="adm-provider"><option value="anthropic" selected>Anthropic (Claude)</option></select></div><div><label>النموذج</label><input id="adm-model" dir="ltr" value="' + esc(a.model || "") + '"></div><div><label>أقصى رموز للاستجابة</label><input id="adm-max" type="number" min="500" max="8000" value="' + esc(a.maxTokens || 4000) + '"></div></div>' +
      '<div class="row" style="margin:12px 0"><button class="btn ghost" data-act="adm-saveai">حفظ إعدادات النموذج</button></div>' +
      '<div class="info">المفتاح ' + (a.hasKey ? "محفوظ على الخادم (المصدر: " + (a.keySource === "env" ? "متغير بيئة" : "لوحة المسؤول") + ") ولا يُعرض في أي مكان." : "غير مُضاف بعد.") + " يُرسل إلى الخادم مرة واحدة فقط عند الحفظ ولا يعود للمتصفح أبدًا.</div>" +
      '<label>' + (a.hasKey ? "استبدال المفتاح" : "مفتاح API") + '</label><input type="password" id="adm-key" dir="ltr" autocomplete="new-password" placeholder="sk-ant-...">' +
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
    return h;
  }
  async function saveQList(list) {
    var r = await jfetch("PUT", "/api/admin/questions/" + encodeURIComponent(adm.qKey), { list: list });
    if (r.ok) { srv.questions[adm.qKey] = r.data.list; adm.msg = "تم حفظ الأسئلة."; } else adm.msg = r.data.error || "تعذّر الحفظ";
    render();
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

  /* ---------- العرض ---------- */
  function render() {
    var hash = location.hash.replace(/^#\/?/, ""), parts = hash.split("/");
    route = parts[0] || "home"; routeArg = parts[1] || "";
    var y = window.scrollY, h, view = $("#view");
    if (route === "create") h = pageCreate();
    else if (route === "mine") h = listHtml(function () { return true; }, "أبحاثي", "لا توجد أبحاث بعد.");
    else if (route === "fav") h = listHtml(function (r) { return r.favorite; }, "المفضلة", "لم تضف أي بحث إلى المفضلة بعد.");
    else if (route === "r") h = pageEditor(routeArg);
    else if (route === "settings") h = pageSettings();
    else if (route === "help") h = pageHelp();
    else if (route === "admin") h = pageAdmin();
    else { route = "home"; h = pageHome(); }
    view.className = "wrap" + (anim === "route" ? " anim-route" : anim === "fwd" || anim === "back" ? " anim-step" : "");
    view.innerHTML = h;
    anim = null;
    document.querySelectorAll("#nav a").forEach(function (a) { a.classList.toggle("on", a.dataset.r === route || (route === "r" && a.dataset.r === "mine")); });
    if (!(view.className.indexOf("anim-route") !== -1)) window.scrollTo(0, y);
  }
  function notify() { persist(); if (route === "mine" || route === "fav" || route === "home" || route === "r") render(); }

  /* ---------- محرك التوليد ---------- */
  var running = {};
  function buildSkeleton(r, plan) {
    var T = store.settings.words.target, n = r.input.students.length;
    var sec = function (kind, w, extra) { extra = extra || {}; return Object.assign({ id: extra.studentIndex != null ? "student-" + extra.studentIndex : kind, kind: kind, heading: (plan.headings && plan.headings[kind]) || kind, body: "", targetWords: Math.round(T * w) }, extra); };
    var list = [sec("introduction", WEIGHTS.introduction), sec("subject", WEIGHTS.subject)];
    for (var i = 0; i < n; i++) { var p = (plan.students || []).find(function (x) { return x.studentIndex === i; }); list.push(sec("student", WEIGHTS.students / n, { studentIndex: i, heading: (p && p.heading) || "مساهمة الطالب " + ORD[i], focus: (p && p.focus) || r.input.students[i].subQuestion })); }
    return list.concat([sec("analysis", WEIGHTS.analysis), sec("results", WEIGHTS.results), sec("recommendations", WEIGHTS.recommendations), sec("conclusion", WEIGHTS.conclusion)]);
  }
  async function runResearch(id) {
    if (running[id]) return false; running[id] = true;
    var r = byId(id);
    try {
      r.error = null;
      var s = store.settings, subj = C.SUBJECTS[r.subjectId], lang = r.secondLanguageId && secondLang(r.secondLanguageId);
      var ctx = { subjectId: r.subjectId, lang: lang ? lang.language : subj.language, subjectName: subjectLabel(r.subjectId, r.secondLanguageId) };
      var system = AI.baseSystem(ctx), c = r.content, students = r.input.students;
      c.language = ctx.lang; c.notices = c.notices || [];
      var call = function (user, max) { return AI.callModel(system, user, max, function (i, o) { s.usage.in += i; s.usage.out += o; }); };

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
        r.stage = "references"; notify();
      }
      if (r.stage === "references") {
        c.references = AI.parseJson(await call("اقترح من 4 إلى 8 مراجع حقيقية ومعروفة ومناسبة للبحث «" + c.title + "» في " + ctx.subjectName + ".\nاذكر فقط مراجع أنت واثق من وجودها (كتب مدرسية رسمية، موسوعات، مؤسسات معروفة)، ولا تخترع روابط أو أرقام صفحات. إن لم تكن واثقًا فاذكر عددًا أقل.\nأعد JSON: [\"مرجع 1\",\"مرجع 2\"] بلغة: " + ctx.lang + ".", 1200));
        var msg = "المراجع اقترحها الذكاء الاصطناعي ولم يُتحقق منها آليًا؛ تأكد من وجود كل مرجع قبل التسليم.";
        if (c.notices.indexOf(msg) === -1) c.notices.push(msg);
        r.stage = "review"; notify();
      }
      if (r.stage === "review") {
        r.status = "reviewing"; notify();
        var digest = c.sections.map(function (x) { return "[" + x.id + "] " + x.heading + "\n" + x.body.slice(0, 700); }).join("\n\n");
        try { c.reviewNotes = AI.parseJson(await call("راجع هذا البحث لغويًا وعلميًا واكشف: تكرار الأفكار بين الأقسام، أخطاء لغوية واضحة، ادعاءات تحتاج توثيقًا، وانحراف عن السؤال الرئيسي («" + c.mainQuestion + "»).\n" + digest + "\n\nأعد JSON: [{\"sectionId\":\"\",\"issue\":\"\"}] ، وإن لم تجد مشكلات فأعد [].", 1500)); } catch (e) { c.reviewNotes = []; }
        r.status = "completed"; r.stage = "done";
      }
      return r.status === "completed";
    } catch (e) { r.status = "failed"; r.error = (e && e.message) || String(e); return false; }
    finally { delete running[id]; persistNow(); notify(); }
  }
  async function runMany(ids) {
    var okCount = 0;
    for (var i = 0; i < ids.length; i++) if (await runResearch(ids[i])) okCount++;
    if (okCount) { toast(okCount > 1 ? "اكتمل إنشاء " + okCount + " أبحاث" : "اكتمل إنشاء البحث", true); confetti(); }
  }
  async function runOne(id) { var ok = await runResearch(id); if (ok) { toast("اكتمل البحث", true); confetti(); } }

  function startFromWizard() {
    var e = validateAll(); if (e.length) { wErrors = e; render(); return; }
    var pk = W.mode === "package" ? uid() : null, subs = wizardSubjects(), ids = [];
    subs.forEach(function (sid) {
      var m = pickedMain(sid), id = uid(); ids.push(id);
      var input = {
        mode: W.mode, studentCount: W.studentCount, trackId: W.trackId, subjectId: sid, secondLanguageId: sid === C.SECOND_LANGUAGE_SUBJECT_ID ? W.secondLanguageId : "",
        mainQuestionId: m.id, mainQuestion: m.text, projectTitle: (W.titles[sid] || "").trim(),
        students: W.students.map(function (st, i) { var sb = pickedSub(sid, i); return { fullName: st.fullName.trim(), subQuestion: sb.text, subQuestionId: sb.id }; }),
        supervisor: W.supervisor.trim(), school: W.school.trim(), educationalAdministration: W.educationalAdministration.trim(), groupName: (W.groupName || "").trim()
      };
      store.researches.push({ id: id, packageId: pk, subjectId: sid, secondLanguageId: input.secondLanguageId, status: "ready", stage: "analysis", input: input, content: {}, favorite: false, error: null, createdAt: Date.now() });
    });
    W = initialDraft(); store.draft = null; persistNow(); anim = "route"; location.hash = "#/mine"; runMany(ids);
  }

  /* ---------- التصدير ---------- */
  function exportDocx(r) { download(new Blob([window.buildDocx(r, meta(r))], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }), safeName(r) + ".docx"); }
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
  document.addEventListener("input", function (ev) {
    var el = ev.target, b = el.dataset && el.dataset.bind; if (!b) return;
    var parts = b.split(":"), kind = parts[0], v = el.type === "number" ? Number(el.value) : el.value;
    if (kind === "w") { setPath(W, parts[1], v); saveDraft(); }
    else if (kind === "s") { setPath(store.settings, parts[1], v); persist(); }
    else if (kind === "r") {
      var r = byId(parts[1]); if (!r) return;
      if (parts[2] === "refs") r.content.references = v.split("\n").map(function (x) { return x.trim(); }).filter(Boolean); else setPath(r, parts[2], v);
      if (el.dataset.sc != null) { var i = Number(el.dataset.sc), sc = document.getElementById("sc" + i); if (sc) sc.textContent = countWords(v) + "/" + r.content.sections[i].targetWords; }
      var wc = document.getElementById("wc"); if (wc) wc.textContent = wordsOf(r.content) + " كلمة";
      persist();
    }
  });
  document.addEventListener("change", function (ev) {
    var el = ev.target;
    if (el.id === "restore") { var f = el.files[0]; if (!f) return; var rd = new FileReader(); rd.onload = function () { try { var d = JSON.parse(rd.result); store.researches = d.researches || []; store.docs = d.docs || []; store.researches.forEach(function (r) { if (r.input) delete r.input.reasons; }); persistNow(); toast("تم الاستيراد"); render(); } catch (e) { toast("ملف غير صالح"); } }; rd.readAsText(f); }
    if (el.id === "docfile") { var f2 = el.files[0]; if (!f2) return; var rd2 = new FileReader(); rd2.onload = function () { $("#doctext").value = rd2.result; if (!$("#doctitle").value) $("#doctitle").value = f2.name; }; rd2.readAsText(f2); }
    if (el.dataset && el.dataset.pick) { var pp = el.dataset.pick.split("|"), sid = pp[0], i = Number(pp[1]); if (W.picks[sid]) { W.picks[sid].subIds[i] = el.value; saveDraft(); render(); } }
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
    if (act === "mode") { W.mode = v; W.subjectId = ""; W.secondLanguageId = ""; W.picks = {}; }
    else if (act === "count") { W.studentCount = Number(v); W.students = emptyStudents(W.studentCount, W.students); resizePicks(); }
    else if (act === "track") { W.trackId = v; W.subjectId = ""; W.secondLanguageId = ""; W.picks = {}; }
    else if (act === "subject") { W.subjectId = v; W.secondLanguageId = ""; W.picks = {}; }
    else if (act === "lang") { W.secondLanguageId = v; W.picks = {}; }
    else if (act === "tab") W.tab = Number(v);
    else if (act === "main") { var sid0 = el.dataset.sid, a0 = []; for (var q0 = 0; q0 < W.studentCount; q0++) a0.push(""); if (!W.picks[sid0] || W.picks[sid0].mainId !== v) W.picks[sid0] = { mainId: v, subIds: a0 }; }
    else if (act === "next") { wErrors = validateStep(W.step); if (!wErrors.length) { W.step++; W.tab = 0; anim = "fwd"; if (W.step === 6) loadStatus().then(function () { if (route === "create") render(); }); } }
    else if (act === "prev") { wErrors = []; W.step = Math.max(0, W.step - 1); W.tab = 0; anim = "back"; }
    else if (act === "print") { var s0 = el.dataset.sid; printSheet(sheetFromWizard(s0)); rerender = false; }
    else if (act === "start") { startFromWizard(); rerender = false; }
    else if (act === "retry" && r) { runOne(id); rerender = false; }
    else if (act === "full" && r) { if (!confirm("سيُعاد توليد البحث بالكامل وتُفقد تعديلاتك. متابعة؟")) return; r.content = {}; r.stage = "analysis"; r.status = "ready"; runOne(id); rerender = false; }
    else if (act === "sec" && r) { var sc = r.content.sections.find(function (x) { return x.id === v; }); if (sc) { sc.body = ""; r.stage = "writing"; runOne(id); } rerender = false; }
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
    /* ----- المسؤول ----- */
    else if (act === "adm-login") { var lr = await jfetch("POST", "/api/admin/login", { password: $("#adm-pw").value }); adm.msg = lr.ok ? "" : lr.data.error; if (lr.ok) { await loadAdmin(); return; } adm.me = false; }
    else if (act === "adm-logout") { await jfetch("POST", "/api/admin/logout"); adm = { me: false, ai: null, qKey: adm.qKey, msg: "", testing: false, impOpen: false }; }
    else if (act === "adm-saveai") { var sr = await jfetch("PUT", "/api/admin/ai", { provider: $("#adm-provider").value, model: $("#adm-model").value, maxTokens: Number($("#adm-max").value) }); adm.msg = sr.ok ? "تم حفظ إعدادات النموذج." : sr.data.error; await loadAdmin(); return; }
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
    if (h === "create") { loadStatus().then(function () { if (route === "create") render(); }); loadQuestions().then(function () { if (route === "create") render(); }); }
    if (h === "admin") loadAdmin();
    if (h === "settings") loadStatus().then(function () { if (route === "settings") render(); });
    render();
  });
  window.addEventListener("beforeunload", persistNow);
  window.__abhathi = { store: store, srv: srv, runResearch: runResearch, startFromWizard: startFromWizard, getW: function () { return W; }, buildPrintHtml: buildPrintHtml, validateAll: validateAll, sheetHtml: sheetHtml };
  // بدء التشغيل
  render(); loadStatus(); loadQuestions().then(function () { if (route === "create") render(); });
  var h0 = location.hash.replace(/^#\/?/, "").split("/")[0]; if (h0 === "admin") loadAdmin();
})();
