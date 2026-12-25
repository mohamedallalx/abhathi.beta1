/* مولّد DOCX حقيقي (بدون مكتبات): غلاف، فهرس (يتحدّث عند فتح الملف في Word)، عناوين، ترقيم صفحات، دعم RTL. */
window.buildDocx = (function () {
  function x(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ""); }
  var T = {
    ar: { project: "المشروع البحثي", students: "أعضاء الفريق", supervisor: "المعلم المشرف", school: "المدرسة", admin: "الإدارة التعليمية", group: "اسم المجموعة", subject: "المادة", toc: "الفهرس", mainQ: "السؤال البحثي الرئيسي", refs: "المراجع والمصادر", year: "الصف الثاني الثانوي — نظام البكالوريا المصرية 2026/2027", tocHint: "اضغط بزر الفأرة الأيمن ثم «تحديث الحقل» لإظهار الفهرس." },
    en: { project: "Research Project", students: "Team Members", supervisor: "Supervisor", school: "School", admin: "Educational Administration", group: "Group", subject: "Subject", toc: "Table of Contents", mainQ: "Main Research Question", refs: "References", year: "Grade 11 — Egyptian Baccalaureate 2026/2027", tocHint: "Right-click and choose Update Field to show the table of contents." }
  };
  return function (r, meta) {
    var rtl = meta.rtl, t = rtl ? T.ar : T.en, c = r.content, st = r.input.students;
    var rpr = function (o) { o = o || {}; var sz = o.size || 28; return "<w:rPr><w:rFonts w:ascii=\"Arial\" w:hAnsi=\"Arial\" w:cs=\"Arial\"/>" + (o.bold ? "<w:b/><w:bCs/>" : "") + (rtl ? "<w:rtl/>" : "") + "<w:sz w:val=\"" + sz + "\"/><w:szCs w:val=\"" + sz + "\"/></w:rPr>"; };
    var P = function (text, o) {
      o = o || {};
      return "<w:p><w:pPr>" + (o.style ? "<w:pStyle w:val=\"" + o.style + "\"/>" : "") + (rtl ? "<w:bidi/>" : "") +
        "<w:spacing w:after=\"" + (o.after == null ? 160 : o.after) + "\" w:line=\"360\" w:lineRule=\"auto\"/>" +
        (o.jc ? "<w:jc w:val=\"" + o.jc + "\"/>" : "") + "</w:pPr><w:r>" + rpr(o) + "<w:t xml:space=\"preserve\">" + x(text) + "</w:t></w:r></w:p>";
    };
    var pb = "<w:p><w:r><w:br w:type=\"page\"/></w:r></w:p>";
    var body = "";
    // 1. ورقة البيانات أول صفحة، مع عدم اختراع أي بيانات.
    body += P(t.year, { jc: "center", size: 24, after: 300 });
    body += P("ورقة بيانات البحث", { jc: "center", bold: true, size: 38, after: 260 });
    body += P(t.subject + ": " + meta.subjectName, { jc: "center", bold: true });
    body += P("عنوان البحث: " + meta.title, { jc: "center" });
    body += P(t.mainQ + ": " + (c.mainQuestion || r.input.mainQuestion || ""), { jc: "center", bold: true });
    body += P(t.students + ":", { bold: true });
    st.forEach(function (s, i) { body += P((i + 1) + ". " + s.fullName + (s.subQuestion ? " — " + s.subQuestion : ""), { after: 80 }); });
    body += P(t.supervisor + ": " + r.input.supervisor);
    body += P(t.school + ": " + r.input.school);
    body += P(t.admin + ": " + r.input.educationalAdministration) + pb;
    // 2. صفحة العنوان
    body += P(t.project, { jc: "center", size: 30, after: 300 }) + P(meta.title, { jc: "center", bold: true, size: 52, after: 400 }) + pb;
    // 3. السؤال الرئيسي فقط، بلا مقدمات مولّدة.
    body += P(t.mainQ, { jc: "center", bold: true, size: 36, after: 260 });
    body += P(c.mainQuestion || r.input.mainQuestion || "", { jc: "center", size: 30, after: 260 }) + pb;
    // 4-6. المقدمة والمحتوى والخاتمة من الأقسام.
    (c.sections || []).forEach(function (s) {
      body += P(s.heading, { style: "Heading1", bold: true, size: 32, after: 160 });
      if (s.kind === "student" && st[s.studentIndex]) body += P(st[s.studentIndex].fullName + " — " + st[s.studentIndex].subQuestion, { bold: true, size: 24 });
      (s.body || "").split(/\n{2,}/).map(function (p) { return p.trim(); }).filter(Boolean).forEach(function (p) { body += P(p, { jc: "both" }); });
    });
    if (c.references && c.references.length) {
      body += pb + P(t.refs, { style: "Heading1", bold: true, size: 32 });
      c.references.forEach(function (ref, i) { body += P((i + 1) + ". " + ref); });
    }
    var NS = "xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\"";
    var doc = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><w:document " + NS + "><w:body>" + body +
      "<w:sectPr><w:footerReference w:type=\"default\" r:id=\"rId2\"/><w:pgSz w:w=\"11906\" w:h=\"16838\"/><w:pgMar w:top=\"1440\" w:right=\"1300\" w:bottom=\"1440\" w:left=\"1300\" w:header=\"708\" w:footer=\"708\" w:gutter=\"0\"/>" + (rtl ? "<w:bidi/>" : "") + "</w:sectPr></w:body></w:document>";
    var footer = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><w:ftr " + NS + "><w:p><w:pPr><w:jc w:val=\"center\"/></w:pPr><w:r><w:fldChar w:fldCharType=\"begin\"/></w:r><w:r><w:instrText xml:space=\"preserve\"> PAGE </w:instrText></w:r><w:r><w:fldChar w:fldCharType=\"separate\"/></w:r><w:r><w:t>1</w:t></w:r><w:r><w:fldChar w:fldCharType=\"end\"/></w:r></w:p></w:ftr>";
    var styles = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><w:styles " + NS + "><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii=\"Arial\" w:hAnsi=\"Arial\" w:cs=\"Arial\"/><w:lang w:val=\"" + (rtl ? "ar-EG" : "en-US") + "\" w:bidi=\"ar-EG\"/></w:rPr></w:rPrDefault></w:docDefaults><w:style w:type=\"paragraph\" w:default=\"1\" w:styleId=\"Normal\"><w:name w:val=\"Normal\"/></w:style><w:style w:type=\"paragraph\" w:styleId=\"Heading1\"><w:name w:val=\"heading 1\"/><w:basedOn w:val=\"Normal\"/><w:next w:val=\"Normal\"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before=\"280\" w:after=\"160\"/><w:outlineLvl w:val=\"0\"/></w:pPr></w:style></w:styles>";
    var settings = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><w:settings " + NS + "><w:updateFields w:val=\"true\"/></w:settings>";
    var ct = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/><Override PartName=\"/word/document.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml\"/><Override PartName=\"/word/styles.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml\"/><Override PartName=\"/word/settings.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml\"/><Override PartName=\"/word/footer1.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml\"/></Types>";
    var rels = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"word/document.xml\"/></Relationships>";
    var drels = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles\" Target=\"styles.xml\"/><Relationship Id=\"rId2\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer\" Target=\"footer1.xml\"/><Relationship Id=\"rId3\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings\" Target=\"settings.xml\"/></Relationships>";
    return window.makeZip([
      { name: "[Content_Types].xml", data: ct }, { name: "_rels/.rels", data: rels },
      { name: "word/document.xml", data: doc }, { name: "word/_rels/document.xml.rels", data: drels },
      { name: "word/styles.xml", data: styles }, { name: "word/settings.xml", data: settings }, { name: "word/footer1.xml", data: footer }
    ]);
  };
})();
