/*
阿里云盘 — 每日签到领奖励（清理修复版）
原作者：Sliverkiss（阿里云盘任务）
适配版本：2024-04-19 版接口（2026-12-11 真机日志验证）
清理整理：Muse — 2026-12-11

说明：
- 修复原版领取签到奖励时 result.description 空引用报错（接口返回结构变化后必崩），领取失败时记录原始响应便于排查
- 保留：刷新令牌、签到、领取签到奖励、领取备份奖励、周五会员日（非会员自动跳过）、补签卡领取、好运瓶
- 移除：时光设备间备份上传任务（要往相册传文件，收益为 0）
- 首次使用：开着 AliYunPan.snippet 打开一次阿里云盘 App 抓 refresh_token；旧版脚本存的 aliyun_data 会自动导入，不用重新抓
- 防封：触发后随机延迟 1~30 分钟、每天只跑一次、请求间隔随机 1~3 秒
- 分流：阿里云盘是国内站，走直连即可，不用加海外分流

[rewrite_local]
^https://(auth|aliyundrive)\.alipan\.com/v2/account/token url script-request-body https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/aliyunpan.js
^https://auth\.aliyundrive\.com/v2/account/token url script-request-body https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/aliyunpan.js

[mitm]
hostname = auth.alipan.com, auth.aliyundrive.com, aliyundrive.alipan.com

[task_local]
5 10,20 * * * https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/aliyunpan.js, tag=阿里云盘签到, enabled=true
*/

const RT_KEY = "aliyunpan_refresh_token";
const NICK_KEY = "aliyunpan_nick_name";
const DEVICE_KEY = "aliyunpan_device_id";
const LAST_KEY = "aliyunpan_last_sign_date";
const LEGACY_KEY = "aliyun_data";

function notify(title, subtitle, body) {
  if (typeof $notify !== "undefined") $notify(title, subtitle, body);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function randInt(min, max) {
  return min + Math.floor(Math.random() * (max - min + 1));
}

function todayStr() {
  const d = new Date();
  return d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate();
}

const FALLBACK_UA = "AliApp(AYSD/6.22.1) com.alicloud.smartdrive/6.22.1 Version/27.0.1 Channel/201200 Language/zh-Hans-CN /iOS Mobile/iPhone19,7";
// 优先用抓包存下的真机 UA（App 升级后重新打开一次即更新），没有才用兜底
const APP_UA = $prefs.valueForKey("aliyunpan_ua") || FALLBACK_UA;

function post(url, headers, body) {
  return new Promise((resolve) => {
    const h = Object.assign({
      "Content-Type": "application/json",
      "User-Agent": APP_UA,
      "Accept-Language": "zh-Hans-CN",
      "Referer": "https://member.aliyundrive.com/"
    }, headers || {});
    $task.fetch({ url: url, method: "POST", headers: h, body: JSON.stringify(body || {}) }).then(
      (r) => {
        let data = null;
        try { data = JSON.parse(r.body || ""); } catch (e) { /* ignore */ }
        resolve({ statusCode: r.statusCode, data: data, raw: r.body || "" });
      },
      () => resolve({ statusCode: 0, data: null, raw: "" })
    );
  });
}

// 瞬时失败（网络/429/5xx）重试一次
async function postRetry(url, headers, body) {
  let resp = await post(url, headers, body);
  if (resp.statusCode === 0 || resp.statusCode === 429 || resp.statusCode >= 500) {
    await sleep(randInt(5000, 15000));
    resp = await post(url, headers, body);
  }
  return resp;
}

// ---------- 抓包：存 refresh_token ----------
const SIG_HEADERS = ["x-timestamp", "X-Canary", "x-sgext", "x-signature", "x-sign", "x-mini-wua", "x-umt", "x-signature-v2", "x-nonce", "x-device-id"];
function handleCapture() {
  // 活动请求：存 App 的签名头套件，领取接口认它（缺了回 403 请升级客户端）
  if (($request.url || "").indexOf("/activity/") !== -1) {
    const headers = $request.headers || {};
    const suite = {};
    SIG_HEADERS.forEach((k) => { if (headers[k]) suite[k] = headers[k]; });
    if (suite["x-signature"] || suite["x-mini-wua"]) {
      $prefs.setValueForKey(JSON.stringify(suite), "aliyunpan_sig_headers");
      console.log("[aliyunpan-capture] sig headers saved (" + Object.keys(suite).length + ")");
    }
    $done({});
    return;
  }
  // 顺带保存真机 UA，签到请求用它回放
  const ua = ($request.headers && ($request.headers["User-Agent"] || $request.headers["user-agent"])) || "";
  if (ua && ua.indexOf("AliApp") >= 0 && $prefs.valueForKey("aliyunpan_ua") !== ua) {
    $prefs.setValueForKey(ua, "aliyunpan_ua");
    console.log("[aliyunpan-capture] UA saved");
  }
  let token = "";
  try {
    const body = JSON.parse($request.body || "{}");
    if (body && body.refresh_token) token = body.refresh_token;
  } catch (e) { /* 非 JSON 再试 form 编码 */ }
  if (!token) {
    const m = String($request.body || "").match(/(?:^|&)refresh_token=([^&]+)/);
    if (m) token = decodeURIComponent(m[1]);
  }
  if (token) {
    const old = $prefs.valueForKey(RT_KEY);
    if (old !== token) {
      $prefs.setValueForKey(token, RT_KEY);
      console.log("[aliyunpan-capture] refresh_token saved");
      notify("阿里云盘签到", "令牌已保存", "之后每天自动签到领奖励");
    }
  }
  $done({});
}

// ---------- 任务 ----------
function importLegacy() {
  if ($prefs.valueForKey(RT_KEY)) return;
  try {
    const raw = $prefs.valueForKey(LEGACY_KEY);
    if (!raw) return;
    const list = JSON.parse(raw);
    if (Array.isArray(list) && list[0] && list[0].refresh_token) {
      $prefs.setValueForKey(list[0].refresh_token, RT_KEY);
      if (list[0].name) $prefs.setValueForKey(list[0].name, NICK_KEY);
      if (list[0].device_id) $prefs.setValueForKey(list[0].device_id, DEVICE_KEY);
      console.log("[aliyunpan] imported legacy aliyun_data");
    }
  } catch (e) { /* ignore */ }
}

async function refreshAccessToken() {
  const rt = $prefs.valueForKey(RT_KEY);
  const resp = await postRetry("https://auth.aliyundrive.com/v2/account/token", {}, {
    grant_type: "refresh_token",
    refresh_token: rt
  });
  const d = resp.data;
  if (!d || !d.access_token) {
    console.log("[aliyunpan] token refresh failed HTTP " + resp.statusCode + " " + resp.raw.slice(0, 200));
    return { token: null, network: resp.statusCode === 0 || resp.statusCode >= 500 };
  }
  if (d.refresh_token) $prefs.setValueForKey(d.refresh_token, RT_KEY);
  if (d.nick_name) $prefs.setValueForKey(d.nick_name, NICK_KEY);
  if (d.device_id) $prefs.setValueForKey(d.device_id, DEVICE_KEY);
  if (d.user_id) $prefs.setValueForKey(d.user_id, "aliyunpan_user_id");
  return { token: d.access_token, network: false };
}

function authHeaders(token) {
  const h = { authorization: "Bearer " + token };
  const dev = $prefs.valueForKey(DEVICE_KEY);
  if (dev) h["x-device-id"] = dev;
  return h;
}

// ---------- secp256k1 设备签名（阿里云盘领取接口认 X-Signature，算法同 OpenList 驱动） ----------
function sha256Bytes(ascii) {
  function rr(v, a) { return (v >>> a) | (v << (32 - a)); }
  const K = [0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
  let H = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
  const bytes = [];
  for (let i = 0; i < ascii.length; i++) bytes.push(ascii.charCodeAt(i) & 0xff);
  const bitLen = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  for (let i = 7; i >= 0; i--) bytes.push(Math.floor(bitLen / Math.pow(2, i * 8)) & 0xff);
  for (let b = 0; b < bytes.length; b += 64) {
    const w = new Array(64);
    for (let i = 0; i < 16; i++) w[i] = (bytes[b+i*4]<<24)|(bytes[b+i*4+1]<<16)|(bytes[b+i*4+2]<<8)|bytes[b+i*4+3];
    for (let i = 16; i < 64; i++) {
      const s0 = rr(w[i-15],7)^rr(w[i-15],18)^(w[i-15]>>>3);
      const s1 = rr(w[i-2],17)^rr(w[i-2],19)^(w[i-2]>>>10);
      w[i] = (w[i-16]+s0+w[i-7]+s1)|0;
    }
    let [a,b2,c,d,e,f,g,h] = H;
    for (let i = 0; i < 64; i++) {
      const S1 = rr(e,6)^rr(e,11)^rr(e,25);
      const ch = (e&f)^(~e&g);
      const t1 = (h+S1+ch+K[i]+w[i])|0;
      const S0 = rr(a,2)^rr(a,13)^rr(a,22);
      const mj = (a&b2)^(a&c)^(b2&c);
      const t2 = (S0+mj)|0;
      h=g; g=f; f=e; e=(d+t1)|0; d=c; c=b2; b2=a; a=(t1+t2)|0;
    }
    H = [(H[0]+a)|0,(H[1]+b2)|0,(H[2]+c)|0,(H[3]+d)|0,(H[4]+e)|0,(H[5]+f)|0,(H[6]+g)|0,(H[7]+h)|0];
  }
  const out = [];
  H.forEach((x) => { out.push((x>>>24)&0xff,(x>>>16)&0xff,(x>>>8)&0xff,x&0xff); });
  return out;
}
function bytesToHex(bs) { return bs.map((x) => ("0" + x.toString(16)).slice(-2)).join(""); }
function hexToBig(hex) { return BigInt("0x" + hex); }
function bigToHex32(x) { return x.toString(16).padStart(64, "0"); }

const SECP_P = hexToBig("FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEFFFFFC2F");
const SECP_N = hexToBig("FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141");
const SECP_G = [hexToBig("79BE667EF9DCBBAC55A06295CE870B07029BFCDB2DCE28D959F2815B16F81798"), hexToBig("483ADA7726A3C4655DA4FBFC0E1108A8FD17B448A68554199C47D08FFB10D4B8")];
function modInv(a, m) {
  let [r0, r1] = [((a % m) + m) % m, m];
  let [s0, s1] = [1n, 0n];
  while (r1 > 0n) { const q = r0 / r1; [r0, r1] = [r1, r0 - q * r1]; [s0, s1] = [s1, s0 - q * s1]; }
  return ((s0 % m) + m) % m;
}
function pointAdd(p1, p2) {
  if (!p1) return p2; if (!p2) return p1;
  const [x1, y1] = p1, [x2, y2] = p2;
  let lam;
  if (x1 === x2) {
    if (y1 !== y2 || y1 === 0n) return null;
    lam = (3n * x1 * x1 % SECP_P) * modInv(2n * y1, SECP_P) % SECP_P;
  } else {
    lam = ((y2 - y1) % SECP_P + SECP_P) % SECP_P * modInv(x2 - x1, SECP_P) % SECP_P;
  }
  const x3 = ((lam * lam - x1 - x2) % SECP_P + SECP_P) % SECP_P;
  const y3 = ((lam * (x1 - x3) - y1) % SECP_P + SECP_P) % SECP_P;
  return [x3, y3];
}
function pointMul(k, p) {
  let r = null, add = p;
  while (k > 0n) { if (k & 1n) r = pointAdd(r, add); add = pointAdd(add, add); k >>= 1n; }
  return r;
}
function secpSign(privHex, hashBytes) {
  const d = hexToBig(privHex);
  const z = hexToBig(bytesToHex(hashBytes));
  while (true) {
    let kHex = "";
    for (let i = 0; i < 8; i++) kHex += Math.floor(Math.random() * 0xffffffff).toString(16).padStart(8, "0");
    const k = hexToBig(kHex) % (SECP_N - 1n) + 1n;
    const R = pointMul(k, SECP_G);
    const r = R[0] % SECP_N;
    if (r === 0n) continue;
    let s = modInv(k, SECP_N) * ((z + r * d) % SECP_N) % SECP_N;
    if (s === 0n) continue;
    let v = Number(R[1] & 1n);
    if (s > SECP_N / 2n) { s = SECP_N - s; v ^= 1; }
    return bigToHex32(r) + bigToHex32(s) + v.toString(16).padStart(2, "0");
  }
}
function secpPubHex(privHex) {
  const P = pointMul(hexToBig(privHex), SECP_G);
  return bigToHex32(P[0]) + bigToHex32(P[1]);
}
// 设备签名：deviceId = sha256(userId)，私钥即 deviceId 字节，签名数据 appId:deviceId:userId:0
const SECP_APP_ID = "5dde4e1bdf9e4966b387ba58f4b3fdc3";
function deviceSignature(userId) {
  const deviceId = bytesToHex(sha256Bytes(userId));
  const sig = secpSign(deviceId, sha256Bytes(SECP_APP_ID + ":" + deviceId + ":" + userId + ":0"));
  return { deviceId: deviceId, signature: sig, pubKey: secpPubHex(deviceId) };
}

function sigHeaders() {
  try { return JSON.parse($prefs.valueForKey("aliyunpan_sig_headers") || "{}"); } catch (e) { return {}; }
}

async function ensureUserId(token) {
  let uid = $prefs.valueForKey("aliyunpan_user_id");
  if (uid) return uid;
  const resp = await post("https://api.alipan.com/v2/user/get", authHeaders(token), {});
  uid = resp.data && resp.data.user_id;
  if (uid) $prefs.setValueForKey(uid, "aliyunpan_user_id");
  return uid || "";
}

async function createDeviceSession(token, ds) {
  const h = Object.assign({}, authHeaders(token), {
    "X-Signature": ds.signature,
    "X-Device-Id": ds.deviceId,
    "X-Canary": "client=Android,app=adrive,version=v4.1.0"
  });
  const resp = await post("https://api.alipan.com/users/v1/users/device/create_session", h, {
    deviceName: "samsung", modelName: "SM-G9810", nonce: 0,
    pubKey: ds.pubKey, refreshToken: $prefs.valueForKey(RT_KEY) || ""
  });
  console.log("[aliyunpan] create_session HTTP " + resp.statusCode + " " + resp.raw.slice(0, 200));
  return resp;
}

function claimOk(resp) {
  const d = resp.data || {};
  const msg = d.message || d.display_message || "";
  if (/已领取|重复|already/i.test(msg)) return { ok: true, text: "已领取" };
  const result = d.result;
  if (resp.statusCode === 200 && result && (result.description || result.name)) return { ok: true, text: result.description || result.name };
  if (resp.statusCode === 200 && result && !msg) return { ok: true, text: "已领取" };
  return null;
}

async function claimReward(token, url, signInCount, label) {
  const body = { signInDay: String(signInCount) };
  const uid = await ensureUserId(token);
  let resp = null;
  if (uid) {
    const ds = deviceSignature(uid);
    const sigH = Object.assign({}, authHeaders(token), {
      "X-Signature": ds.signature,
      "X-Device-Id": ds.deviceId,
      "X-Canary": "client=Android,app=adrive,version=v4.1.0"
    });
    resp = await post(url, sigH, body);
    console.log("[aliyunpan] " + label + " claim(sig) HTTP " + resp.statusCode + " " + resp.raw.slice(0, 200));
    let ok = claimOk(resp);
    if (ok) return ok;
    if (resp.statusCode === 403 || /DeviceSessionSignatureInvalid/.test(resp.raw)) {
      await createDeviceSession(token, ds);
      resp = await post(url, sigH, body);
      console.log("[aliyunpan] " + label + " claim(sig+session) HTTP " + resp.statusCode + " " + resp.raw.slice(0, 200));
      ok = claimOk(resp);
      if (ok) return ok;
    }
    // 再试：签名 + App 抓到的 wua 套件
    const suite = sigHeaders();
    if (suite["x-mini-wua"]) {
      const mixH = Object.assign({}, authHeaders(token), {
        "X-Signature": ds.signature, "X-Device-Id": ds.deviceId,
        "x-mini-wua": suite["x-mini-wua"], "x-sgext": suite["x-sgext"] || "",
        "x-umt": suite["x-umt"] || "", "X-Canary": suite["X-Canary"] || "client=iOS,app=adrive,version=v6.22.1"
      });
      resp = await post(url, mixH, body);
      console.log("[aliyunpan] " + label + " claim(sig+wua) HTTP " + resp.statusCode + " " + resp.raw.slice(0, 200));
      ok = claimOk(resp);
      if (ok) return ok;
    }
  } else {
    resp = await post(url, authHeaders(token), body);
    console.log("[aliyunpan] " + label + " claim(no-uid) HTTP " + resp.statusCode + " " + resp.raw.slice(0, 200));
    const ok = claimOk(resp);
    if (ok) return ok;
  }
  const d = (resp && resp.data) || {};
  const msg = d.message || d.display_message || "";
  return { ok: false, text: msg || ("HTTP " + (resp ? resp.statusCode : 0)) };
}

async function runTask() {
  const today = todayStr();
  if ($prefs.valueForKey(LAST_KEY) === today) {
    console.log("阿里云盘签到：今日已跑，跳过");
    $done();
    return;
  }
  importLegacy();
  if (!$prefs.valueForKey(RT_KEY)) {
    notify("阿里云盘签到", "还没抓到令牌", "开着 AliYunPan 规则打开一次阿里云盘 App");
    $done();
    return;
  }

  if ($prefs.valueForKey("aliyunpan_delay") !== "false") {
    const delayMin = randInt(1, 30);
    console.log("阿里云盘签到：随机延迟 " + delayMin + " 分钟后执行");
    await sleep(delayMin * 60000);
  }
  if ($prefs.valueForKey(LAST_KEY) === today) {
    console.log("阿里云盘签到：延迟期间已跑，跳过");
    $done();
    return;
  }

  const refreshed = await refreshAccessToken();
  const token = refreshed.token;
  if (!token) {
    notify("阿里云盘签到", refreshed.network ? "网络异常" : "令牌失效",
      refreshed.network ? "令牌刷新没发出去，20:05 将自动重试" : "打开阿里云盘 App 重新抓一次令牌");
    $done();
    return;
  }
  const nick = $prefs.valueForKey(NICK_KEY) || "";
  const lines = [];

  // 签到
  await sleep(randInt(1000, 3000));
  const signResp = await postRetry("https://member.aliyundrive.com/v2/activity/sign_in_list", authHeaders(token), {});
  const signData = signResp.data || {};
  if (signData.message || !signData.result) {
    console.log("[aliyunpan] sign_in_list resp HTTP " + signResp.statusCode + " " + signResp.raw.slice(0, 300));
    notify("阿里云盘签到", "签到失败", signResp.statusCode === 0 ? "网络异常，20:05 将自动重试" : (signData.message || ("HTTP " + signResp.statusCode)));
    $done();
    return;
  }
  const r = signData.result;
  const signInCount = Number(r.signInCount);
  if (!isFinite(signInCount) || signInCount <= 0) {
    console.log("[aliyunpan] signInCount abnormal: " + JSON.stringify(r).slice(0, 300));
    notify("阿里云盘签到", "签到失败", "签到天数异常，20:05 将自动重试");
    $done();
    return;
  }
  const infos = r.signInInfos || [];
  const info = infos.find((e) => Number(e.day) === signInCount) || infos[signInCount - 1] || {};
  const rewards = info.rewards || [];
  console.log("[aliyunpan] rewards: " + JSON.stringify(rewards).slice(0, 500));
  lines.push("签到：第 " + signInCount + " 天" + (r.isSignIn ? "（今日新签）" : "（今日已签）"));
  if (rewards[0]) lines.push("签到奖励：" + rewards[0].name);
  if (rewards[1]) lines.push("备份奖励：" + rewards[1].name);

  // 领取签到奖励
  await sleep(randInt(1000, 3000));
  const signClaim = await claimReward(token, "https://member.aliyundrive.com/v1/activity/sign_in_reward?_rx-s=mobile", signInCount, "sign");
  lines.push("领取签到奖励：" + (signClaim.ok ? "成功 " + signClaim.text : "失败 " + signClaim.text));

  // 领取备份奖励（没有备份奖励、或备份任务未完成时跳过，不连带 guard 永不写入）
  let backClaim = { ok: true, text: "无备份奖励，跳过" };
  const backReward = rewards[1];
  if (backReward) {
    const st = String(backReward.status || backReward.rewardStatus || backReward.state || "");
    if (st && !/finish|complete|done|available|can|2|3/i.test(st)) {
      backClaim = { ok: true, text: "备份任务未完成，跳过" };
      lines.push("领取备份奖励：" + backClaim.text);
    } else {
      await sleep(randInt(1000, 3000));
      backClaim = await claimReward(token, "https://member.aliyundrive.com/v2/activity/sign_in_task_reward?_rx-s=mobile", signInCount, "backup");
      lines.push("领取备份奖励：" + (backClaim.ok ? "成功 " + backClaim.text : "失败 " + backClaim.text));
    }
  }

  // 周五会员日
  if (new Date().getDay() === 5) {
    await sleep(randInt(1000, 3000));
    const vipResp = await post("https://member.aliyundrive.com/v2/activity/vip_day_reward?_rx-s=mobile", authHeaders(token), {});
    const vd = vipResp.data || {};
    if (vipResp.statusCode === 200 && vipResp.data && !vd.message) lines.push("周五会员日：领取成功");
    else if (vd.message && !/并非会员|不是会员/.test(vd.message)) lines.push("周五会员日：" + vd.message);
  }

  // 补签卡（只领已完成的）
  await sleep(randInt(1000, 3000));
  const cardResp = await post("https://member.aliyundrive.com/v2/activity/complement_task_detail?_rx-s=mobile", authHeaders(token), {});
  const card = (cardResp.data && cardResp.data.result) || {};
  const finished = (card.tasks || []).find((t) => t.status === "finished");
  if (finished) {
    await sleep(randInt(1000, 3000));
    const claimResp = await post("https://member.aliyundrive.com/v2/activity/complement_task_reward?_rx-s=mobile", authHeaders(token), {
      period: card.period,
      taskId: finished.taskId
    });
    const cd = claimResp.data || {};
    if (claimResp.statusCode === 200 && claimResp.data && !cd.message) lines.push("补签卡：成功领取 1 张");
    else lines.push("补签卡：" + (cd.message || ("HTTP " + claimResp.statusCode)));
  }

  // 好运瓶（签到页版：按名称/类型选瓶子奖励的 goodsId，不盲取第一个）
  const bottleReward = rewards.find((x) => x && (x.goodsId || x.goods_id) && /瓶|bottle/i.test(String(x.name || "") + " " + String(x.type || x.rewardType || "")));
  if (bottleReward) {
    await sleep(randInt(1000, 3000));
    const now = new Date();
    const month = "" + now.getFullYear() + String(now.getMonth() + 1).padStart(2, "0");
    const lbResp = await post("https://member.aliyundrive.com/v2/activity/sign_in_luckyBottle?_rx-s=mobile", authHeaders(token), {
      month: month,
      signInDay: signInCount,
      goodsId: bottleReward.goodsId || bottleReward.goods_id
    });
    const lbd = lbResp.data || {};
    console.log("[aliyunpan] luckyBottle resp HTTP " + lbResp.statusCode + " " + lbResp.raw.slice(0, 200));
    if (lbResp.statusCode === 200 && lbResp.data && !lbd.message) lines.push("好运瓶：领取成功");
  } else if (rewards.some((x) => x && (x.goodsId || x.goods_id))) {
    console.log("[aliyunpan] rewards have goodsId but none looks like bottle, skip luckyBottle");
  }

  // 好运瓶（瓶子页版）
  let bottles = 0;
  for (let i = 0; i < 5; i++) {
    await sleep(randInt(1000, 3000));
    const bResp = await post("https://api.aliyundrive.com/adrive/v1/bottle/fish", authHeaders(token), {});
    const bd = bResp.data || {};
    if (bd.bottleName) { bottles++; continue; }
    break;
  }
  if (bottles > 0) lines.push("好运瓶：领取 " + bottles + " 个");

  if (signClaim.ok && backClaim.ok) {
    $prefs.setValueForKey(today, LAST_KEY);
  } else {
    lines.push("领取未完成，今晚 20:05 自动重试");
  }
  notify("阿里云盘签到" + (nick ? " · " + nick : ""), "第 " + signInCount + " 天", lines.join("\n"));
  $done();
}

if (typeof $request !== "undefined") {
  handleCapture();
} else {
  runTask();
}
