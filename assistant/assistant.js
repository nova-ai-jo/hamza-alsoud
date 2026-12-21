// Page assistant. Runs entirely in the visitor's browser: no server, no API key, no cost.
// Layer 1 (always on): answers from the hand-checked knowledge base in kb.js.
// Layer 2 (optional, desktop with WebGPU): a small open model that runs on the visitor's own device (WebLLM).
(function () {
  "use strict";
  var KB = window.HAMZA_KB;
  if (!KB) return;

  // ---------- text helpers ----------
  function norm(s) {
    return (" " + String(s).toLowerCase() + " ")
      .replace(/[\u064B-\u0652\u0640]/g, "") // Arabic diacritics and tatweel
      .replace(/[أإآٱ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه").replace(/ؤ/g, "و").replace(/ئ/g, "ي")
      .replace(/[^\p{L}\p{N}#+./\-]+/gu, " ")
      .replace(/\s+/g, " ");
  }
  function isArabic(s) { return /[\u0600-\u06FF]/.test(s); }
  function score(text, keys) {
    var n = 0;
    for (var i = 0; i < keys.length; i++) {
      var k = norm(keys[i]).trim();
      if (!k) continue;
      var hit;
      if (k.length <= 3 && /^[a-z0-9#+.\-]+$/.test(k)) { // short Latin keys must be whole words ("hi" must not match "shipped")
        hit = text.indexOf(" " + k + " ") !== -1;
      } else hit = text.indexOf(k) !== -1;
      if (hit) n += 1 + Math.min(k.length, 14) / 14; // longer phrases count more
    }
    return n;
  }
  function best(text, list) {
    var top = null, topScore = 0, second = 0;
    list.forEach(function (e) {
      var s = score(text, e.k);
      if (s > topScore) { second = topScore; topScore = s; top = e; } else if (s > second) second = s;
    });
    return { entry: top, score: topScore, second: second };
  }

  // ---------- engine ----------
  var JD_HINTS = ["job description", "responsibilities", "requirements", "qualifications", "we are looking", "you will", "must have", "nice to have", "وصف وظيف", "المسؤوليات", "المتطلبات", "المؤهلات", "نبحث عن"];
  var INTERVIEW_HINTS = ["interview", "tell me about a time", "tell me about something", "hardest", "most difficult", "مقابله", "قابل", "احكيلي عن موقف", "اصعب"];

  function looksLikeJD(raw, text) {
    return raw.length > 320 || score(text, JD_HINTS) >= 2;
  }

  function fit(raw, lang) {
    var text = norm(raw);
    var found = KB.skills.map(function (s) { return { s: s, n: score(text, s.k) }; })
      .filter(function (x) { return x.n > 0; })
      .sort(function (a, b) { return b.n - a.n; })
      .slice(0, 6);
    if (!found.length) {
      return { text: lang === "ar"
        ? "ما لقيت بهالنص متطلبات بقدر أقارنها مع شغل حمزة. الصق وصف الوظيفة كامل أو احكيلي شو بتعمل شركتكم."
        : "I couldn't find requirements in that text to compare with Hamza's work. Paste the full job description, or tell me what your company does.", sec: null, id: "fit-empty" };
    }
    var label = {
      strong: { en: "Strong", ar: "قوي" }, partial: { en: "Partial", ar: "جزئي" },
      no: { en: "Not his field", ar: "مش مجاله" }, ask: { en: "Ask Hamza", ar: "اسأل حمزة" },
    };
    var lines = found.map(function (x) {
      return "• " + x.s.name[lang] + ": " + label[x.s.level][lang] + " (" + x.s.proof[lang] + ")";
    });
    var plan = found.filter(function (x) { return x.s.level === "strong" && x.s.deliver; }).slice(0, 3)
      .map(function (x, i) { return (i + 1) + ". " + x.s.deliver[lang]; });
    var gap = found.filter(function (x) { return x.s.level === "no" || x.s.level === "partial"; })[0];
    var out = [];
    out.push(lang === "ar" ? "التطابق مع المتطلبات اللي لقيتها بالنص:" : "Fit against the requirements I found in the text:");
    out.push(lines.join("\n"));
    if (plan.length) {
      out.push(lang === "ar" ? "أول 30 يوم، شو ممكن يسلّم:" : "First 30 days, what he could deliver:");
      out.push(plan.join("\n"));
    }
    out.push(gap
      ? (lang === "ar" ? "فجوة صريحة: " + gap.s.name.ar + " (" + gap.s.proof.ar + ")." : "One honest gap: " + gap.s.name.en + " (" + gap.s.proof.en + ").")
      : (lang === "ar" ? "فجوة صريحة: ما بيدرّب نماذج ولا بيعمل أبحاث، شغله ذكاء اصطناعي تطبيقي." : "One honest gap: he does not train models or do research; his work is applied AI."));
    out.push(lang === "ar"
      ? "هاي مقارنة كلمات مفتاحية مع شغله الموثّق، مش تقييم بشري. ما بعطي نسبة مئوية لأنه ما في إشي بيقيسها."
      : "This is a keyword comparison against his documented work, not a human assessment. I don't give a percentage because nothing measures one.");
    return { text: out.join("\n\n"), sec: "contact", id: "fit", topic: lang === "ar" ? "مطابقة وصف وظيفة" : "a job description fit check" };
  }

  function answer(raw, state) {
    state = state || {};
    var lang = isArabic(raw) ? "ar" : "en";
    var text = norm(raw);

    if (looksLikeJD(raw, text)) return fit(raw, lang);

    if (state.interview || score(text, INTERVIEW_HINTS) > 0) {
      var st = best(text, KB.stories);
      if (st.entry && st.score > 0) return { text: st.entry[lang], sec: st.entry.sec, id: st.entry.id, topic: lang === "ar" ? "أسئلة مقابلة" : "interview questions" };
      if (score(text, INTERVIEW_HINTS) > 0) {
        return { text: lang === "ar" ? "تمام، وضع المقابلة شغّال. اختار سؤال من تحت أو اكتب سؤالك، وبجاوب من شغل حمزة الحقيقي." : "Interview mode is on. Pick a question below or type your own, and I'll answer from Hamza's real work.",
          sec: null, id: "interview-start", interview: true };
      }
    }

    var r = best(text, KB.entries);
    if (r.entry && r.score >= 1) return { text: r.entry[lang], sec: r.entry.sec, id: r.entry.id, topic: r.entry.topic };

    return { id: "fallback", sec: null, text: lang === "ar"
      ? "ما عندي جواب موثّق على هاد السؤال، وما بخمّن. بقدر أجاوب عن: التطبيقات، الأنظمة، المواقع، الوكلاء والأتمتة، ربط الأدوات، الفيديو، الألعاب، وكيف بيشتغل. أو اسأل حمزة مباشرة: " + KB.contact.email
      : "I don't have a checked answer for that, and I won't guess. I can answer about his apps, systems, websites, agents and automation, connectors, video, games and how he works. Or ask Hamza directly: " + KB.contact.email };
  }

  function whatsappText(topics, note, lang) {
    var uniq = topics.filter(function (t, i) { return t && topics.indexOf(t) === i; }).slice(0, 5);
    var t = lang === "ar"
      ? "مرحبا حمزة، شفت صفحتك" + (uniq.length ? " وسألت المساعد عن: " + uniq.join("، ") : "") + "." + (note ? " " + note : "") + " حابب نحكي."
      : "Hello Hamza, I visited your page" + (uniq.length ? " and asked the assistant about: " + uniq.join(", ") : "") + "." + (note ? " " + note : "") + " I'd like to talk.";
    return t.slice(0, 600);
  }

  // exposed for the test page
  window.HamzaAssistant = { answer: answer, fit: fit, whatsappText: whatsappText, norm: norm };
  if (window.HAMZA_ASSISTANT_NO_UI) return;

  // ---------- UI ----------
  var css = [
    ".ha-btn{position:fixed;right:20px;bottom:20px;z-index:50;display:flex;align-items:center;gap:10px;padding:14px 20px;border-radius:999px;border:1px solid #D6B265;background:#D6B265;color:#071230;font:700 15px Manrope,system-ui,sans-serif;cursor:pointer;box-shadow:0 10px 30px rgba(0,0,0,.45)}",
    ".ha-btn i{width:9px;height:9px;border-radius:50%;background:#071230;animation:ha-p 1.8s infinite}",
    "@keyframes ha-p{0%,100%{opacity:1}50%{opacity:.25}}",
    ".ha-panel{position:fixed;right:20px;bottom:20px;z-index:60;width:min(420px,calc(100vw - 24px));height:min(640px,calc(100dvh - 24px));display:none;flex-direction:column;background:#0c1b45;border:1px solid rgba(214,178,101,.4);border-radius:18px;overflow:hidden;box-shadow:0 24px 70px rgba(0,0,0,.6);font:400 15px/1.55 Manrope,system-ui,sans-serif;color:#F3EEE2}",
    ".ha-panel.open{display:flex}",
    ".ha-head{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:14px 16px;border-bottom:1px solid rgba(214,178,101,.22);background:#071230}",
    ".ha-head b{font:400 21px 'Instrument Serif',serif;display:block;line-height:1.1}",
    ".ha-head small{font:500 10.5px 'JetBrains Mono',monospace;letter-spacing:.08em;color:#D6B265;text-transform:uppercase}",
    ".ha-x{background:none;border:0;color:#F3EEE2;font-size:26px;line-height:1;cursor:pointer;padding:4px 8px}",
    ".ha-tools{display:flex;gap:8px;padding:10px 12px;border-bottom:1px solid rgba(214,178,101,.22);flex-wrap:wrap}",
    ".ha-tools button,.ha-chips button{font:600 12.5px Manrope,system-ui,sans-serif;padding:8px 12px;border-radius:999px;border:1px solid rgba(214,178,101,.4);background:transparent;color:#F3EEE2;cursor:pointer}",
    ".ha-tools button:hover,.ha-chips button:hover{border-color:#D6B265;color:#D6B265}",
    ".ha-tools button.on{background:#D6B265;color:#071230;border-color:#D6B265}",
    ".ha-log{flex:1;overflow-y:auto;padding:14px;display:flex;flex-direction:column;gap:10px;overscroll-behavior:contain}",
    ".ha-m{max-width:88%;padding:10px 13px;border-radius:14px;white-space:pre-wrap;word-wrap:break-word}",
    ".ha-m.bot{background:#071230;border:1px solid rgba(214,178,101,.22);align-self:flex-start;border-bottom-left-radius:4px}",
    ".ha-m.me{background:#D6B265;color:#071230;align-self:flex-end;border-bottom-right-radius:4px}",
    ".ha-m[dir=rtl]{text-align:right}",
    ".ha-m a{color:#D6B265;font-weight:700}",
    ".ha-note{font-size:12px;color:#a9b1c9;align-self:center;text-align:center}",
    ".ha-chips{display:flex;gap:8px;flex-wrap:wrap;padding:0 14px 10px}",
    ".ha-form{display:flex;gap:8px;padding:12px;border-top:1px solid rgba(214,178,101,.22);background:#071230}",
    ".ha-form textarea{flex:1;resize:none;height:44px;max-height:120px;padding:11px 12px;border-radius:12px;border:1px solid rgba(214,178,101,.4);background:#0c1b45;color:#F3EEE2;font:400 16px Manrope,system-ui,sans-serif}",
    ".ha-form button{padding:0 16px;border-radius:12px;border:0;background:#D6B265;color:#071230;font:700 14px Manrope,system-ui,sans-serif;cursor:pointer}",
    ".ha-flash{outline:2px solid #D6B265;outline-offset:-2px;transition:outline-color 1.6s}",
    "@media(max-width:520px){.ha-panel{right:0;bottom:0;width:100vw;height:100dvh;border-radius:0;border:0}.ha-btn{right:14px;bottom:14px;padding:13px 18px}}",
  ].join("\n");
  var style = document.createElement("style"); style.textContent = css; document.head.appendChild(style);

  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

  var btn = el("button", "ha-btn"); btn.type = "button"; btn.setAttribute("aria-label", "Open the page assistant");
  btn.appendChild(el("i")); btn.appendChild(document.createTextNode("Ask about my work"));
  var panel = el("div", "ha-panel"); panel.setAttribute("role", "dialog"); panel.setAttribute("aria-label", "Page assistant");

  var head = el("div", "ha-head"); var title = el("div");
  title.appendChild(el("b", null, "Hamza's page assistant"));
  var sub = el("small", null, "Answers from a checked knowledge base · runs in your browser"); title.appendChild(sub);
  var x = el("button", "ha-x", "×"); x.type = "button"; x.setAttribute("aria-label", "Close");
  head.appendChild(title); head.appendChild(x);

  var tools = el("div", "ha-tools");
  var tJD = el("button", null, "Paste a job description"); var tInt = el("button", null, "Interview mode");
  var tWA = el("button", null, "Send to Hamza"); var tAI = el("button", null, "Turn on on-device AI");
  [tJD, tInt, tWA].forEach(function (b) { b.type = "button"; tools.appendChild(b); });
  tAI.type = "button"; if (navigator.gpu) tools.appendChild(tAI);

  var log = el("div", "ha-log"); log.setAttribute("aria-live", "polite");
  var chips = el("div", "ha-chips");
  var form = el("form", "ha-form"); var input = el("textarea"); input.placeholder = "Ask in English or Arabic…"; input.rows = 1;
  input.setAttribute("aria-label", "Your question");
  var send = el("button", null, "Send"); send.type = "submit"; form.appendChild(input); form.appendChild(send);
  [head, tools, log, chips, form].forEach(function (n) { panel.appendChild(n); });
  document.body.appendChild(btn); document.body.appendChild(panel);

  var state = { interview: false, topics: [], lang: "en", engine: null, loading: false };

  function addMsg(text, who) {
    var m = el("div", "ha-m " + who, text);
    if (isArabic(text)) m.dir = "rtl";
    log.appendChild(m); log.scrollTop = log.scrollHeight; return m;
  }
  function note(text) { var n = el("div", "ha-note", text); log.appendChild(n); log.scrollTop = log.scrollHeight; return n; }
  function setChips(list) {
    chips.textContent = "";
    list.forEach(function (q) {
      var b = el("button", null, q); b.type = "button";
      b.addEventListener("click", function () { ask(q); }); chips.appendChild(b);
    });
  }
  var START = ["What has he shipped?", "Does he write the code himself?", "What would he build for us?", "Show me the padel game", "شو بيعمل حمزة؟"];
  function interviewChips() { return KB.stories.map(function (s) { return s.q[state.lang]; }); }

  function showSection(id) {
    var sec = id && document.getElementById(id); if (!sec) return;
    if (window.matchMedia("(max-width:520px)").matches) return; // on phones the chat covers the page
    sec.scrollIntoView({ behavior: "smooth", block: "start" });
    sec.classList.add("ha-flash"); setTimeout(function () { sec.classList.remove("ha-flash"); }, 1800);
  }

  async function withModel(question, base) {
    // The small model only rephrases checked facts; it is told not to add anything.
    var sys = "You are the assistant on Hamza Alsoud's portfolio page. Answer the visitor's question using ONLY the facts below. " +
      "Keep it under 90 words, in the visitor's language. If the facts do not answer the question, say you don't have that detail. Do not add facts.\n\nFACTS:\n" + base.text;
    var chunks = await state.engine.chat.completions.create({
      messages: [{ role: "system", content: sys }, { role: "user", content: question }],
      temperature: 0.2, max_tokens: 260, stream: true,
    });
    var m = addMsg("", "bot"), out = "";
    for await (var c of chunks) { out += (c.choices[0] && c.choices[0].delta.content) || ""; m.textContent = out; if (isArabic(out)) m.dir = "rtl"; log.scrollTop = log.scrollHeight; }
    if (!out.trim()) m.textContent = base.text;
  }

  async function ask(raw) {
    raw = String(raw || "").trim(); if (!raw) return;
    addMsg(raw, "me"); input.value = "";
    state.lang = isArabic(raw) ? "ar" : "en";
    var a = answer(raw, state);
    if (a.interview) { state.interview = true; tInt.classList.add("on"); }
    if (a.topic) state.topics.push(a.topic);
    var plain = a.id === "fallback" || a.id === "fit" || a.id === "fit-empty" || a.id === "interview-start" || a.id === "hello" || a.id === "thanks" || a.id === "private";
    if (state.engine && !plain) {
      try { await withModel(raw, a); } catch (e) { addMsg(a.text, "bot"); }
    } else addMsg(a.text, "bot");
    showSection(a.sec);
    setChips(state.interview ? interviewChips() : START.filter(function (q) { return q !== raw; }).slice(0, 3));
  }

  form.addEventListener("submit", function (e) { e.preventDefault(); ask(input.value); });
  input.addEventListener("keydown", function (e) { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); ask(input.value); } });

  tJD.addEventListener("click", function () {
    addMsg("Paste the job description (or describe the role and your company) in the box below and press Send. I'll compare it with Hamza's documented work and suggest a first 30 days.\nالصق وصف الوظيفة تحت واكبس إرسال.", "bot");
    input.focus();
  });
  tInt.addEventListener("click", function () {
    state.interview = !state.interview; tInt.classList.toggle("on", state.interview);
    addMsg(state.interview ? "Interview mode is on. Pick a question or type your own. I answer from Hamza's real projects, and I say so when there is no real example." : "Interview mode is off.", "bot");
    setChips(state.interview ? interviewChips() : START.slice(0, 3));
  });
  tWA.addEventListener("click", function () {
    var text = whatsappText(state.topics, "", state.lang);
    var m = addMsg(state.lang === "ar" ? "جهّزتلك هاي الرسالة. اكبس الرابط وبتفتح واتساب والنص جاهز، وإنت بتكبس إرسال:\n\n«" + text + "»\n\n" : "I prepared this message. The link opens WhatsApp with the text filled in; you press send:\n\n\"" + text + "\"\n\n", "bot");
    var a = el("a", null, state.lang === "ar" ? "افتح واتساب" : "Open WhatsApp");
    a.href = "https://wa.me/" + KB.contact.wa + "?text=" + encodeURIComponent(text); a.target = "_blank"; a.rel = "noopener";
    m.appendChild(a); log.scrollTop = log.scrollHeight;
  });
  tAI.addEventListener("click", async function () {
    if (state.engine || state.loading) return;
    if (!window.confirm("This downloads a small open AI model (about 1 GB, once) and runs it on your own device. Nothing is sent to a server. Continue?")) return;
    state.loading = true; var n = note("Loading the on-device model…");
    try {
      var webllm = await import("https://esm.run/@mlc-ai/web-llm");
      var ids = webllm.prebuiltAppConfig.model_list.map(function (m) { return m.model_id; });
      var want = ["Qwen2.5-1.5B-Instruct-q4f16_1-MLC", "Llama-3.2-1B-Instruct-q4f16_1-MLC", "Qwen2.5-0.5B-Instruct-q4f16_1-MLC"];
      var model = want.filter(function (w) { return ids.indexOf(w) !== -1; })[0] || ids.filter(function (i) { return /1(\.5)?B-Instruct/.test(i); })[0];
      if (!model) throw new Error("no small model available");
      state.engine = await webllm.CreateMLCEngine(model, { initProgressCallback: function (p) { n.textContent = "Loading the on-device model… " + Math.round((p.progress || 0) * 100) + "%"; } });
      n.textContent = "On-device AI is on (" + model + "). It rephrases the checked answers; small models can still make mistakes.";
      tAI.textContent = "On-device AI is on"; tAI.classList.add("on");
      sub.textContent = "Checked knowledge base + AI model on your device";
    } catch (e) {
      n.textContent = "The on-device model could not start on this device. The instant answers still work.";
    }
    state.loading = false;
  });

  function open() {
    panel.classList.add("open"); btn.style.display = "none";
    if (!log.childNodes.length) {
      addMsg("Hello. I'm the assistant on Hamza's page. Ask me about his work, paste a job description to see how he fits, or start a short interview. I answer only from checked facts.\nبتقدر تسألني بالعربي كمان.", "bot");
      setChips(START.slice(0, 4));
    }
    if (!window.matchMedia("(max-width:520px)").matches) input.focus();
  }
  function close() { panel.classList.remove("open"); btn.style.display = ""; btn.focus(); }
  btn.addEventListener("click", open); x.addEventListener("click", close);
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && panel.classList.contains("open")) close(); });
})();
