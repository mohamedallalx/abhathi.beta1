"use strict";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { after, test } = require("node:test");
const vm = require("node:vm");
const { spawn } = require("node:child_process");
const net = require("node:net");

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "abhathi-test-"));
let mockEmpty = false;
let upstream;
let server;
let base;
let holdProvider = false;
let providerRequestSignal = null;
let upstreamRequestCount = 0;
let providerMode = null;
let expectedAuthorizationKey = "mock-server-key-1234567890";
let expectedAnthropicApiKey = "mock-server-key-1234567890";
let testTitleId = "";
let testMainQuestionId = "";
const workerProcesses = new Set();
const STUDENT1_PHONE = "01012345678";
const STUDENT1_EMAIL = "student1@example.test";
const TEST_ADMIN_PASSWORD = "Abhathi-test-password-2026";
const TEST_TELEGRAM_BOT_TOKEN = "123456789:test-telegram-token-for-tests";
const TEST_TELEGRAM_CHAT_ID = "-1001234567890";
const telegramMemberStatuses = new Map();
let telegramBotMembershipStatus = "administrator";
let telegramApiFailure = "";
let telegramGateCookie = "";
let alternateTelegramCookie = "";
const nativeFetch = global.fetch;
global.fetch = async (input, options) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  if (providerMode === "timeout" && upstream && upstream.listening &&
      url.port === String(upstream.address().port) &&
      (url.pathname.endsWith("/chat/completions") || url.pathname.endsWith("/messages"))) {
    const error = new Error("Mock provider timeout");
    error.name = "AbortError";
    throw error;
  }
  if (url.hostname === "api.telegram.org" && url.pathname.endsWith("/getMe")) {
    return new Response(JSON.stringify({ok:true,result:{id:123456789,username:"abhathi_test_bot"}}),{status:200,headers:{"content-type":"application/json"}});
  }
  if (url.hostname === "api.telegram.org" && url.pathname.endsWith("/getChat")) {
    const request=JSON.parse(options.body),chatId=String(request.chat_id);
    return new Response(JSON.stringify({ok:true,result:{id:Number(chatId),type:chatId.startsWith("-")?"supergroup":"private"}}),{status:200,headers:{"content-type":"application/json"}});
  }
  if (url.hostname === "api.telegram.org" && url.pathname.endsWith("/getChatMember")) {
    if (telegramApiFailure === "network") throw new Error("Mock Telegram network failure");
    const request=JSON.parse(options.body);
    assert.equal(request.chat_id,TEST_TELEGRAM_CHAT_ID);
    if (telegramApiFailure === "api") return new Response(JSON.stringify({ok:false,error_code:400,description:"mock Telegram error"}),{status:200,headers:{"content-type":"application/json"}});
    const status=String(request.user_id)==="123456789"?telegramBotMembershipStatus:telegramMemberStatuses.get(String(request.user_id))||"member";
    return new Response(JSON.stringify({ok:true,result:{status}}),{status:200,headers:{"content-type":"application/json"}});
  }
  return nativeFetch(input,options);
};
let persistedStudentCookie = "";
let persistedStudentId = "";
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

function telegramLoginPayload(id) {
  const payload={id,first_name:"Telegram",username:"telegram_test",auth_date:Math.floor(Date.now()/1000)};
  const checkString=Object.keys(payload).sort().map(key=>key+"="+String(payload[key])).join("\n");
  const secret=crypto.createHash("sha256").update(TEST_TELEGRAM_BOT_TOKEN).digest();
  payload.hash=crypto.createHmac("sha256",secret).update(checkString).digest("hex");
  return payload;
}

async function findFreePort() {
  const probe = net.createServer();
  await new Promise(resolve => probe.listen(0, "127.0.0.1", resolve));
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  return port;
}

async function launchWorker(envOverrides) {
  const port = await findFreePort();
  const child = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {
    cwd: path.join(__dirname, ".."),
    env: Object.assign({}, process.env, {
      PORT: String(port),
      DATA_DIR: dataDir,
      ADMIN_PASSWORD: process.env.ADMIN_PASSWORD,
      APP_ORIGINS: process.env.APP_ORIGINS,
      TELEGRAM_MEMBER_CHECK_INTERVAL_MS: "300000"
    },envOverrides||{}),
    stdio: ["ignore", "pipe", "pipe"]
  });
  let output = "";
  child.stdout.on("data", chunk => { output += chunk.toString(); });
  child.stderr.on("data", chunk => { output += chunk.toString(); });
  workerProcesses.add(child);
  child.once("exit", () => workerProcesses.delete(child));
  const baseUrl = "http://127.0.0.1:" + port;
  for (let attempt = 0; attempt < 100; attempt++) {
    if (child.exitCode !== null) throw new Error("Server worker exited during startup: " + output);
    try {
      const response = await fetch(baseUrl + "/api/status");
      if (response.ok) return { child, base: baseUrl, output: () => output };
    } catch {}
    await delay(50);
  }
  child.kill();
  throw new Error("Server worker did not become ready: " + output);
}

async function stopWorker(child, signal) {
  const processHandle = child && child.child ? child.child : child;
  if (!processHandle || processHandle.exitCode !== null || processHandle.signalCode !== null) return;
  const exited = new Promise(resolve => {
    processHandle.once("exit", resolve);
  });
  processHandle.kill(signal || "SIGTERM");
  if (await Promise.race([exited.then(() => true), delay(3000).then(() => false)])) return;
  processHandle.kill("SIGKILL");
  if (!await Promise.race([exited.then(() => true), delay(3000).then(() => false)])) throw new Error("Could not stop worker process " + processHandle.pid);
}

function responseCookie(response,name) {
  const values=typeof response.headers.getSetCookie==="function"
    ? response.headers.getSetCookie()
    : [response.headers.get("set-cookie")||""];
  const selected=values.map(value=>value.split(";")[0]).find(value=>value.startsWith(name+"="));
  return selected||"";
}

async function workerRequest(worker, method, route, body, cookie) {
  const headers = { origin: "https://abhathi.test" };
  const cookies=[telegramGateCookie,cookie].filter(Boolean);
  if (cookies.length) headers.cookie = cookies.join("; ");
  if (body !== undefined) headers["content-type"] = "application/json";
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(new Error("Timed out: " + method + " " + route)), 20000);
  try {
    const response = await fetch(worker.base + route, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal
    });
    const cookieName=route==="/api/admin/login"?"abh_admin":"abh_user";
    return { status: response.status, data: await response.json().catch(() => ({})), cookie: responseCookie(response,cookieName) };
  } finally {
    clearTimeout(timeout);
  }
}

process.env.DATA_DIR = dataDir;
process.env.ADMIN_PASSWORD = TEST_ADMIN_PASSWORD;
process.env.APP_ORIGINS = "https://abhathi.test";
process.env.PUBLIC_BASE_URL = "https://abhathi.test";
process.env.ANTHROPIC_BASE_URL = "http://127.0.0.1:0";
process.env.GEMINI_API_KEY = "mock-server-key-1234567890";
process.env.TELEGRAM_BOT_TOKEN = TEST_TELEGRAM_BOT_TOKEN;
process.env.TELEGRAM_CHAT_ID = TEST_TELEGRAM_CHAT_ID;
process.env.TELEGRAM_MEMBER_CHECK_INTERVAL_MS = "1000";

test("server, question normalization, AI providers, admin persistence, and CORS", async () => {
  upstream = http.createServer((req, res) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", chunk => { body += chunk; });
    req.on("end", () => {
      const request = JSON.parse(body);
      if (req.url === "/v1/messages") {
        assert.equal(req.headers["x-api-key"], expectedAnthropicApiKey);
        const freeResearch = JSON.stringify(request).includes("[ADMIN_FREE_RESEARCH]");
        const text = freeResearch
          ? JSON.stringify({ sections:[{heading:"قسم اختبار",body:"نص تجريبي للبحث المجاني."}],references:[] })
          : "إجابة اختبارية عن السؤال المختار.";
        const content = mockEmpty ? [] : [{ type: "text", text }];
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ content, stop_reason: "end_turn", usage: { input_tokens: 7, output_tokens: 11 } }));
      } else if (req.url === "/chat/completions") {
        upstreamRequestCount++;
        assert.equal(req.headers.authorization, "Bearer " + expectedAuthorizationKey);
        if (request.messages[0].content !== "ping") assert.equal(request.messages[0].role, "system");
        if (holdProvider) {
          if (providerRequestSignal) providerRequestSignal();
          const timeout = setTimeout(() => res.end("{}"), 180000);
          res.on("close", () => clearTimeout(timeout));
          return;
        }
        if (providerMode === "connection-reset") {
          res.socket.destroy();
          return;
        }
        if (providerMode === "body-read-failure") {
          res.writeHead(200, { "content-type": "application/json", "content-length": "100" });
          res.end('{"choices":');
          return;
        }
        if (providerMode === "upstream-5xx") {
          res.writeHead(503, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: { message: "temporary upstream failure" } }));
          return;
        }
        const content = mockEmpty ? "" : request.model === "gpt-4o-mini" ? "استجابة OpenAI اختبارية." : "إجابة اختبارية عن السؤال المختار.";
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({
          choices: mockEmpty ? [] : [{ message: { content }, finish_reason: "stop" }],
          usage: { prompt_tokens: 5, completion_tokens: 9 }
        }));
      } else {
        res.writeHead(404);
        res.end("{}");
      }
    });
  });
  await new Promise(resolve => upstream.listen(0, "127.0.0.1", resolve));
  process.env.ANTHROPIC_BASE_URL = "http://127.0.0.1:" + upstream.address().port;
  process.env.OPENAI_BASE_URL = "http://127.0.0.1:" + upstream.address().port;
  process.env.GEMINI_BASE_URL = "http://127.0.0.1:" + upstream.address().port;

  const { cleanQuestions, loadQuestions, server: appServer } = require("../server");
  server = appServer;
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  base = "http://127.0.0.1:" + server.address().port;

  const request = async (method, route, body, extraHeaders) => {
    const headers = Object.assign({ origin: "https://abhathi.test" }, extraHeaders || {});
    if(telegramGateCookie){
      const existing=String(headers.cookie||"").split(";").map(item=>item.trim()).filter(Boolean);
      if(!existing.some(item=>item.startsWith("abh_tg_member=")))existing.push(telegramGateCookie);
      if(existing.length)headers.cookie=existing.join("; ");
    }
    if (body !== undefined) headers["content-type"] = "application/json";
    return fetch(base + route, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body)
    });
  };

  const normalizedA = cleanQuestions([{ text: "السؤال الأصلي؟", subs: ["فرعي أول", "فرعي ثان"] }], [], "arabic");
  const normalizedB = cleanQuestions([{ text: "السؤال الأصلي؟", subs: ["فرعي أول", "فرعي ثان"] }], [], "arabic");
  assert.equal(normalizedA[0].text, "السؤال الأصلي؟");
  assert.equal(normalizedA[0].subs[0].text, "فرعي أول");
  assert.deepEqual(normalizedA.map(q => q.id), normalizedB.map(q => q.id));
  assert.deepEqual(normalizedA[0].subs.map(q => q.id), normalizedB[0].subs.map(q => q.id));

  const page = await request("GET", "/");
  assert.equal(page.status, 200);
  const pageHtml = await page.text();
  assert.match(pageHtml, /أبحاثي/);
  assert.match(pageHtml, /<meta property="og:image" content="https:\/\/abhathi\.test\/assets\/abhathi-logo\.webp\.png">/);
  assert.match(pageHtml, /<link rel="icon" type="image\/png" href="assets\/abhathi-logo\.webp\.png">/);
  assert.match(pageHtml, /<link rel="apple-touch-icon" href="assets\/abhathi-logo\.webp\.png">/);
  assert.equal(page.headers.get("x-frame-options"), "DENY");
  const appScript = await request("GET", "/app.js");
  assert.equal(appScript.status, 200);
  assert.equal((await appScript.text()).split('src="assets/abhathi-logo.webp.png"').length - 1, 3);
  const logo = await request("GET", "/assets/abhathi-logo.webp.png");
  assert.equal(logo.status, 200);
  assert.equal(logo.headers.get("content-type"), "image/png");
  assert.deepEqual(Buffer.from(await logo.arrayBuffer()), fs.readFileSync(path.join(__dirname, "..", "assets", "abhathi-logo.webp.png")));
  assert.equal((await request("GET", "/assets/not-a-public-file.png")).status, 404);
  const telegramStatus=await request("GET","/api/telegram/status");
  assert.deepEqual(await telegramStatus.json(),{configured:true,verified:false});
  const telegramConfig=await request("GET","/api/telegram/config");
  assert.equal(telegramConfig.status,200);
  assert.deepEqual(await telegramConfig.json(),{configured:true,botUsername:"abhathi_test_bot"});
  const configuredChatId=process.env.TELEGRAM_CHAT_ID;
  process.env.TELEGRAM_CHAT_ID="123456789";
  const invalidGroupConfig=await request("GET","/api/telegram/config");
  process.env.TELEGRAM_CHAT_ID=configuredChatId;
  assert.equal(invalidGroupConfig.status,503);
  assert.deepEqual(await invalidGroupConfig.json(),{configured:false,error:"إعداد Telegram غير صحيح: معرّف الجروب لا يشير إلى مجموعة."});
  telegramBotMembershipStatus="member";
  const botWithoutAdminRights=await request("GET","/api/telegram/config");
  telegramBotMembershipStatus="administrator";
  assert.equal(botWithoutAdminRights.status,503);
  assert.deepEqual(await botWithoutAdminRights.json(),{configured:false,error:"إعداد Telegram غير مكتمل: تحقق من البوت وصلاحياته في الجروب."});
  assert.equal((await request("GET","/api/questions")).status,403);
  assert.equal((await request("POST","/api/auth/login",{identifier:STUDENT1_EMAIL,password:"Password-123"})).status,403);
  const tamperedTelegramIdentity=telegramLoginPayload(100000);
  tamperedTelegramIdentity.first_name="Tampered";
  assert.equal((await request("POST","/api/telegram/verify",tamperedTelegramIdentity)).status,401);
  telegramMemberStatuses.set("100001","left");
  const leftUser=await request("POST","/api/telegram/verify",telegramLoginPayload(100001));
  assert.equal(leftUser.status,403);
  assert.match((await leftUser.json()).error,/لم يتم العثور على عضوية نشطة/);
  telegramMemberStatuses.set("100002","kicked");
  assert.equal((await request("POST","/api/telegram/verify",telegramLoginPayload(100002))).status,403);
  telegramMemberStatuses.set("100003","administrator");
  const administratorVerification=await request("POST","/api/telegram/verify",telegramLoginPayload(100003));
  assert.equal(administratorVerification.status,200);
  alternateTelegramCookie=responseCookie(administratorVerification,"abh_tg_member");
  telegramMemberStatuses.set("100004","creator");
  assert.equal((await request("POST","/api/telegram/verify",telegramLoginPayload(100004))).status,200);
  telegramApiFailure="network";
  const telegramFailure=await request("POST","/api/telegram/verify",telegramLoginPayload(100005));
  telegramApiFailure="";
  assert.equal(telegramFailure.status,503);
  telegramApiFailure="api";
  const telegramApiError=await request("POST","/api/telegram/verify",telegramLoginPayload(100007));
  telegramApiFailure="";
  assert.equal(telegramApiError.status,502);
  const verifiedTelegram=await request("POST","/api/telegram/verify",telegramLoginPayload(100006));
  assert.equal(verifiedTelegram.status,200);
  assert.deepEqual(await verifiedTelegram.json(),{ok:true,verified:true});
  telegramGateCookie=responseCookie(verifiedTelegram,"abh_tg_member");
  assert.match(telegramGateCookie,/^abh_tg_member=/);
  assert.match(verifiedTelegram.headers.get("set-cookie"),/HttpOnly/);
  assert.deepEqual(await (await request("GET","/api/telegram/status")).json(),{configured:true,verified:true});
  const staleMembershipCheck=await request("POST","/api/telegram/verify",telegramLoginPayload(100008));
  assert.equal(staleMembershipCheck.status,200);
  const originalMembershipCookie=responseCookie(staleMembershipCheck,"abh_tg_member");
  telegramGateCookie=originalMembershipCookie;
  await delay(1050);
  const refreshedMembership=await request("GET","/api/telegram/status");
  assert.deepEqual(await refreshedMembership.json(),{configured:true,verified:true});
  const refreshedMembershipCookie=responseCookie(refreshedMembership,"abh_tg_member");
  assert.notEqual(refreshedMembershipCookie,originalMembershipCookie);
  telegramGateCookie=refreshedMembershipCookie;
  telegramMemberStatuses.set("100008","left");
  await delay(1050);
  const revokedMembership=await request("GET","/api/telegram/status");
  assert.deepEqual(await revokedMembership.json(),{configured:true,verified:false});
  assert.match(revokedMembership.headers.get("set-cookie"),/Max-Age=0/);
  assert.equal((await request("GET","/api/questions")).status,403);
  telegramMemberStatuses.delete("100008");
  telegramGateCookie=responseCookie(verifiedTelegram,"abh_tg_member");
  const tamperedSession=telegramGateCookie.slice(0,-1)+(telegramGateCookie.slice(-1)==="0"?"1":"0");
  const deniedTamperedSession=await fetch(base+"/api/questions",{headers:{origin:"https://abhathi.test",cookie:tamperedSession}});
  assert.equal(deniedTamperedSession.status,403);
  for(let i=0;i<4;i++)assert.equal((await request("POST","/api/telegram/verify",telegramLoginPayload(100006))).status,200);
  assert.equal((await request("POST","/api/telegram/verify",telegramLoginPayload(100006))).status,429);
  const questionsResponse = await request("GET", "/api/questions");
  assert.equal(questionsResponse.status, 200);
  const questions = (await questionsResponse.json()).questions;
  assert.deepEqual(Object.keys(questions).sort(), ["arabic", "cs_ai"]);
  const originalArabic = questions.arabic[0].text;
  assert.ok(questions.arabic[0].subs[0].id);
  assert.ok(questions.cs_ai[0].subs[0].id);
  assert.equal((await request("GET", "/api/status")).status, 200);
  const singlePrice = await request("POST", "/api/pricing/quote", { mode: "single", coupon: "FIFTEEN" });
  assert.equal(singlePrice.status, 200);
  assert.deepEqual(await singlePrice.json(), { mode: "single", gross: 50, discount: 15, final: 35 });
  const packagePrice = await request("POST", "/api/pricing/quote", { mode: "package", coupon: "PACKAGE25" });
  assert.equal(packagePrice.status, 200);
  assert.deepEqual(await packagePrice.json(), { mode: "package", gross: 150, discount: 25, final: 125 });

  assert.equal((await request("GET", "/api/admin/ai")).status, 401);
  const login = await request("POST", "/api/admin/login", { password: process.env.ADMIN_PASSWORD });
  assert.equal(login.status, 200);
  const cookie = responseCookie(login,"abh_admin");
  const adminHeaders = { cookie };
  const savedQuestions = await request("PUT", "/api/admin/questions/arabic", { list: questions.arabic }, adminHeaders);
  assert.equal(savedQuestions.status, 200);
  const savedAi = await request("PUT", "/api/admin/ai", {
    provider: "gemini",
    model: "gemini-3.5-flash-lite",
    maxTokens: 4000,
    apiKey: "mock-server-key-1234567890"
  }, adminHeaders);
  assert.equal(savedAi.status, 200);
  const settings = await (await request("GET", "/api/admin/ai", undefined, adminHeaders)).json();
  assert.equal(settings.hasKey, true);
  assert.equal(JSON.stringify(settings).includes("mock-server-key"), false);
  assert.ok(settings.errors.some(item=>item.scope==="telegram"&&item.message==="identity_invalid"));
  assert.ok(settings.errors.some(item=>item.scope==="telegram"&&item.message==="configured_chat_not_group"));
  assert.ok(settings.errors.some(item=>item.scope==="telegram"&&item.message==="bot_not_group_admin"));
  assert.equal(JSON.stringify(settings.errors).includes(TEST_TELEGRAM_BOT_TOKEN),false);
  assert.equal((await request("GET", "/data/config.json")).status, 404);
  const invalidCookie = await request("GET", "/api/admin/me", undefined, { cookie: "abh_admin=%E0%A4%A" });
  assert.deepEqual(await invalidCookie.json(), { admin: false });
  const afterSettingsSave = loadQuestions();
  assert.equal(afterSettingsSave.arabic[0].text, originalArabic);
  assert.ok(afterSettingsSave.arabic[0].subs.length > 0);
  assert.ok(afterSettingsSave.cs_ai.length > 0);
  assert.equal((await request("GET","/api/admin/research-catalog")).status,401);
  assert.equal((await request("GET","/api/admin/free-research")).status,401);
  const createdTitle=await request("POST","/api/admin/research-titles",{trackId:"medicine",subjectKey:"arabic",title:"عنوان اختبار مترابط"},adminHeaders);
  assert.equal(createdTitle.status,201);
  testTitleId=(await createdTitle.json()).title.id;
  assert.equal((await request("POST","/api/admin/research-titles",{trackId:"medicine",subjectKey:"arabic",title:"عنوان اختبار مترابط"},adminHeaders)).status,409);
  const createdMain=await request("POST","/api/admin/research-titles/"+encodeURIComponent(testTitleId)+"/questions",{text:"سؤال رئيسي للاختبار؟"},adminHeaders);
  assert.equal(createdMain.status,201);
  testMainQuestionId=(await createdMain.json()).question.id;
  const linkedQuestionUpdate=await request("PUT","/api/admin/research-questions/arabic/"+encodeURIComponent(testMainQuestionId),{
    text:"سؤال رئيسي للاختبار؟",subs:[{id:"test-sub-1",text:"سؤال فرعي للاختبار الأول؟"},{id:"test-sub-2",text:"سؤال فرعي للاختبار الثاني؟"}]
  },adminHeaders);
  assert.equal(linkedQuestionUpdate.status,200);
  const filteredQuestions=await request("GET","/api/questions?trackId=medicine&subjectKey=arabic&titleId="+encodeURIComponent(testTitleId));
  assert.equal(filteredQuestions.status,200);
  const filteredData=await filteredQuestions.json();
  assert.deepEqual(filteredData.questions.arabic.map(item=>item.id),[testMainQuestionId]);
  assert.deepEqual(filteredData.questions.arabic[0].subs.map(item=>item.text),["سؤال فرعي للاختبار الأول؟","سؤال فرعي للاختبار الثاني؟"]);
  const unlinkedTitle=await request("POST","/api/admin/research-titles",{trackId:"medicine",subjectKey:"arabic",title:"عنوان آخر للاختبار"},adminHeaders);
  assert.equal(unlinkedTitle.status,201);
  const secondTitleId=(await unlinkedTitle.json()).title.id;
  const secondTitleQuestion=await request("POST","/api/admin/research-titles/"+encodeURIComponent(secondTitleId)+"/questions",{text:"سؤال تابع لعنوان آخر؟"},adminHeaders);
  assert.equal(secondTitleQuestion.status,201);
  const secondTitleQuestionId=(await secondTitleQuestion.json()).question.id;
  const emptyTitleQuestions=await request("GET","/api/questions?trackId=medicine&subjectKey=arabic&titleId="+encodeURIComponent(secondTitleId));
  const secondTitleQuestionsData=(await emptyTitleQuestions.json()).questions.arabic;
  assert.deepEqual(secondTitleQuestionsData.map(item=>item.id),[secondTitleQuestionId]);
  assert.ok(!secondTitleQuestionsData.some(item=>item.id===testMainQuestionId));

  const paySettings = await request("PUT", "/api/admin/payment/settings", {
    singlePrice:50,packagePrice:150,orangeName:"محفظة اختبار",orangeNumber:"01000000000",
    vodafoneName:"محفظة اختبار",vodafoneNumber:"01000000001",supportWhatsapp:"201000000000",
    instructions:"حوّل المبلغ المعلن ثم ارفع الإثبات."
  }, adminHeaders);
  assert.equal(paySettings.status, 200);
  const publicPaymentConfig = await request("GET", "/api/payment/config");
  const publicPaymentData=await publicPaymentConfig.json();
  assert.equal(publicPaymentData.prices.single, 50);
  assert.equal(publicPaymentData.prices.package, 150);

  const student1Register = await request("POST", "/api/auth/register", {
    name:"طالب اختبار واحد",email:STUDENT1_EMAIL,phone:STUDENT1_PHONE,parentPhone:"01212345678",governorate:"القاهرة",
    password:"Password-123",confirmPassword:"Password-123"
  });
  assert.equal(student1Register.status, 201);
  assert.match(student1Register.headers.get("set-cookie"),/HttpOnly/);
  let student1Cookie = responseCookie(student1Register,"abh_user");
  const student1ProfileResponse=await request("GET","/api/auth/me",undefined,{cookie:student1Cookie});
  const student1Profile=await student1ProfileResponse.json();
  assert.equal(student1Profile.user.phone,"201012345678");
  assert.equal(student1Profile.user.email,STUDENT1_EMAIL);
  assert.equal(student1Profile.user.parentPhone,"201212345678");
  assert.equal(student1Profile.user.governorate,"القاهرة");
  assert.equal("hash" in student1Profile.user,false);
  const mismatchedTelegramSession=await fetch(base+"/api/auth/me",{headers:{origin:"https://abhathi.test",cookie:student1Cookie+"; "+alternateTelegramCookie}});
  assert.equal(mismatchedTelegramSession.status,200);
  assert.equal((await mismatchedTelegramSession.json()).user,null);
  persistedStudentId=student1Profile.user.id;
  const savedUser=JSON.parse(fs.readFileSync(path.join(dataDir,"users.json"),"utf8")).find(user=>user.id===persistedStudentId);
  assert.ok(savedUser.salt);
  assert.notEqual(savedUser.hash,"Password-123");
  const duplicatePhone=await request("POST","/api/auth/register",{
    name:"طالب مكرر",email:"duplicate-phone@example.test",phone:"+20 1012345678",parentPhone:"01212345678",governorate:"القاهرة",
    password:"Password-123",confirmPassword:"Password-123"
  });
  assert.equal(duplicatePhone.status,409);
  assert.match((await duplicatePhone.json()).error,/مسجل بالفعل/);
  const duplicateEmail=await request("POST","/api/auth/register",{
    name:"طالب مكرر",email:"STUDENT1@EXAMPLE.TEST",phone:"01012345679",parentPhone:"01212345678",governorate:"القاهرة",
    password:"Password-123",confirmPassword:"Password-123"
  });
  assert.equal(duplicateEmail.status,409);
  assert.match((await duplicateEmail.json()).error,/البريد الإلكتروني مسجل بالفعل/);
  assert.equal((await request("POST","/api/auth/logout",{}, {cookie:student1Cookie})).status,200);
  assert.equal((await (await request("GET","/api/auth/me",undefined,{cookie:student1Cookie})).json()).user,null);
  const studentLogin=await request("POST","/api/auth/login",{identifier:"+٢٠١٠١٢٣٤٥٦٧٨",password:"Password-123"});
  assert.equal(studentLogin.status,200);
  student1Cookie=responseCookie(studentLogin,"abh_user");
  assert.equal((await request("POST","/api/auth/logout",{}, {cookie:student1Cookie})).status,200);
  const emailLogin=await request("POST","/api/auth/login",{identifier:STUDENT1_EMAIL.toUpperCase(),password:"Password-123"});
  assert.equal(emailLogin.status,200);
  student1Cookie=responseCookie(emailLogin,"abh_user");
  assert.equal((await request("POST","/api/auth/login",{identifier:STUDENT1_EMAIL,password:"incorrect"})).status,401);
  assert.equal((await request("POST","/api/auth/login",{identifier:"01012345678",password:"incorrect"})).status,401);
  assert.equal((await request("POST","/api/auth/login",{identifier:"bad@",password:"Password-123"})).status,400);
  assert.equal((await request("POST","/api/auth/login",{identifier:"missing-at-sign",password:"Password-123"})).status,400);
  assert.equal((await request("POST","/api/auth/login",{identifier:"010123",password:"Password-123"})).status,400);
  assert.equal((await request("POST","/api/auth/login",{identifier:"unknown@example.test",password:"Password-123"})).status,401);
  assert.equal((await request("POST","/api/auth/login",{identifier:"",password:"Password-123"})).status,400);
  assert.equal((await request("POST","/api/auth/login",{identifier:STUDENT1_EMAIL,email:STUDENT1_EMAIL,password:"Password-123"})).status,400);
  assert.equal((await request("POST","/api/auth/login",{email:STUDENT1_EMAIL,phone:STUDENT1_PHONE,password:"Password-123"})).status,400);
  persistedStudentCookie=student1Cookie;
  assert.equal((await (await request("GET","/api/auth/me",undefined,{cookie:student1Cookie})).json()).user.id,persistedStudentId);
  const freeInput={trackId:"medicine",subjectKey:"arabic",titleId:testTitleId,mainQuestionId:testMainQuestionId,subQuestions:["سؤال فرعي للاختبار الأول؟"],targetWords:200};
  assert.equal((await request("POST","/api/admin/free-research/generate",freeInput,{cookie:student1Cookie})).status,401);
  const mismatchedFreeInput=Object.assign({},freeInput,{mainQuestionId:secondTitleQuestionId});
  assert.equal((await request("POST","/api/admin/free-research/generate",mismatchedFreeInput,adminHeaders)).status,400);
  const protectedDataFiles=["wallets.json","transactions.json","activation-codes.json","research-permits.json","payment-requests.json","research-log.json"];
  const protectedDataBefore=protectedDataFiles.map(name=>fs.existsSync(path.join(dataDir,name))?fs.readFileSync(path.join(dataDir,name)):null);
  expectedAnthropicApiKey="anthropic-test-key-for-local-tests";
  const freeProviderSettings=await request("PUT","/api/admin/ai",{provider:"anthropic",model:"claude-3-5-sonnet-20241022",maxTokens:4000,apiKey:expectedAnthropicApiKey},adminHeaders);
  assert.equal(freeProviderSettings.status,200);
  const createdFreeResearch=await request("POST","/api/admin/free-research/generate",freeInput,adminHeaders);
  assert.equal(createdFreeResearch.status,201);
  const freeResearchRecord=(await createdFreeResearch.json()).research;
  assert.equal(freeResearchRecord.admin,true);
  assert.equal(freeResearchRecord.content.title,"عنوان اختبار مترابط");
  assert.equal((await request("GET","/api/admin/free-research",undefined,{cookie:student1Cookie})).status,401);
  const freeEdit=await request("PUT","/api/admin/free-research/"+encodeURIComponent(freeResearchRecord.id),{title:"عنوان معدل للاختبار",mainQuestion:"سؤال رئيسي معدل للاختبار؟",targetWords:250,subQuestions:["سؤال فرعي معدل؟"],sections:[{heading:"قسم معدل",body:"نص معدل للاختبار."}]},adminHeaders);
  assert.equal(freeEdit.status,200);
  assert.equal((await freeEdit.json()).research.content.title,"عنوان معدل للاختبار");
  const freeRegenerate=await request("POST","/api/admin/free-research/"+encodeURIComponent(freeResearchRecord.id)+"/regenerate",undefined,adminHeaders);
  assert.equal(freeRegenerate.status,200);
  assert.equal((await freeRegenerate.json()).research.content.title,"عنوان معدل للاختبار");
  const protectedDataAfter=protectedDataFiles.map(name=>fs.existsSync(path.join(dataDir,name))?fs.readFileSync(path.join(dataDir,name)):null);
  assert.deepEqual(protectedDataAfter,protectedDataBefore);
  assert.equal((await request("DELETE","/api/admin/free-research/"+encodeURIComponent(freeResearchRecord.id),undefined,{cookie:student1Cookie})).status,401);
  assert.equal((await request("DELETE","/api/admin/free-research/"+encodeURIComponent(freeResearchRecord.id),undefined,adminHeaders)).status,200);
  assert.equal((await request("DELETE","/api/admin/research-titles/"+encodeURIComponent(testTitleId),{},adminHeaders)).status,400);
  assert.equal((await request("DELETE","/api/admin/research-titles/"+encodeURIComponent(testTitleId),{confirmDeletion:true},adminHeaders)).status,200);
  const restoredProviderSettings=await request("PUT","/api/admin/ai",{provider:"gemini",model:"gemini-3.5-flash-lite",maxTokens:4000,apiKey:"mock-server-key-1234567890"},adminHeaders);
  assert.equal(restoredProviderSettings.status,200);
  const png = Buffer.alloc(12*1024);
  png.set([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a],0);
  const image = "data:image/png;base64,"+png.toString("base64");

  const singleRequest = await request("POST", "/api/payment/requests", {
    requestId:"test-single-request",name:"طالب اختبار واحد",phone:"01012345678",operationNumber:"OP123",
    wallet:"orange",kind:"single",image
  }, { cookie: student1Cookie });
  assert.equal(singleRequest.status, 201);
  const singleRequestId = (await singleRequest.json()).request;
  const duplicateRequest = await request("POST", "/api/payment/requests", {
    requestId:"test-single-request",name:"طالب اختبار واحد",phone:"01012345678",operationNumber:"OP123",
    wallet:"orange",kind:"single",image
  }, { cookie: student1Cookie });
  assert.equal(duplicateRequest.status, 200);
  assert.equal((await duplicateRequest.json()).already, true);

  const rejectResponse = await request("POST","/api/admin/payment/requests/"+singleRequestId+"/reject",{reason:"لم تصل قيمة التحويل"},adminHeaders);
  assert.equal(rejectResponse.status,200);
  const mineAfterReject=await request("GET","/api/payment/requests",undefined,{cookie:student1Cookie});
  assert.equal((await mineAfterReject.json()).requests.find(r=>r.id===singleRequestId).status,"rejected");

  const acceptedSingleRequest=await request("POST","/api/payment/requests",{
    requestId:"test-accepted-single",name:"طالب اختبار واحد",phone:"01012345678",operationNumber:"OP125",
    wallet:"orange",kind:"single",image
  },{cookie:student1Cookie});
  assert.equal(acceptedSingleRequest.status,201);
  const acceptedSingleId=(await acceptedSingleRequest.json()).request;
  const acceptSingle=await request("POST","/api/admin/payment/requests/"+acceptedSingleId+"/accept",{},adminHeaders);
  assert.equal(acceptSingle.status,200);
  const singleCode=(await acceptSingle.json()).code;
  assert.match(singleCode,/^[A-Z2-9]{6}$/);
  const activateSingle=await request("POST","/api/payment/codes/activate",{code:singleCode},{cookie:student1Cookie});
  assert.equal(activateSingle.status,200);
  assert.equal((await activateSingle.json()).remaining,1);

  const packageRequest = await request("POST", "/api/payment/requests", {
    requestId:"test-package-request",name:"طالب اختبار واحد",phone:"01012345678",operationNumber:"OP124",
    wallet:"vodafone",kind:"package",image
  }, { cookie: student1Cookie });
  assert.equal(packageRequest.status, 201);
  const packageRequestId = (await packageRequest.json()).request;

  const acceptResponse = await request("POST","/api/admin/payment/requests/"+packageRequestId+"/accept",{},adminHeaders);
  assert.equal(acceptResponse.status,200);
  const accepted=await acceptResponse.json();
  assert.match(accepted.code,/^[A-Z2-9]{6}$/);
  const activation=await request("POST","/api/payment/codes/activate",{code:accepted.code},{cookie:student1Cookie});
  assert.equal(activation.status,200);
  assert.deepEqual({kind:(await activation.json()).kind,remaining:4},{kind:"package",remaining:4});

  const student2Register=await request("POST","/api/auth/register",{name:"طالب آخر",email:"student2@example.test",phone:"01112345678",parentPhone:"01212345679",governorate:"الجيزة",password:"Password-123",confirmPassword:"Password-123"});
  assert.equal(student2Register.status,201);
  const student2Cookie=responseCookie(student2Register,"abh_user");
  assert.notEqual((await (await request("GET","/api/auth/me",undefined,{cookie:student2Cookie})).json()).user.id,persistedStudentId);
  assert.deepEqual((await (await request("GET","/api/payment/requests",undefined,{cookie:student2Cookie})).json()).requests,[]);
  const wrongAccount=await request("POST","/api/payment/codes/activate",{code:accepted.code},{cookie:student2Cookie});
  assert.equal(wrongAccount.status,403);
  const passwordChange=await request("POST","/api/auth/password/change",{currentPassword:"Password-123",newPassword:"Changed-Password-123",confirmPassword:"Changed-Password-123"},{cookie:student2Cookie});
  assert.equal(passwordChange.status,200);
  assert.equal((await request("POST","/api/auth/login",{email:"student2@example.test",password:"Password-123"})).status,401);
  assert.equal((await request("POST","/api/auth/login",{phone:"01112345678",password:"Changed-Password-123"})).status,200);
  for(let attempt=0;attempt<8;attempt++){
    const rejected=await request("POST","/api/auth/login",{identifier:"student2@example.test",password:"incorrect"});
    assert.equal(rejected.status,401);
  }
  assert.equal((await request("POST","/api/auth/login",{phone:"01112345678",password:"Changed-Password-123"})).status,429);

  const studentHeaders={cookie:student1Cookie};
  const student2Headers={cookie:student2Cookie};
  const student2UserResponse=await request("GET","/api/auth/me",undefined,student2Headers);
  const student2User=(await student2UserResponse.json()).user;
  const student2UserId=student2User.id;
  assert.equal((await request("POST","/api/admin/wallets/add",{userId:student2UserId,amount:100},adminHeaders)).status,200);
  const committedWalletReserve=await request("POST","/api/wallet/reserve",{requestId:"wallet-committed-test",mode:"single"},student2Headers);
  assert.equal(committedWalletReserve.status,200);
  assert.equal((await request("POST","/api/wallet/commit",{requestId:"wallet-committed-test"},student2Headers)).status,200);
  const forgedRefund=await request("POST","/api/wallet/refund",{requestId:"wallet-committed-test",reason:"Client claims failure"},student2Headers);
  assert.equal(forgedRefund.status,409);
  const walletAfterForgedRefund=await (await request("GET","/api/auth/me",undefined,student2Headers)).json();
  assert.equal(walletAfterForgedRefund.wallet,50);
  assert.equal(walletAfterForgedRefund.transactions.some(item=>item.type==="refund"),false);
  const uncommittedReserve=await request("POST","/api/wallet/reserve",{requestId:"wallet-release-test",mode:"single"},student2Headers);
  assert.equal(uncommittedReserve.status,200);
  const safeRelease=await request("POST","/api/wallet/refund",{requestId:"wallet-release-test"},student2Headers);
  assert.equal(safeRelease.status,200);
  assert.equal((await safeRelease.json()).released,true);
  assert.equal((await (await request("POST","/api/wallet/refund",{requestId:"wallet-release-test"},student2Headers)).json()).already,true);
  assert.equal((await request("POST","/api/wallet/commit",{requestId:"wallet-release-test"},student2Headers)).status,409);
  assert.deepEqual((await (await request("GET","/api/admin/me",undefined,studentHeaders)).json()),{admin:false});
  assert.equal((await request("GET","/api/admin/ai",undefined,studentHeaders)).status,401);
  assert.equal((await request("GET","/api/admin/free-research",undefined,studentHeaders)).status,401);
  const unauthenticatedAi=await request("POST","/api/ai",{user:"غير مصرح"});
  assert.equal(unauthenticatedAi.status,401);
  const unavailableOAuth=await request("GET","/api/auth/oauth/google");
  assert.equal(unavailableOAuth.status,503);
  assert.deepEqual((await (await request("GET","/api/settings")).json()).oauth,{google:false,facebook:false,github:false});
  assert.equal((await request("GET","/api/payment/requests")).status,401);
  const unauthenticatedPermit=await request("POST","/api/research/permits",{code:singleCode,requestId:"no-session",kind:"single"});
  assert.equal(unauthenticatedPermit.status,401);
  const authenticatedWithoutPermit=await request("POST","/api/ai",{user:"بلا تصريح",aiRequestId:"missing-permit"},studentHeaders);
  assert.equal(authenticatedWithoutPermit.status,403);
  const beginPermit=async(code,requestId,kind,headers=studentHeaders)=>request("POST","/api/research/permits",{code,requestId,kind},headers);
  let aiRequestNumber=0;
  const callAi=async(permit,headers=studentHeaders,extra={})=>request("POST","/api/ai",Object.assign({system:"أجب بالعربية.",user:"اختبر الاتصال",maxTokens:500,permit:permit.permit,researchId:permit.researchId,aiRequestId:"test-ai-"+(++aiRequestNumber)},extra),headers);
  const finishPermit=async(permit,outcome,headers=studentHeaders)=>request("POST","/api/research/permits/finish",{permit:permit.permit,researchId:permit.researchId,outcome},headers);
  assert.equal((await beginPermit(accepted.code,"foreign-account-attempt","package",student2Headers)).status,403);

  const singlePermitResponse=await beginPermit(singleCode,"single-research-attempt","single");
  assert.equal(singlePermitResponse.status,201);
  const singlePermit=await singlePermitResponse.json();
  assert.equal((await finishPermit(singlePermit,"complete")).status,409);
  const reactivateReserved=await request("POST","/api/payment/codes/activate",{code:singleCode},studentHeaders);
  assert.equal(reactivateReserved.status,200);
  assert.equal((await reactivateReserved.json()).reserved,1);
  const ownerMismatch=await callAi(singlePermit,student2Headers);
  assert.equal(ownerMismatch.status,403);
  const researchMismatch=await callAi(singlePermit,studentHeaders,{researchId:"different-research"});
  assert.equal(researchMismatch.status,403);
  const replayableAiRequest={system:"أجب بالعربية.",user:"اختبر الاتصال",maxTokens:500,permit:singlePermit.permit,researchId:singlePermit.researchId,aiRequestId:"single-idempotent-ai-call"};
  const upstreamBeforeReplay=upstreamRequestCount;
  const aiResponse=await request("POST","/api/ai",replayableAiRequest,studentHeaders);
  assert.equal(aiResponse.status,200);
  const ai=await aiResponse.json();
  assert.match(ai.text,/إجابة اختبارية/);
  assert.equal(JSON.stringify(ai).includes("mock-server-key"),false);
  const replayedAiResponse=await request("POST","/api/ai",replayableAiRequest,studentHeaders);
  assert.equal(replayedAiResponse.status,200);
  assert.equal((await replayedAiResponse.json()).text,ai.text);
  assert.equal(upstreamRequestCount,upstreamBeforeReplay+1);
  assert.equal((await callAi(singlePermit,studentHeaders,{user:"x".repeat(60001)})).status,413);
  for(let i=0;i<23;i++)assert.equal((await callAi(singlePermit)).status,200);
  assert.equal((await callAi(singlePermit)).status,429);
  const singleCompleted=await finishPermit(singlePermit,"complete");
  assert.equal(singleCompleted.status,200);
  assert.equal((await singleCompleted.json()).remaining,0);
  assert.equal((await finishPermit(singlePermit,"complete")).status,200);
  assert.equal((await callAi(singlePermit)).status,403);
  assert.equal((await beginPermit(singleCode,"single-second-research","single")).status,400);
  assert.equal((await request("POST","/api/payment/codes/consume",{code:singleCode,researchId:"untrusted-client-research"},{cookie:student1Cookie})).status,410);

  const failedPermitStart=await beginPermit(accepted.code,"package-failed-attempt","package");
  assert.equal(failedPermitStart.status,201);
  const failedPermit=await failedPermitStart.json();
  mockEmpty=true;
  const emptyResponse=await callAi(failedPermit);
  assert.equal(emptyResponse.status,502);
  assert.ok((await emptyResponse.json()).error);
  mockEmpty=false;
  assert.equal((await finishPermit(failedPermit,"cancel")).status,200);
  assert.equal((await finishPermit(failedPermit,"cancel")).status,200);
  const cancelledReuse=await beginPermit(accepted.code,"package-failed-attempt","package");
  assert.equal(cancelledReuse.status,409);
  const retryAfterFailureResponse=await beginPermit(accepted.code,"package-after-failure","package");
  assert.equal(retryAfterFailureResponse.status,201);
  const retryAfterFailure=await retryAfterFailureResponse.json();
  assert.equal((await callAi(retryAfterFailure)).status,200);
  assert.equal((await finishPermit(retryAfterFailure,"complete")).status,200);

  const assertUnknownProviderOutcome=async(label,mode)=>{
    const permitResponse=await beginPermit(accepted.code,"ambiguous-"+label,"package");
    assert.equal(permitResponse.status,201);
    const permit=await permitResponse.json();
    const aiRequest={
      system:"أجب بالعربية.",user:"طلب ذو نتيجة غير مؤكدة",maxTokens:500,
      permit:permit.permit,researchId:permit.researchId,aiRequestId:"ambiguous-"+label+"-request"
    };
    providerMode=mode;
    let response;
    try {
      response=await request("POST","/api/ai",aiRequest,studentHeaders);
    } finally {
      providerMode=null;
    }
    assert.equal(response.status,503);
    const replay=await request("POST","/api/ai",aiRequest,studentHeaders);
    assert.equal(replay.status,503);
    assert.equal((await finishPermit(permit,"cancel")).status,409);

    const cases=await (await request("GET","/api/admin/research/reconciliations",undefined,adminHeaders)).json();
    const reconciliation=cases.reconciliations.find(item=>item.researchId===permit.researchId);
    assert.ok(reconciliation);
    assert.equal(reconciliation.status,"needs_reconciliation");
    assert.ok(reconciliation.providerCalls.some(call=>call.status==="needs_reconciliation"));
    const released=await request(
      "POST",
      "/api/admin/research/permits/"+encodeURIComponent(reconciliation.id)+"/reconcile",
      {decision:"release",reason:"Test confirmed this outcome requires manual review."},
      adminHeaders
    );
    assert.equal(released.status,200);
  };
  await assertUnknownProviderOutcome("body-read","body-read-failure");
  await assertUnknownProviderOutcome("upstream-5xx","upstream-5xx");
  await assertUnknownProviderOutcome("connection-reset","connection-reset");
  await assertUnknownProviderOutcome("timeout","timeout");

  expectedAuthorizationKey="openai-test-key-for-local-tests";
  const openAiSettings=await request("PUT","/api/admin/ai",{provider:"openai",model:"gpt-4o-mini",apiKey:expectedAuthorizationKey},adminHeaders);
  assert.equal(openAiSettings.status,200);
  const packagePermitResponse=await beginPermit(accepted.code,"package-openai-attempt","package");
  assert.equal(packagePermitResponse.status,201);
  const packagePermit=await packagePermitResponse.json();
  const openAiResponse=await callAi(packagePermit,studentHeaders,{system:"تعليمات.",user:"اختبار"});
  assert.equal(openAiResponse.status,200);
  assert.match((await openAiResponse.json()).text,/OpenAI/);
  const selectSavedAnthropic=await request("PUT","/api/admin/ai",{provider:"anthropic",model:"claude-3-5-sonnet-20241022"},adminHeaders);
  assert.equal(selectSavedAnthropic.status,200);
  assert.equal((await (await request("POST","/api/admin/ai/test",undefined,adminHeaders)).json()).ok,true);
  const restoreSavedOpenAI=await request("PUT","/api/admin/ai",{provider:"openai",model:"gpt-4o-mini"},adminHeaders);
  assert.equal(restoreSavedOpenAI.status,200);
  assert.equal((await (await request("POST","/api/admin/ai/test",undefined,adminHeaders)).json()).ok,true);
  const malformed=await request("POST","/api/ai",null,studentHeaders);
  assert.equal(malformed.status,400);
  const invalidTokens=await callAi(packagePermit,studentHeaders,{user:"اختبار",maxTokens:9000});
  assert.equal(invalidTokens.status,400);
  for(let i=0;i<5;i++){
    const withinLimit=await callAi(packagePermit,studentHeaders,{user:"اختبار"});
    assert.equal(withinLimit.status,200);
  }
  assert.equal((await finishPermit(packagePermit,"complete")).status,200);
  assert.equal((await finishPermit(packagePermit,"cancel")).status,409);
  const restartPermitResponse=await beginPermit(accepted.code,"package-restart-attempt","package");
  assert.equal(restartPermitResponse.status,201);
  const restartPermit=await restartPermitResponse.json();
  const denied = await fetch(base + "/api/questions", { headers: { origin: "https://untrusted.test" } });
  assert.equal(denied.status, 403);
  assert.equal((await request("OPTIONS", "/api/ai")).status, 204);

  await new Promise(resolve=>server.close(resolve));
  delete require.cache[require.resolve("../server")];
  const restarted=require("../server");
  server=restarted.server;
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  base="http://127.0.0.1:"+server.address().port;
  const relogin=await request("POST","/api/auth/login",{phone:STUDENT1_PHONE,password:"Password-123"});
  assert.equal(relogin.status,200);
  const reloginCookie=responseCookie(relogin,"abh_user");
  const resumedPermitResponse=await beginPermit(accepted.code,"package-restart-attempt","package",{cookie:reloginCookie});
  assert.equal(resumedPermitResponse.status,200);
  const resumedPermit=await resumedPermitResponse.json();
  assert.equal(resumedPermit.permit,restartPermit.permit);
  assert.equal(resumedPermit.researchId,restartPermit.researchId);
  const resumedHeaders={cookie:reloginCookie};
  assert.equal((await callAi(resumedPermit,resumedHeaders)).status,200);
  assert.equal((await finishPermit(resumedPermit,"complete",resumedHeaders)).status,200);
  const fourthPermitResponse=await beginPermit(accepted.code,"package-fourth-attempt","package",resumedHeaders);
  assert.equal(fourthPermitResponse.status,201);
  const fourthPermit=await fourthPermitResponse.json();
  assert.equal((await callAi(fourthPermit,resumedHeaders)).status,200);
  assert.equal((await finishPermit(fourthPermit,"complete",resumedHeaders)).status,200);
  assert.equal((await beginPermit(accepted.code,"package-fifth-attempt","package",resumedHeaders)).status,400);
  const persistedRequests=await request("GET","/api/payment/requests",undefined,{cookie:reloginCookie});
  assert.equal(persistedRequests.status,200);
  const persisted=(await persistedRequests.json()).requests;
  assert.ok(persisted.some(r=>r.status==="accepted"));
});

test("admin password configuration is stable across restarts and rotates only when changed", async () => {
  const adminFile=path.join(dataDir,"admin.json");
  const usersFile=path.join(dataDir,"users.json");
  const sessionsFile=path.join(dataDir,"user-sessions.json");
  const originalRecord=JSON.parse(fs.readFileSync(adminFile,"utf8"));
  const originalBytes=fs.readFileSync(adminFile);
  const originalUsers=fs.readFileSync(usersFile);
  const originalSessions=fs.readFileSync(sessionsFile);
  const changedPassword="Abhathi-changed-admin-password-2026";
  const loginAdmin=async(worker,password)=>workerRequest(worker,"POST","/api/admin/login",{password});

  let stableWorker=await launchWorker({ADMIN_PASSWORD:TEST_ADMIN_PASSWORD});
  try{
    assert.deepEqual(fs.readFileSync(adminFile),originalBytes);
    assert.deepEqual(await loginAdmin(stableWorker,TEST_ADMIN_PASSWORD).then(result=>result.status),200);
    assert.doesNotMatch(stableWorker.output(),new RegExp(TEST_ADMIN_PASSWORD));
    assert.doesNotMatch(stableWorker.output(),new RegExp(originalRecord.salt));
    assert.doesNotMatch(stableWorker.output(),new RegExp(originalRecord.hash));
  }finally{
    await stopWorker(stableWorker);
  }

  let changedWorker=await launchWorker({ADMIN_PASSWORD:changedPassword});
  try{
    const changedRecord=JSON.parse(fs.readFileSync(adminFile,"utf8"));
    assert.notEqual(changedRecord.salt,originalRecord.salt);
    assert.notEqual(changedRecord.hash,originalRecord.hash);
    assert.equal((await loginAdmin(changedWorker,TEST_ADMIN_PASSWORD)).status,401);
    assert.equal((await loginAdmin(changedWorker,changedPassword)).status,200);
    assert.doesNotMatch(changedWorker.output(),new RegExp(changedPassword));
    assert.doesNotMatch(changedWorker.output(),new RegExp(changedRecord.salt));
    assert.doesNotMatch(changedWorker.output(),new RegExp(changedRecord.hash));
  }finally{
    await stopWorker(changedWorker);
  }

  let restoredWorker=await launchWorker({ADMIN_PASSWORD:TEST_ADMIN_PASSWORD});
  try{
    const restoredRecord=JSON.parse(fs.readFileSync(adminFile,"utf8"));
    assert.notEqual(restoredRecord.hash,originalRecord.hash);
    assert.equal((await loginAdmin(restoredWorker,TEST_ADMIN_PASSWORD)).status,200);
    assert.equal((await loginAdmin(restoredWorker,changedPassword)).status,401);
  }finally{
    await stopWorker(restoredWorker);
  }

  assert.deepEqual(fs.readFileSync(usersFile),originalUsers);
  assert.deepEqual(fs.readFileSync(sessionsFile),originalSessions);

  const emptyDataDir=fs.mkdtempSync(path.join(os.tmpdir(),"abhathi-admin-init-"));
  try{
    const port=await findFreePort();
    const env=Object.assign({},process.env,{PORT:String(port),DATA_DIR:emptyDataDir});
    delete env.ADMIN_PASSWORD;
    const bypassDotenv="const Module=require('node:module');const load=Module._load;Module._load=function(request,parent,isMain){if(request==='dotenv')return {config:function(){}};return load.apply(this,arguments)};require(process.argv[1]);";
    const child=spawn(process.execPath,["-e",bypassDotenv,path.join(__dirname,"..","server.js")],{
      cwd:path.join(__dirname,".."),env,stdio:["ignore","pipe","pipe"]
    });
    let output="";
    child.stdout.on("data",chunk=>{output+=chunk.toString();});
    child.stderr.on("data",chunk=>{output+=chunk.toString();});
    const closed=new Promise(resolve=>child.once("close",code=>resolve(code)));
    const code=await Promise.race([closed,delay(5000).then(()=>null)]);
    if(code===null){
      child.kill();
      await closed;
      assert.fail("Server unexpectedly stayed running without an admin password");
    }
    assert.notEqual(code,0);
    assert.match(output,/ADMIN_PASSWORD must be set/);
    assert.doesNotMatch(output,/ADMIN PASSWORD \(shown once\)/);
    assert.equal(fs.existsSync(path.join(emptyDataDir,"admin.json")),false);
  }finally{
    fs.rmSync(emptyDataDir,{recursive:true,force:true});
  }
});

test("Telegram membership gate fails closed when bot credentials are missing", async () => {
  const worker=await launchWorker({TELEGRAM_BOT_TOKEN:"",TELEGRAM_CHAT_ID:""});
  try{
    assert.deepEqual((await workerRequest(worker,"GET","/api/telegram/status")).data,{configured:false,verified:false});
    assert.equal((await workerRequest(worker,"POST","/api/telegram/verify",telegramLoginPayload(200001))).status,503);
    assert.equal((await workerRequest(worker,"POST","/api/auth/register",{name:"طالب اختبار",email:"gate@example.test",phone:"01012345670",parentPhone:"01012345671",governorate:"القاهرة",password:"Password-123",confirmPassword:"Password-123"})).status,403);
    assert.deepEqual((await workerRequest(worker,"GET","/api/admin/me")).data,{admin:false});
    const wrongAdminPassword=await workerRequest(worker,"POST","/api/admin/login",{password:"incorrect"});
    assert.equal(wrongAdminPassword.status,401);
    assert.equal(wrongAdminPassword.data.error,"كلمة المرور غير صحيحة");
    const adminLogin=await workerRequest(worker,"POST","/api/admin/login",{password:TEST_ADMIN_PASSWORD});
    assert.equal(adminLogin.status,200);
    assert.match(adminLogin.cookie,/^abh_admin=/);
    assert.deepEqual((await workerRequest(worker,"GET","/api/admin/me",undefined,adminLogin.cookie)).data,{admin:true});
    assert.equal((await workerRequest(worker,"GET","/api/admin/ai",undefined,adminLogin.cookie)).status,200);
    assert.equal((await workerRequest(worker,"GET","/api/questions",undefined,adminLogin.cookie)).status,200);
    assert.equal((await workerRequest(worker,"GET","/api/admin/ai")).status,401);
    assert.equal((await workerRequest(worker,"GET","/api/questions")).status,403);
  }finally{
    await stopWorker(worker);
  }
});

test("OAuth callbacks validate state, use provider identities, and do not merge by email", async () => {
  const providerEnv = [
    "GOOGLE_CLIENT_ID","GOOGLE_CLIENT_SECRET","GOOGLE_REDIRECT_URI",
    "FACEBOOK_APP_ID","FACEBOOK_APP_SECRET","FACEBOOK_REDIRECT_URI",
    "GITHUB_CLIENT_ID","GITHUB_CLIENT_SECRET","GITHUB_REDIRECT_URI"
  ];
  const previousEnv = Object.fromEntries(providerEnv.map(key => [key, process.env[key]]));
  const nativeFetch = global.fetch;
  const providerProfiles = {
    google: { sub:"google-subject-1", name:"Google Student", email:"google-student@example.test", email_verified:true },
    facebook: { id:"facebook-subject-1", name:"Facebook Student", email:"facebook-student@example.test" },
    github: { id:70301, name:"GitHub Student", login:"githubstudent" }
  };
  const callbackUrl = provider => base + "/api/auth/oauth/" + provider + "/callback";
  for (const [provider, keys] of Object.entries({
    google:["GOOGLE_CLIENT_ID","GOOGLE_CLIENT_SECRET","GOOGLE_REDIRECT_URI"],
    facebook:["FACEBOOK_APP_ID","FACEBOOK_APP_SECRET","FACEBOOK_REDIRECT_URI"],
    github:["GITHUB_CLIENT_ID","GITHUB_CLIENT_SECRET","GITHUB_REDIRECT_URI"]
  })) {
    process.env[keys[0]] = "test-" + provider + "-client";
    process.env[keys[1]] = "test-" + provider + "-secret";
    process.env[keys[2]] = callbackUrl(provider);
  }
  const jsonResponse = data => new Response(JSON.stringify(data), { status:200, headers:{ "content-type":"application/json" } });
  global.fetch = async (input, options) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (url.hostname === "oauth2.googleapis.com" && url.pathname === "/token") {
      const body = new URLSearchParams(options.body);
      assert.equal(body.get("client_secret"), "test-google-secret");
      assert.ok(body.get("code_verifier"));
      return jsonResponse({ access_token:"mock-google-token" });
    }
    if (url.hostname === "openidconnect.googleapis.com") {
      assert.equal(options.headers.authorization, "Bearer mock-google-token");
      return jsonResponse(providerProfiles.google);
    }
    if (url.hostname === "graph.facebook.com" && url.pathname.endsWith("/oauth/access_token")) {
      assert.equal(url.searchParams.get("client_secret"), "test-facebook-secret");
      return jsonResponse({ access_token:"mock-facebook-token" });
    }
    if (url.hostname === "graph.facebook.com" && url.pathname.endsWith("/me")) {
      assert.equal(options.headers.authorization, "Bearer mock-facebook-token");
      return jsonResponse(providerProfiles.facebook);
    }
    if (url.hostname === "github.com" && url.pathname === "/login/oauth/access_token") {
      const body = new URLSearchParams(options.body);
      assert.equal(body.get("client_secret"), "test-github-secret");
      return jsonResponse({ access_token:"mock-github-token" });
    }
    if (url.hostname === "api.github.com" && url.pathname === "/user") {
      assert.equal(options.headers.authorization, "Bearer mock-github-token");
      return jsonResponse(providerProfiles.github);
    }
    if (url.hostname === "api.github.com" && url.pathname === "/user/emails") {
      return jsonResponse([{ email:"github-student@example.test", primary:true, verified:true }]);
    }
    return nativeFetch(input, options);
  };

  const cookieValue = (header, name) => {
    const match = String(header || "").match(new RegExp("(?:^|,\\s*)"+name+"=([^;,]*)"));
    return match ? match[1] : "";
  };
  const request = (route, options) => {
    const requestOptions=Object.assign({headers:{origin:"https://abhathi.test"},redirect:"manual"},options||{});
    const headers=Object.assign({},requestOptions.headers||{});
    if(telegramGateCookie){
      const existing=String(headers.cookie||"").split(";").map(item=>item.trim()).filter(Boolean);
      if(!existing.some(item=>item.startsWith("abh_tg_member=")))existing.push(telegramGateCookie);
      headers.cookie=existing.join("; ");
    }
    requestOptions.headers=headers;
    return fetch(base+route,requestOptions);
  };
  const begin = async provider => {
    const response = await request("/api/auth/oauth/" + provider);
    assert.equal(response.status,302);
    const authorize = new URL(response.headers.get("location"));
    assert.equal(authorize.hostname, provider === "google" ? "accounts.google.com" : provider === "facebook" ? "www.facebook.com" : "github.com");
    const state = authorize.searchParams.get("state");
    assert.match(state,/^[a-f0-9]{64}$/);
    const cookie = cookieValue(response.headers.get("set-cookie"),"abh_oauth_"+provider);
    assert.equal(cookie,state);
    if(provider==="google"){
      assert.equal(authorize.searchParams.get("code_challenge_method"),"S256");
      assert.match(authorize.searchParams.get("code_challenge"),/^[A-Za-z0-9_-]{43}$/);
    }
    return {state,cookie};
  };
  const finish = async (provider, flow, sendCookie) => {
    const headers={};
    if(sendCookie!==false)headers.cookie="abh_oauth_"+provider+"="+flow.cookie;
    return request("/api/auth/oauth/"+provider+"/callback?code=mock-code&state="+flow.state,{headers});
  };
  const completedLogin = async provider => {
    const flow=await begin(provider),response=await finish(provider,flow);
    assert.equal(response.status,302);
    assert.equal(response.headers.get("location"),"/#/");
    const token=cookieValue(response.headers.get("set-cookie"),"abh_user");
    assert.ok(token);
    const me=await request("/api/auth/me",{headers:{origin:"https://abhathi.test",cookie:"abh_user="+token}});
    assert.equal(me.status,200);
    return {user:(await me.json()).user,token};
  };

  try {
    const settings=await (await request("/api/settings")).json();
    assert.deepEqual(settings.oauth,{google:true,facebook:true,github:true});

    const invalidState=await begin("google");
    const rejected=await finish("google",invalidState,false);
    assert.equal(rejected.status,302);
    assert.match(rejected.headers.get("location"),/oauthError=oauth_state/);

    const google=await completedLogin("google");
    assert.equal(google.user.email,"google-student@example.test");
    assert.equal(google.user.provider,"oauth");
    const afterGoogleCount=JSON.parse(fs.readFileSync(path.join(dataDir,"users.json"),"utf8")).length;
    const googleAgain=await completedLogin("google");
    assert.equal(googleAgain.user.id,google.user.id);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dataDir,"users.json"),"utf8")).length,afterGoogleCount);

    const facebook=await completedLogin("facebook");
    assert.equal(facebook.user.provider,"oauth");
    assert.equal(facebook.user.email,"facebook-student@example.test");
    const github=await completedLogin("github");
    assert.equal(github.user.provider,"oauth");
    assert.equal(github.user.email,"github-student@example.test");

    providerProfiles.google={sub:"different-google-subject",name:"Unrelated Name",email:STUDENT1_EMAIL,email_verified:true};
    const conflictFlow=await begin("google"),conflict=await finish("google",conflictFlow);
    assert.equal(conflict.status,302);
    assert.match(conflict.headers.get("location"),/oauthError=oauth_conflict/);
    const savedUsers=JSON.parse(fs.readFileSync(path.join(dataDir,"users.json"),"utf8"));
    assert.equal(savedUsers.length,afterGoogleCount+2);
    const existing=savedUsers.find(user=>user.email===STUDENT1_EMAIL);
    assert.ok(existing);
    assert.equal(existing.oauthIdentities,undefined);
  } finally {
    global.fetch=nativeFetch;
    for(const key of providerEnv){
      if(previousEnv[key]===undefined)delete process.env[key];
      else process.env[key]=previousEnv[key];
    }
  }
});

test("payment locks serialize processes and crashed provider calls require admin reconciliation", async () => {
  const parentRequest = async (method, route, body, cookie) => {
    const headers = { origin: "https://abhathi.test" };
    const cookies=[telegramGateCookie,cookie].filter(Boolean);
    if(cookies.length)headers.cookie=cookies.join("; ");
    if (body !== undefined) headers["content-type"] = "application/json";
    const response = await fetch(base + route, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const cookieName=route==="/api/admin/login"?"abh_admin":"abh_user";
    return { status: response.status, data: await response.json().catch(() => ({})), cookie: responseCookie(response,cookieName) };
  };
  const adminLogin = await parentRequest("POST", "/api/admin/login", { password: process.env.ADMIN_PASSWORD });
  assert.equal(adminLogin.status, 200);
  const studentLogin = await parentRequest("POST", "/api/auth/login", { phone: STUDENT1_PHONE, password: "Password-123" });
  assert.equal(studentLogin.status, 200);
  const adminCookie = adminLogin.cookie;
  const studentCookie = studentLogin.cookie;
  const png = Buffer.alloc(12 * 1024);
  png.set([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a], 0);
  const image = "data:image/png;base64," + png.toString("base64");
  let requestNo = 0;
  const createSingleCode = async label => {
    const created = await parentRequest("POST", "/api/payment/requests", {
      requestId: "cross-process-" + label, name: "طالب اختبار واحد", phone: "01012345678",
      operationNumber: "MP" + (++requestNo), wallet: "orange", kind: "single", image
    }, studentCookie);
    assert.equal(created.status, 201);
    const accepted = await parentRequest("POST", "/api/admin/payment/requests/" + encodeURIComponent(created.data.request) + "/accept", {}, adminCookie);
    assert.equal(accepted.status, 200);
    return accepted.data.code;
  };

  const raceCode = await createSingleCode("race");
  let workerA = await launchWorker();
  let workerB = await launchWorker();
  try {
    const resumedSession=await workerRequest(workerA,"GET","/api/auth/me",undefined,persistedStudentCookie);
    assert.equal(resumedSession.status,200);
    assert.equal(resumedSession.data.user.id,persistedStudentId);
    let loginA = await workerRequest(workerA, "POST", "/api/auth/login", { phone: STUDENT1_PHONE, password: "Password-123" });
    let loginB = await workerRequest(workerB, "POST", "/api/auth/login", { phone: STUDENT1_PHONE, password: "Password-123" });
    assert.equal(loginA.status, 200);
    assert.equal(loginB.status, 200);
    const walletAdminA=await workerRequest(workerA,"POST","/api/admin/login",{password:process.env.ADMIN_PASSWORD});
    const walletAdminB=await workerRequest(workerB,"POST","/api/admin/login",{password:process.env.ADMIN_PASSWORD});
    assert.equal(walletAdminA.status,200);
    assert.equal(walletAdminB.status,200);

    const walletBefore=(await parentRequest("GET","/api/auth/me",undefined,studentCookie)).data.wallet;
    const [walletAddA,walletAddB]=await Promise.all([
      workerRequest(workerA,"POST","/api/admin/wallets/add",{userId:persistedStudentId,amount:7},walletAdminA.cookie),
      workerRequest(workerB,"POST","/api/admin/wallets/add",{userId:persistedStudentId,amount:11},walletAdminB.cookie)
    ]);
    assert.deepEqual([walletAddA.status,walletAddB.status],[200,200]);
    const walletAfter=(await parentRequest("GET","/api/auth/me",undefined,studentCookie)).data.wallet;
    assert.equal(walletAfter,walletBefore+18);

    const [reserveA, reserveB] = await Promise.all([
      workerRequest(workerA, "POST", "/api/research/permits", { code: raceCode, requestId: "race-process-a", kind: "single" }, loginA.cookie),
      workerRequest(workerB, "POST", "/api/research/permits", { code: raceCode, requestId: "race-process-b", kind: "single" }, loginB.cookie)
    ]);
    assert.deepEqual([reserveA.status, reserveB.status].sort(), [201, 400]);
    const winner = reserveA.status === 201 ? workerA : workerB;
    const winnerCookie = reserveA.status === 201 ? loginA.cookie : loginB.cookie;
    const permit = reserveA.status === 201 ? reserveA.data : reserveB.data;
    const generated = await workerRequest(winner, "POST", "/api/ai", {
      system: "أجب بالعربية.", user: "اختبار قفل متعدد العمليات", maxTokens: 500,
      permit: permit.permit, researchId: permit.researchId, aiRequestId: "mp-complete-call"
    }, winnerCookie);
    assert.equal(generated.status, 200);

    const [completed, cancelled] = await Promise.all([
      workerRequest(workerA, "POST", "/api/research/permits/finish", { permit: permit.permit, researchId: permit.researchId, outcome: "complete" }, loginA.cookie),
      workerRequest(workerB, "POST", "/api/research/permits/finish", { permit: permit.permit, researchId: permit.researchId, outcome: "cancel" }, loginB.cookie)
    ]);
    assert.deepEqual([completed.status, cancelled.status].sort(), [200, 409]);

    const crashCode = await createSingleCode("crash");
    const crashPermitResult = await workerRequest(workerA, "POST", "/api/research/permits", { code: crashCode, requestId: "crash-during-provider", kind: "single" }, loginA.cookie);
    assert.equal(crashPermitResult.status, 201);
    const crashPermit = crashPermitResult.data;
    holdProvider = true;
    const providerReached = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Mock provider was not reached")), 10000);
      providerRequestSignal = () => { clearTimeout(timer); resolve(); };
    });
    const interruptedCall = workerRequest(workerA, "POST", "/api/ai", {
      system: "أجب بالعربية.", user: "طلب يظل معلقًا أثناء تعطل الخادم", maxTokens: 500,
      permit: crashPermit.permit, researchId: crashPermit.researchId, aiRequestId: "crash-provider-call"
    }, loginA.cookie).catch(error => ({ networkError: error.message }));
    await providerReached;
    // Killing the provider worker simulates a host crash between reservation and response persistence.
    await stopWorker(workerA, "SIGKILL");
    const lostResponse = await interruptedCall;
    assert.ok(lostResponse.networkError);
    holdProvider = false;
    providerRequestSignal = null;
    await stopWorker(workerB);
    workerB = await launchWorker();
    loginB = await workerRequest(workerB, "POST", "/api/auth/login", { phone: STUDENT1_PHONE, password: "Password-123" });
    assert.equal(loginB.status, 200);
    loginA = loginB;

    const adminB = await workerRequest(workerB, "POST", "/api/admin/login", { password: process.env.ADMIN_PASSWORD });
    assert.equal(adminB.status, 200);
    const reconciliationResponse = await workerRequest(workerB, "GET", "/api/admin/research/reconciliations", undefined, adminB.cookie);
    assert.equal(reconciliationResponse.status, 200);
    const recoveryCase = reconciliationResponse.data.reconciliations.find(item => item.researchId === crashPermit.researchId);
    assert.ok(recoveryCase);
    assert.equal(recoveryCase.status, "needs_reconciliation");
    assert.ok(recoveryCase.providerCalls.some(call => call.status === "needs_reconciliation"));

    const replay = await workerRequest(workerB, "POST", "/api/ai", {
      system: "أجب بالعربية.", user: "طلب يظل معلقًا أثناء تعطل الخادم", maxTokens: 500,
      permit: crashPermit.permit, researchId: crashPermit.researchId, aiRequestId: "crash-provider-call"
    }, loginB.cookie);
    assert.equal(replay.status, 503);
    const heldCredit = await workerRequest(workerB, "POST", "/api/payment/codes/activate", { code: crashCode }, loginB.cookie);
    assert.equal(heldCredit.status, 200);
    assert.equal(heldCredit.data.remaining, 0);
    assert.equal(heldCredit.data.reserved, 1);

    const release = await workerRequest(workerB, "POST", "/api/admin/research/permits/" + encodeURIComponent(recoveryCase.id) + "/reconcile", {
      decision: "release", reason: "Provider log checked; no complete research was delivered."
    }, adminB.cookie);
    assert.equal(release.status, 200);
    const restoredCredit = await workerRequest(workerB, "POST", "/api/payment/codes/activate", { code: crashCode }, loginB.cookie);
    assert.equal(restoredCredit.status, 200);
    assert.equal(restoredCredit.data.remaining, 1);
    assert.equal(restoredCredit.data.reserved, 0);

    const retryPermit = await workerRequest(workerB, "POST", "/api/research/permits", { code: crashCode, requestId: "crash-reviewed-retry", kind: "single" }, loginB.cookie);
    assert.equal(retryPermit.status, 201);
    const retryGeneration = await workerRequest(workerB, "POST", "/api/ai", {
      system: "أجب بالعربية.", user: "إعادة المحاولة بعد المراجعة", maxTokens: 500,
      permit: retryPermit.data.permit, researchId: retryPermit.data.researchId, aiRequestId: "post-review-call"
    }, loginB.cookie);
    assert.equal(retryGeneration.status, 200);
    const retryComplete = await workerRequest(workerB, "POST", "/api/research/permits/finish", {
      permit: retryPermit.data.permit, researchId: retryPermit.data.researchId, outcome: "complete"
    }, loginB.cookie);
    assert.equal(retryComplete.status, 200);

    const chargeCode = await createSingleCode("charge");
    workerA = await launchWorker();
    loginA = await workerRequest(workerA, "POST", "/api/auth/login", { phone: STUDENT1_PHONE, password: "Password-123" });
    assert.equal(loginA.status, 200);
    const chargePermitResponse = await workerRequest(workerA, "POST", "/api/research/permits", { code: chargeCode, requestId: "crash-reconcile-charge", kind: "single" }, loginA.cookie);
    assert.equal(chargePermitResponse.status, 201);
    const chargePermit = chargePermitResponse.data;
    holdProvider = true;
    const chargeProviderReached = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Mock provider was not reached for charge reconciliation")), 10000);
      providerRequestSignal = () => { clearTimeout(timer); resolve(); };
    });
    const chargeInterruptedCall = workerRequest(workerA, "POST", "/api/ai", {
      system: "أجب بالعربية.", user: "طلب يظل معلقًا قبل تأكيد الخصم", maxTokens: 500,
      permit: chargePermit.permit, researchId: chargePermit.researchId, aiRequestId: "crash-provider-charge"
    }, loginA.cookie).catch(error => ({ networkError: error.message }));
    await chargeProviderReached;
    await stopWorker(workerA, "SIGKILL");
    assert.ok((await chargeInterruptedCall).networkError);
    holdProvider = false;
    providerRequestSignal = null;
    const chargeCasesResponse = await workerRequest(workerB, "GET", "/api/admin/research/reconciliations", undefined, adminB.cookie);
    assert.equal(chargeCasesResponse.status, 200);
    const chargeCase = chargeCasesResponse.data.reconciliations.find(item => item.researchId === chargePermit.researchId);
    assert.ok(chargeCase);
    const chargeResult = await workerRequest(workerB, "POST", "/api/admin/research/permits/" + encodeURIComponent(chargeCase.id) + "/reconcile", {
      decision: "charge", reason: "Provider audit confirms the completed result was delivered."
    }, adminB.cookie);
    assert.equal(chargeResult.status, 200);
    const repeatedCharge = await workerRequest(workerB, "POST", "/api/admin/research/permits/" + encodeURIComponent(chargeCase.id) + "/reconcile", {
      decision: "charge", reason: "Provider audit confirms the completed result was delivered."
    }, adminB.cookie);
    assert.equal(repeatedCharge.status, 200);
    assert.equal(repeatedCharge.data.already, true);
    const chargedBalance = await workerRequest(workerB, "POST", "/api/payment/codes/activate", { code: chargeCode }, loginB.cookie);
    assert.equal(chargedBalance.status, 200);
    assert.equal(chargedBalance.data.remaining, 0);
    assert.equal(chargedBalance.data.reserved, 0);

    const lockMarker = path.join(dataDir, "payment-lock-held-" + Date.now());
    const lockHolder = spawn(process.execPath, [path.join(__dirname, "..", "test-support", "payment-state-lock-worker.js"), lockMarker, "900"], {
      cwd: path.join(__dirname, ".."),
      env: Object.assign({}, process.env, { DATA_DIR: dataDir }),
      stdio: ["ignore", "ignore", "pipe"]
    });
    workerProcesses.add(lockHolder);
    lockHolder.once("exit", () => workerProcesses.delete(lockHolder));
    for (let i = 0; i < 100 && !fs.existsSync(lockMarker); i++) await delay(20);
    assert.equal(fs.existsSync(lockMarker), true);
    const lockOwner = JSON.parse(fs.readFileSync(path.join(dataDir, ".payment-state.lock"), "utf8"));
    assert.equal(lockOwner.pid, lockHolder.pid);
    let waitingRequestDone = false;
    const waitingRequest = workerRequest(workerB, "GET", "/api/payment/requests", undefined, loginB.cookie).then(result => {
      waitingRequestDone = true;
      return result;
    });
    await delay(100);
    assert.equal(waitingRequestDone, false);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dataDir, ".payment-state.lock"), "utf8")).pid, lockHolder.pid);
    await new Promise(resolve => lockHolder.once("exit", resolve));
    assert.equal((await waitingRequest).status, 200);

    const staleMarker = path.join(dataDir, "payment-lock-stale-" + Date.now());
    const staleHolder = spawn(process.execPath, [path.join(__dirname, "..", "test-support", "payment-state-lock-worker.js"), staleMarker, "10000"], {
      cwd: path.join(__dirname, ".."),
      env: Object.assign({}, process.env, { DATA_DIR: dataDir }),
      stdio: ["ignore", "ignore", "pipe"]
    });
    workerProcesses.add(staleHolder);
    staleHolder.once("exit", () => workerProcesses.delete(staleHolder));
    for (let i = 0; i < 100 && !fs.existsSync(staleMarker); i++) await delay(20);
    assert.equal(fs.existsSync(staleMarker), true);
    const afterCrashRequest = workerRequest(workerB, "GET", "/api/payment/requests", undefined, loginB.cookie);
    await delay(100);
    await stopWorker(staleHolder, "SIGKILL");
    assert.equal((await afterCrashRequest).status, 200);
    assert.equal(fs.existsSync(path.join(dataDir, ".payment-state-lock-recovery")), false);
  } finally {
    holdProvider = false;
    providerRequestSignal = null;
    await stopWorker(workerA);
    await stopWorker(workerB);
  }
});

test("DOCX export contains a valid ZIP package and Arabic document XML", () => {
  const context = { TextEncoder, window: {} };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "zip.js"), "utf8"), context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "docx.js"), "utf8"), context);
  const bytes = context.window.buildDocx({
    content: { title: "بحث اختباري", mainQuestion: "ما أثر السؤال؟", sections: [{ heading: "مقدمة", kind: "subject", body: "نص عربي للتحقق." }], references: [] },
    input: { students: [{ fullName: "طالب اختباري" }], supervisor: "معلم", school: "مدرسة", educationalAdministration: "إدارة", groupName: "" }
  }, { rtl: true, title: "بحث اختباري", subjectName: "اللغة العربية" });
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const entries = new Map();
  let offset = 0;
  while (offset + 4 <= bytes.length && view.getUint32(offset, true) === 0x04034b50) {
    const size = view.getUint32(offset + 18, true);
    const nameSize = view.getUint16(offset + 26, true);
    const extraSize = view.getUint16(offset + 28, true);
    const nameStart = offset + 30;
    const dataStart = nameStart + nameSize + extraSize;
    const name = new TextDecoder().decode(bytes.subarray(nameStart, nameStart + nameSize));
    entries.set(name, new TextDecoder().decode(bytes.subarray(dataStart, dataStart + size)));
    offset = dataStart + size;
  }
  assert.ok(entries.has("[Content_Types].xml"));
  assert.ok(entries.has("word/document.xml"));
  assert.match(entries.get("word/document.xml"), /بحث اختباري/);
  assert.match(entries.get("word/document.xml"), /نص عربي للتحقق/);
  assert.equal(view.getUint32(offset, true), 0x02014b50);
  assert.equal(view.getUint32(bytes.length - 22, true), 0x06054b50);
});

test("AI client sends the server-issued permit and refuses generation without one", async () => {
  const requests = [];
  let randomValue = 0;
  const context = {
    window: { crypto: { getRandomValues(bytes) { bytes.fill(++randomValue); return bytes; } } },
    setTimeout(callback) { callback(); return 0; },
    fetch: async (url, options) => {
      requests.push({ url, body: JSON.parse(options.body) });
      if (requests.length === 1) return { ok: false, status: 409, json: async () => ({ pending: true }) };
      return { ok: true, status: 200, json: async () => ({ text: "نص البحث", usage: { input: 1, output: 1 } }) };
    }
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "ai.js"), "utf8"), context);
  const permit = { token: "opaque-token", researchId: "server-research-id" };
  assert.equal(await context.window.AI.callModel("تعليمات", "اكتب", 500, undefined, permit), "نص البحث");
  assert.equal(requests.length, 2);
  assert.equal(requests[0].url, "/api/ai");
  assert.equal(requests[0].body.permit, permit.token);
  assert.equal(requests[0].body.researchId, permit.researchId);
  assert.match(requests[0].body.aiRequestId, /^ai-[0-9a-f]{32}$/);
  assert.equal(requests[1].body.aiRequestId, requests[0].body.aiRequestId);
  await context.window.AI.callModel("تعليمات", "اكتب", 500, undefined, permit);
  assert.notEqual(requests[2].body.aiRequestId, requests[0].body.aiRequestId);
  await assert.rejects(context.window.AI.callModel("تعليمات", "اكتب", 500), /تصريح البحث غير متاح/);
  assert.equal(requests.length, 3);
});

after(async () => {
  if (server && server.listening) await new Promise(resolve => server.close(resolve));
  if (upstream && upstream.listening) await new Promise(resolve => upstream.close(resolve));
  fs.rmSync(dataDir, { recursive: true, force: true });
});
