/* بيانات المسارات والمواد — المصدر الوحيد في المشروع. عدّل هنا فقط.
   source: prompt = من وصف المشروع | booklet = من «كراسة نتيجة نت» (غير رسمية، تحتاج تأكيدًا) */
window.CATALOG = (function () {
  var SUBJECTS = {
    arabic: { id: "arabic", name: "اللغة العربية", language: "ar" },
    english: { id: "english", name: "اللغة الأجنبية الأولى (الإنجليزية)", language: "en" },
    history: { id: "history", name: "التاريخ المصري", language: "ar" },
    physics: { id: "physics", name: "الفيزياء", language: "ar" },
    math: { id: "math", name: "الرياضيات", language: "ar" },
    cs_ai: { id: "cs_ai", name: "البرمجة والذكاء الاصطناعي", language: "ar" },
    chemistry: { id: "chemistry", name: "الكيمياء", language: "ar" },
    accounting: { id: "accounting", name: "المحاسبة", language: "ar" },
    business: { id: "business", name: "إدارة الأعمال", language: "ar" },
    psychology: { id: "psychology", name: "علم النفس", language: "ar" },
    second_language: { id: "second_language", name: "اللغة الأجنبية الثانية", language: "ar" }
  };
  var CORE = ["arabic", "english", "history"];
  return {
    MIN_STUDENTS: 1, MAX_STUDENTS: 6,
    SUBJECTS: SUBJECTS,
    SECOND_LANGUAGE_SUBJECT_ID: "second_language",
    SECOND_LANGUAGES: [
      { id: "fr", name: "الفرنسية", language: "fr" },
      { id: "es", name: "الإسبانية", language: "es" },
      { id: "it", name: "الإيطالية", language: "it" },
      { id: "de", name: "الألمانية", language: "de", needsConfirm: true }
    ],
    TRACKS: [
      { id: "medicine", name: "الطب وعلوم الحياة", description: "مسار العلوم الطبية والحيوية.", core: CORE, specialty: ["physics", "math"] },
      { id: "engineering", name: "الهندسة وعلوم الحاسب", description: "مسار الهندسة والحوسبة والذكاء الاصطناعي.", core: CORE, specialty: ["cs_ai", "chemistry"] },
      { id: "business", name: "الأعمال", description: "مسار المحاسبة وإدارة الأعمال.", core: CORE, specialty: ["accounting", "business"] },
      { id: "arts", name: "الآداب والفنون", description: "مسار العلوم الإنسانية واللغات.", core: CORE, specialty: ["psychology", "second_language"] }
    ]
  };
})();
