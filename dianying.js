/* 癫影 — 每日自动签到（邮箱密码登录 + BrowserProof 签名，Cookie 缓存，随机延迟防封）
   清理整理：Muse — 重写版，账号密码走 BoxJS 本地填写，不进仓库
   原作者：Muse
   适配版本：m.dian115.com（2026-12-11）
   [rewrite_local]
   ^https://m\.dian115\.com/api/portal/ url script-request-header https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/dianying.js
   [task_local]
   5 10,20 * * * https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/dianying.js, tag=癫影签到, enabled=true
   [mitm]
   hostname = m.dian115.com
   另需分流：添加 ProxyFilter.list 分流资源（策略选 proxy），或手动在 geoip,cn,direct 之前加 host-suffix, dian115.com, proxy
*/
const BASE = "https://m.dian115.com";
const API = BASE + "/api/portal";
const POLICY = "proxy";
const SIGNIN_MODE = "normal";
const PREF = {
  email: "dian115_email",
  password: "dian115_password",
  cookie: "dian115_cookie",
  visitor: "dian115_visitor_id",
  ua: "dian115_ua",
  priv: "dian115_privkey_hex",
  last: "dian115_last_sign_date"
};
const DEFAULT_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";

function log(msg) { console.log("[癫影签到] " + msg); }
function notify(subtitle, body) {
  if (typeof $notify !== "undefined") $notify("癫影签到", subtitle || "", body || "");
  log((subtitle || "") + " " + (body || ""));
}
function prefGet(key) { try { return $prefs.valueForKey(key) || ""; } catch (e) { return ""; } }
function prefSet(key, value) { try { $prefs.setValueForKey(value, key); } catch (e) { log("保存失败 " + key); } }
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function todayStr() { const d = new Date(); return d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate(); }
function headerGet(headers, name) {
  if (!headers) return "";
  const lower = name.toLowerCase();
  for (const k in headers) if (k.toLowerCase() === lower) return headers[k];
  return "";
}

// ---------- SHA-256 ----------
function utf8Bytes(str) {
  const out = [];
  for (let i = 0; i < str.length; i++) {
    let c = str.codePointAt(i);
    if (c > 0xffff) i++;
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 0x3f), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
  }
  return new Uint8Array(out);
}
const SHA256_K = [
  0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
  0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
  0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
  0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
  0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
  0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
  0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
  0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
];
function sha256Bytes(input) {
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));
  let h = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
  const bitLen = input.length * 8;
  const paddedLen = (((input.length + 9 + 63) >> 6) << 6);
  const msg = new Uint8Array(paddedLen);
  msg.set(input);
  msg[input.length] = 0x80;
  const dv = new DataView(msg.buffer);
  dv.setUint32(paddedLen - 4, bitLen >>> 0);
  dv.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000));
  const w = new Uint32Array(64);
  for (let block = 0; block < paddedLen; block += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(block + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i-15], 7) ^ rotr(w[i-15], 18) ^ (w[i-15] >>> 3);
      const s1 = rotr(w[i-2], 17) ^ rotr(w[i-2], 19) ^ (w[i-2] >>> 10);
      w[i] = (w[i-16] + s0 + w[i-7] + s1) >>> 0;
    }
    let [a,b,c,d,e,f,g,hh] = h;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      hh = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h = [(h[0]+a)>>>0,(h[1]+b)>>>0,(h[2]+c)>>>0,(h[3]+d)>>>0,(h[4]+e)>>>0,(h[5]+f)>>>0,(h[6]+g)>>>0,(h[7]+hh)>>>0];
  }
  const out = new Uint8Array(32);
  const odv = new DataView(out.buffer);
  h.forEach((v, i) => odv.setUint32(i * 4, v));
  return out;
}

// ---------- P-256 ECDSA ----------
const P256 = {
  p: BigInt("0xffffffff00000001000000000000000000000000ffffffffffffffffffffffff"),
  a: BigInt("0xffffffff00000001000000000000000000000000fffffffffffffffffffffffc"),
  gx: BigInt("0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296"),
  gy: BigInt("0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5"),
  n: BigInt("0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551")
};
function mod(x, m) { const r = x % m; return r >= 0n ? r : r + m; }
function modInv(x, m) {
  let [oldR, r] = [mod(x, m), m];
  let [oldS, s] = [1n, 0n];
  while (r !== 0n) {
    const q = oldR / r;
    [oldR, r] = [r, oldR - q * r];
    [oldS, s] = [s, oldS - q * s];
  }
  return mod(oldS, m);
}
function pointDouble(pt) {
  if (!pt || pt.y === 0n) return null;
  const { p, a } = P256;
  const lambda = mod((3n * pt.x * pt.x + a) * modInv(2n * pt.y, p), p);
  const x = mod(lambda * lambda - 2n * pt.x, p);
  const y = mod(lambda * (pt.x - x) - pt.y, p);
  return { x, y };
}
function pointAdd(p1, p2) {
  if (!p1) return p2;
  if (!p2) return p1;
  const { p } = P256;
  if (p1.x === p2.x) {
    if (mod(p1.y + p2.y, p) === 0n) return null;
    return pointDouble(p1);
  }
  const lambda = mod((p2.y - p1.y) * modInv(p2.x - p1.x, p), p);
  const x = mod(lambda * lambda - p1.x - p2.x, p);
  const y = mod(lambda * (p1.x - x) - p1.y, p);
  return { x, y };
}
function scalarMul(k, pt) {
  let result = null;
  let addend = pt || { x: P256.gx, y: P256.gy };
  while (k > 0n) {
    if (k & 1n) result = pointAdd(result, addend);
    addend = pointDouble(addend);
    k >>= 1n;
  }
  return result;
}
function randomBytes(len) {
  const out = new Uint8Array(len);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    crypto.getRandomValues(out);
    return out;
  }
  for (let i = 0; i < len; i++) {
    out[i] = Math.floor(Math.random() * 256) ^ ((Date.now() >> ((i % 4) * 8)) & 0xff);
  }
  return out;
}
function bytesToBigInt(bytes) { let v = 0n; for (const byte of bytes) v = (v << 8n) | BigInt(byte); return v; }
function bigIntToBytes32(v) {
  const out = new Uint8Array(32);
  for (let i = 31; i >= 0; i--) { out[i] = Number(v & 0xffn); v >>= 8n; }
  return out;
}
function randomScalar() {
  while (true) {
    const v = bytesToBigInt(randomBytes(32));
    if (v >= 1n && v < P256.n) return v;
  }
}
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
function base64urlEncode(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i], b1 = bytes[i + 1], b2 = bytes[i + 2];
    out += B64[b0 >> 2];
    out += B64[((b0 & 3) << 4) | (b1 === undefined ? 0 : b1 >> 4)];
    if (b1 !== undefined) out += B64[((b1 & 15) << 2) | (b2 === undefined ? 0 : b2 >> 6)];
    if (b2 !== undefined) out += B64[b2 & 63];
  }
  return out;
}
function publicJwk(x, y) {
  return { kty: "EC", crv: "P-256", x: base64urlEncode(bigIntToBytes32(x)), y: base64urlEncode(bigIntToBytes32(y)) };
}
function ecdsaSignSha256(d, message) {
  const z = bytesToBigInt(sha256Bytes(utf8Bytes(message)));
  while (true) {
    const k = randomScalar();
    const rPoint = scalarMul(k);
    const r = mod(rPoint.x, P256.n);
    if (r === 0n) continue;
    let s = mod(modInv(k, P256.n) * (z + r * d), P256.n);
    if (s === 0n) continue;
    if (s > P256.n / 2n) s = P256.n - s;
    const sig = new Uint8Array(64);
    sig.set(bigIntToBytes32(r), 0);
    sig.set(bigIntToBytes32(s), 32);
    return sig;
  }
}
function loadOrCreateKey() {
  const saved = prefGet(PREF.priv);
  if (/^[0-9a-fA-F]{64}$/.test(saved)) {
    const d = BigInt("0x" + saved);
    if (d >= 1n && d < P256.n) {
      const q = scalarMul(d);
      return { d, x: q.x, y: q.y };
    }
  }
  const d = randomScalar();
  const q = scalarMul(d);
  prefSet(PREF.priv, d.toString(16).padStart(64, "0"));
  log("已生成并保存新的签名密钥对");
  return { d, x: q.x, y: q.y };
}
function makeUuid() {
  const b = randomBytes(16);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const hex = Array.from(b).map((x) => x.toString(16).padStart(2, "0")).join("");
  return hex.slice(0, 8) + "-" + hex.slice(8, 12) + "-" + hex.slice(12, 16) + "-" + hex.slice(16, 20) + "-" + hex.slice(20);
}

// ---------- Cookie 罐 ----------
function parseCookiePairs(cookieStr) {
  const pairs = {};
  if (!cookieStr) return pairs;
  String(cookieStr).split(";").forEach((part) => {
    const i = part.indexOf("=");
    if (i > 0) pairs[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  });
  return pairs;
}
function mergeSetCookie(jar, headers) {
  let raw = headerGet(headers, "Set-Cookie");
  if (!raw) return jar;
  if (Array.isArray(raw)) raw = raw.join(", ");
  const attrs = ["expires", "max-age", "path", "domain", "samesite", "secure", "httponly"];
  const re = /(?:^|,\s*)([A-Za-z0-9!#$%&'*+\-.^_`|~]+)=([^;,]*)/g;
  let m;
  while ((m = re.exec(String(raw))) !== null) {
    if (attrs.indexOf(m[1].toLowerCase()) !== -1) continue;
    jar[m[1]] = m[2].trim();
  }
  return jar;
}
function jarToCookie(jar) {
  return Object.keys(jar).map((k) => k + "=" + jar[k]).join("; ");
}

// ---------- 重写模式：抓 Cookie ----------
function captureCookie() {
  const headers = $request.headers || {};
  const cookie = headerGet(headers, "Cookie");
  if (cookie && cookie !== prefGet(PREF.cookie)) {
    prefSet(PREF.cookie, cookie);
    notify("Cookie 已保存", "可以去手动运行一次定时任务测试了");
  }
  const visitor = headerGet(headers, "X-Portal-Visitor-Id") || headerGet(headers, "X-Portal-Visitor-ID");
  if (visitor && /^[A-Za-z0-9._-]{8,80}$/.test(visitor)) prefSet(PREF.visitor, visitor);
  const ua = headerGet(headers, "User-Agent");
  if (ua) prefSet(PREF.ua, ua);
  $done({});
}

// ---------- 带 BrowserProof 签名的请求 ----------
async function fetchJson(options) {
  options.opts = Object.assign({}, options.opts || {}, { policy: POLICY });
  let resp;
  try {
    resp = await $task.fetch(options);
  } catch (e) {
    // 网络层失败统一成 status 0，调用方按网络异常处理，不误报脚本异常
    return { status: 0, headers: {}, body: "", data: null };
  }
  let data = null;
  try { data = JSON.parse(resp.body || ""); } catch (e) {}
  return { status: resp.statusCode, headers: resp.headers || {}, body: resp.body || "", data };
}

async function signedRequest(ctx, method, path, bodyObj, currentPath) {
  const baseHeaders = {
    "User-Agent": ctx.ua,
    "Referer": BASE + currentPath,
    "Origin": BASE,
    "Accept": "application/json, text/plain, */*",
    "Accept-Language": "zh-CN,zh-Hans;q=0.9",
    "X-Portal-Visitor-Id": ctx.visitorId,
    "X-Portal-Current-Path": currentPath,
    "X-Requested-With": "XMLHttpRequest",
    "Sec-Fetch-Dest": "empty",
    "Sec-Fetch-Mode": "cors",
    "Sec-Fetch-Site": "same-origin"
  };
  const cookieNow = jarToCookie(ctx.jar);
  if (cookieNow) baseHeaders["Cookie"] = cookieNow;

  if (!ctx.warmed) {
    ctx.warmed = true;
    try {
      const pageHeaders = {
        "User-Agent": ctx.ua,
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "zh-CN,zh-Hans;q=0.9",
        "Sec-Fetch-Dest": "document",
        "Sec-Fetch-Mode": "navigate",
        "Sec-Fetch-Site": "none"
      };
      const c0 = jarToCookie(ctx.jar);
      if (c0) pageHeaders["Cookie"] = c0;
      const page = await fetchJson({ url: BASE + currentPath, method: "GET", headers: pageHeaders });
      mergeSetCookie(ctx.jar, page.headers);
      log("预热页面 " + currentPath + " HTTP " + page.status);
      const c1 = jarToCookie(ctx.jar);
      if (c1) baseHeaders["Cookie"] = c1;
    } catch (e) {
      log("预热页面失败: " + e);
    }
  }

  let proof = "";
  let skew = 0;
  let sessionOk = false;
  if (ctx.session && ctx.session.ok) {
    // 复用本轮已建立的 browser-session，少发请求、更像真人
    proof = ctx.session.proof;
    skew = ctx.session.skew;
    sessionOk = true;
  } else {
    try {
      const ch = await fetchJson({ url: API + "/auth/browser-challenge", method: "GET", headers: baseHeaders });
      mergeSetCookie(ctx.jar, ch.headers);
      if (ch.status >= 200 && ch.status < 300 && ch.data && ch.data.enabled !== false && ch.data.proof) {
        proof = String(ch.data.proof);
        log("已取得 BrowserProof");
      } else {
        log("challenge 未返回 proof（HTTP " + ch.status + "）: " + (ch.body || "").slice(0, 200));
      }
    } catch (e) {
      log("challenge 请求失败: " + e);
    }

    // 页面 JS 拿到 challenge 后还要生成密钥、渲染，注册会话前留一小段真人间隔
    await sleep(600 + Math.floor(Math.random() * 1200));
    try {
      const sessHeaders = Object.assign({}, baseHeaders, { "Content-Type": "application/json" });
      const c2 = jarToCookie(ctx.jar);
      if (c2) sessHeaders["Cookie"] = c2;
      if (proof) sessHeaders["X-Portal-Browser-Proof"] = proof;
      const sess = await fetchJson({
        url: API + "/auth/browser-session",
        method: "POST",
        headers: sessHeaders,
        body: JSON.stringify({ public_jwk: publicJwk(ctx.key.x, ctx.key.y) })
      });
      mergeSetCookie(ctx.jar, sess.headers);
      if (sess.status >= 200 && sess.status < 300 && sess.data && sess.data.enabled !== false) {
        sessionOk = true;
        const serverMs = Number(sess.data.server_time_ms);
        if (isFinite(serverMs) && serverMs > 0) skew = serverMs - Date.now();
        log("browser-session 注册成功，时钟偏移 " + skew + "ms");
      } else {
        log("browser-session 失败（HTTP " + sess.status + "）: " + (sess.body || "").slice(0, 200));
      }
    } catch (e) {
      log("browser-session 请求失败: " + e);
    }
    ctx.session = { ok: sessionOk, proof, skew };
  }

  const headers = Object.assign({}, baseHeaders, { "Content-Type": "application/json" });
  const c3 = jarToCookie(ctx.jar);
  if (c3) headers["Cookie"] = c3; else delete headers["Cookie"];
  if (proof) headers["X-Portal-Browser-Proof"] = proof;
  if (sessionOk) {
    const ts = String(Math.round(Date.now() + skew));
    const nonce = base64urlEncode(randomBytes(24));
    const signed = "portal-browser-request/v1\n" + method + "\n" + path + "\n" + ts + "\n" + nonce;
    headers["X-Portal-Browser-TS"] = ts;
    headers["X-Portal-Browser-Nonce"] = nonce;
    headers["X-Portal-Browser-Sig"] = base64urlEncode(ecdsaSignSha256(ctx.key.d, signed));
  }

  const options = { url: BASE + path, method, headers };
  if (bodyObj !== null && typeof bodyObj !== "undefined") options.body = JSON.stringify(bodyObj);
  const result = await fetchJson(options);
  mergeSetCookie(ctx.jar, result.headers);
  return result;
}

async function signedWithRetry(ctx, method, path, bodyObj, currentPath) {
  let result = await signedRequest(ctx, method, path, bodyObj, currentPath);
  const code = result.data && result.data.code;
  if ((code === "browser_proof_required" || code === "browser_proof_invalid")) {
    log("proof 失效（" + code + "），刷新后重试一次");
    ctx.session = null;
    await sleep(1000 + Math.floor(Math.random() * 2000));
    result = await signedRequest(ctx, method, path, bodyObj, currentPath);
  }
  return result;
}

// ---------- 登录与签到 ----------
async function loginWithPassword(ctx, email, password) {
  log("使用邮箱密码登录…");
  const jarBefore = jarToCookie(ctx.jar);
  const result = await signedWithRetry(ctx, "POST", "/api/portal/auth/login", { email, password }, "/login");
  const data = result.data || {};
  if (result.status >= 200 && result.status < 300) {
    const cookie = jarToCookie(ctx.jar);
    // 登录响应必须新下发 Cookie 才算真登录成功（预热阶段的 Cookie 不算）
    if (cookie && cookie !== jarBefore) {
      prefSet(PREF.cookie, cookie);
      log("登录成功，已缓存 Cookie");
      return true;
    }
    notify("登录未拿到新 Cookie", "服务器返回字段：" + (Object.keys(data).join(", ") || "无") + "，登录可能未真正成功");
    return false;
  }
  const msg = data.msg || data.message || data.code || "服务器没有返回说明";
  notify("登录失败（HTTP " + result.status + "）", msg + "。请检查 BoxJS 里邮箱密码是否填对、节点是否为海外节点");
  log("登录失败响应: " + (result.body || "").slice(0, 300));
  return false;
}

function reportSignin(result) {
  const data = result.data || {};
  const msg = data.msg || data.message || "";
  if (result.status >= 200 && result.status < 300 && typeof data.award !== "undefined") {
    const award = Number(data.award);
    const balance = typeof data.new_balance !== "undefined" ? "，当前余额 " + data.new_balance + " 积分" : "";
    if (award > 0) notify("签到成功 +" + award + " 积分", "普通签到完成" + balance);
    else notify("签到完成，积分变动 " + award, "本次签到积分变动 " + award + balance);
    return "done";
  }
  if (/已签到/.test(msg) || data.code === "already_signed") {
    notify("今天已经签过了", "无需重复签到，明天会自动继续");
    return "done";
  }
  if (result.status === 401) return "auth";
  if (result.status === 0) {
    notify("签到失败（网络异常）", "请求没发出去，20:05 将自动重试");
    return "fail";
  }
  notify("签到失败（HTTP " + result.status + "）", (msg || data.code || "服务器没有返回说明") + "。20:05 将自动重试，请确认走的是海外节点");
  log("失败响应: " + (result.body || "").slice(0, 300));
  return "fail";
}

async function runSignin() {
  if (prefGet(PREF.last) === todayStr()) {
    log("今日已签，跳过");
    return;
  }
  // 防封：触发后随机延迟 1~30 分钟
  if ($prefs.valueForKey("dian115_delay") !== "false") {
    const delayMs = (60 + Math.floor(Math.random() * 1740)) * 1000;
    log("随机延迟 " + Math.round(delayMs / 60000) + " 分钟后签到");
    await sleep(delayMs);
  }
  if (prefGet(PREF.last) === todayStr()) {
    log("延迟期间已签，跳过");
    return;
  }

  const email = prefGet(PREF.email);
  const password = prefGet(PREF.password);
  const hasPassword = !!(email && password);

  let visitorId = prefGet(PREF.visitor);
  if (!/^[A-Za-z0-9._-]{8,80}$/.test(visitorId)) {
    visitorId = makeUuid();
    prefSet(PREF.visitor, visitorId);
  }
  const ctx = {
    jar: parseCookiePairs(prefGet(PREF.cookie)),
    visitorId,
    ua: prefGet(PREF.ua) || DEFAULT_UA,
    key: loadOrCreateKey()
  };
  const hasCookie = Object.keys(ctx.jar).length > 0;

  if (!hasPassword && !hasCookie) {
    notify("还没填账号", "在 BoxJS 的「癫影签到」里填邮箱和密码，或用重写抓一次 Cookie，然后再运行");
    return;
  }
  if (!hasCookie && hasPassword) {
    if (!(await loginWithPassword(ctx, email, password))) return;
    // 登录后真人要跳转到签到页再点签到，留真人间隔
    await sleep(2000 + Math.floor(Math.random() * 3000));
  }

  let outcome = reportSignin(await signedWithRetry(ctx, "POST", "/api/portal/signin", { mode: SIGNIN_MODE }, "/me/signin"));
  if (outcome === "auth") {
    if (hasPassword) {
      log("登录状态失效，用密码重新登录后重试签到");
      ctx.jar = {};
      ctx.warmed = false;
      ctx.session = null;
      if (!(await loginWithPassword(ctx, email, password))) return;
      await sleep(2000 + Math.floor(Math.random() * 3000));
      outcome = reportSignin(await signedWithRetry(ctx, "POST", "/api/portal/signin", { mode: SIGNIN_MODE }, "/me/signin"));
      if (outcome === "auth") {
        notify("登录失效（401）", "重新登录后签到仍被拒，今天记得手动签到");
        return;
      }
    } else {
      notify("登录失效（401）", "Cookie 已过期，请在 BoxJS 填邮箱密码，或重新用 Safari 登录进一次签到页刷新 Cookie");
      return;
    }
  }
  if (outcome === "done") {
    prefSet(PREF.last, todayStr());
    const cookie = jarToCookie(ctx.jar);
    if (cookie) prefSet(PREF.cookie, cookie);
  }
}

(async () => {
  try {
    if (typeof $request !== "undefined" && $request && $request.headers) {
      captureCookie();
    } else {
      await runSignin();
      $done();
    }
  } catch (e) {
    log("脚本异常: " + (e && e.stack ? e.stack : e));
    if (typeof $request !== "undefined" && $request && $request.headers) {
      $done({});
    } else {
      notify("脚本异常", String(e && e.message ? e.message : e) + "。请确认网络走海外节点后重试，今天记得手动签到");
      $done();
    }
  }
})();
