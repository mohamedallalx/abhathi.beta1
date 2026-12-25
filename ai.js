/* الاتصال بخدمة الذكاء الاصطناعي عبر خادم الموقع. مفتاح API محفوظ على الخادم ولا يصل إلى المتصفح. */
window.AI = (function () {
  var LANG_NAME = { ar: "اللغة العربية الفصحى", en: "English", fr: "français", es: "español", it: "italiano", de: "Deutsch" };
  var STYLE = {
    arabic: "تحليل لغوي وأدبي مع شواهد وأمثلة نصية صحيحة وإعراب أو بلاغة عند الحاجة.",
    english: "Analytical academic English at upper-secondary level, with clear topic sentences and linking words.",
    history: "سرد تاريخي متسلسل زمنيًا مع تحليل الأسباب والنتائج، وعدم ذكر تواريخ أو أرقام إلا إذا كنت واثقًا منها.",
    physics: "شرح المفاهيم والقوانين مع تطبيقات ومثال حسابي بسيط إن لزم.",
    math: "عرض المفاهيم بدقة مع أمثلة وتطبيقات واقعية وتبرير منطقي للنتائج.",
    cs_ai: "شرح تقني مبسط مع أمثلة تطبيقية، ومناقشة الجوانب الأخلاقية والحدود.",
    chemistry: "ربط المفاهيم الكيميائية بتطبيقات حياتية مع الدقة في المصطلحات.",
    accounting: "تطبيقات محاسبية بأمثلة أرقام مبسطة ومصطلحات دقيقة.",
    business: "دراسة حالة وتحليل (مثل SWOT) وربط بالواقع الاقتصادي.",
    psychology: "عرض النظريات ثم تطبيقها على مواقف واقعية مع مراعاة الحيادية العلمية.",
    second_language: "Texte simple et correct au niveau scolaire dans la langue demandée."
  };
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function requestIdFor() {
    if (!window.crypto || !window.crypto.getRandomValues) throw new Error("تعذّر إنشاء معرّف آمن لطلب البحث.");
    var bytes = new Uint8Array(16), id = "ai-";
    window.crypto.getRandomValues(bytes);
    for (var i = 0; i < bytes.length; i++) id += bytes[i].toString(16).padStart(2, "0");
    return id;
  }

  /** كل طلبات الذكاء الاصطناعي تمرّ عبر خادم الموقع؛ المفتاح محفوظ هناك ولا يصل للمتصفح أبدًا. */
  async function callModel(system, user, maxTokens, onUsage, permit) {
    if (!permit || !permit.token || !permit.researchId) throw new Error("تصريح البحث غير متاح. ابدأ البحث من جديد.");
    var aiRequestId = requestIdFor();
    for (var attempt = 0; attempt < 3; attempt++) {
      var res;
      try {
        res = await fetch((window.ABHATHI_API_BASE || "") + "/api/ai", { method: "POST", credentials: "include", headers: { "content-type": "application/json" }, body: JSON.stringify({ system: system, user: user, maxTokens: maxTokens || 3000, permit: permit.token, researchId: permit.researchId, aiRequestId: aiRequestId }) });
      } catch (e) { if (attempt === 2) throw new Error("تعذّر الاتصال بخادم الموقع. تأكد من أنه يعمل."); await sleep(1500 * (attempt + 1)); continue; }
      var data = await res.json().catch(function () { return {}; });
      if (res.status === 409 && data.pending && attempt < 2) { await sleep(1500 * (attempt + 1)); continue; }
      if ((res.status === 429 || res.status === 502) && attempt < 2 && !/مفتاح|صلاحية|غير موجود|مُعدّ/.test(data.error || "")) { await sleep(2500 * (attempt + 1)); continue; }
      if (!res.ok) throw new Error(data.error || ("خطأ من الخادم: " + res.status));
      if (onUsage && data.usage) onUsage(data.usage.input || 0, data.usage.output || 0);
      if (typeof data.text !== "string" || !data.text.trim()) throw new Error("لم يُرجع النموذج محتوى صالحًا. أعد المحاولة.");
      return data.text.trim();
    }
  }

  function parseJson(text) {
    var a = text.indexOf("{"), a2 = text.indexOf("[");
    var arr = a2 !== -1 && (a === -1 || a2 < a);
    var s = arr ? text.slice(a2, text.lastIndexOf("]") + 1) : text.slice(a, text.lastIndexOf("}") + 1);
    return JSON.parse(s);
  }

  function baseSystem(ctx) {
    return "أنت مساعد أكاديمي يكتب مشروعًا بحثيًا لطلاب الصف الثاني الثانوي (البكالوريا المصرية).\n" +
      "- اكتب بلغة: " + (LANG_NAME[ctx.lang] || ctx.lang) + ".\n- المادة: " + ctx.subjectName + ". " + (STYLE[ctx.subjectId] || "") + "\n" +
      "- مستوى أكاديمي مبسّط وطبيعي، بلا حشو، مع تحليل وتطبيق لا تجميع معلومات فقط.\n" +
      "- لا تخترع إحصائيات أو اقتباسات أو أرقامًا أو مصادر. إن لم تكن واثقًا من معلومة فاكتبها بصيغة عامة أو احذفها.\n- لا تدّعِ أن البحث معتمد من الوزارة.";
  }

  function chunkText(text, size) {
    size = size || 900;
    var paras = text.replace(/\r/g, "").split(/\n{2,}/).map(function (p) { return p.trim(); }).filter(Boolean), out = [], cur = "";
    paras.forEach(function (p) { if ((cur + "\n" + p).length > size && cur) { out.push(cur); cur = p; } else cur = cur ? cur + "\n" + p : p; });
    if (cur) out.push(cur);
    var res = []; out.forEach(function (c) { for (var i = 0; i < c.length; i += size * 2) res.push(c.slice(i, i + size * 2)); });
    return res;
  }

  /** بحث بالكلمات المفتاحية في مقاطع الأدلة المرفوعة (ترتيب بعدد الكلمات المطابقة). */
  function retrieve(docs, query, limit) {
    var terms = Array.from(new Set((query.match(/[\p{L}\p{N}]{3,}/gu) || []))).slice(0, 30);
    if (!terms.length) return [];
    var scored = [];
    (docs || []).forEach(function (d) { d.chunks.forEach(function (c) {
      var s = 0; terms.forEach(function (t) { if (c.indexOf(t) !== -1) s++; });
      if (s >= 2) scored.push({ s: s, c: c });
    }); });
    scored.sort(function (a, b) { return b.s - a.s; });
    return scored.slice(0, limit || 5).map(function (x) { return x.c; });
  }
  return { callModel: callModel, parseJson: parseJson, baseSystem: baseSystem, chunkText: chunkText, retrieve: retrieve, LANG_NAME: LANG_NAME };
})();
