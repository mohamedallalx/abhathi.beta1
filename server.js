#!/usr/bin/env node
'use strict';
// Abhathi backend: Node.js 18+, no third-party dependencies.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
require('dotenv').config({ path: path.join(__dirname, '.env') });
const crypto = require('node:crypto');
const PORT = Number(process.env.PORT || 3000);
const PUBLIC_BASE_URL = (process.env.PUBLIC_BASE_URL || 'http://localhost:'+PORT).replace(/\/+$/,'');
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
const PUBLIC_DIR = __dirname;
const STATIC_FILES = new Set(['index.html','style.css','app.js','ai.js','catalog.js','docx.js','zip.js','config.js','assets/abhathi-logo.webp.png']);
const UPLOAD_DIR = path.join(DATA_DIR,'proofs');
fs.mkdirSync(UPLOAD_DIR,{recursive:true,mode:0o700});
const UPSTREAM = (process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com').replace(/\/+$/, '');
const APP_ORIGINS = new Set((process.env.APP_ORIGINS || '').split(',').map(x => x.trim()).filter(Boolean));
fs.mkdirSync(DATA_DIR, {recursive:true});
const file = n => path.join(DATA_DIR,n);
function readJson(name, fallback) {
  try { return JSON.parse(fs.readFileSync(file(name),'utf8')); }
  catch (e) { if (e.code === 'ENOENT') return fallback; throw e; }
}
function writeJson(name, obj, mode=0o600) {
  const tmp = file(name+'.'+process.pid+'.'+crypto.randomBytes(4).toString('hex')+'.tmp');
  try { fs.writeFileSync(tmp,JSON.stringify(obj,null,2),{mode}); fs.renameSync(tmp,file(name)); }
  finally { try { fs.unlinkSync(tmp); } catch {} }
}
const DEFAULT_CFG = {provider:'gemini',model:'gemini-3.5-flash-lite',maxTokens:4000,apiKey:'',apiKeys:{},lastTest:null,words:{min:3000,target:3500,max:5000},usage:{calls:0,inputTokens:0,outputTokens:0}};
const cfg = Object.assign({}, DEFAULT_CFG, readJson('config.json', {}));
cfg.usage = Object.assign({},DEFAULT_CFG.usage,cfg.usage);
cfg.words = Object.assign({},DEFAULT_CFG.words,cfg.words);
cfg.apiKeys=cfg.apiKeys&&typeof cfg.apiKeys==='object'&&!Array.isArray(cfg.apiKeys)?cfg.apiKeys:{};
if(cfg.apiKey){
  const legacyProvider=['gemini','openai','anthropic'].includes(cfg.apiKeyProvider)?cfg.apiKeyProvider:cfg.provider;
  if(!cfg.apiKeys[legacyProvider])cfg.apiKeys[legacyProvider]=cfg.apiKey;
  cfg.apiKeyProvider=legacyProvider;
}
const saveCfg = () => writeJson('config.json',cfg);
const configuredKey = () => cfg.apiKeys[cfg.provider] || (cfg.apiKeyProvider===cfg.provider?cfg.apiKey:'') || '';
const environmentKey = () => cfg.provider==='anthropic'?process.env.ANTHROPIC_API_KEY||'':cfg.provider==='openai'?process.env.OPENAI_API_KEY||'':process.env.GEMINI_API_KEY||'';
const activeKey = () => cfg.provider==='gemini'?environmentKey()||configuredKey():configuredKey()||environmentKey();
const keySource = () => configuredKey()?'admin':environmentKey()?'env':'none';
const hashPw = (pw,salt) => crypto.scryptSync(pw,salt,64).toString('hex');
function validPasswordRecord(record){
  return !!(record&&typeof record.salt==='string'&&/^[a-f0-9]{32}$/.test(record.salt)&&typeof record.hash==='string'&&/^[a-f0-9]{128}$/.test(record.hash));
}
function verifyPasswordRecord(record,password){
  if(!validPasswordRecord(record))return false;
  const actual=Buffer.from(hashPw(String(password||''),record.salt),'hex');
  const expected=Buffer.from(record.hash,'hex');
  return actual.length===expected.length&&crypto.timingSafeEqual(actual,expected);
}
function normalizeEmail(value){
  const email=String(value||'').trim().toLowerCase();
  return email.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)?email:'';
}
function normalizePhone(value){
  const translated=String(value||'').replace(/[٠-٩۰-۹]/g,d=>String('٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹'.indexOf(d)%10));
  let digits=translated.replace(/\D/g,'');
  if(digits.startsWith('00'))digits=digits.slice(2);
  if(digits.length===11&&digits[0]==='0')digits='20'+digits.slice(1);
  else if(digits.length===10&&digits[0]==='1')digits='20'+digits;
  return /^\d{8,15}$/.test(digits)?digits:'';
}
const GOVERNORATES=new Set(['القاهرة','الجيزة','الإسكندرية','القليوبية','بورسعيد','السويس','الإسماعيلية','دمياط','الدقهلية','الشرقية','كفر الشيخ','الغربية','المنوفية','البحيرة','بني سويف','الفيوم','المنيا','أسيوط','سوهاج','قنا','الأقصر','أسوان','البحر الأحمر','الوادي الجديد','مطروح','شمال سيناء','جنوب سيناء']);
let admin = readJson('admin.json',null);
if (process.env.ADMIN_PASSWORD) {
  if(!verifyPasswordRecord(admin,process.env.ADMIN_PASSWORD)){
    const salt=crypto.randomBytes(16).toString('hex');
    admin=Object.assign({},admin||{},{salt,hash:hashPw(process.env.ADMIN_PASSWORD,salt)});
    writeJson('admin.json',admin);
  }
} else if (!admin) {
  throw new Error('ADMIN_PASSWORD must be set in .env before starting the server for the first time');
} else if(!validPasswordRecord(admin)){
  throw new Error('admin.json is invalid; set ADMIN_PASSWORD in .env to replace its password record');
}
function checkPw(pw) {
  return verifyPasswordRecord(admin,pw);
}
const newId=()=>crypto.randomBytes(6).toString('hex');
const stableId=(prefix,text)=>prefix+'-'+crypto.createHash('sha1').update(String(text)).digest('hex').slice(0,12);
const sessions=new Map(), buckets=new Map();
const SESSION_MS=8*3600*1000;
const STUDENT_LOGIN_WINDOW_MS=15*60*1000;
const STUDENT_LOGIN_IP_LIMIT=30;
const STUDENT_LOGIN_ACCOUNT_LIMIT=8;
const userSessions=new Map(readJson('user-sessions.json',[]));
const oauthPending=new Map();
const saveUserSessions=()=>writeJson('user-sessions.json',Array.from(userSessions.entries()));
const OAUTH_PROVIDERS={
  google:{clientId:'GOOGLE_CLIENT_ID',clientSecret:'GOOGLE_CLIENT_SECRET',redirectUri:'GOOGLE_REDIRECT_URI',authorize:'https://accounts.google.com/o/oauth2/v2/auth'},
  facebook:{clientId:'FACEBOOK_APP_ID',clientSecret:'FACEBOOK_APP_SECRET',redirectUri:'FACEBOOK_REDIRECT_URI',authorize:'https://www.facebook.com/v27.0/dialog/oauth'},
  github:{clientId:'GITHUB_CLIENT_ID',clientSecret:'GITHUB_CLIENT_SECRET',redirectUri:'GITHUB_REDIRECT_URI',authorize:'https://github.com/login/oauth/authorize'}
};
function oauthConfig(provider){
  const settings=OAUTH_PROVIDERS[provider];
  if(!settings)return null;
  const clientId=process.env[settings.clientId],clientSecret=process.env[settings.clientSecret];
  if(!clientId||!clientSecret)return null;
  return {
    clientId,clientSecret,
    redirectUri:process.env[settings.redirectUri]||PUBLIC_BASE_URL+'/api/auth/oauth/'+provider+'/callback',
    authorize:settings.authorize
  };
}
function oauthRedirectUri(provider){
  const settings=OAUTH_PROVIDERS[provider];
  return settings&&(process.env[settings.redirectUri]||PUBLIC_BASE_URL+'/api/auth/oauth/'+provider+'/callback');
}
function oauthCookie(provider,state,req,clear){
  const secure=req.socket.encrypted||req.headers['x-forwarded-proto']==='https';
  return 'abh_oauth_'+provider+'='+(clear?'':encodeURIComponent(state))+'; HttpOnly; SameSite=Lax; Path=/api/auth/oauth/'+provider+'/callback; Max-Age='+(clear?0:600)+(secure?'; Secure':'');
}
const users=readJson('users.json',[]);
const wallets=readJson('wallets.json',[]);
const transactions=readJson('transactions.json',[]);
if(!fs.existsSync(file('prices.json')))writeJson('prices.json',{single:50,package:150});
const coupons=readJson('coupons.json',[
  {id:newId(),code:'FIFTEEN',kind:'single',amount:15,usageLimit:1000,uses:0,start:'',end:'',active:true},
  {id:newId(),code:'PACKAGE25',kind:'package',amount:25,usageLimit:1000,uses:0,start:'',end:'',active:true}
]);
const researchLog=readJson('research-log.json',[]);
const freeResearches=readJson('admin-free-research.json',[]);
if(!Array.isArray(freeResearches))throw new Error('بيانات الأبحاث المجانية غير صالحة');
const reserves=readJson('wallet-reserves.json',[]);
const paymentRequests=readJson('payment-requests.json',[]);
const activationCodes=readJson('activation-codes.json',[]);
if(!Array.isArray(paymentRequests))throw new Error('بيانات طلبات الدفع غير صالحة');
if(!Array.isArray(activationCodes))throw new Error('بيانات أكواد التفعيل غير صالحة');
const researchPermits=readJson('research-permits.json',[]);
if(!Array.isArray(researchPermits))throw new Error('بيانات تصاريح الأبحاث غير صالحة');
const paymentSettings=Object.assign({
  singlePrice:50,
  packagePrice:150,
  orangeName:'',
  orangeNumber:'',
  orangeInstructions:'',
  vodafoneName:'',
  vodafoneNumber:'',
  vodafoneInstructions:'',
  supportWhatsapp:'',
  instructions:'حوّل المبلغ المطلوب ثم ارفع صورة إثبات التحويل.'
},readJson('payment-settings.json',{}));
const normalizePaymentSettings=(b)=>({
  singlePrice:Number.isFinite(Number(b.singlePrice))&&Number(b.singlePrice)>=0?Number(b.singlePrice):paymentSettings.singlePrice,
  packagePrice:Number.isFinite(Number(b.packagePrice))&&Number(b.packagePrice)>=0?Number(b.packagePrice):paymentSettings.packagePrice,
  orangeName:String(b.orangeName||paymentSettings.orangeName||'').trim().slice(0,80),
  orangeNumber:String(b.orangeNumber||paymentSettings.orangeNumber||'').trim().replace(/[^\d+]/g,'').slice(0,30),
  orangeInstructions:String(b.orangeInstructions||paymentSettings.orangeInstructions||'').trim().slice(0,1000),
  vodafoneName:String(b.vodafoneName||paymentSettings.vodafoneName||'').trim().slice(0,80),
  vodafoneNumber:String(b.vodafoneNumber||paymentSettings.vodafoneNumber||'').trim().replace(/[^\d+]/g,'').slice(0,30),
  vodafoneInstructions:String(b.vodafoneInstructions||paymentSettings.vodafoneInstructions||'').trim().slice(0,1000),
  supportWhatsapp:String(b.supportWhatsapp||paymentSettings.supportWhatsapp||'').trim().replace(/[^\d+]/g,'').slice(0,30),
  instructions:String(b.instructions||paymentSettings.instructions||'').trim().slice(0,1000)
});
const savePaymentRequests=()=>writeJson('payment-requests.json',paymentRequests);
const saveActivationCodes=()=>writeJson('activation-codes.json',activationCodes);
const saveResearchPermits=()=>writeJson('research-permits.json',researchPermits);
const savePaymentSettings=()=>writeJson('payment-settings.json',paymentSettings);
let codeMasterKey;
try{codeMasterKey=fs.readFileSync(file('payment-code.key'));}
catch(e){
  if(e.code!=='ENOENT')throw e;
  const candidate=crypto.randomBytes(32);
  try{fs.writeFileSync(file('payment-code.key'),candidate,{flag:'wx',mode:0o600});codeMasterKey=candidate;}
  catch(writeError){if(writeError.code!=='EEXIST')throw writeError;codeMasterKey=fs.readFileSync(file('payment-code.key'));}
}
if(codeMasterKey.length!==32)throw new Error('مفتاح الأكواد غير صالح');
const encryptCode=(code)=>{
  const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',codeMasterKey,iv);
  const data=Buffer.concat([cipher.update(code,'utf8'),cipher.final()]);
  return {iv:iv.toString('base64'),tag:cipher.getAuthTag().toString('base64'),data:data.toString('base64')};
};
const decryptCode=(payload)=>{
  try{const decipher=crypto.createDecipheriv('aes-256-gcm',codeMasterKey,Buffer.from(payload.iv,'base64'));decipher.setAuthTag(Buffer.from(payload.tag,'base64'));return Buffer.concat([decipher.update(Buffer.from(payload.data,'base64')),decipher.final()]).toString('utf8');}catch{return '';}
};
const normalizeActivationCode=(code)=>String(code||'').toUpperCase().replace(/[^A-Z2-9]/g,'').slice(0,12);
const activationCodeHash=(code)=>crypto.createHash('sha256').update(normalizeActivationCode(code)).digest('hex');
const CODE_ALPHABET='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PERMIT_IDLE_MS=30*60*1000;
const PERMIT_MAX_MS=4*60*60*1000;
const PERMIT_MAX_AI_CALLS=24;
const permitHash=token=>crypto.createHash('sha256').update(String(token||'')).digest('hex');
const paymentStateLockPath=file('.payment-state.lock');
const paymentStateRecoveryPath=file('.payment-state-lock-recovery');
const paymentStateHost=os.hostname();
const AI_PROVIDER_TIMEOUT_MS=120000;
const AI_ATTEMPT_RECOVERY_GRACE_MS=30000;
const LOCK_WAIT_MS=30000;
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function readPaymentLockOwner(lockPath=paymentStateLockPath){
  try{
    const owner=JSON.parse(fs.readFileSync(lockPath,'utf8'));
    if(!owner||!Number.isSafeInteger(owner.pid)||owner.pid<1||typeof owner.hostname!=='string'||typeof owner.token!=='string')return null;
    return owner;
  }catch(e){if(e.code==='ENOENT'||e instanceof SyntaxError)return null;throw e;}
}
function isProcessAlive(pid){
  try{process.kill(pid,0);return true;}
  catch(e){return e.code!=='ESRCH';}
}
function tryReclaimStalePaymentLock(){
  const observed=readPaymentLockOwner();
  if(!observed||observed.hostname!==paymentStateHost||isProcessAlive(observed.pid))return false;
  try{fs.mkdirSync(paymentStateRecoveryPath,{mode:0o700});}
  catch(e){if(e.code==='EEXIST')return false;throw e;}
  const guardToken=crypto.randomBytes(16).toString('hex');
  const guardOwnerPath=path.join(paymentStateRecoveryPath,'owner.json');
  let guardWritten=false;
  try{
    fs.writeFileSync(guardOwnerPath,JSON.stringify({pid:process.pid,hostname:paymentStateHost,token:guardToken}),{flag:'wx',mode:0o600});
    guardWritten=true;
    const current=readPaymentLockOwner();
    if(!current||current.token!==observed.token||current.hostname!==paymentStateHost||isProcessAlive(current.pid))return false;
    try{fs.unlinkSync(paymentStateLockPath);}catch(e){if(e.code!=='ENOENT')throw e;}
    return true;
  }finally{
    if(guardWritten){
      const owner=JSON.parse(fs.readFileSync(guardOwnerPath,'utf8'));
      if(owner.token===guardToken){fs.unlinkSync(guardOwnerPath);fs.rmdirSync(paymentStateRecoveryPath);}
    }
  }
}
async function acquirePaymentStateLock(){
  const started=Date.now();
  const owner={pid:process.pid,hostname:paymentStateHost,token:crypto.randomBytes(16).toString('hex')};
  const ownerPath=file('.payment-state-owner-'+process.pid+'-'+owner.token);
  while(Date.now()-started<LOCK_WAIT_MS){
    fs.writeFileSync(ownerPath,JSON.stringify(owner),{flag:'wx',mode:0o600});
    try{
      fs.linkSync(ownerPath,paymentStateLockPath);
    }catch(e){
      try{fs.unlinkSync(ownerPath);}catch(cleanupError){if(cleanupError.code!=='ENOENT')throw cleanupError;}
      if(e.code!=='EEXIST')throw Object.assign(new Error('Cross-process payment-state locking is unavailable on DATA_DIR'),{status:503});
      if(tryReclaimStalePaymentLock())continue;
      await wait(20+crypto.randomInt(40));
      continue;
    }
    try{fs.unlinkSync(ownerPath);}catch(e){if(e.code!=='ENOENT')logErr('payment-lock-cleanup',e);}
    return function release(){
      const current=readPaymentLockOwner();
      if(!current)return;
      if(current.token!==owner.token)throw new Error('Payment-state lock ownership changed unexpectedly');
      fs.unlinkSync(paymentStateLockPath);
    };
  }
  throw Object.assign(new Error('Payment state is busy; retry the request shortly'),{status:503});
}
function replaceStateArray(target,name){
  const latest=fs.existsSync(file(name))?readJson(name,null):target.slice();
  if(!Array.isArray(latest))throw new Error('Invalid persisted payment state: '+name);
  target.length=0;
  for(const item of latest)target.push(item);
}
function recoverInterruptedProviderCalls(){
  let changed=false,now=Date.now();
  for(const permit of researchPermits){
    const hadProviderCalls=Array.isArray(permit.providerCalls),legacyInFlight=Number(permit.inFlight)||0;
    if(!hadProviderCalls)permit.providerCalls=[];
    for(const call of permit.providerCalls){
      if(call.status!=='in_flight')continue;
      const age=now-Date.parse(call.startedAt);
      const workerAlive=call.workerHost===paymentStateHost&&Number.isSafeInteger(call.workerPid)&&isProcessAlive(call.workerPid);
      if(workerAlive&&Number.isFinite(age)&&age<=AI_PROVIDER_TIMEOUT_MS+AI_ATTEMPT_RECOVERY_GRACE_MS)continue;
      call.status='needs_reconciliation';
      call.recoveredAt=new Date(now).toISOString();
      permit.status='needs_reconciliation';
      changed=true;
    }
    const inFlight=permit.providerCalls.filter(call=>call.status==='in_flight').length;
    if(permit.inFlight!==inFlight){permit.inFlight=inFlight;changed=true;}
    if(!hadProviderCalls&&legacyInFlight>0&&permit.status==='active'){
      permit.status='needs_reconciliation';permit.legacyInFlight=true;changed=true;
    }
    const code=activationCodes.find(item=>item.id===permit.codeId);
    if(permit.status==='active'&&code&&(code.consumedPermitIds||[]).includes(permit.id)){
      permit.status='completed';permit.endedAt=code.lastUsedAt||new Date(now).toISOString();changed=true;
    }
    if(permit.status==='active'&&permit.inFlight>0&&!permit.providerCalls.length){
      permit.status='needs_reconciliation';permit.legacyInFlight=true;changed=true;
    }
  }
  if(changed)saveResearchPermits();
}
function expireResearchPermits(now=Date.now()){
  let changed=false;
  for(const permit of researchPermits){
    if(permit.status!=='active'||permit.inFlight>0)continue;
    const last=Date.parse(permit.lastActivityAt),created=Date.parse(permit.createdAt);
    if(!Number.isFinite(last)||!Number.isFinite(created)||now-last>PERMIT_IDLE_MS||now-created>PERMIT_MAX_MS){
      permit.status='expired';permit.endedAt=new Date(now).toISOString();changed=true;
    }
  }
  if(changed)saveResearchPermits();
}
async function withPaymentStateLock(operation){
  const release=await acquirePaymentStateLock();
  try{
    replaceStateArray(paymentRequests,'payment-requests.json');
    replaceStateArray(activationCodes,'activation-codes.json');
    replaceStateArray(researchPermits,'research-permits.json');
    replaceStateArray(wallets,'wallets.json');
    replaceStateArray(transactions,'transactions.json');
    replaceStateArray(reserves,'wallet-reserves.json');
    replaceStateArray(coupons,'coupons.json');
    recoverInterruptedProviderCalls();
    const result=operation();
    if(result&&typeof result.then==='function')throw new Error('Payment-state transactions must not await external work');
    return result;
  }finally{release();}
}
const paymentStateReady=withPaymentStateLock(()=>({ok:true}));
function reservedResearchCount(codeId){
  return researchPermits.filter(p=>p.codeId===codeId&&['active','needs_reconciliation'].includes(p.status)).length;
}
function completePermitLocked(permit,code){
  if((code.consumedPermitIds||[]).includes(permit.id)){permit.status='completed';permit.endedAt=permit.endedAt||code.lastUsedAt||new Date().toISOString();return true;}
  if(code.used>=code.limit)return false;
  if(!Array.isArray(code.consumedPermitIds))code.consumedPermitIds=[];
  if(!Array.isArray(code.consumedResearchIds))code.consumedResearchIds=[];
  code.consumedPermitIds.push(permit.id);
  code.consumedResearchIds.push(permit.researchId);
  code.used++;
  if(code.used>=code.limit)code.status='used';
  code.lastUsedAt=new Date().toISOString();
  permit.status='completed';
  permit.endedAt=code.lastUsedAt;
  return true;
}
async function settleProviderCall(permitId,callId,status,responseText,usage){
  return withPaymentStateLock(()=>{
    const permit=researchPermits.find(item=>item.id===permitId);
    if(!permit)return {found:false};
    const call=(permit.providerCalls||[]).find(item=>item.id===callId);
    if(!call)return {found:false};
    if(call.status==='in_flight'){
      call.status=status;
      call.finishedAt=new Date().toISOString();
      if(status==='succeeded'){call.encryptedResponse=encryptCode(responseText);call.usage=usage||{input:0,output:0};}
      if(status==='needs_reconciliation'){
        call.recoveredAt=call.finishedAt;
        permit.status='needs_reconciliation';
      }
    }
    permit.inFlight=(permit.providerCalls||[]).filter(item=>item.status==='in_flight').length;
    permit.lastActivityAt=new Date().toISOString();
    saveResearchPermits();
    return {found:true,permitStatus:permit.status,callStatus:call.status};
  });
}
function createActivationCode(){
  let code;
  do{code=Array.from({length:6},()=>CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)]).join('');}
  while(activationCodes.some(c=>c.hash===activationCodeHash(code)));
  return code;
}
const DEFAULT_PRICES={single:50,package:150};
function prices(){const saved=readJson('prices.json',DEFAULT_PRICES);return {single:Number.isFinite(Number(saved.single))?Math.max(0,Number(saved.single)):50,package:Number.isFinite(Number(saved.package))?Math.max(0,Number(saved.package)):150};}
const saveUsers=()=>writeJson('users.json',users);
const saveWallets=()=>writeJson('wallets.json',wallets);
const saveTransactions=()=>writeJson('transactions.json',transactions);
const saveCoupons=()=>writeJson('coupons.json',coupons);
const saveResearchLog=()=>writeJson('research-log.json',researchLog);
const saveFreeResearches=()=>writeJson('admin-free-research.json',freeResearches);
const saveReserves=()=>writeJson('wallet-reserves.json',reserves);
function limited(key,max,windowMs) {
  const now=Date.now(),arr=(buckets.get(key)||[]).filter(t=>now-t<windowMs);
  if(arr.length>=max){buckets.set(key,arr);return true;}
  arr.push(now);buckets.set(key,arr);return false;
}
setInterval(()=>{
  const now=Date.now();
  for(const [k,v] of sessions) if(v<now) sessions.delete(k);
  let sessionsChanged=false;
  for(const [k,v] of userSessions) if(!v||v.expires<=now){userSessions.delete(k);sessionsChanged=true;}
  if(sessionsChanged)saveUserSessions();
  for(const [k,v] of oauthPending) if(v.expires<=now)oauthPending.delete(k);
  for(const [k,v] of buckets) if(!v.length || now-v[v.length-1]>3600000) buckets.delete(k);
},600000).unref();
function parseCookies(req) {
  const out={};
  for(const item of (req.headers.cookie||'').split(';')) {
    const i=item.indexOf('=');if(i<0)continue;
    try{out[item.slice(0,i).trim()]=decodeURIComponent(item.slice(i+1));}catch{}
  }
  return out;
}
const TELEGRAM_MEMBER_SESSION_MS=60*60*1000;
const TELEGRAM_MEMBER_CHECK_INTERVAL_MS=Math.min(5*60*1000,Math.max(1000,Number(process.env.TELEGRAM_MEMBER_CHECK_INTERVAL_MS)||5*60*1000));
const TELEGRAM_MEMBER_NEGATIVE_CACHE_MS=30*1000;
const TELEGRAM_MEMBERSHIP_CACHE_LIMIT=10000;
const telegramMembershipCache=new Map();
const telegramMembershipRequests=new Map();
function cacheTelegramMembership(id,entry){
  const now=Date.now();
  for(const [key,value] of telegramMembershipCache)if(value.expiresAt<=now)telegramMembershipCache.delete(key);
  if(!telegramMembershipCache.has(id)&&telegramMembershipCache.size>=TELEGRAM_MEMBERSHIP_CACHE_LIMIT){
    const oldest=telegramMembershipCache.keys().next().value;
    if(oldest!==undefined)telegramMembershipCache.delete(oldest);
  }
  telegramMembershipCache.set(id,entry);
}
function telegramSessionSignature(payload){
  const token=process.env.TELEGRAM_BOT_TOKEN;
  if(!token)return '';
  const key=crypto.createHash('sha256').update(token).digest();
  return crypto.createHmac('sha256',key).update(payload).digest('hex');
}
function telegramMemberSession(req){
  const value=parseCookies(req).abh_tg_member;
  if(!value)return null;
  const parts=value.split('.');
  if(parts.length!==2||!/^[a-f0-9]{64}$/.test(parts[1]))return null;
  const expected=Buffer.from(telegramSessionSignature(parts[0]),'hex');
  const actual=Buffer.from(parts[1],'hex');
  if(expected.length!==actual.length||!crypto.timingSafeEqual(expected,actual))return null;
  let session;
  try{session=JSON.parse(Buffer.from(parts[0],'base64url').toString('utf8'));}catch{return null;}
  const now=Date.now(),checkedAt=Number(session&&session.checkedAt)||0;
  if(!session||typeof session.id!=='string'||!/^\d+$/.test(session.id)||!Number.isFinite(session.expires)||session.expires<=now||checkedAt>now+60000)return null;
  return {id:session.id,expires:session.expires,checkedAt};
}
function telegramMemberId(req){
  const session=telegramMemberSession(req);
  return session?session.id:'';
}
function telegramMemberCookie(telegramId,req,expires=Date.now()+TELEGRAM_MEMBER_SESSION_MS,checkedAt=Date.now()){
  const payload=Buffer.from(JSON.stringify({id:String(telegramId),expires,checkedAt})).toString('base64url');
  const signature=telegramSessionSignature(payload);
  const secure=req.socket.encrypted||req.headers['x-forwarded-proto']==='https';
  return 'abh_tg_member='+encodeURIComponent(payload+'.'+signature)+'; HttpOnly; SameSite='+(secure?'None; Secure':'Lax')+'; Path=/; Max-Age='+Math.max(0,Math.floor((expires-Date.now())/1000));
}
function clearTelegramMemberCookie(req){
  const secure=req.socket.encrypted||req.headers['x-forwarded-proto']==='https';
  return 'abh_tg_member=; HttpOnly; SameSite='+(secure?'None; Secure':'Lax')+'; Path=/; Max-Age=0';
}
const telegramConfigured=()=>!!(process.env.TELEGRAM_BOT_TOKEN&&process.env.TELEGRAM_CHAT_ID);
async function telegramApi(method,payload){
  const token=process.env.TELEGRAM_BOT_TOKEN;
  if(!token)throw Object.assign(new Error('لم يتم إعداد تحقق Telegram على الخادم'),{status:503});
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),7000);
  try{
    let response;
    try{
      response=await fetch('https://api.telegram.org/bot'+token+'/'+method,{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload||{}),signal:controller.signal
      });
    }catch{
      throw Object.assign(new Error('تعذّر الاتصال بخدمة Telegram؛ لم يتم إثبات العضوية'),{status:503});
    }
    let result;
    try{result=await response.json();}catch{
      throw Object.assign(new Error('استجابة Telegram غير صالحة؛ لم يتم إثبات العضوية'),{status:502});
    }
    if(!response.ok||!result||result.ok!==true){
      const errorCode=Number.isInteger(result&&result.error_code)?result.error_code:0;
      throw Object.assign(new Error('رفضت Telegram طلب التحقق؛ تأكد من إعداد البوت وصلاحياته'),{status:502,telegramErrorCode:errorCode});
    }
    return result.result;
  }finally{clearTimeout(timer);}
}
async function verifyTelegramMemberSession(req,res){
  const session=telegramMemberSession(req);
  if(!session)return {verified:false,clearCookie:!!parseCookies(req).abh_tg_member};
  const now=Date.now();
  if(session.checkedAt&&now-session.checkedAt<TELEGRAM_MEMBER_CHECK_INTERVAL_MS)return {verified:true,id:session.id};
  const cached=telegramMembershipCache.get(session.id);
  let result=cached&&cached.expiresAt>now?cached:null;
  if(!result){
    let pending=telegramMembershipRequests.get(session.id);
    if(!pending){
      const numericId=Number(session.id);
      if(!Number.isSafeInteger(numericId))return {verified:false,clearCookie:true};
      pending=telegramApi('getChatMember',{chat_id:process.env.TELEGRAM_CHAT_ID,user_id:numericId}).then(member=>{
        if(!member||typeof member.status!=='string')throw Object.assign(new Error('أعادت Telegram بيانات عضوية غير صالحة؛ لم يتم السماح بالدخول'),{status:502});
        const checkedAt=Date.now(),active=['member','administrator','creator'].includes(member.status);
        const entry={active,checkedAt,expiresAt:checkedAt+(active?TELEGRAM_MEMBER_CHECK_INTERVAL_MS:TELEGRAM_MEMBER_NEGATIVE_CACHE_MS)};
        cacheTelegramMembership(session.id,entry);
        return entry;
      }).finally(()=>telegramMembershipRequests.delete(session.id));
      telegramMembershipRequests.set(session.id,pending);
    }
    result=await pending;
  }
  if(!result.active)return {verified:false,clearCookie:true};
  if(result.checkedAt!==session.checkedAt)appendSetCookie(res,telegramMemberCookie(session.id,req,session.expires,result.checkedAt));
  return {verified:true,id:session.id};
}
let telegramBotInfo=null,telegramBotInfoExpires=0,telegramBotInfoRequest=null;
async function telegramBot(){
  if(!telegramConfigured())return null;
  if(telegramBotInfo&&telegramBotInfoExpires>Date.now())return telegramBotInfo;
  if(!telegramBotInfoRequest){
    telegramBotInfoRequest=telegramApi('getMe').then(result=>{
      if(!result||!Number.isInteger(result.id)||typeof result.username!=='string'||!result.username)throw Object.assign(new Error('تعذّر تحديد حساب البوت من Telegram'),{status:502});
      telegramBotInfo={id:result.id,username:result.username};telegramBotInfoExpires=Date.now()+5*60*1000;return telegramBotInfo;
    }).finally(()=>{telegramBotInfoRequest=null;});
  }
  return telegramBotInfoRequest;
}
async function telegramLoginConfiguration(){
  const bot=await telegramBot();
  let chat;
  try{chat=await telegramApi('getChat',{chat_id:process.env.TELEGRAM_CHAT_ID});}
  catch(e){e.telegramStage=e.telegramStage||'chat_lookup_failed';throw e;}
  if(!chat||!['group','supergroup'].includes(chat.type)){
    throw Object.assign(new Error('معرّف Telegram لا يشير إلى جروب'),{status:503,telegramStage:'configured_chat_not_group'});
  }
  let botMembership;
  try{botMembership=await telegramApi('getChatMember',{chat_id:process.env.TELEGRAM_CHAT_ID,user_id:bot.id});}
  catch(e){e.telegramStage=e.telegramStage||'chat_lookup_failed';throw e;}
  if(!botMembership||!['administrator','creator'].includes(botMembership.status)){
    throw Object.assign(new Error('البوت ليس مسؤولًا في جروب Telegram'),{status:503,telegramStage:'bot_not_group_admin'});
  }
  return bot;
}
function verifiedTelegramIdentity(payload){
  const token=process.env.TELEGRAM_BOT_TOKEN;
  if(!token||!payload||typeof payload!=='object'||Array.isArray(payload))return '';
  if(Object.entries(payload).some(([,value])=>typeof value!=='string'&&typeof value!=='number'))return '';
  const hash=String(payload.hash||'');
  if(!/^[a-f0-9]{64}$/i.test(hash))return '';
  const authDate=Number(payload.auth_date),now=Math.floor(Date.now()/1000);
  if(!Number.isInteger(authDate)||authDate>now+60||now-authDate>600)return '';
  const telegramId=String(payload.id||'');
  if(!/^\d{1,20}$/.test(telegramId))return '';
  const checkString=Object.keys(payload).filter(key=>key!=='hash').sort().map(key=>key+'='+String(payload[key])).join('\n');
  const secret=crypto.createHash('sha256').update(token).digest();
  const expected=crypto.createHmac('sha256',secret).update(checkString).digest();
  const supplied=Buffer.from(hash,'hex');
  return supplied.length===expected.length&&crypto.timingSafeEqual(supplied,expected)?telegramId:'';
}
const isAdmin=req=>{const t=parseCookies(req).abh_admin;return !!(t&&sessions.get(t)>Date.now());};
const clientIp=req=>req.socket.remoteAddress||'local';
function cleanQuestions(list, previous=[]) {
  if(!Array.isArray(list))throw Object.assign(new Error('صيغة الأسئلة غير صالحة'),{status:400});
  const old=new Map(previous.map(q=>[String(q.id),q]));
  const seen=new Set();
  return list.map(q=>{
    if(!q || typeof q!=='object' || typeof q.text!=='string' || !q.text.trim())throw Object.assign(new Error('نص السؤال الرئيسي مطلوب'),{status:400});
    const id=q.id && !seen.has(String(q.id))?String(q.id):stableId('q',q.text);seen.add(id);
    const prior=old.get(id);
    // Omitted subs preserve old children; explicit [] requests deletion.
    const rawSubs=q.subs===undefined?(prior&&Array.isArray(prior.subs)?prior.subs:[]):q.subs;
    if(!Array.isArray(rawSubs))throw Object.assign(new Error('صيغة الأسئلة الفرعية غير صالحة'),{status:400});
    const subSeen=new Set();
    const subs=rawSubs.map(s=>{
      if(typeof s==='string')s={text:s};
      if(!s || typeof s.text!=='string' || !s.text.trim())throw Object.assign(new Error('نص السؤال الفرعي مطلوب'),{status:400});
      const sid=s.id&&!subSeen.has(String(s.id))?String(s.id):stableId('s',s.text);subSeen.add(sid);
      return {...s,id:sid,text:s.text};
    });
    return {...(prior||{}),...q,id,text:q.text,subs};
  });
}
function loadQuestions() {
  let seeded={};
  try{seeded=JSON.parse(fs.readFileSync(path.join(__dirname,'seed','questions.json'),'utf8'));}
  catch(e){if(e.code!=='ENOENT')throw e;}
  const saved=readJson('questions.json',{});
  const merged={...seeded,...saved};
  Object.keys(merged).forEach(key=>{
    if(Array.isArray(merged[key])) merged[key]=cleanQuestions(merged[key],[]);
  });
  return merged;
}
const VALID_KEY=/^[a-z_]{2,30}(:[a-z]{2})?$/;
const TRACK_SUBJECT_KEYS={
  medicine:['arabic','english','history','physics','math'],
  engineering:['arabic','english','history','cs_ai','chemistry'],
  business:['arabic','english','history','accounting','business'],
  arts:['arabic','english','history','psychology','second_language:fr','second_language:es','second_language:it','second_language:de']
};
const VALID_TRACKS=new Set(Object.keys(TRACK_SUBJECT_KEYS));
const validCatalogScope=(trackId,subjectKey)=>
  VALID_KEY.test(subjectKey)&&Object.values(TRACK_SUBJECT_KEYS).some(subjects=>subjects.includes(subjectKey))&&
  (trackId==='all'||(VALID_TRACKS.has(trackId)&&TRACK_SUBJECT_KEYS[trackId].includes(subjectKey)));
function loadResearchCatalog(){
  const saved=readJson('research-catalog.json',null);
  if(saved!==null){
    if(!saved||!Array.isArray(saved.titles))throw new Error('بيانات عناوين الأبحاث غير صالحة');
    return saved;
  }
  const questions=loadQuestions(),titles=[];
  for(const [subjectKey,list] of Object.entries(questions)){
    if(!Array.isArray(list))continue;
    for(const question of list){
      titles.push({
        id:stableId('title',subjectKey+':'+question.id),
        trackId:'all',subjectKey,title:question.text,
        mainQuestionIds:[String(question.id)],createdAt:new Date().toISOString(),legacy:true
      });
    }
  }
  const migrated={version:1,titles};
  writeJson('research-catalog.json',migrated);
  return migrated;
}
const saveResearchCatalog=catalog=>writeJson('research-catalog.json',catalog);
function syncResearchCatalogQuestions(subjectKey,list){
  const catalog=loadResearchCatalog(),validIds=new Set(list.map(question=>String(question.id)));
  let changed=false;
  for(const title of catalog.titles){
    if(title.subjectKey!==subjectKey||!Array.isArray(title.mainQuestionIds))continue;
    const filtered=title.mainQuestionIds.filter(id=>validIds.has(String(id)));
    if(filtered.length!==title.mainQuestionIds.length){title.mainQuestionIds=filtered;changed=true;}
  }
  const linked=new Set(catalog.titles.filter(title=>title.subjectKey===subjectKey)
    .flatMap(title=>Array.isArray(title.mainQuestionIds)?title.mainQuestionIds.map(String):[]));
  for(const question of list){
    if(linked.has(String(question.id)))continue;
    catalog.titles.push({
      id:crypto.randomUUID(),trackId:'all',subjectKey,title:question.text,
      mainQuestionIds:[String(question.id)],createdAt:new Date().toISOString(),legacy:true
    });
    changed=true;
  }
  if(changed)saveResearchCatalog(catalog);
}
const MIME={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.json':'application/json; charset=utf-8','.png':'image/png'};
function send(res,status,body,headers={}) {
  if(res.headersSent)return;
  const h={'X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer','Cache-Control':'no-store',...headers};
  const previousCookies=res.getHeader('Set-Cookie');
  if(previousCookies!==undefined){
    const prior=Array.isArray(previousCookies)?previousCookies:[previousCookies];
    const outgoing=h['Set-Cookie']===undefined?[]:Array.isArray(h['Set-Cookie'])?h['Set-Cookie']:[h['Set-Cookie']];
    h['Set-Cookie']=prior.concat(outgoing);
  }
  if(body!==null && typeof body==='object' && !Buffer.isBuffer(body)) {h['Content-Type']='application/json; charset=utf-8';body=JSON.stringify(body);}
  res.writeHead(status,h);res.end(body);
}
function appendSetCookie(res,cookie){
  const current=res.getHeader('Set-Cookie');
  const cookies=current===undefined?[]:Array.isArray(current)?current:[current];
  res.setHeader('Set-Cookie',cookies.concat(cookie));
}
function readBody(req,max) {
  return new Promise((resolve,reject)=>{
    let size=0,failed=false;const chunks=[];
    req.on('data',c=>{if(failed)return;size+=c.length;if(size>max){failed=true;reject(Object.assign(new Error('الطلب كبير جدًا'),{status:413}));return;}chunks.push(c);});
    req.on('end',()=>{if(failed)return;try{resolve(chunks.length?(JSON.parse(Buffer.concat(chunks).toString('utf8'))||{}):{});}catch{reject(Object.assign(new Error('JSON غير صالح'),{status:400}));}});
    req.on('error',reject);
  });
}
async function readObjectBodySafe(req,max){
  const b=await readBody(req,max);
  if(!b||typeof b!=='object'||Array.isArray(b))throw Object.assign(new Error('صيغة الطلب غير صالحة'),{status:400});
  return b;
}
function allowedOrigin(req) {
  const origin=req.headers.origin;if(!origin)return false;
  if(APP_ORIGINS.has(origin))return true;
  try{return new URL(origin).host===req.headers.host;}catch{return false;}
}
function corsHeaders(req) {
  if(!allowedOrigin(req))return {};
  return {'Access-Control-Allow-Origin':req.headers.origin,'Access-Control-Allow-Credentials':'true','Access-Control-Allow-Methods':'GET, POST, PUT, DELETE, OPTIONS','Access-Control-Allow-Headers':'Content-Type','Vary':'Origin'};
}
function scrub(value) {
  let text=String(value??'');
  for(const k of [cfg.apiKey,...Object.values(cfg.apiKeys),process.env.ANTHROPIC_API_KEY,process.env.OPENAI_API_KEY,process.env.GEMINI_API_KEY,process.env.TELEGRAM_BOT_TOKEN,process.env.ADMIN_PASSWORD].filter(Boolean))text=text.split(k).join('[مخفي]');
  return text.replace(/sk-ant-[A-Za-z0-9_-]+/g,'[مخفي]');
}
const errors=[];
function logErr(scope,e){errors.unshift({at:new Date().toISOString(),scope,message:scrub(e.message)});errors.length=Math.min(errors.length,30);}
const TELEGRAM_LOG_STAGES=new Set([
  'configuration_missing','bot_lookup_failed','chat_lookup_failed','configured_chat_not_group',
  'bot_not_group_admin','identity_invalid','membership_lookup_failed',
  'membership_not_active','membership_recheck_failed'
]);
const TELEGRAM_LOG_DETAILS=new Set(['network','invalid_response','member','administrator','creator','left','kicked','restricted','banned','other']);
function logTelegram(stage,detail){
  const safeStage=TELEGRAM_LOG_STAGES.has(stage)?stage:'telegram_failure';
  const safeDetail=Number.isInteger(detail)&&detail>0?'telegram_api_'+detail:TELEGRAM_LOG_DETAILS.has(detail)?detail:'';
  errors.unshift({at:new Date().toISOString(),scope:'telegram',message:safeStage+(safeDetail?' ('+safeDetail+')':'')});
  errors.length=Math.min(errors.length,30);
}
function telegramFailureDetail(error){
  if(Number.isInteger(error&&error.telegramErrorCode)&&error.telegramErrorCode>0)return error.telegramErrorCode;
  if(error&&error.status===503)return 'network';
  if(error&&error.status===502)return 'invalid_response';
  return '';
}

function walletFor(userId){let w=wallets.find(x=>x.userId===userId);if(!w){w={userId,balance:0,reserved:0};wallets.push(w);saveWallets();}return w;}
function currentUser(req){
  const token=parseCookies(req).abh_user,session=token&&userSessions.get(crypto.createHash('sha256').update(token).digest('hex'));
  if(!session||session.expires<=Date.now())return null;
  const telegramId=telegramMemberId(req);
  if(!telegramId||session.telegramId&&session.telegramId!==telegramId)return null;
  if(!session.telegramId){session.telegramId=telegramId;saveUserSessions();}
  return users.find(user=>user.id===session.userId)||null;
}
function setUserCookie(res,req,user){
  const telegramId=telegramMemberId(req);
  if(!telegramId)throw Object.assign(new Error('يلزم التحقق من هوية Telegram قبل إنشاء جلسة الطالب'),{status:403});
  const token=crypto.randomBytes(32).toString('hex'),expires=Date.now()+SESSION_MS;
  userSessions.set(crypto.createHash('sha256').update(token).digest('hex'),{userId:user.id,telegramId,expires});
  saveUserSessions();const secure=req.socket.encrypted||req.headers['x-forwarded-proto']==='https';
  return {'Set-Cookie':'abh_user='+token+'; HttpOnly; SameSite='+(secure?'None; Secure':'Lax')+'; Path=/; Max-Age='+SESSION_MS/1000};
}
function publicUser(user){return {id:user.id,name:user.name,phone:user.phone||'',parentPhone:user.parentPhone||'',governorate:user.governorate||'',email:user.email||'',provider:user.provider,hasPassword:!!(user.salt&&user.hash)};}
async function oauthJson(url,options){
  let response;
  try{response=await fetch(url,options);}catch{throw new Error('تعذّر الاتصال بمزوّد تسجيل الدخول');}
  if(!response.ok)throw new Error('رفض مزوّد تسجيل الدخول الطلب');
  let data;
  try{data=await response.json();}catch{throw new Error('استجابة مزوّد تسجيل الدخول غير صالحة');}
  if(!data||typeof data!=='object')throw new Error('استجابة مزوّد تسجيل الدخول غير صالحة');
  return data;
}
async function loadOAuthProfile(provider,config,pending,code){
  let token,profile,email='';
  if(provider==='google'){
    const tokenData=await oauthJson('https://oauth2.googleapis.com/token',{
      method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},
      body:new URLSearchParams({code,client_id:config.clientId,client_secret:config.clientSecret,redirect_uri:pending.redirectUri,grant_type:'authorization_code',code_verifier:pending.verifier})
    });
    token=tokenData.access_token;
    if(typeof token!=='string'||!token)throw new Error('استجابة رمز Google غير صالحة');
    profile=await oauthJson('https://openidconnect.googleapis.com/v1/userinfo',{headers:{authorization:'Bearer '+token}});
    if(typeof profile.sub!=='string'||!profile.sub)throw new Error('هوية Google غير صالحة');
    if(profile.email_verified===true)email=normalizeEmail(profile.email);
    return {id:profile.sub,name:profile.name,email,emailVerified:!!email};
  }
  if(provider==='facebook'){
    const tokenUrl=new URL('https://graph.facebook.com/v27.0/oauth/access_token');
    tokenUrl.search=new URLSearchParams({client_id:config.clientId,client_secret:config.clientSecret,redirect_uri:pending.redirectUri,code,format:'json'}).toString();
    const tokenData=await oauthJson(tokenUrl,{});
    token=tokenData.access_token;
    if(typeof token!=='string'||!token)throw new Error('استجابة رمز Facebook غير صالحة');
    profile=await oauthJson('https://graph.facebook.com/v27.0/me?fields=id%2Cname%2Cemail',{headers:{authorization:'Bearer '+token}});
    if((typeof profile.id!=='string'&&typeof profile.id!=='number')||!String(profile.id))throw new Error('هوية Facebook غير صالحة');
    email=normalizeEmail(profile.email);
    return {id:String(profile.id),name:profile.name,email,emailVerified:false};
  }
  const tokenData=await oauthJson('https://github.com/login/oauth/access_token',{
    method:'POST',headers:{accept:'application/json','content-type':'application/x-www-form-urlencoded'},
    body:new URLSearchParams({client_id:config.clientId,client_secret:config.clientSecret,code,redirect_uri:pending.redirectUri})
  });
  token=tokenData.access_token;
  if(typeof token!=='string'||!token)throw new Error('استجابة رمز GitHub غير صالحة');
  const headers={authorization:'Bearer '+token,accept:'application/vnd.github+json','x-github-api-version':'2022-11-28'};
  profile=await oauthJson('https://api.github.com/user',{headers});
  if((typeof profile.id!=='string'&&typeof profile.id!=='number')||!String(profile.id))throw new Error('هوية GitHub غير صالحة');
  const emails=await oauthJson('https://api.github.com/user/emails',{headers});
  if(Array.isArray(emails)){
    const primary=emails.find(item=>item&&item.primary&&item.verified&&typeof item.email==='string');
    if(primary)email=normalizeEmail(primary.email);
  }
  return {id:String(profile.id),name:profile.name||profile.login,email,emailVerified:!!email};
}
function sameSecret(a,b){
  const left=Buffer.from(String(a||'')),right=Buffer.from(String(b||''));
  return left.length===right.length&&crypto.timingSafeEqual(left,right);
}
function verifyUserPassword(user,password){
  return !!(user&&user.salt&&user.hash&&sameSecret(hashPw(password,user.salt),user.hash));
}
async function handleOAuthCallback(req,res,url,provider){
  const config=oauthConfig(provider),state=url.searchParams.get('state')||'',cookieState=parseCookies(req)['abh_oauth_'+provider]||'';
  const pending=oauthPending.get(state);
  if(state)oauthPending.delete(state);
  const redirectError=code=>send(res,302,null,{Location:'/?oauthError='+encodeURIComponent(code)+'#/login','Set-Cookie':oauthCookie(provider,'',req,true)});
  if(url.searchParams.has('error'))return redirectError('oauth_denied');
  if(!config||!pending||pending.provider!==provider||pending.expires<=Date.now()||!sameSecret(state,cookieState)||! /^[a-f0-9]{64}$/.test(state))return redirectError('oauth_state');
  const code=url.searchParams.get('code')||'';
  if(!code||code.length>4096)return redirectError('oauth_failed');
  try{
    const identity=await loadOAuthProfile(provider,config,pending,code);
    if(!identity.id)return redirectError('oauth_failed');
    const matching=users.filter(user=>user.oauthIdentities&&user.oauthIdentities[provider]===identity.id);
    if(matching.length>1)return redirectError('oauth_conflict');
    let user=matching[0];
    if(!user){
      if(identity.email&&users.some(existing=>normalizeEmail(existing.email)===identity.email))return redirectError('oauth_conflict');
      user={
        id:crypto.randomUUID(),name:String(identity.name||'طالب').trim().slice(0,100)||'طالب',
        email:identity.email, emailVerified:identity.emailVerified, provider:'oauth',
        oauthIdentities:{[provider]:identity.id},createdAt:new Date().toISOString()
      };
      users.push(user);saveUsers();await withPaymentStateLock(()=>walletFor(user.id));
    }
    const studentCookie=setUserCookie(res,req,user)['Set-Cookie'];
    return send(res,302,null,{Location:'/#/', 'Set-Cookie':[oauthCookie(provider,'',req,true),studentCookie]});
  }catch{
    logErr('oauth',new Error('OAuth callback failed for '+provider));
    return redirectError('oauth_failed');
  }
}
async function callProvider(body) {
  const key = activeKey();
  if (!key) {
    throw Object.assign(
      new Error('الذكاء الاصطناعي غير مُعدّ. أضف مفتاح API على الخادم.'),
      { status: 503 }
    );
  }

  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 120000);
  let response;

  try {
    const messages = [];

    if (body.system) {
      messages.push({ role: 'system', content: body.system });
    }

    for (const msg of (body.messages || [])) {
      messages.push({
        role: msg.role,
        content: Array.isArray(msg.content)
          ? msg.content.map(x => x.text || '').join('\n')
          : msg.content
      });
    }

    if(cfg.provider==='anthropic'){
      response=await fetch((process.env.ANTHROPIC_BASE_URL||UPSTREAM).replace(/\/+$/,'')+'/v1/messages',{
        method:'POST',signal:ctl.signal,headers:{'Content-Type':'application/json','x-api-key':key,'anthropic-version':'2023-06-01'},
        body:JSON.stringify({model:cfg.model,max_tokens:body.max_tokens||cfg.maxTokens,system:body.system||'',messages:(body.messages||[]).map(m=>({role:m.role==='assistant'?'assistant':'user',content:m.content}))})
      });
    }else if(cfg.provider==='openai'){
      const base=(process.env.OPENAI_BASE_URL||'https://api.openai.com/v1').replace(/\/+$/,'');
      response=await fetch(base+'/chat/completions',{method:'POST',signal:ctl.signal,headers:{'Content-Type':'application/json','Authorization':'Bearer '+key},body:JSON.stringify({model:cfg.model,messages,max_tokens:body.max_tokens||cfg.maxTokens})});
    }else{
      const base=(process.env.GEMINI_BASE_URL||'https://generativelanguage.googleapis.com/v1beta/openai').replace(/\/+$/,'');
      response=await fetch(base+'/chat/completions',{method:'POST',signal:ctl.signal,headers:{'Content-Type':'application/json','Authorization':'Bearer '+key},body:JSON.stringify({model:cfg.model,messages,max_tokens:body.max_tokens||cfg.maxTokens})});
    }
  } catch (e) {
    clearTimeout(timer);
    throw Object.assign(
      new Error(e.name === 'AbortError'
        ? 'انتهت مهلة الاتصال.'
        : 'تعذّر الاتصال بخدمة الذكاء الاصطناعي.'),
      { status: 502, outcomeUnknown: true }
    );
  }

  let raw;
  try {
    raw = await response.text();
  } catch {
    throw Object.assign(
      new Error('تعذّر قراءة استجابة خدمة الذكاء الاصطناعي.'),
      { status: 502, outcomeUnknown: true }
    );
  } finally {
    clearTimeout(timer);
  }

  let data = {};
  try {
    if (!raw) throw new Error('Empty provider response');
    const parsed = JSON.parse(raw);
    data = parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    if (response.ok) {
      throw Object.assign(
        new Error('تعذّر قراءة استجابة خدمة الذكاء الاصطناعي.'),
        { status: 502, outcomeUnknown: true }
      );
    }
  }

  if (!response.ok) {
    const messages = {
      401: 'مفتاح API غير صحيح.',
      403: 'المفتاح لا يملك الصلاحية.',
      404: 'النموذج غير موجود.',
      429: 'تم تجاوز حد الاستخدام.'
    };

    throw Object.assign(
      new Error(messages[response.status] ||
        'خطأ من OpenAI (' + response.status + ').'),
      {
        status: response.status === 429 ? 429 : 502,
        outcomeUnknown: response.status === 408 || response.status === 425 || response.status >= 500
      }
    );
  }

  const usage = data.usage || {};

  cfg.usage.calls++;
  cfg.usage.inputTokens += usage.prompt_tokens || usage.input_tokens || 0;
  cfg.usage.outputTokens += usage.completion_tokens || usage.output_tokens || 0;
  saveCfg();

  const text=cfg.provider==='anthropic'?((data.content||[]).map(x=>x.text||'').join('').trim()):(data.choices?.[0]?.message?.content||'');
  return {
    content: [{type:'text',text}],
    usage: {
      input_tokens: usage.prompt_tokens || usage.input_tokens || 0,
      output_tokens: usage.completion_tokens || usage.output_tokens || 0
    }
  };
}
function freeResearchInput(body){
  const trackId=String(body.trackId||''),subjectKey=String(body.subjectKey||'');
  if(!validCatalogScope(trackId,subjectKey))throw Object.assign(new Error('اختر مسارًا ومادة صالحين'),{status:400});
  const catalog=loadResearchCatalog(),questions=loadQuestions();
  const titleId=String(body.titleId||''),mainQuestionId=String(body.mainQuestionId||'');
  const titleRecord=titleId&&catalog.titles.find(item=>item.id===titleId);
  if(titleId&&(!titleRecord||titleRecord.subjectKey!==subjectKey||(titleRecord.trackId!=='all'&&titleRecord.trackId!==trackId)))throw Object.assign(new Error('عنوان البحث لا يتبع المسار والمادة المحددين'),{status:400});
  const title=titleRecord?titleRecord.title:String(body.title||'').trim();
  if(typeof title!=='string'||title.trim().length<3||title.length>3000)throw Object.assign(new Error('عنوان البحث مطلوب ويجب ألا يتجاوز 3000 حرف'),{status:400});
  const availableQuestions=Array.isArray(questions[subjectKey])?questions[subjectKey]:[];
  const mainRecord=mainQuestionId&&availableQuestions.find(item=>String(item.id)===mainQuestionId);
  if(mainQuestionId&&(!titleRecord||!Array.isArray(titleRecord.mainQuestionIds)||!titleRecord.mainQuestionIds.map(String).includes(mainQuestionId)||!mainRecord))throw Object.assign(new Error('السؤال الرئيسي غير مرتبط بعنوان البحث المختار'),{status:400});
  const mainQuestion=mainRecord?mainRecord.text:String(body.mainQuestion||'').trim();
  if(typeof mainQuestion!=='string'||mainQuestion.trim().length<5||mainQuestion.length>4000)throw Object.assign(new Error('السؤال الرئيسي مطلوب ويجب ألا يتجاوز 4000 حرف'),{status:400});
  const rawSubQuestions=body.subQuestions===undefined&&mainRecord?(mainRecord.subs||[]).map(item=>item.text):body.subQuestions;
  if(!Array.isArray(rawSubQuestions)||rawSubQuestions.length<1||rawSubQuestions.length>30)throw Object.assign(new Error('أضف من سؤال فرعي واحد إلى 30 سؤالًا'),{status:400});
  const seen=new Set(),subQuestions=rawSubQuestions.map(value=>{
    const text=typeof value==='string'?value.trim():'',normalized=text.toLocaleLowerCase();
    if(text.length<3||text.length>2000)throw Object.assign(new Error('كل سؤال فرعي يجب أن يكون بين 3 و2000 حرف'),{status:400});
    if(seen.has(normalized))throw Object.assign(new Error('لا تكرر السؤال الفرعي نفسه'),{status:400});
    seen.add(normalized);return text;
  });
  const targetWords=Number(body.targetWords);
  if(!Number.isInteger(targetWords)||targetWords<200||targetWords>10000)throw Object.assign(new Error('عدد الكلمات يجب أن يكون بين 200 و10000'),{status:400});
  const subjectParts=subjectKey.split(':');
  return {
    trackId,subjectKey,subjectId:subjectParts[0],
    secondLanguageId:subjectParts[1]||'',
    titleId:titleRecord?titleRecord.id:'',title,mainQuestionId:mainRecord?String(mainRecord.id):'',
    mainQuestion,subQuestions,targetWords
  };
}
function parseFreeResearchResponse(raw,input){
  const fenced=String(raw||'').match(/```(?:json)?\s*([\s\S]*?)```/i);
  const text=fenced?fenced[1]:String(raw||'');
  const start=text.indexOf('{'),end=text.lastIndexOf('}');
  let parsed;
  try{if(start<0||end<=start)throw new Error('missing object');parsed=JSON.parse(text.slice(start,end+1));}
  catch{throw Object.assign(new Error('تعذّر تحليل استجابة إنشاء البحث المجاني'),{status:502});}
  if(!parsed||!Array.isArray(parsed.sections)||parsed.sections.length<1||parsed.sections.length>30)throw Object.assign(new Error('بنية البحث الناتج غير صالحة'),{status:502});
  const sections=parsed.sections.map((section,index)=>{
    const heading=typeof section.heading==='string'?section.heading.trim():'',body=typeof section.body==='string'?section.body.trim():'';
    if(!heading||!body||heading.length>300||body.length>50000)throw Object.assign(new Error('أحد أقسام البحث الناتج غير صالح'),{status:502});
    return {id:'free-section-'+(index+1),kind:'subject',heading,body,targetWords:0};
  });
  return {
    title:input.title,mainQuestion:input.mainQuestion,language:input.secondLanguageId?({fr:'fr',es:'es',it:'it',de:'de'}[input.secondLanguageId]||'ar'):'ar',
    sections,references:Array.isArray(parsed.references)?parsed.references.filter(item=>typeof item==='string').slice(0,30):[],
    notices:[]
  };
}
async function generateFreeResearch(input){
  const system='أنت مساعد أكاديمي يكتب مسودات أبحاث تعليمية باللغة العربية. لا تختلق مراجع أو إحصاءات أو حقائق غير مؤكدة. أعد JSON صالحًا فقط.';
  const user='[ADMIN_FREE_RESEARCH]\nاكتب بحثًا تعليميًا متكاملًا بطول يقارب '+input.targetWords+' كلمة.\nعنوان البحث (انقله حرفيًا دون تعديل): '+input.title+
    '\nالسؤال الرئيسي (انقله حرفيًا دون تعديل): '+input.mainQuestion+
    '\nالمسار: '+input.trackId+'؛ المادة: '+input.subjectKey+
    '\nالأسئلة الفرعية التي يجب أن يغطيها البحث:\n'+input.subQuestions.map((question,index)=>(index+1)+'. '+question).join('\n')+
    '\nأعد JSON فقط بهذا الشكل: {"sections":[{"heading":"عنوان القسم","body":"نص القسم"}],"references":[]}';
  const response=await callProvider({
    model:cfg.model,max_tokens:Math.min(8000,Math.max(cfg.maxTokens,Math.ceil(input.targetWords*1.6))),
    system,messages:[{role:'user',content:user}]
  });
  const text=(response.content||[]).filter(item=>item.type==='text').map(item=>item.text).join('').trim();
  const content=parseFreeResearchResponse(text,input);
  return {content,wordCount:content.sections.reduce((sum,section)=>sum+section.body.split(/\s+/).filter(Boolean).length,0)};
}
async function api(req,res,url) {
  const p=url.pathname,m=req.method;
  await paymentStateReady;
  if(req.headers.origin&&!allowedOrigin(req))return send(res,403,{error:'مصدر غير مسموح'});
  for(const [k,v] of Object.entries(corsHeaders(req)))res.setHeader(k,v);
  if(m==='OPTIONS')return send(res,204,'');
  if(m!=='GET'&&!req.headers.origin)return send(res,403,{error:'يجب إرسال الطلب من الموقع المسموح'});
  const telegramPublicRoute=
    p==='/api/telegram/status'&&m==='GET'||
    p==='/api/telegram/config'&&m==='GET'||
    p==='/api/telegram/verify'&&m==='POST'||
    p==='/api/telegram/logout'&&m==='POST';
  const publicBootstrapRoute=['/api/status','/api/settings','/api/prices'].includes(p)&&m==='GET';
  const adminQuestionsRoute=p==='/api/questions'&&m==='GET'&&isAdmin(req);
  const requiresTelegramMembership=!p.startsWith('/api/admin/')&&!telegramPublicRoute&&!publicBootstrapRoute&&!adminQuestionsRoute;
  if(requiresTelegramMembership){
    let membership;
    try{membership=await verifyTelegramMemberSession(req,res);}
    catch(e){logTelegram('membership_recheck_failed',telegramFailureDetail(e));return send(res,e.status||503,{error:'تعذّر إعادة التحقق من عضوية Telegram؛ حاول مرة أخرى'});}
    if(!membership.verified){
      if(membership.clearCookie)appendSetCookie(res,clearTelegramMemberCookie(req));
      return send(res,403,{error:'يلزم التحقق من عضويتك في جروب أبحاثي عبر Telegram أولًا'});
    }
  }
  if(p==='/api/telegram/status'&&m==='GET'){
    if(!telegramConfigured())return send(res,200,{configured:false,verified:false});
    try{
      const membership=await verifyTelegramMemberSession(req,res);
      if(!membership.verified&&membership.clearCookie)appendSetCookie(res,clearTelegramMemberCookie(req));
      return send(res,200,{configured:true,verified:membership.verified});
    }catch(e){
      logTelegram('membership_recheck_failed',telegramFailureDetail(e));
      return send(res,e.status||503,{configured:true,verified:false,error:'تعذّر إعادة التحقق من عضوية Telegram'});
    }
  }
  if(p==='/api/telegram/config'&&m==='GET'){
    if(!telegramConfigured()){logTelegram('configuration_missing');return send(res,503,{configured:false,error:'تحقق Telegram غير مُعدّ على الخادم'});}
    try{
      const bot=await telegramLoginConfiguration();
      return send(res,200,{configured:true,botUsername:bot.username});
    }catch(e){
      const stage=e.telegramStage||'bot_lookup_failed';
      const detail=stage==='configured_chat_not_group'||stage==='bot_not_group_admin'?'':telegramFailureDetail(e);
      logTelegram(stage,detail);
      return send(res,e.status||503,{configured:false,error:stage==='configured_chat_not_group'?'إعداد Telegram غير صحيح: معرّف الجروب لا يشير إلى مجموعة.':'إعداد Telegram غير مكتمل: تحقق من البوت وصلاحياته في الجروب.'});
    }
  }
  if(p==='/api/telegram/verify'&&m==='POST'){
    if(!telegramConfigured())return send(res,503,{error:'تحقق Telegram غير مُعدّ على الخادم؛ لم يتم السماح بالدخول'});
    if(limited('telegram-verify:'+clientIp(req),20,60000))return send(res,429,{error:'طلبات تحقق كثيرة؛ انتظر قليلًا ثم حاول مرة أخرى'});
    const payload=await readObjectBodySafe(req,16384),telegramId=verifiedTelegramIdentity(payload);
    if(!telegramId){logTelegram('identity_invalid');return send(res,401,{error:'تعذّر التحقق من هوية Telegram؛ أعد تسجيل الدخول من نافذة Telegram'});}
    if(limited('telegram-user-verify:'+telegramId,5,60000))return send(res,429,{error:'طلبات تحقق متكررة لهذا الحساب؛ انتظر قليلًا'});
    const numericId=Number(telegramId);
    if(!Number.isSafeInteger(numericId))return send(res,400,{error:'معرّف حساب Telegram غير صالح'});
    let member;
    try{member=await telegramApi('getChatMember',{chat_id:process.env.TELEGRAM_CHAT_ID,user_id:numericId});}
    catch(e){logTelegram('membership_lookup_failed',telegramFailureDetail(e));return send(res,e.status||502,{error:'تعذّر فحص العضوية في جروب Telegram؛ تحقق من إعداد الجروب وصلاحيات البوت.'});}
    if(!member||typeof member.status!=='string'){logTelegram('membership_lookup_failed','invalid_response');return send(res,502,{error:'أعادت Telegram بيانات عضوية غير صالحة؛ لم يتم السماح بالدخول'});}
    if(!['member','administrator','creator'].includes(member.status)){
      const status=['left','kicked','restricted','banned'].includes(member.status)?member.status:'other';
      logTelegram('membership_not_active',status);
      return send(res,403,{verified:false,error:member.status==='left'||member.status==='kicked'?'لم يتم العثور على عضوية نشطة في جروب أبحاثي. انضم إلى الجروب ثم أعد التحقق.':'حالة عضوية Telegram غير مقبولة.'});
    }
    const checkedAt=Date.now();
    cacheTelegramMembership(telegramId,{active:true,checkedAt,expiresAt:checkedAt+TELEGRAM_MEMBER_CHECK_INTERVAL_MS});
    return send(res,200,{ok:true,verified:true},{'Set-Cookie':telegramMemberCookie(telegramId,req,checkedAt+TELEGRAM_MEMBER_SESSION_MS,checkedAt)});
  }
  if(p==='/api/telegram/logout'&&m==='POST'){
    const secure=req.socket.encrypted||req.headers['x-forwarded-proto']==='https';
    return send(res,200,{ok:true},{'Set-Cookie':'abh_tg_member=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0'+(secure?'; Secure':'')});
  }
  if(p==='/api/status'&&m==='GET')return send(res,200,{aiReady:!!activeKey()});
  if(p==='/api/settings'&&m==='GET')return send(res,200,{words:cfg.words,oauth:{google:!!oauthConfig('google'),facebook:!!oauthConfig('facebook'),github:!!oauthConfig('github')}});
  if(p==='/api/prices'&&m==='GET')return send(res,200,prices());
  if(p==='/api/pricing/quote'&&m==='POST'){
    const b=await readBody(req,4096),mode=b.mode==='package'?'package':'single',code=String(b.coupon||'').trim().toUpperCase(),gross=prices()[mode],now=new Date();
    const coupon=code?coupons.find(c=>c.code===code&&c.active&&c.kind===mode):null;
    if(code&&!coupon)return send(res,400,{error:'الكود غير صالح لهذا النوع'});
    if(coupon&&((coupon.start&&now<new Date(coupon.start))||(coupon.end&&now>new Date(coupon.end))))return send(res,400,{error:'الكود خارج فترة الصلاحية'});
    if(coupon&&coupon.uses>=coupon.usageLimit)return send(res,400,{error:'اكتمل عدد استخدامات الكود'});
    const discount=coupon?Math.max(0,Math.min(gross,Number(coupon.amount)||0)):0;
    return send(res,200,{mode,gross,discount,final:Math.max(0,gross-discount)});
  }
  if(p==='/api/questions'&&m==='GET'){
    const questions=loadQuestions(),catalog=loadResearchCatalog();
    const trackId=url.searchParams.get('trackId'),subjectKey=url.searchParams.get('subjectKey'),titleId=url.searchParams.get('titleId');
    if(trackId||subjectKey||titleId){
      if(!trackId||!subjectKey||!validCatalogScope(trackId,subjectKey))return send(res,400,{error:'المسار أو المادة غير صالحين'});
      const titles=catalog.titles.filter(item=>item.subjectKey===subjectKey&&(item.trackId==='all'||item.trackId===trackId)&&(!titleId||item.id===titleId));
      if(titleId&&!titles.length)return send(res,404,{error:'عنوان البحث غير متاح لهذا المسار والمادة'});
      const mainIds=new Set(titles.flatMap(item=>Array.isArray(item.mainQuestionIds)?item.mainQuestionIds.map(String):[]));
      return send(res,200,{questions:{[subjectKey]:(questions[subjectKey]||[]).filter(item=>mainIds.has(String(item.id)))},catalog:{titles}});
    }
    return send(res,200,{questions,catalog:{titles:catalog.titles}});
  }
  if(p==='/api/research/permits'&&m==='POST'){
    const u=currentUser(req);if(!u)return send(res,401,{error:'يلزم تسجيل الدخول'});
    if(limited('permit-start:'+u.id,12,60000))return send(res,429,{error:'طلبات كثيرة، حاول بعد قليل'});
    const b=await readObjectBodySafe(req,4096),code=normalizeActivationCode(b.code),requestId=String(b.requestId||'').trim(),kind=b.kind;
    if(!/^[A-Z2-9]{6}$/.test(code)||! /^[A-Za-z0-9_-]{1,100}$/.test(requestId)||!['single','package'].includes(kind))return send(res,400,{error:'بيانات بدء البحث غير صالحة'});
    const result=await withPaymentStateLock(()=>{
      expireResearchPermits();
      const record=activationCodes.find(c=>c.hash===activationCodeHash(code));
      if(!record)return {status:404,error:'كود التفعيل غير موجود'};
      if(record.userId!==u.id)return {status:403,error:'هذا الكود مرتبط بحساب طالب آخر'};
      if(record.kind!==kind)return {status:400,error:'نوع الكود لا يطابق نوع البحث'};
      const existing=researchPermits.find(x=>x.userId===u.id&&x.requestId===requestId);
      if(existing){
        if(existing.codeId!==record.id||existing.kind!==kind)return {status:409,error:'معرّف البحث مرتبط بتصريح آخر'};
        if(existing.status==='needs_reconciliation')return {status:409,error:'هذا البحث يحتاج إلى مراجعة المسؤول قبل المتابعة'};
        if(existing.status==='active'||existing.status==='completed'){
          const token=decryptCode(existing.encryptedToken);
          if(!token)return {status:500,error:'تعذّر استعادة تصريح البحث'};
          return {status:200,body:{ok:true,permit:token,researchId:existing.researchId,status:existing.status}};
        }
        return {status:409,error:'انتهى هذا التصريح؛ ابدأ محاولة بحث جديدة'};
      }
      const reserved=reservedResearchCount(record.id);
      if(record.status!=='active'||record.used+reserved>=record.limit)return {status:400,error:'لا يوجد رصيد أبحاث متاح في هذا الكود'};
      const token=crypto.randomBytes(32).toString('base64url'),now=new Date().toISOString();
      const permit={id:newId(),tokenHash:permitHash(token),encryptedToken:encryptCode(token),userId:u.id,codeId:record.id,kind,requestId,researchId:crypto.randomUUID(),status:'active',aiCalls:0,inFlight:0,providerCalls:[],createdAt:now,lastActivityAt:now,endedAt:null};
      researchPermits.push(permit);saveResearchPermits();
      return {status:201,body:{ok:true,permit:token,researchId:permit.researchId,status:'active'}};
    });
    return send(res,result.status,result.body||{error:result.error});
  }
  if(p==='/api/research/permits/finish'&&m==='POST'){
    const u=currentUser(req);if(!u)return send(res,401,{error:'يلزم تسجيل الدخول'});
    const b=await readObjectBodySafe(req,4096);
    if(typeof b.permit!=='string'||!['complete','cancel'].includes(b.outcome)||typeof b.researchId!=='string')return send(res,400,{error:'بيانات إنهاء البحث غير صالحة'});
    const result=await withPaymentStateLock(()=>{
      expireResearchPermits();
      const permit=researchPermits.find(x=>x.tokenHash===permitHash(b.permit));
      if(!permit)return {status:404,error:'تصريح البحث غير موجود'};
      if(permit.userId!==u.id)return {status:403,error:'التصريح مرتبط بحساب طالب آخر'};
      if(permit.researchId!==b.researchId)return {status:403,error:'التصريح لا يطابق هذا البحث'};
      const code=activationCodes.find(x=>x.id===permit.codeId);
      if(!code)return {status:500,error:'تعذّر العثور على رصيد كود البحث'};
      if(b.outcome==='complete'){
        if(permit.status==='completed'||(code.consumedPermitIds||[]).includes(permit.id)){
          if(permit.status!=='completed'){permit.status='completed';permit.endedAt=code.lastUsedAt||new Date().toISOString();saveResearchPermits();}
          return {status:200,body:{ok:true,already:true,remaining:Math.max(0,code.limit-code.used)}};
        }
        if(permit.status==='needs_reconciliation')return {status:409,error:'لا يمكن خصم الرصيد قبل مراجعة الطلب المعلّق'};
        if(permit.status!=='active')return {status:409,error:'التصريح غير نشط'};
        if(permit.aiCalls<1)return {status:409,error:'لم يبدأ توليد البحث بعد'};
        if(permit.inFlight>0||(permit.providerCalls||[]).some(call=>call.status==='needs_reconciliation'))return {status:409,error:'انتظر مراجعة جميع طلبات الذكاء الاصطناعي الجارية'};
        if(!completePermitLocked(permit,code))return {status:409,error:'رصيد الكود غير متاح'};
        saveActivationCodes();saveResearchPermits();
        return {status:200,body:{ok:true,remaining:Math.max(0,code.limit-code.used)}};
      }
      if(permit.status==='cancelled'||permit.status==='expired')return {status:200,body:{ok:true,already:true,remaining:Math.max(0,code.limit-code.used)}};
      if(permit.status==='completed')return {status:409,error:'لا يمكن إلغاء بحث مكتمل'};
      if(permit.status==='needs_reconciliation'||(permit.providerCalls||[]).some(call=>call.status==='needs_reconciliation'))return {status:409,error:'الطلب يحتاج إلى مراجعة المسؤول؛ لم يُحرر الرصيد'};
      if(permit.inFlight>0)return {status:409,error:'انتظر حتى تنتهي طلبات البحث الجارية'};
      permit.status='cancelled';permit.endedAt=new Date().toISOString();saveResearchPermits();
      return {status:200,body:{ok:true,remaining:Math.max(0,code.limit-code.used)}};
    });
    return send(res,result.status,result.body||{error:result.error});
  }
  if(p==='/api/ai'&&m==='POST') {
    const u=currentUser(req);if(!u)return send(res,401,{error:'يلزم تسجيل الدخول'});
    if(limited('ai:'+clientIp(req),60,60000)||limited('ai-user:'+u.id,60,60000))return send(res,429,{error:'طلبات كثيرة، حاول بعد قليل.'});
    const b=await readObjectBodySafe(req,128*1024);
    if(b.maxTokens!==undefined&&(!Number.isInteger(Number(b.maxTokens))||Number(b.maxTokens)<100||Number(b.maxTokens)>8000))return send(res,400,{error:'الحد الأقصى بين 100 و8000'});
    if(typeof b.system!=='string'&&b.system!==undefined||typeof b.user!=='string'||typeof b.aiRequestId!=='string'||! /^[A-Za-z0-9_-]{1,100}$/.test(b.aiRequestId))return send(res,400,{error:'صيغة الطلب غير صالحة'});
    const system=b.system||'',user=b.user;
    if(system.length>20000||user.length>60000)return send(res,413,{error:'حجم محتوى البحث أكبر من المسموح'});
    if(!user.trim())return send(res,400,{error:'الطلب فارغ'});
    const max=Math.max(100,Math.min(Number(b.maxTokens)||cfg.maxTokens,8000));
    const inputHash=crypto.createHash('sha256').update(system+'\0'+user+'\0'+max).digest('hex');
    const prepared=await withPaymentStateLock(()=>{
      expireResearchPermits();
      if(typeof b.permit!=='string'||typeof b.researchId!=='string')return {status:403,error:'تصريح بحث نشط مطلوب'};
      const permit=researchPermits.find(x=>x.tokenHash===permitHash(b.permit));
      if(!permit)return {status:403,error:'تصريح البحث غير صالح أو منتهٍ'};
      if(permit.userId!==u.id)return {status:403,error:'التصريح مرتبط بحساب طالب آخر'};
      if(permit.researchId!==b.researchId)return {status:403,error:'التصريح لا يطابق هذا البحث'};
      if(permit.status==='needs_reconciliation')return {status:503,error:'حالة طلب التوليد غير مؤكدة؛ أُوقف البحث للمراجعة'};
      if(permit.status!=='active')return {status:403,error:'تصريح البحث غير صالح أو منتهٍ'};
      if(!Array.isArray(permit.providerCalls))permit.providerCalls=[];
      const existing=permit.providerCalls.find(call=>call.requestId===b.aiRequestId);
      if(existing){
        if(existing.inputHash!==inputHash)return {status:409,error:'معرّف طلب AI مستخدم لمحتوى مختلف'};
        if(existing.status==='succeeded'){
          const cached=decryptCode(existing.encryptedResponse);
          return cached?{cached,usage:existing.usage||{input:0,output:0}}:{status:503,error:'استجابة الطلب السابقة غير متاحة؛ يلزم مراجعة المسؤول'};
        }
        if(existing.status==='in_flight')return {status:409,error:'الطلب لا يزال جاريًا',pending:true};
        if(existing.status==='needs_reconciliation')return {status:503,error:'حالة طلب التوليد غير مؤكدة؛ أُوقف البحث للمراجعة'};
        return {status:502,error:'فشل طلب الذكاء الاصطناعي السابق؛ ابدأ محاولة جديدة'};
      }
      if(permit.aiCalls>=PERMIT_MAX_AI_CALLS)return {status:429,error:'اكتمل الحد المسموح لطلبات هذا البحث'};
      if(limited('ai-permit:'+permit.id,PERMIT_MAX_AI_CALLS,PERMIT_MAX_MS))return {status:429,error:'طلبات كثيرة لهذا البحث'};
      const call={id:newId(),requestId:b.aiRequestId,inputHash,status:'in_flight',workerPid:process.pid,workerHost:paymentStateHost,startedAt:new Date().toISOString()};
      permit.providerCalls.push(call);permit.aiCalls++;permit.inFlight++;permit.lastActivityAt=call.startedAt;saveResearchPermits();
      return {permitId:permit.id,callId:call.id};
    });
    if(prepared.cached)return send(res,200,{text:prepared.cached,usage:prepared.usage});
    if(prepared.status)return send(res,prepared.status,{error:prepared.error,pending:!!prepared.pending});
    try{
      const d=await callProvider({model:cfg.model,max_tokens:max,system:system+'\nلا تختلق مراجع أو معلومات. وضّح ما لم يمكن التحقق منه.',messages:[{role:'user',content:user}]});
      const text=(d.content||[]).filter(x=>x.type==='text').map(x=>x.text).join('').trim();
      if(!text){
        await settleProviderCall(prepared.permitId,prepared.callId,'failed');
        return send(res,502,{error:'لم تُرجع خدمة الذكاء الاصطناعي محتوى صالحًا.'});
      }
      const usage={input:d.usage?.input_tokens||0,output:d.usage?.output_tokens||0};
      const settled=await settleProviderCall(prepared.permitId,prepared.callId,'succeeded',text,usage);
      if(!settled.found)return send(res,503,{error:'تعذّر حفظ نتيجة التوليد؛ أُوقف البحث للمراجعة'});
      if(settled.permitStatus!=='active')return send(res,503,{error:'حالة البحث تحتاج إلى مراجعة المسؤول'});
      return send(res,200,{text,usage});
    }catch(e){
      const outcome=e.outcomeUnknown?'needs_reconciliation':'failed';
      await settleProviderCall(prepared.permitId,prepared.callId,outcome);
      logErr('ai',e);
      if(e.outcomeUnknown)return send(res,503,{error:'تعذّر تأكيد حالة طلب الذكاء الاصطناعي؛ أُوقف البحث للمراجعة'});
      return send(res,e.status||502,{error:scrub(e.message)});
    }
  }
  if(p==='/api/auth/register'&&m==='POST'){
    const b=await readBody(req,8192),name=String(b.name||'').trim(),pw=String(b.password||''),confirm=String(b.confirmPassword||'');
    if(Object.prototype.hasOwnProperty.call(b,'phone')){
      const email=normalizeEmail(b.email),phone=normalizePhone(b.phone),parentPhone=normalizePhone(b.parentPhone),governorate=String(b.governorate||'').trim();
      if(name.length<3||name.length>100||name.split(/\s+/).length<2)return send(res,400,{error:'أدخل الاسم الكامل للطالب'});
      if(!email)return send(res,400,{error:'عنوان البريد الإلكتروني غير صالح'});
      if(!phone)return send(res,400,{error:'رقم هاتف الطالب غير صالح'});
      if(!parentPhone)return send(res,400,{error:'رقم هاتف ولي الأمر غير صالح'});
      if(!GOVERNORATES.has(governorate))return send(res,400,{error:'اختر محافظة صحيحة'});
      if(pw.length<8||pw.length>128||pw!==confirm)return send(res,400,{error:'كلمة المرور يجب ألا تقل عن 8 أحرف، ويجب أن تتطابق مع التأكيد'});
      if(users.some(user=>normalizePhone(user.phone)===phone))return send(res,409,{error:'رقم الهاتف مسجل بالفعل؛ سجّل الدخول أو استخدم رقمًا آخر'});
      if(users.some(user=>normalizeEmail(user.email)===email))return send(res,409,{error:'البريد الإلكتروني مسجل بالفعل؛ سجّل الدخول أو استخدم بريدًا آخر'});
      const salt=crypto.randomBytes(16).toString('hex'),id=crypto.randomUUID();
      const user={id,name,email,phone,parentPhone,governorate,salt,hash:hashPw(pw,salt),provider:'phone',verified:false,createdAt:new Date().toISOString()};
      users.push(user);saveUsers();await withPaymentStateLock(()=>walletFor(id));
      return send(res,201,{ok:true,user:publicUser(user)},{...setUserCookie(res,req,user)});
    }
    const email=normalizeEmail(b.email);
    if(name.length<3||!email||pw.length<8||pw!==confirm)return send(res,400,{error:'تحقق من الاسم والبريد وكلمة المرور وتأكيدها'});
    if(users.some(u=>normalizeEmail(u.email)===email))return send(res,409,{error:'يوجد حساب بهذا البريد بالفعل'});
    const salt=crypto.randomBytes(16).toString('hex'),id=newId(),user={id,name,email,salt,hash:hashPw(pw,salt),provider:'email',verified:false,createdAt:new Date().toISOString()};users.push(user);saveUsers();await withPaymentStateLock(()=>walletFor(id));
    return send(res,201,{ok:true,user:publicUser(user)},{...setUserCookie(res,req,user)});
  }
  if(p==='/api/auth/login'&&m==='POST'){
    const ipLimitKey='student-login-ip:'+clientIp(req);
    if(limited(ipLimitKey,STUDENT_LOGIN_IP_LIMIT,STUDENT_LOGIN_WINDOW_MS))return send(res,429,{error:'محاولات تسجيل دخول كثيرة؛ حاول بعد 15 دقيقة'});
    const b=await readBody(req,8192),pw=String(b.password||'');
    const hasIdentifier=Object.prototype.hasOwnProperty.call(b,'identifier');
    const emailInput=String(b.email||'').trim(),phoneInput=String(b.phone||'').trim();
    if(hasIdentifier&&(emailInput||phoneInput))return send(res,400,{error:'أرسل البريد الإلكتروني أو رقم الهاتف في خانة واحدة فقط'});
    if(!hasIdentifier&&Boolean(emailInput)===Boolean(phoneInput))return send(res,400,{error:'أدخل البريد الإلكتروني أو رقم الهاتف فقط'});
    const identifier=String(hasIdentifier?b.identifier:(emailInput||phoneInput)||'').trim();
    if(pw.length>128)return send(res,400,{error:'كلمة المرور أطول من المسموح'});
    let u;
    if(identifier.includes('@')){
      const email=normalizeEmail(identifier);
      if(!email)return send(res,400,{error:'عنوان البريد الإلكتروني غير صالح'});
      u=users.find(x=>normalizeEmail(x.email)===email);
    }else{
      if(!/^[+0-9٠-٩۰-۹\s().-]+$/.test(identifier))return send(res,400,{error:'أدخل بريدًا إلكترونيًا أو رقم هاتف صحيحًا'});
      const phone=normalizePhone(identifier);
      if(!phone)return send(res,400,{error:'رقم الهاتف غير صالح'});
      u=users.find(x=>normalizePhone(x.phone)===phone);
    }
    const accountLimitKey=u?'student-login-account:'+u.id:'';
    if(accountLimitKey&&limited(accountLimitKey,STUDENT_LOGIN_ACCOUNT_LIMIT,STUDENT_LOGIN_WINDOW_MS))return send(res,429,{error:'محاولات كثيرة لهذا الحساب؛ حاول بعد 15 دقيقة'});
    if(!verifyUserPassword(u,pw))return send(res,401,{error:'البريد الإلكتروني أو رقم الهاتف أو كلمة المرور غير صحيحة'});
    if(accountLimitKey)buckets.delete(accountLimitKey);
    return send(res,200,{ok:true,user:publicUser(u)},{...setUserCookie(res,req,u)});
  }
  if(p==='/api/auth/me'&&m==='GET'){
    const u=currentUser(req);if(!u)return send(res,200,{user:null,wallet:0,transactions:[]});
    const state=await withPaymentStateLock(()=>({wallet:walletFor(u.id).balance,transactions:transactions.filter(t=>t.userId===u.id).map(item=>({...item}))}));
    return send(res,200,{user:publicUser(u),...state});
  }
  if(p==='/api/auth/password/change'&&m==='POST'){
    const u=currentUser(req);if(!u)return send(res,401,{error:'يلزم تسجيل الدخول'});
    const b=await readObjectBodySafe(req,4096),current=String(b.currentPassword||''),next=String(b.newPassword||''),confirm=String(b.confirmPassword||'');
    if(!u.salt||!u.hash)return send(res,409,{error:'هذا الحساب لا يستخدم كلمة مرور محلية؛ سجّل الدخول عبر مزوّدك الاجتماعي'});
    if(!verifyUserPassword(u,current))return send(res,401,{error:'كلمة المرور الحالية غير صحيحة'});
    if(next.length<8||next.length>128||next!==confirm)return send(res,400,{error:'كلمة المرور الجديدة يجب ألا تقل عن 8 أحرف، ويجب أن تتطابق مع التأكيد'});
    const salt=crypto.randomBytes(16).toString('hex');u.salt=salt;u.hash=hashPw(next,salt);saveUsers();
    return send(res,200,{ok:true});
  }
  if(p==='/api/auth/logout'&&m==='POST'){const t=parseCookies(req).abh_user;if(t){userSessions.delete(crypto.createHash('sha256').update(t).digest('hex'));saveUserSessions();}const secure=req.socket.encrypted||req.headers['x-forwarded-proto']==='https';return send(res,200,{ok:true},{'Set-Cookie':'abh_user=; HttpOnly; SameSite='+(secure?'None; Secure':'Lax')+'; Path=/; Max-Age=0'});}
  const oauthCallback=p.match(/^\/api\/auth\/oauth\/(google|facebook|github)\/callback$/);
  if(oauthCallback&&m==='GET')return handleOAuthCallback(req,res,url,oauthCallback[1]);
  const oauthStart=p.match(/^\/api\/auth\/oauth\/(google|facebook|github)$/);
  if(oauthStart&&m==='GET'){
    const provider=oauthStart[1],config=oauthConfig(provider);
    if(!config)return send(res,503,{error:'مزود تسجيل الدخول غير مُعدّ على الخادم'});
    if(limited('oauth:'+provider+':'+clientIp(req),20,60000))return send(res,429,{error:'محاولات تسجيل دخول كثيرة؛ حاول بعد قليل'});
    for(const [pendingState,pending] of oauthPending)if(pending.expires<=Date.now())oauthPending.delete(pendingState);
    const state=crypto.randomBytes(32).toString('hex'),verifier=provider==='google'?crypto.randomBytes(32).toString('base64url'):'';
    const params={client_id:config.clientId,redirect_uri:config.redirectUri,response_type:'code',state};
    if(provider==='google'){
      Object.assign(params,{scope:'openid email profile',code_challenge:crypto.createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256'});
    }else if(provider==='facebook')Object.assign(params,{scope:'email'});
    else Object.assign(params,{scope:'read:user user:email'});
    oauthPending.set(state,{provider,redirectUri:config.redirectUri,verifier,expires:Date.now()+600000});
    return send(res,302,null,{Location:config.authorize+'?'+new URLSearchParams(params), 'Set-Cookie':oauthCookie(provider,state,req,false)});
  }
  if(p==='/api/auth/password-reset/request'&&m==='POST'){
    const b=await readBody(req,4096),email=String(b.email||'').trim().toLowerCase(),u=users.find(x=>x.email===email);
    if(u){u.resetToken=crypto.randomBytes(32).toString('hex');u.resetExpires=Date.now()+3600000;saveUsers();}
    return send(res,200,{ok:true,token:process.env.NODE_ENV==='test'&&u?u.resetToken:undefined});
  }
  if(p==='/api/auth/password-reset/confirm'&&m==='POST'){
    const b=await readBody(req,4096),pw=String(b.password||''),u=users.find(x=>x.resetToken===b.token&&x.resetExpires>Date.now());
    if(!u||pw.length<8)return send(res,400,{error:'رابط الاستعادة غير صالح أو انتهت صلاحيته'});
    u.salt=crypto.randomBytes(16).toString('hex');u.hash=hashPw(pw,u.salt);delete u.resetToken;delete u.resetExpires;saveUsers();return send(res,200,{ok:true});
  }
  if(p==='/api/wallet/reserve'&&m==='POST'){
    const u=currentUser(req);if(!u)return send(res,401,{error:'يلزم تسجيل الدخول'});
    const b=await readBody(req,4096),mode=b.mode==='package'?'package':'single',requestId=String(b.requestId||'').trim();
    if(!requestId)return send(res,400,{error:'معرّف العملية مطلوب'});
    const result=await withPaymentStateLock(()=>{
      if(reserves.find(r=>r.requestId===requestId&&r.userId===u.id))return {status:409,error:'تم حجز هذه العملية مسبقًا'};
      const code=String(b.coupon||'').trim().toUpperCase(),now=new Date(),coupon=coupons.find(c=>c.code===code&&c.active&&c.kind===mode);
      let discount=0;
      if(code){
        if(!coupon)return {status:400,error:'الكود غير صالح لهذا النوع أو انتهى'};
        if((coupon.start&&now<new Date(coupon.start))||(coupon.end&&now>new Date(coupon.end)))return {status:400,error:'الكود خارج فترة الصلاحية'};
        const pendingUses=reserves.filter(reserve=>reserve.code===coupon.code&&reserve.status!=='released'&&!transactions.some(transaction=>transaction.requestId===reserve.requestId&&['debit','refund','release'].includes(transaction.type))).length;
        if(coupon.uses+pendingUses>=coupon.usageLimit)return {status:400,error:'اكتمل عدد استخدامات الكود'};
        discount=Math.max(0,Number(coupon.amount)||0);
      }
      const gross=prices()[mode],charge=Math.max(0,gross-discount),w=walletFor(u.id);
      if(w.balance-w.reserved<charge)return {status:402,body:{error:'رصيد المحفظة غير كافٍ',charge,balance:w.balance}};
      reserves.push({requestId,userId:u.id,mode,code:coupon?coupon.code:'',discount,charge,gross,status:'reserved',at:new Date().toISOString()});
      w.reserved+=charge;saveReserves();saveWallets();
      return {status:200,body:{ok:true,charge,gross,discount,balance:w.balance}};
    });
    return send(res,result.status,result.body||{error:result.error});
  }
  if(p==='/api/wallet/commit'&&m==='POST'){
    const u=currentUser(req);if(!u)return send(res,401,{error:'يلزم تسجيل الدخول'});
    const b=await readBody(req,4096),requestId=String(b.requestId||'');
    const result=await withPaymentStateLock(()=>{
      const r=reserves.find(x=>x.requestId===requestId&&x.userId===u.id);if(!r)return {status:404,error:'الحجز غير موجود'};
      if(transactions.find(t=>t.requestId===requestId&&t.type==='debit'))return {status:200,body:{ok:true,already:true}};
      if(r.status==='released'||r.status==='committed')return {status:409,error:'حالة الحجز لا تسمح بتأكيد الخصم'};
      const w=walletFor(u.id);if(w.reserved<r.charge||w.balance-r.charge<0)return {status:409,error:'تعذر تأكيد الخصم'};
      w.reserved-=r.charge;w.balance-=r.charge;r.status='committed';r.committedAt=new Date().toISOString();
      transactions.push({id:newId(),requestId,userId:u.id,type:'debit',amount:r.charge,gross:r.gross,discount:r.discount,mode:r.mode,at:new Date().toISOString()});
      const coupon=coupons.find(c=>c.code===r.code);if(coupon){coupon.uses++;saveCoupons();}
      saveWallets();saveReserves();saveTransactions();
      return {status:200,body:{ok:true,balance:w.balance}};
    });
    return send(res,result.status,result.body||{error:result.error});
  }
  if(p==='/api/wallet/refund'&&m==='POST'){
    const u=currentUser(req);if(!u)return send(res,401,{error:'يلزم تسجيل الدخول'});
    const b=await readBody(req,4096),requestId=String(b.requestId||'');
    const result=await withPaymentStateLock(()=>{
      const r=reserves.find(x=>x.requestId===requestId&&x.userId===u.id);if(!r)return {status:404,error:'الحجز غير موجود'};
      if(transactions.find(t=>t.requestId===requestId&&t.type==='refund'))return {status:200,body:{ok:true,already:true}};
      if(transactions.find(t=>t.requestId===requestId&&t.type==='release')||r.status==='released')return {status:200,body:{ok:true,already:true}};
      if(transactions.find(t=>t.requestId===requestId&&t.type==='debit')||r.status==='committed')return {status:409,error:'لا يمكن رد مبلغ دون تأكيد فشل الطلب على الخادم'};
      const w=walletFor(u.id);if(w.reserved<r.charge)return {status:409,error:'تعذر تحرير الحجز؛ راجع المسؤول'};
      w.reserved-=r.charge;r.status='released';r.releasedAt=new Date().toISOString();
      transactions.push({id:newId(),requestId,userId:u.id,type:'release',amount:r.charge,reason:String(b.reason||'إلغاء حجز غير مخصوم').slice(0,200),at:new Date().toISOString()});
      saveWallets();saveReserves();saveTransactions();
      return {status:200,body:{ok:true,released:true,balance:w.balance}};
    });
    return send(res,result.status,result.body||{error:result.error});
  }
  if(p==='/api/payment/config'&&m==='GET'){
    return send(res,200,{
      prices:{single:paymentSettings.singlePrice,package:paymentSettings.packagePrice},
      wallets:{
        orange:{name:paymentSettings.orangeName,number:paymentSettings.orangeNumber,enabled:!!paymentSettings.orangeName&&!!paymentSettings.orangeNumber,description:paymentSettings.orangeInstructions},
        vodafone:{name:paymentSettings.vodafoneName,number:paymentSettings.vodafoneNumber,enabled:!!paymentSettings.vodafoneName&&!!paymentSettings.vodafoneNumber,description:paymentSettings.vodafoneInstructions}
      },
      instructions:paymentSettings.instructions,
      supportWhatsapp:paymentSettings.supportWhatsapp
    });
  }
  if(p==='/api/payment/requests'&&m==='GET'){
    const u=currentUser(req);if(!u)return send(res,401,{error:'يلزم تسجيل الدخول'});
    const requests=await withPaymentStateLock(()=>paymentRequests.filter(t=>t.userId===u.id).map(t=>{
      const code=activationCodes.find(c=>c.paymentId===t.id&&c.userId===u.id);
      return {id:t.id,status:t.status,kind:t.kind,amount:t.amount,wallet:t.wallet,operationNumber:t.operationNumber||'',phone:t.phone,createdAt:t.createdAt,rejectionReason:t.rejectionReason||'',codeStatus:code?code.status:'',remaining:code?Math.max(0,(code.limit-code.used-reservedResearchCount(code.id))):0,code:code&&code.status==='active'?decryptCode(code.encryptedCode):''};
    }).sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt))));
    return send(res,200,{requests});
  }
  if(p==='/api/payment/requests'&&m==='POST'){
    const u=currentUser(req);if(!u)return send(res,401,{error:'يلزم تسجيل الدخول'});
    const b=await readBody(req,12*1024*1024);
    const kind=b.kind==='package'?'package':'single';
    const wallet=b.wallet==='vodafone'?'vodafone':b.wallet==='orange'?'orange':'';
    const name=String(b.name||u.name||'').trim(),phone=String(b.phone||'').trim().replace(/[^\d+]/g,''),operation=String(b.operationNumber||'').trim().slice(0,80);
    const idempotency=String(b.requestId||'').trim();
    if(!name||name.length<3)return send(res,400,{error:'اسم الطالب مطلوب'});
    if(!/^(\+?\d{8,15})$/.test(phone))return send(res,400,{error:'رقم الهاتف غير صالح'});
    if(!wallet)return send(res,400,{error:'اختر نوع المحفظة'});
    const walletCfg=wallet==='orange'?{name:paymentSettings.orangeName,number:paymentSettings.orangeNumber}:{name:paymentSettings.vodafoneName,number:paymentSettings.vodafoneNumber};
    if(!walletCfg.name||!walletCfg.number)return send(res,400,{error:'طريقة الدفع هذه غير مفعّلة بعد'});
    if(!b.image||typeof b.image!=='string'||!b.image.startsWith('data:image/'))return send(res,400,{error:'صورة إثبات التحويل مطلوبة'});
    const comma=b.image.indexOf(','),meta=b.image.slice(0,comma),base64=b.image.slice(comma+1);
    if(comma<0||!/^data:image\/(jpeg|png|webp);base64$/i.test(meta))return send(res,400,{error:'يُسمح بصور JPG أو PNG أو WEBP فقط'});
    let image;
    try{image=Buffer.from(base64,'base64');}catch{return send(res,400,{error:'صورة التحويل غير صالحة'});}
    if(image.length<10*1024||image.length>8*1024*1024)return send(res,400,{error:'حجم الصورة يجب أن يكون على الأقل 10 كيلوبايت ولا يتجاوز 8 ميجابايت'});
    const jpeg=image.length>=3&&image[0]===0xff&&image[1]===0xd8&&image[2]===0xff;
    const png=image.length>=8&&image[0]==0x89&&image.slice(1,4).equals(Buffer.from('PNG'));
    const webp=image.length>=12&&image.slice(0,4).toString()==='RIFF'&&image.slice(8,12).toString()==='WEBP';
    if(!jpeg&&!png&&!webp)return send(res,400,{error:'نوع ملف الصورة غير مدعوم'});
    const ext=jpeg?'jpg':png?'png':'webp';
    const amount=kind==='package'?Number(paymentSettings.packagePrice):Number(paymentSettings.singlePrice);
    if(!Number.isFinite(amount)||amount<0)return send(res,400,{error:'السعر غير مضبوط'});
    const created=await withPaymentStateLock(()=>{
      if(idempotency){
        const duplicate=paymentRequests.find(t=>t.idempotency===idempotency&&t.userId===u.id);
        if(duplicate)return {status:200,body:{ok:true,request:duplicate.id,already:true}};
      }
      const requestId='PAY-'+newId().toUpperCase(),fileName=requestId+'.'+ext;
      fs.writeFileSync(path.join(UPLOAD_DIR,fileName),image,{flag:'wx',mode:0o600});
      const record={id:requestId,idempotency:idempotency||'',userId:u.id,name,phone,operationNumber:operation,wallet,kind,amount,status:'pending',createdAt:new Date().toISOString(),proofFile:fileName,rejectionReason:''};
      try{
        u.name=name;saveUsers();
        paymentRequests.push(record);savePaymentRequests();
      }catch(e){
        paymentRequests.splice(paymentRequests.indexOf(record),1);
        try{fs.unlinkSync(path.join(UPLOAD_DIR,fileName));}catch(cleanupError){if(cleanupError.code!=='ENOENT')throw cleanupError;}
        throw e;
      }
      return {status:201,body:{ok:true,request:requestId,status:'pending'}};
    });
    return send(res,created.status,created.body);
  }
  if(p==='/api/payment/codes/activate'&&m==='POST'){
    const u=currentUser(req);if(!u)return send(res,401,{error:'يلزم تسجيل الدخول'});
    if(limited('activate:'+u.id,5,600000))return send(res,429,{error:'محاولات كثيرة، حاول بعد 10 دقائق'});
    const b=await readBody(req,4096),code=normalizeActivationCode(b.code);
    if(!/^[A-Z2-9]{6}$/.test(code))return send(res,400,{error:'صيغة الكود غير صالحة'});
    const result=await withPaymentStateLock(()=>{
      expireResearchPermits();
      const record=activationCodes.find(c=>c.hash===activationCodeHash(code));
      if(!record)return {status:404,error:'الكود غير موجود'};
      if(record.userId!==u.id)return {status:403,error:'هذا الكود مرتبط بحساب طالب آخر'};
      const canResume=researchPermits.some(x=>x.codeId===record.id&&x.userId===u.id&&['active','needs_reconciliation','completed'].includes(x.status));
      const reserved=reservedResearchCount(record.id);
      const remaining=Math.max(0,record.limit-record.used-reserved);
      if(record.status!=='active'&&!canResume)return {status:400,error:record.status==='used'?'تم استهلاك الكود بالكامل':'الكود غير نشط'};
      if(!remaining&&!reserved&&!canResume)return {status:400,error:'تم استهلاك رصيد الكود'};
      record.lastActivatedAt=new Date().toISOString();saveActivationCodes();
      return {status:200,body:{ok:true,kind:record.kind,limit:record.limit,remaining,reserved,status:record.status}};
    });
    return send(res,result.status,result.body||{error:result.error});
  }
  if(p==='/api/payment/codes/consume'&&m==='POST')return send(res,410,{error:'استخدم تصريح البحث لبدء التوليد وإنهائه'});
  if(p==='/api/admin/login'&&m==='POST') {
    if(limited('login:'+clientIp(req),6,600000))return send(res,429,{error:'محاولات كثيرة، حاول بعد 10 دقائق.'});
    const b=await readBody(req,4096);if(!checkPw(b.password))return send(res,401,{error:'كلمة المرور غير صحيحة'});
    const token=crypto.randomBytes(32).toString('hex');sessions.set(token,Date.now()+SESSION_MS);
    const secure=req.socket.encrypted||req.headers['x-forwarded-proto']==='https';
    return send(res,200,{ok:true},{'Set-Cookie':'abh_admin='+token+'; HttpOnly; SameSite='+(secure?'None; Secure':'Lax')+'; Path=/; Max-Age='+SESSION_MS/1000});
  }
  if(p==='/api/admin/logout'&&m==='POST') {
    const token=parseCookies(req).abh_admin;if(token)sessions.delete(token);
    return send(res,200,{ok:true},{'Set-Cookie':'abh_admin=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0'});
  }
  if(p==='/api/admin/me'&&m==='GET')return send(res,200,{admin:isAdmin(req)});
  if(p.startsWith('/api/admin/')) {
    if(!isAdmin(req))return send(res,401,{error:'يلزم تسجيل دخول المسؤول'});
    if(p==='/api/admin/research-catalog'&&m==='GET')return send(res,200,{catalog:loadResearchCatalog(),questions:loadQuestions()});
    if(p==='/api/admin/research-titles'&&m==='POST'){
      const b=await readObjectBodySafe(req,8192),trackId=String(b.trackId||''),subjectKey=String(b.subjectKey||''),titleText=String(b.title||'').trim();
      if(!validCatalogScope(trackId,subjectKey)||titleText.length<3||titleText.length>3000)return send(res,400,{error:'تحقق من المسار والمادة وعنوان البحث'});
      const catalog=loadResearchCatalog(),normalized=titleText.toLocaleLowerCase();
      if(catalog.titles.some(item=>item.subjectKey===subjectKey&&String(item.title||'').trim().toLocaleLowerCase()===normalized&&(item.trackId==='all'||trackId==='all'||item.trackId===trackId)))return send(res,409,{error:'يوجد عنوان مطابق ضمن هذا المسار والمادة'});
      const title={id:crypto.randomUUID(),trackId,subjectKey,title:titleText,mainQuestionIds:[],createdAt:new Date().toISOString()};
      catalog.titles.push(title);saveResearchCatalog(catalog);
      return send(res,201,{ok:true,title});
    }
    const titleQuestionsMatch=p.match(/^\/api\/admin\/research-titles\/([^/]+)\/questions$/);
    if(titleQuestionsMatch&&m==='POST'){
      const id=decodeURIComponent(titleQuestionsMatch[1]),catalog=loadResearchCatalog(),title=catalog.titles.find(item=>item.id===id);
      if(!title)return send(res,404,{error:'عنوان البحث غير موجود'});
      const b=await readObjectBodySafe(req,8192),all=loadQuestions(),list=all[title.subjectKey]||[];
      let question;
      if(b.mainQuestionId!==undefined){
        question=list.find(item=>String(item.id)===String(b.mainQuestionId));
        if(!question)return send(res,404,{error:'السؤال الرئيسي غير موجود في المادة'});
      }else{
        const text=String(b.text||'').trim();
        if(text.length<5||text.length>4000)return send(res,400,{error:'أدخل سؤالًا رئيسيًا بين 5 و4000 حرف'});
        const linked=catalog.titles.filter(item=>item.id===id).flatMap(item=>item.mainQuestionIds||[])
          .map(questionId=>list.find(item=>String(item.id)===String(questionId))).filter(Boolean);
        if(linked.some(item=>item.text.trim().toLocaleLowerCase()===text.toLocaleLowerCase()))return send(res,409,{error:'السؤال الرئيسي مكرر لهذا العنوان'});
        const updated=cleanQuestions(list.concat({id:crypto.randomUUID(),text,subs:[]}),list);
        question=updated[updated.length-1];all[title.subjectKey]=updated;writeJson('questions.json',all);
      }
      if(!Array.isArray(title.mainQuestionIds))title.mainQuestionIds=[];
      if(title.mainQuestionIds.map(String).includes(String(question.id)))return send(res,409,{error:'السؤال مرتبط بهذا العنوان بالفعل'});
      title.mainQuestionIds.push(String(question.id));saveResearchCatalog(catalog);
      return send(res,201,{ok:true,title,question});
    }
    const titleQuestionUnlinkMatch=p.match(/^\/api\/admin\/research-titles\/([^/]+)\/questions\/([^/]+)$/);
    if(titleQuestionUnlinkMatch&&m==='DELETE'){
      const titleId=decodeURIComponent(titleQuestionUnlinkMatch[1]),questionId=decodeURIComponent(titleQuestionUnlinkMatch[2]);
      const catalog=loadResearchCatalog(),title=catalog.titles.find(item=>item.id===titleId);
      if(!title)return send(res,404,{error:'عنوان البحث غير موجود'});
      const before=(title.mainQuestionIds||[]).length;
      title.mainQuestionIds=(title.mainQuestionIds||[]).filter(id=>String(id)!==questionId);
      if(title.mainQuestionIds.length===before)return send(res,404,{error:'السؤال غير مرتبط بهذا العنوان'});
      saveResearchCatalog(catalog);return send(res,200,{ok:true,title});
    }
    const titleMatch=p.match(/^\/api\/admin\/research-titles\/([^/]+)$/);
    if(titleMatch&&m==='PUT'){
      const id=decodeURIComponent(titleMatch[1]),catalog=loadResearchCatalog(),title=catalog.titles.find(item=>item.id===id);
      if(!title)return send(res,404,{error:'عنوان البحث غير موجود'});
      const b=await readObjectBodySafe(req,8192),trackId=String(b.trackId===undefined?title.trackId:b.trackId),subjectKey=String(b.subjectKey===undefined?title.subjectKey:b.subjectKey),titleText=String(b.title===undefined?title.title:b.title).trim();
      if(!validCatalogScope(trackId,subjectKey)||titleText.length<3||titleText.length>3000)return send(res,400,{error:'تحقق من المسار والمادة وعنوان البحث'});
      if(subjectKey!==title.subjectKey&&(title.mainQuestionIds||[]).length)return send(res,409,{error:'لا يمكن تغيير المادة قبل فك ارتباط الأسئلة الرئيسية'});
      const normalized=titleText.toLocaleLowerCase();
      if(catalog.titles.some(item=>item.id!==id&&item.subjectKey===subjectKey&&String(item.title||'').trim().toLocaleLowerCase()===normalized&&(item.trackId==='all'||trackId==='all'||item.trackId===trackId)))return send(res,409,{error:'يوجد عنوان مطابق ضمن هذا المسار والمادة'});
      Object.assign(title,{trackId,subjectKey,title:titleText,updatedAt:new Date().toISOString()});
      saveResearchCatalog(catalog);return send(res,200,{ok:true,title});
    }
    if(titleMatch&&m==='DELETE'){
      const id=decodeURIComponent(titleMatch[1]),b=await readObjectBodySafe(req,4096);
      if(b.confirmDeletion!==true)return send(res,400,{error:'يجب تأكيد حذف العنوان وأسئلته المرتبطة'});
      const catalog=loadResearchCatalog(),index=catalog.titles.findIndex(item=>item.id===id);
      if(index<0)return send(res,404,{error:'عنوان البحث غير موجود'});
      const [removed]=catalog.titles.splice(index,1),removedIds=new Set((removed.mainQuestionIds||[]).map(String));
      const retainedIds=new Set(catalog.titles.filter(item=>item.subjectKey===removed.subjectKey).flatMap(item=>item.mainQuestionIds||[]).map(String));
      const all=loadQuestions(),prior=all[removed.subjectKey]||[];
      const next=prior.filter(item=>!removedIds.has(String(item.id))||retainedIds.has(String(item.id)));
      if(next.length!==prior.length){all[removed.subjectKey]=next;writeJson('questions.json',all);}
      saveResearchCatalog(catalog);return send(res,200,{ok:true});
    }
    const researchQuestionMatch=p.match(/^\/api\/admin\/research-questions\/([^/]+)\/([^/]+)$/);
    if(researchQuestionMatch&&m==='PUT'){
      const subjectKey=decodeURIComponent(researchQuestionMatch[1]),questionId=decodeURIComponent(researchQuestionMatch[2]);
      if(!VALID_KEY.test(subjectKey))return send(res,400,{error:'مفتاح المادة غير صالح'});
      const b=await readObjectBodySafe(req,128*1024),all=loadQuestions(),prior=all[subjectKey]||[];
      const question=prior.find(item=>String(item.id)===questionId);
      if(!question)return send(res,404,{error:'السؤال الرئيسي غير موجود'});
      const text=b.text===undefined?question.text:String(b.text).trim(),subs=b.subs===undefined?question.subs:b.subs;
      if(text.length<5||text.length>4000||!Array.isArray(subs))return send(res,400,{error:'تحقق من نص السؤال والأسئلة الفرعية'});
      const catalog=loadResearchCatalog(),linkedTitles=catalog.titles.filter(item=>item.subjectKey===subjectKey&&(item.mainQuestionIds||[]).map(String).includes(questionId));
      for(const title of linkedTitles){
        const duplicate=(title.mainQuestionIds||[]).map(String).filter(id=>id!==questionId).map(id=>prior.find(item=>String(item.id)===id)).filter(Boolean)
          .some(item=>item.text.trim().toLocaleLowerCase()===text.toLocaleLowerCase());
        if(duplicate)return send(res,409,{error:'السؤال الرئيسي مكرر ضمن العنوان'});
      }
      const updated=cleanQuestions(prior.map(item=>String(item.id)===questionId?{...item,text,subs}:item),prior);
      all[subjectKey]=updated;writeJson('questions.json',all);
      return send(res,200,{ok:true,question:updated.find(item=>String(item.id)===questionId)});
    }
    if(researchQuestionMatch&&m==='DELETE'){
      const subjectKey=decodeURIComponent(researchQuestionMatch[1]),questionId=decodeURIComponent(researchQuestionMatch[2]),b=await readObjectBodySafe(req,4096);
      if(b.confirmDeletion!==true)return send(res,400,{error:'يجب تأكيد حذف السؤال الرئيسي وأسئلته الفرعية'});
      if(!VALID_KEY.test(subjectKey))return send(res,400,{error:'مفتاح المادة غير صالح'});
      const all=loadQuestions(),prior=all[subjectKey]||[];
      if(!prior.some(item=>String(item.id)===questionId))return send(res,404,{error:'السؤال الرئيسي غير موجود'});
      all[subjectKey]=prior.filter(item=>String(item.id)!==questionId);writeJson('questions.json',all);
      const catalog=loadResearchCatalog();
      for(const title of catalog.titles)if(title.subjectKey===subjectKey)title.mainQuestionIds=(title.mainQuestionIds||[]).filter(id=>String(id)!==questionId);
      saveResearchCatalog(catalog);return send(res,200,{ok:true});
    }
    const freeResearchMatch=p.match(/^\/api\/admin\/free-research\/([^/]+)(?:\/(regenerate))?$/);
    if(p==='/api/admin/free-research'&&m==='GET')return send(res,200,{researches:freeResearches});
    if(p==='/api/admin/free-research/generate'&&m==='POST'){
      const b=await readObjectBodySafe(req,128*1024),input=freeResearchInput(b),generated=await generateFreeResearch(input),now=new Date().toISOString();
      const record={id:crypto.randomUUID(),type:'admin-free',admin:true,trackId:input.trackId,subjectKey:input.subjectKey,subjectId:input.subjectId,secondLanguageId:input.secondLanguageId,input,content:generated.content,status:'completed',wordCount:generated.wordCount,createdAt:now,updatedAt:now};
      freeResearches.unshift(record);saveFreeResearches();
      return send(res,201,{ok:true,research:record});
    }
    if(freeResearchMatch&&freeResearchMatch[2]==='regenerate'&&m==='POST'){
      const record=freeResearches.find(item=>item.id===decodeURIComponent(freeResearchMatch[1]));
      if(!record)return send(res,404,{error:'البحث المجاني غير موجود'});
      const input=freeResearchInput(record.input),generated=await generateFreeResearch(input);
      Object.assign(record,{input,content:generated.content,status:'completed',wordCount:generated.wordCount,updatedAt:new Date().toISOString()});
      saveFreeResearches();return send(res,200,{ok:true,research:record});
    }
    if(freeResearchMatch&&freeResearchMatch[2]&&m!=='POST')return send(res,405,{error:'طريقة الطلب غير مدعومة'});
    if(freeResearchMatch&&m==='PUT'){
      const record=freeResearches.find(item=>item.id===decodeURIComponent(freeResearchMatch[1]));
      if(!record)return send(res,404,{error:'البحث المجاني غير موجود'});
      const b=await readObjectBodySafe(req,256*1024),title=String(b.title===undefined?record.input.title:b.title).trim(),mainQuestion=String(b.mainQuestion===undefined?record.input.mainQuestion:b.mainQuestion).trim();
      const targetWords=Number(b.targetWords===undefined?record.input.targetWords:b.targetWords);
      const subQuestions=b.subQuestions===undefined?record.input.subQuestions:b.subQuestions;
      if(title.length<3||title.length>3000||mainQuestion.length<5||mainQuestion.length>4000||!Number.isInteger(targetWords)||targetWords<200||targetWords>10000||!Array.isArray(subQuestions)||subQuestions.length<1||subQuestions.length>30||!subQuestions.every(item=>typeof item==='string'&&item.trim().length>=3&&item.trim().length<=2000))return send(res,400,{error:'تحقق من العنوان والسؤال الرئيسي والأسئلة الفرعية وعدد الكلمات'});
      let sections=record.content.sections;
      if(b.sections!==undefined){
        if(!Array.isArray(b.sections)||b.sections.length<1||b.sections.length>30||!b.sections.every(item=>item&&typeof item.heading==='string'&&item.heading.trim()&&item.heading.length<=300&&typeof item.body==='string'&&item.body.length<=50000))return send(res,400,{error:'أقسام البحث المعدّلة غير صالحة'});
        sections=b.sections.map((item,index)=>({id:'free-section-'+(index+1),kind:'subject',heading:item.heading.trim(),body:item.body.trim(),targetWords:0}));
      }
      record.input=Object.assign({},record.input,{titleId:'',mainQuestionId:'',title,mainQuestion,targetWords,subQuestions:subQuestions.map(item=>item.trim())});
      record.content=Object.assign({},record.content,{title,mainQuestion,sections});
      record.wordCount=sections.reduce((sum,section)=>sum+section.body.split(/\s+/).filter(Boolean).length,0);
      record.updatedAt=new Date().toISOString();saveFreeResearches();return send(res,200,{ok:true,research:record});
    }
    if(freeResearchMatch&&!freeResearchMatch[2]&&m==='DELETE'){
      const recordId=decodeURIComponent(freeResearchMatch[1]),index=freeResearches.findIndex(item=>item.id===recordId);
      if(index<0)return send(res,404,{error:'البحث المجاني غير موجود'});
      freeResearches.splice(index,1);saveFreeResearches();return send(res,200,{ok:true});
    }
    if(p==='/api/admin/research/reconciliations'&&m==='GET'){
      const cases=await withPaymentStateLock(()=>researchPermits.filter(permit=>permit.status==='needs_reconciliation').map(permit=>{
        const user=users.find(item=>item.id===permit.userId);
        const code=activationCodes.find(item=>item.id===permit.codeId);
        return {id:permit.id,status:permit.status,kind:permit.kind,researchId:permit.researchId,userName:user?user.name:'',userEmail:user?user.email:'',paymentId:code?code.paymentId:'',aiCalls:permit.aiCalls,createdAt:permit.createdAt,providerCalls:(permit.providerCalls||[]).map(call=>({id:call.id,status:call.status,startedAt:call.startedAt,recoveredAt:call.recoveredAt||''}))};
      }));
      return send(res,200,{reconciliations:cases});
    }
    const reconciliationMatch=p.match(/^\/api\/admin\/research\/permits\/([^/]+)\/reconcile$/);
    if(reconciliationMatch&&m==='POST'){
      const b=await readObjectBodySafe(req,4096),decision=b.decision,reason=String(b.reason||'').trim();
      if(!['charge','release'].includes(decision)||reason.length<10)return send(res,400,{error:'اختر قرارًا صالحًا وأدخل سبب المراجعة'});
      const permitId=decodeURIComponent(reconciliationMatch[1]);
      const result=await withPaymentStateLock(()=>{
        const permit=researchPermits.find(item=>item.id===permitId);
        if(!permit)return {status:404,error:'تصريح البحث غير موجود'};
        if(permit.reconciliation&&permit.reconciliation.decision===decision)return {status:200,body:{ok:true,already:true,status:permit.status}};
        if(permit.status!=='needs_reconciliation')return {status:409,error:'التصريح ليس بانتظار المراجعة'};
        if((permit.providerCalls||[]).some(call=>call.status==='in_flight'))return {status:409,error:'لا يمكن مراجعة طلب لا يزال قيد التنفيذ'};
        const code=activationCodes.find(item=>item.id===permit.codeId);
        if(!code)return {status:500,error:'كود التفعيل المرتبط بالتصريح غير موجود'};
        if(decision==='charge'&&!completePermitLocked(permit,code))return {status:409,error:'لا يوجد رصيد متاح لتأكيد البحث'};
        if(decision==='release'){
          permit.status='cancelled';permit.endedAt=new Date().toISOString();
        }
        for(const call of permit.providerCalls||[]){
          if(call.status==='needs_reconciliation'){call.status=decision==='charge'?'reconciled_charged':'reconciled_released';call.reconciledAt=new Date().toISOString();}
        }
        permit.inFlight=0;
        permit.reconciliation={decision,reason:reason.slice(0,1000),at:new Date().toISOString(),admin:true};
        saveActivationCodes();saveResearchPermits();
        return {status:200,body:{ok:true,status:permit.status,remaining:Math.max(0,code.limit-code.used)}};
      });
      return send(res,result.status,result.body||{error:result.error});
    }
    if(p==='/api/admin/payment/settings'&&m==='GET')return send(res,200,paymentSettings);
    if(p==='/api/admin/payment/settings'&&m==='PUT'){
      const b=await readObjectBodySafe(req,16384);
      Object.assign(paymentSettings,normalizePaymentSettings(b));savePaymentSettings();return send(res,200,{ok:true,settings:paymentSettings});
    }
    if(p==='/api/admin/payment/requests'&&m==='GET'){
      const result=await withPaymentStateLock(()=>{
        const requests=paymentRequests.map(t=>{
          const user=users.find(x=>x.id===t.userId);
          const code=activationCodes.find(c=>c.paymentId===t.id);
          return {...t,accountName:user?user.name:t.name,accountEmail:user?(user.phone||user.email||''):'',code:code&&t.status==='accepted'?decryptCode(code.encryptedCode):'',codeRemaining:code?Math.max(0,code.limit-code.used-reservedResearchCount(code.id)):0};
        }).sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)));
        const accepted=paymentRequests.filter(t=>t.status==='accepted');
        const rejected=paymentRequests.filter(t=>t.status==='rejected');
        const pending=paymentRequests.filter(t=>t.status==='pending');
        const stats={
          total:paymentRequests.length,pending:pending.length,accepted:accepted.length,rejected:rejected.length,
          confirmedAmount:accepted.reduce((n,t)=>n+Number(t.amount||0),0),
          soldResearches:accepted.reduce((n,t)=>n+(t.kind==='package'?4:1),0),
          issuedCodes:activationCodes.length,
          remainingPackageResearches:activationCodes.filter(c=>c.kind==='package').reduce((n,c)=>n+Math.max(0,c.limit-c.used-reservedResearchCount(c.id)),0)
        };
        return {requests,stats};
      });
      return send(res,200,result);
    }
    const proofMatch=p.match(/^\/api\/admin\/payment\/requests\/([^/]+)\/proof$/);
    if(proofMatch&&m==='GET'){
      const record=paymentRequests.find(t=>t.id===decodeURIComponent(proofMatch[1]));
      if(!record)return send(res,404,{error:'الطلب غير موجود'});
      const proofPath=path.resolve(UPLOAD_DIR,record.proofFile);
      if(path.dirname(proofPath)!==path.resolve(UPLOAD_DIR)||!fs.existsSync(proofPath))return send(res,404,{error:'صورة الإثبات غير موجودة'});
      const ext=path.extname(proofPath).toLowerCase(),mime={'.jpg':'image/jpeg','.png':'image/png','.webp':'image/webp'}[ext]||'application/octet-stream';
      fs.readFile(proofPath,(err,buf)=>{if(err)return send(res,404,{error:'صورة الإثبات غير موجودة'});send(res,200,buf,{'Content-Type':mime,'Content-Disposition':'inline','Cache-Control':'no-store'});});
      return;
    }
    const decisionMatch=p.match(/^\/api\/admin\/payment\/requests\/([^/]+)\/(accept|reject)$/);
    if(decisionMatch&&m==='POST'){
      const requestId=decodeURIComponent(decisionMatch[1]),action=decisionMatch[2];
      let reason='';
      if(action==='reject'){
        const b=await readBody(req,4096);reason=String(b.reason||'').trim();
        if(reason.length<3)return send(res,400,{error:'سبب الرفض مطلوب'});
      }
      const decision=await withPaymentStateLock(()=>{
        const record=paymentRequests.find(t=>t.id===requestId);
        if(!record)return {status:404,error:'الطلب غير موجود'};
        if(record.status!=='pending'){
          if(action==='accept'&&record.status==='accepted'){
            const existing=activationCodes.find(c=>c.paymentId===record.id);
            return {status:200,body:{ok:true,already:true,code:existing?decryptCode(existing.encryptedCode):''}};
          }
          return {status:409,error:'حالة الطلب لا تسمح بتغيير القرار'};
        }
        if(action==='reject'){
          record.status='rejected';record.rejectionReason=reason.slice(0,1000);record.decidedAt=new Date().toISOString();savePaymentRequests();
          return {status:200,body:{ok:true,status:'rejected'}};
        }
        const existing=activationCodes.find(c=>c.paymentId===record.id);
        if(existing){
          record.status='accepted';record.acceptedAt=record.acceptedAt||existing.createdAt;record.rejectionReason='';
          savePaymentRequests();
          return {status:200,body:{ok:true,already:true,code:decryptCode(existing.encryptedCode)}};
        }
        const code=createActivationCode();
        const recordCode={id:newId(),paymentId:record.id,userId:record.userId,kind:record.kind,hash:activationCodeHash(code),encryptedCode:encryptCode(code),limit:record.kind==='package'?4:1,used:0,consumedResearchIds:[],consumedPermitIds:[],status:'active',createdAt:new Date().toISOString(),lastActivatedAt:null,lastUsedAt:null};
        activationCodes.push(recordCode);record.status='accepted';record.acceptedAt=new Date().toISOString();record.rejectionReason='';
        saveActivationCodes();savePaymentRequests();
        return {status:200,body:{ok:true,status:'accepted',code}};
      });
      return send(res,decision.status,decision.body||{error:decision.error});
    }
    if(p==='/api/admin/settings/words'&&m==='GET')return send(res,200,cfg.words);
    if(p==='/api/admin/settings/words'&&m==='PUT'){const b=await readBody(req,4096);const min=Number(b.min),target=Number(b.target),max=Number(b.max);if(![min,target,max].every(Number.isFinite)||!(200<=min&&min<=target&&target<=max&&max<=20000))return send(res,400,{error:'حدود الكلمات غير صالحة'});cfg.words={min,target,max};saveCfg();return send(res,200,{ok:true,words:cfg.words});}
    if(p==='/api/admin/prices'&&m==='GET')return send(res,200,prices());
    if(p==='/api/admin/prices'&&m==='PUT'){const b=await readBody(req,4096),single=Number(b.single),pkg=Number(b.package);if(!Number.isFinite(single)||!Number.isFinite(pkg)||single<0||pkg<0)return send(res,400,{error:'السعر غير صالح'});writeJson('prices.json',{single,package:pkg});return send(res,200,{ok:true});}
    if(p==='/api/admin/coupons'&&m==='GET'){
      const current=await withPaymentStateLock(()=>coupons.map(coupon=>({...coupon})));
      return send(res,200,{coupons:current});
    }
    if(p==='/api/admin/coupons'&&m==='POST'){
      const b=await readBody(req,8192),code=String(b.code||'').trim().toUpperCase(),kind=b.kind==='package'?'package':'single',amount=Number(b.amount),usageLimit=Number(b.usageLimit)||1;
      if(!code||!Number.isFinite(amount)||amount<0||usageLimit<1)return send(res,400,{error:'بيانات الكود غير صالحة'});
      const result=await withPaymentStateLock(()=>{
        if(coupons.some(c=>c.code===code))return {status:409,error:'الكود موجود بالفعل'};
        coupons.push({id:newId(),code,kind,amount,usageLimit,uses:0,start:String(b.start||''),end:String(b.end||''),active:b.active!==false});
        saveCoupons();return {status:201,body:{ok:true}};
      });
      return send(res,result.status,result.body||{error:result.error});
    }
    const couponMatch=p.match(/^\/api\/admin\/coupons\/([^/]+)$/);
    if(couponMatch&&m==='PUT'){
      const b=await readBody(req,8192),amount=Number(b.amount),usageLimit=Number(b.usageLimit);
      if(!Number.isFinite(amount)||amount<0||!Number.isInteger(usageLimit)||usageLimit<1)return send(res,400,{error:'بيانات الكود غير صالحة'});
      const result=await withPaymentStateLock(()=>{
        const coupon=coupons.find(c=>c.id===decodeURIComponent(couponMatch[1]));
        if(!coupon)return {status:404,error:'الكود غير موجود'};
        coupon.kind=b.kind==='package'?'package':'single';coupon.amount=amount;coupon.usageLimit=usageLimit;coupon.start=String(b.start||'');coupon.end=String(b.end||'');coupon.active=b.active!==false;saveCoupons();
        return {status:200,body:{ok:true}};
      });
      return send(res,result.status,result.body||{error:result.error});
    }
    if(p==='/api/admin/users'&&m==='GET'){
      const listed=await withPaymentStateLock(()=>users.map(u=>({id:u.id,name:u.name,phone:u.phone||'',parentPhone:u.parentPhone||'',governorate:u.governorate||'',email:u.email||'',provider:u.provider,verified:!!u.verified,createdAt:u.createdAt,balance:walletFor(u.id).balance})));
      return send(res,200,{users:listed});
    }
    if(p==='/api/admin/wallets'&&m==='GET'){
      const state=await withPaymentStateLock(()=>({wallets:wallets.map(wallet=>({...wallet})),transactions:transactions.map(transaction=>({...transaction}))}));
      return send(res,200,state);
    }
    if(p==='/api/admin/wallets/add'&&m==='POST'){
      const b=await readBody(req,4096),amount=Number(b.amount),user=users.find(x=>x.id===b.userId);
      if(!user||!Number.isFinite(amount)||amount<=0)return send(res,400,{error:'بيانات الإضافة غير صالحة'});
      const result=await withPaymentStateLock(()=>{
        const w=walletFor(user.id);w.balance+=amount;
        transactions.push({id:newId(),requestId:'admin-'+newId(),userId:user.id,type:'add',amount,at:new Date().toISOString()});
        saveWallets();saveTransactions();
        return {balance:w.balance};
      });
      return send(res,200,{ok:true,balance:result.balance});
    }
    if(p==='/api/admin/research-log'&&m==='GET')return send(res,200,{log:researchLog});
    if(p==='/api/admin/research/free'&&m==='POST'){const b=await readBody(req,300*1024);researchLog.push({id:newId(),type:'free',admin:true,subject:String(b.subject||''),title:String(b.title||''),studentCount:Number(b.studentCount)||0,at:new Date().toISOString()});saveResearchLog();return send(res,201,{ok:true,free:true});}
    if(p==='/api/admin/ai'&&m==='GET')return send(res,200,{provider:cfg.provider,model:cfg.model,maxTokens:cfg.maxTokens,hasKey:!!activeKey(),keySource:keySource(),lastTest:cfg.lastTest,usage:cfg.usage,errors});
    if(p==='/api/admin/ai'&&m==='PUT') {
      const b=await readBody(req,8192);
      if(b.provider!==undefined&&!['gemini','openai','anthropic'].includes(b.provider))return send(res,400,{error:'المزوّد غير مدعوم'});
      if(b.model!==undefined&&!/^[\w.:-]{3,80}$/.test(String(b.model)))return send(res,400,{error:'اسم النموذج غير صالح'});
      if(b.maxTokens!==undefined&&(!Number.isInteger(Number(b.maxTokens))||Number(b.maxTokens)<500||Number(b.maxTokens)>8000))return send(res,400,{error:'الحد الأقصى بين 500 و8000'});
      if(b.apiKey!==undefined&&(!String(b.apiKey).trim()||String(b.apiKey).length<20||/\s/.test(String(b.apiKey))))return send(res,400,{error:'المفتاح يبدو غير صالح'});
      if(b.provider!==undefined)cfg.provider=b.provider;
      if(b.model!==undefined)cfg.model=String(b.model);
      if(b.maxTokens!==undefined)cfg.maxTokens=Number(b.maxTokens);
      if(b.apiKey!==undefined){cfg.apiKey=String(b.apiKey).trim();cfg.apiKeyProvider=cfg.provider;cfg.apiKeys[cfg.provider]=cfg.apiKey;cfg.lastTest=null;}
      saveCfg();return send(res,200,{ok:true});
    }
    if(p==='/api/admin/ai/key'&&m==='DELETE'){delete cfg.apiKeys[cfg.provider];if(cfg.apiKeyProvider===cfg.provider)cfg.apiKey='';cfg.lastTest=null;saveCfg();return send(res,200,{ok:true,hasKey:!!activeKey(),keySource:keySource()});}
    if(p==='/api/admin/ai/test'&&m==='POST'){
      let result;try{await callProvider({model:cfg.model,max_tokens:16,messages:[{role:'user',content:'ping'}]});result={ok:true,at:new Date().toISOString(),message:'الاتصال يعمل.'};}
      catch(e){logErr('test',e);result={ok:false,at:new Date().toISOString(),message:scrub(e.message)};}
      cfg.lastTest=result;saveCfg();return send(res,200,result);
    }
    const qm=p.match(/^\/api\/admin\/questions\/([^/]+)$/);
    if(qm&&m==='PUT'){
      const key=decodeURIComponent(qm[1]);if(!VALID_KEY.test(key))return send(res,400,{error:'مفتاح المادة غير صالح'});
      const b=await readBody(req,1024*1024);
      const all=loadQuestions();
      const list=cleanQuestions(b.list,all[key]||[]);
      const prior=all[key]||[];
      if(prior.length && list.length<prior.length && b.confirmDeletion!==true)return send(res,409,{error:'القائمة الجديدة أقل من القديمة. يلزم تأكيد الحذف صراحةً.'});
      for(const old of prior){const current=list.find(q=>q.id===old.id);if(current && (old.subs||[]).length>current.subs.length && b.confirmDeletion!==true)return send(res,409,{error:'تم اكتشاف حذف أسئلة فرعية. يلزم تأكيد الحذف صراحةً.'});}
      all[key]=list;writeJson('questions.json',all);syncResearchCatalogQuestions(key,list);return send(res,200,{ok:true,list});
    }
    return send(res,404,{error:'غير موجود'});
  }
  return send(res,404,{error:'غير موجود'});
}
function serveStatic(req,res,url) {
  let rel;try{rel=decodeURIComponent(url.pathname);}catch{return send(res,400,'Bad request',{'Content-Type':'text/plain'});}
  if(rel==='/')rel='/index.html';
  const name=rel.replace(/^\/+/, '');
  if(!STATIC_FILES.has(name))return send(res,404,'Not found',{'Content-Type':'text/plain'});
  const target=path.resolve(PUBLIC_DIR,...name.split('/'));
  const relative=path.relative(PUBLIC_DIR,target);
  if(relative==='..'||relative.startsWith('..'+path.sep)||path.isAbsolute(relative))return send(res,404,'Not found',{'Content-Type':'text/plain'});
  fs.readFile(target,(err,buf)=>{
    if(err)return send(res,404,'Not found',{'Content-Type':'text/plain'});
    const body=name==='index.html'
      ? buf.toString('utf8').replace('__ABHATHI_OG_IMAGE_URL__',(PUBLIC_BASE_URL+'/assets/abhathi-logo.webp.png').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char])))
      : buf;
    send(res,200,req.method==='HEAD'?'':body,{'Content-Type':MIME[path.extname(name)]||'application/octet-stream','Cache-Control':'no-cache'});
  });
}
const server=http.createServer(async(req,res)=>{
  try{const url=new URL(req.url,'http://'+(req.headers.host||'localhost'));if(url.pathname.startsWith('/api/'))return await api(req,res,url);if(!['GET','HEAD'].includes(req.method))return send(res,405,'Method not allowed',{'Content-Type':'text/plain'});serveStatic(req,res,url);}
  catch(e){logErr('server',e);if(!res.headersSent)send(res,e.status||500,{error:e.status?scrub(e.message):'حدث خطأ في الخادم'});else res.end();}
});
if(require.main===module)server.listen(PORT,'0.0.0.0',()=>console.log('Abhathi running on port '+PORT+'; AI key: '+(activeKey()?'set':'NOT SET')));
module.exports={server,cleanQuestions,loadQuestions,withPaymentStateLock};
