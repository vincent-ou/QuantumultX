/*
小米运动刷步 — Zepp Life 步数同步（微信/支付宝）
原作者：Yuheng0101（登录流程）、577fkj（mimotion 数据模板）
适配版本：2026-12-11
清理整理：Muse — 2026-12-11 集成优化版

集成改进：
- 步数数据按目标步数生成：分段步数合计=总步数，距离/卡路里按步数等比生成，不再是固定模板只改总数
- 每分钟数据按分段生成：活动分钟与分段时段一致，每分钟步数合计与总步数严格相等（旧模板活动全在上午 11 点前，已弃用其步数列）
- 递增模式：按当天已过时间线性涨步数（06:30→22:30），多次运行自然递增
- 令牌缓存：login_token/app_token 复用，失效才重新登录，减少风控
- 每账号独立随机设备 ID（持久化），不再共用写死指纹
- 随机延迟 0.5–5 分钟（每天跑 5 次，延迟不宜长）、账号间随机间隔；账号密码只填本地 BoxJS

[task_local]
# 小米运动刷步（递增模式建议每天多次运行）
5 8,12,16,20,22 * * * https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/xiaomiyundong.js, tag=小米运动刷步, enabled=true
*/

const CACHE_KEY = "xiaomiyundong_cache";
const TEMPLATE_VALUE = "UA8AUBQAUAwAUBoAUAEAYCcAUBkAUB4AUBgAUCAAUAEAUBkAUAwAYAsAYB8AYB0AYBgAYCoAYBgAYB4AUCcAUBsAUB8AUBwAUBIAYBkAYB8AUBoAUBMAUCEAUCIAYBYAUBwAUCAAUBgAUCAAUBcAYBsAYCUAATIPYD0KECQAYDMAYB0AYAsAYCAAYDwAYCIAYB0AYBcAYCQAYB0AYBAAYCMAYAoAYCIAYCEAYCYAYBsAYBUAYAYAYCIAYCMAUB0AUCAAUBYAUCoAUBEAUC8AUB0AUBYAUDMAUDoAUBkAUC0AUBQAUBwAUA0AUBsAUAoAUCEAUBYAUAwAUB4AUAwAUCcAUCYAUCwKYDUAAUUlEC8IYEMAYEgAYDoAYBAAUAMAUBkAWgAAWgAAWgAAWgAAWgAAUAgAWgAAUBAAUAQAUA4AUA8AUAkAUAIAUAYAUAcAUAIAWgAAUAQAUAkAUAEAUBkAUCUAWgAAUAYAUBEAWgAAUBYAWgAAUAYAWgAAWgAAWgAAWgAAUBcAUAcAWgAAUBUAUAoAUAIAWgAAUAQAUAYAUCgAWgAAUAgAWgAAWgAAUAwAWwAAXCMAUBQAWwAAUAIAWgAAWgAAWgAAWgAAWgAAWgAAWgAAWgAAWREAWQIAUAMAWSEAUDoAUDIAUB8AUCEAUC4AXB4AUA4AWgAAUBIAUA8AUBAAUCUAUCIAUAMAUAEAUAsAUAMAUCwAUBYAWgAAWgAAWgAAWgAAWgAAWgAAUAYAWgAAWgAAWgAAUAYAWwAAWgAAUAYAXAQAUAMAUBsAUBcAUCAAWwAAWgAAWgAAWgAAWgAAUBgAUB4AWgAAUAcAUAwAWQIAWQkAUAEAUAIAWgAAUAoAWgAAUAYAUB0AWgAAWgAAUAkAWgAAWSwAUBIAWgAAUC4AWSYAWgAAUAYAUAoAUAkAUAIAUAcAWgAAUAEAUBEAUBgAUBcAWRYAUA0AWSgAUB4AUDQAUBoAXA4AUA8AUBwAUA8AUA4AUA4AWgAAUAIAUCMAWgAAUCwAUBgAUAYAUAAAUAAAUAAAUAAAUAAAUAAAUAAAUAAAUAAAWwAAUAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAeSEAeQ8AcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcBcAcAAAcAAAcCYOcBUAUAAAUAAAUAAAUAAAUAUAUAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcCgAeQAAcAAAcAAAcAAAcAAAcAAAcAYAcAAAcBgAeQAAcAAAcAAAegAAegAAcAAAcAcAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcCkAeQAAcAcAcAAAcAAAcAwAcAAAcAAAcAIAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcCIAeQAAcAAAcAAAcAAAcAAAcAAAeRwAeQAAWgAAUAAAUAAAUAAAUAAAUAAAcAAAcAAAcBoAeScAeQAAegAAcBkAeQAAUAAAUAAAUAAAUAAAUAAAUAAAcAAAcAAAcAAAcAAAcAAAcAAAegAAegAAcAAAcAAAcBgAeQAAcAAAcAAAcAAAcAAAcAAAcAkAegAAegAAcAcAcAAAcAcAcAAAcAAAcAAAcAAAcA8AeQAAcAAAcAAAeRQAcAwAUAAAUAAAUAAAUAAAUAAAUAAAcAAAcBEAcA0AcAAAWQsAUAAAUAAAUAAAUAAAUAAAcAAAcAoAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAYAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcBYAegAAcAAAcAAAegAAcAcAcAAAcAAAcAAAcAAAcAAAeRkAegAAegAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAEAcAAAcAAAcAAAcAUAcAQAcAAAcBIAeQAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcBsAcAAAcAAAcBcAeQAAUAAAUAAAUAAAUAAAUAAAUBQAcBYAUAAAUAAAUAoAWRYAWTQAWQAAUAAAUAAAUAAAcAAAcAAAcAAAcAAAcAAAcAMAcAAAcAQAcAAAcAAAcAAAcDMAeSIAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcAAAcBQAeQwAcAAAcAAAcAAAcAMAcAAAeSoAcA8AcDMAcAYAeQoAcAwAcFQAcEMAeVIAaTYAbBcNYAsAYBIAYAIAYAIAYBUAYCwAYBMAYDYAYCkAYDcAUCoAUCcAUAUAUBAAWgAAYBoAYBcAYCgAUAMAUAYAUBYAUA4AUBgAUAgAUAgAUAsAUAsAUA4AUAMAUAYAUAQAUBIAASsSUDAAUDAAUBAAYAYAUBAAUAUAUCAAUBoAUCAAUBAAUAoAYAIAUAQAUAgAUCcAUAsAUCIAUCUAUAoAUA4AUB8AUBkAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAAfgAA";
const TEMPLATE_HR = "//////9L////////////Vv///////////0v///////////9e/////0n/a///S////////////0b//////////1FK////////////R/////////////////9PTFFpaf9L////////////R////////////0j///////////9K////////////Ov///////////zf///86/zr/Ov88/zf/Pf///0v/S/8/////////////Sf///////////z3//////0r/Ov//////S/9L/zb/Sf9K/0v/Rf9H/zj/Sf9K/0//N////0D/Sf83/zr/Pf9M/0v/Ov9e////////////S////////////zv//z7/O/83/zv/N/83/zr/N/86/z//Nv83/zn/Xv84/zr/PP84/zj/N/9e/zr/N/89/03/P/89/z3/Q/9N/0v/Tv9C/0H/Of9D/zz/Of88/z//PP9A/zr/N/86/zz/Nv87/0D/Ov84/0v/O/84/zf/MP83/zH/Nv83/zf/N/84/zf/Of82/zf/OP83/zb/Mv81/zX/R/9L/0v/O/9I/0T/S/9A/zn/Pf89/zn/Nf9K/07/N/83/zn/Nv83/zv/O/9A/0H/Of8//zj/PP83/zj/S/87/zj/Nv84/zf/Of83/zf/Of83/zb/Nv9L/zj/Nv82/zb/N/85/zf/N/9J/zf/Nv83/zj/Nv84/0r/Sv83/zf/MP///zb/Mv82/zb/Of85/z7/Nv8//0r/S/85/0H/QP9B/0D/Nf89/zj/Ov83/zv/Nv8//0f/Sv9O/0ZeXv///////////1X///////////9B////////////TP///1b//////0////////////9N/////////v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+/v7+";
const TEMPLATE_MINUTE_SUM = 7255;

function pref(k) { const v = $prefs.valueForKey(k); return v == null ? "" : v; }
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function randInt(a, b) { return a + Math.floor(Math.random() * (b - a + 1)); }
function todayStr() { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); }
function notify(t, s, b) { $notify(t, s, b); }

function httpReq(opts) {
  return new Promise((resolve) => {
    $task.fetch(opts).then(
      (resp) => resolve({ statusCode: resp.statusCode, headers: resp.headers || {}, body: resp.body || "", raw: resp.body || "" }),
      (err) => resolve({ statusCode: 0, headers: {}, body: "", raw: "", error: String(err && err.error ? err.error : err) })
    );
  });
}
function formBody(obj) {
  return Object.keys(obj).map((k) => k + "=" + encodeURIComponent(obj[k])).join("&");
}
function b64ToBytes(s) {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const out = [];
  let buf = 0, bits = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "=") break;
    const v = chars.indexOf(c);
    if (v < 0) continue;
    buf = (buf << 6) | v; bits += 6;
    if (bits >= 8) { bits -= 8; out.push((buf >> bits) & 255); }
  }
  return out;
}
function bytesToB64(bytes) {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i], b = i + 1 < bytes.length ? bytes[i + 1] : 0, c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += chars[a >> 2] + chars[((a & 3) << 4) | (b >> 4)] + (i + 1 < bytes.length ? chars[((b & 15) << 2) | (c >> 6)] : "=") + (i + 2 < bytes.length ? chars[c & 63] : "=");
  }
  return out;
}

function parseAccounts() {
  const raw = pref("xiaomiyundong_accounts");
  const list = [];
  raw.split("\n").forEach((line) => {
    const parts = line.trim().split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      list.push({ user: parts[0], pass: parts[1], min: parseInt(parts[2]) || 10000, max: parseInt(parts[3]) || 19999 });
    }
  });
  return list;
}

function genDevice() {
  const hex = "0123456789ABCDEF";
  let did = "";
  for (let i = 0; i < 16; i++) did += hex[randInt(0, 15)];
  const uuid = "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = randInt(0, 15);
    return (c === "x" ? r : (r & 3) | 8).toString(16).toUpperCase();
  });
  return { deviceId: did, uuid: uuid };
}

async function getCode(user, pass) {
  const isEmail = user.indexOf("@") !== -1;
  const username = isEmail ? user : "+86" + user;
  const query = [
    ["client_id", "HuaMi"], ["country_code", "CN"], ["emailOrPhone", username],
    ["password", pass], ["r", "A76391236B3067C26137A285235D581D2026266D010000003CC0790401000000"],
    ["redirect_uri", "https://s3-us-west-2.amazonaws.com/hm-registration/successsignin.html"],
    ["state", "REDIRECTION"], ["t", String(Date.now())], ["token", "access"]
  ].map(([k, v]) => k + "=" + encodeURIComponent(v)).join("&");
  const body = ENCRYPT_FN().encrypt(query);
  const resp = await httpReq({
    url: "https://api-user.zepp.com/v2/registrations/tokens",
    method: "POST",
    headers: {
      "app_name": "com.xiaomi.hm.health", "shouldHookRedirection": "YES", "X-Hm-Ekv": "1",
      "X-Request-Id": genDevice().uuid, "cv": "6.14.0", "timezone": "Asia/Shanghai",
      "appplatform": "ios_phone", "country": "CN",
      "User-Agent": "ZeppLife/6.14.0 (iPhone; iOS 26.1; Scale/3.00)",
      "Content-Type": "application/x-www-form-urlencoded"
    },
    bodyBytes: body,
    opts: { redirection: false }
  });
  const loc = resp.headers.location || resp.headers.Location || "";
  if (!loc) throw new Error("登录失败：未拿到重定向（HTTP " + resp.statusCode + "）");
  const m = loc.match(/[?&](access|refresh)=([^&]+)/);
  if (/[?&]error=/.test(loc)) throw new Error("登录失败：账号或密码错误");
  if (!m) throw new Error("登录失败：重定向无 access");
  return { code: decodeURIComponent(m[2]), isEmail: isEmail };
}

async function doLogin(code, isEmail, uuid) {
  const resp = await httpReq({
    url: "https://account.huami.com/v2/client/login",
    method: "POST",
    headers: { "User-Agent": "MiFit/4.6.0 (iPhone; iOS 14.0.1; Scale/2.00)", "Content-Type": "application/x-www-form-urlencoded" },
    body: formBody({
      app_name: "com.xiaomi.hm.health", app_version: "4.6.0", code: code, country_code: "CN",
      device_id: uuid, device_model: "phone", grant_type: "access_token",
      third_name: isEmail ? "email" : "huami_phone"
    })
  });
  let data = {};
  try { data = JSON.parse(resp.body); } catch (e) {}
  if (!data.token_info || !data.token_info.login_token) throw new Error("登录失败：无 login_token");
  return { loginToken: data.token_info.login_token, userId: data.token_info.user_id };
}

async function getAppToken(loginToken) {
  const url = "https://account-cn.huami.com/v1/client/app_tokens?app_name=com.xiaomi.hm.health&dn=api-user.huami.com%2Capi-mifit.huami.com%2Capp-analytics.huami.com&login_token=" + encodeURIComponent(loginToken) + "&os_version=4.1.0";
  const resp = await httpReq({ url: url, method: "GET", headers: { "User-Agent": "Dalvik/2.1.0 (Linux; U; Android 9; MI 6 MIUI/20.6.18)" } });
  let data = {};
  try { data = JSON.parse(resp.body); } catch (e) {}
  if (data.result === "ok" && data.token_info && data.token_info.app_token) return data.token_info.app_token;
  throw new Error("获取 app_token 失败");
}

async function login(acc, cache) {
  const { code, isEmail } = await getCode(acc.user, acc.pass);
  await sleep(randInt(500, 1500)); // App 登录链各步之间有网络与渲染间隔，避免连发
  const { loginToken, userId } = await doLogin(code, isEmail, cache.uuid);
  await sleep(randInt(500, 1500));
  const appToken = await getAppToken(loginToken);
  cache.loginToken = loginToken; cache.userId = userId; cache.appToken = appToken;
  return cache;
}

function buildDataJson(steps, deviceId) {
  const now = new Date();
  const nowMinute = now.getHours() * 60 + now.getMinutes();
  // 分段生成：06:30 到当前时刻之间随机 5–9 段，步数合计=steps
  const startMin = 390;
  const endMin = Math.max(startMin + 30, nowMinute);
  // 分段生成：先定模式与步频再算步数，步频与模式对得上（慢走/快走/跑），累计到目标步数为止。
  // 正常排法装不下时（早间一次模式大步数）改密集排法：更早开始、间隔更小、步频更高，保证步频不失真。
  function buildStages(dense) {
    const cadenceByMode = dense ? { 1: [70, 95], 3: [110, 140], 4: [155, 190] } : { 1: [55, 80], 3: [90, 125], 4: [140, 175] };
    const from = dense ? Math.max(240, startMin - 150) : startMin;
    const list = [];
    let remaining = steps;
    let cursor = from;
    while (remaining > 0 && cursor < endMin) {
      const mode = [1, 3, 3, 4][randInt(0, 3)];
      const cad = randInt(cadenceByMode[mode][0], cadenceByMode[mode][1]);
      let dur = dense ? randInt(15, 50) : randInt(8, 35);
      let segSteps = Math.round(dur * cad * (0.92 + Math.random() * 0.16));
      if (segSteps >= remaining) {
        if (remaining < 80 && list.length > 0) {
          // 尾巴太小就不单独成段，并入上一段
          const last = list[list.length - 1];
          last.step += remaining;
          last.dis = Math.round(last.step * (last.mode === 4 ? 0.85 : 0.58));
          last.cal = Math.round(last.step * (last.mode === 4 ? 0.048 : 0.028));
          remaining = 0;
          break;
        }
        segSteps = remaining;
        dur = Math.max(1, Math.ceil(segSteps / cad));
      }
      if (cursor + dur > endMin) {
        dur = endMin - cursor;
        segSteps = Math.min(remaining, Math.round(dur * cad));
        if (segSteps <= 0) break;
      }
      const stop = cursor + dur;
      const stride = mode === 4 ? 0.82 + Math.random() * 0.1 : 0.55 + Math.random() * 0.08;
      list.push({
        start: cursor, stop: stop, mode: mode,
        dis: Math.round(segSteps * stride),
        cal: Math.round(segSteps * (mode === 4 ? 0.045 + Math.random() * 0.008 : 0.026 + Math.random() * 0.005)),
        step: segSteps
      });
      remaining -= segSteps;
      cursor = stop + (dense ? randInt(1, 6) : randInt(10, 60));
    }
    return { list: list, remaining: remaining };
  }
  let built = buildStages(false);
  if (built.remaining > 0) built = buildStages(true);
  const stages = built.list;
  if (built.remaining > 0 && stages.length > 0) {
    // 极端情况（步数远超当天可排容量）：剩余步数摊到各段延长时长，步频封顶 200
    let rem = built.remaining;
    for (let i = 0; i < stages.length && rem > 0; i++) {
      const st = stages[i];
      const nextStart = i + 1 < stages.length ? stages[i + 1].start : endMin;
      const room = Math.max(0, nextStart - st.stop);
      const addMin = Math.min(room, Math.ceil(rem / 160));
      const addSteps = Math.min(rem, addMin * 160 + Math.max(0, (st.stop - st.start) * 200 - st.step));
      if (addSteps > 0) {
        st.stop += addMin;
        st.step += addSteps;
        st.dis = Math.round(st.step * (st.mode === 4 ? 0.85 : 0.58));
        st.cal = Math.round(st.step * (st.mode === 4 ? 0.048 : 0.028));
        rem -= addSteps;
      }
    }
    if (rem > 0) {
      const last = stages[stages.length - 1];
      last.step += rem;
      last.dis = Math.round(last.step * (last.mode === 4 ? 0.85 : 0.58));
      last.cal = Math.round(last.step * (last.mode === 4 ? 0.048 : 0.028));
    }
  }
  const totalDis = stages.reduce((s, x) => s + x.dis, 0);
  const totalCal = stages.reduce((s, x) => s + x.cal, 0);
  const runStages = stages.filter((x) => x.mode === 4);
  const runDist = runStages.reduce((s, x) => s + x.dis, 0);
  const runCal = runStages.reduce((s, x) => s + x.cal, 0);
  const summary = {
    v: 6,
    slp: { st: Math.floor(Date.now() / 1000), ed: Math.floor(Date.now() / 1000), dp: 0, lt: 0, wk: 0, usrSt: -1440, usrEd: -1440, wc: 0, is: 0, lb: 0, to: 0, dt: 0, rhr: 0, ss: 0 },
    stp: {
      ttl: steps, dis: totalDis, cal: totalCal,
      wk: stages.filter((x) => x.mode !== 4).reduce((s, x) => s + (x.stop - x.start), 0), rn: runStages.reduce((s, x) => s + (x.stop - x.start), 0),
      runDist: runDist, runCal: runCal, stage: stages
    },
    goal: 8000, tz: "28800"
  };
  // 每分钟数据：按分段生成，活动分钟与分段时段一致，合计与总步数严格相等；
  // 模板只保留每分钟另外两个字节（活动类型等），步数字节全部重写，当前时刻之后为 0
  const bytes = b64ToBytes(TEMPLATE_VALUE);
  for (let m = 0; m < 1440; m++) {
    const idx = m * 3 + 1;
    if (idx < bytes.length) bytes[idx] = 0;
  }
  stages.forEach((st) => {
    const mins = [];
    for (let m = st.start; m < st.stop && m <= nowMinute; m++) mins.push(m);
    if (mins.length === 0) return;
    const weights = mins.map(() => 0.85 + Math.random() * 0.3);
    const wSum = weights.reduce((s, w) => s + w, 0);
    const vals = mins.map((m, i) => Math.max(0, Math.min(205, Math.round(st.step * weights[i] / wSum))));
    // 封顶/取整后把差额逐分钟补平，保证合计与分段步数严格相等
    let diff = st.step - vals.reduce((s, v) => s + v, 0);
    let guard = 0;
    while (diff !== 0 && guard < 100000) {
      guard++;
      for (let i = 0; i < vals.length && diff !== 0; i++) {
        if (diff > 0 && vals[i] < 205) { vals[i]++; diff--; }
        else if (diff < 0 && vals[i] > 0) { vals[i]--; diff++; }
      }
    }
    mins.forEach((m, i) => {
      const idx = m * 3 + 1;
      if (idx < bytes.length) bytes[idx] = vals[i];
    });
  });
  // 心率数据：按分段生成（活动时段心率升高、静息时段随机游走、夜间无数据），
  // 不再每天复用同一份模板心率曲线，避免逐日完全一致的指纹
  const hrBytes = new Uint8Array(1440).fill(255);
  const hrTarget = { 1: [85, 105], 3: [100, 125], 4: [125, 155] };
  let hr = randInt(60, 68);
  for (let m = 360; m <= nowMinute && m < 1440; m++) {
    const st = stages.find((s) => m >= s.start && m < s.stop);
    let target;
    if (st) target = randInt(hrTarget[st.mode][0], hrTarget[st.mode][1]);
    else target = randInt(58, 72);
    hr += Math.max(-4, Math.min(4, target - hr)) + randInt(-2, 2);
    hr = Math.max(50, Math.min(180, hr));
    hrBytes[m] = hr;
  }
  const dataJson = [{
    data_hr: bytesToB64(hrBytes),
    date: todayStr(),
    data: [{ start: 0, stop: 1439, value: bytesToB64(bytes), tz: 32, did: deviceId, src: 24 }],
    summary: JSON.stringify(summary),
    source: 24, type: 0
  }];
  return JSON.stringify(dataJson);
}

async function uploadSteps(cache, steps) {
  const dataJson = buildDataJson(steps, cache.deviceId);
  const resp = await httpReq({
    url: "https://api-mifit-cn.huami.com/v1/data/band_data.json?&t=" + Date.now(),
    method: "POST",
    headers: { "apptoken": cache.appToken, "Content-Type": "application/x-www-form-urlencoded" },
    body: formBody({
      userid: cache.userId, last_sync_data_time: Math.floor(new Date(new Date().setHours(0, 0, 0, 0)).getTime() / 1000), device_type: 0,
      last_deviceid: cache.deviceId, data_json: dataJson
    })
  });
  let data = {};
  try { data = JSON.parse(resp.body); } catch (e) {}
  return { ok: data.code == 1, code: data.code, message: data.message || resp.body.slice(0, 120) };
}

function currentSteps(target, mode) {
  if (mode !== "increment") return target;
  const now = new Date();
  const mins = now.getHours() * 60 + now.getMinutes();
  const start = 390, end = 1350; // 06:30 → 22:30
  if (mins <= start) return Math.round(target * 0.02);
  if (mins >= end) return target;
  const frac = (mins - start) / (end - start);
  return Math.max(1, Math.round(target * frac * (0.97 + Math.random() * 0.05)));
}

(async () => {
  const accounts = parseAccounts();
  if (accounts.length === 0) {
    notify("小米运动刷步", "未配置账号", "请在 BoxJS「小米运动刷步」里填写账号（每行：账号 密码 最小步数 最大步数）");
    $done(); return;
  }
  const mode = pref("xiaomiyundong_mode") || "increment";
  const delayOn = String(pref("xiaomiyundong_delay")) !== "false";
  if (delayOn) {
    const d = randInt(30, 300);
    console.log("[xiaomiyundong] 随机延迟 " + Math.round(d / 60) + " 分钟");
    await sleep(d * 1000);
  }
  let cacheAll = {};
  try { cacheAll = JSON.parse(pref(CACHE_KEY) || "{}"); } catch (e) { cacheAll = {}; }
  const today = todayStr();
  const lines = [];
  for (let i = 0; i < accounts.length; i++) {
    const acc = accounts[i];
    if (i > 0) await sleep(randInt(10000, 30000));
    let cache = cacheAll[acc.user];
    if (!cache) { const dev = genDevice(); cache = { deviceId: dev.deviceId, uuid: dev.uuid }; }
    if (cache.targetDate !== today) {
      cache.target = randInt(Math.min(acc.min, acc.max), Math.max(acc.min, acc.max));
      cache.targetDate = today;
    }
    let steps = currentSteps(cache.target, mode);
    // 递增模式下同一天不回退：手动重跑或抖动导致算低时保持已同步步数
    if (mode === "increment" && cache.lastStepsDate === today && cache.lastSteps > steps) steps = cache.lastSteps;
    try {
      if (!cache.appToken || !cache.userId) { await login(acc, cache); await sleep(randInt(1000, 3000)); }
      let r = await uploadSteps(cache, steps);
      if (!r.ok) {
        console.log("[xiaomiyundong] " + acc.user + " 上传失败(" + r.message + ")，重新登录重试");
        await login(acc, cache);
        await sleep(randInt(1000, 3000));
        r = await uploadSteps(cache, steps);
      }
      if (r.ok) {
        cache.lastSteps = steps;
        cache.lastStepsDate = today;
        lines.push("✅ 已同步 " + steps + " 步（" + acc.user + "）" + (mode === "increment" ? "\n今日目标 " + cache.target + " 步 · 递增模式" : "\n一次模式"));
        console.log("[xiaomiyundong] " + acc.user + " 成功 " + steps);
      } else {
        lines.push("❌ 同步失败：" + r.message);
        console.log("[xiaomiyundong] " + acc.user + " 失败 " + r.message);
      }
    } catch (e) {
      lines.push("❌ 同步失败：" + (e && e.message ? e.message : e));
      console.log("[xiaomiyundong] " + acc.user + " 异常 " + (e && e.message ? e.message : e));
    }
    cacheAll[acc.user] = cache;
    $prefs.setValueForKey(JSON.stringify(cacheAll), CACHE_KEY);
  }
  const firstLine = (lines[0] || "").split("\n")[0];
  const restLines = lines.join("\n").split("\n").slice(1).join("\n");
  notify("小米运动刷步", firstLine, restLines);
  $done();
})();

function ENCRYPT_FN(){var i="undefined"!=typeof globalThis?globalThis:"undefined"!=typeof window?window:"undefined"!=typeof global?global:"undefined"!=typeof self?self:{};var s={exports:{}},a=function e(i){if(i.__esModule)return i;var s=i.default;if("function"==typeof s){var a=function t(){return this instanceof t?Reflect.construct(s,arguments,this.constructor):s.apply(this,arguments)};a.prototype=s.prototype}else a={};return Object.defineProperty(a,"__esModule",{value:!0}),Object.keys(i).forEach((function(s){var f=Object.getOwnPropertyDescriptor(i,s);Object.defineProperty(a,s,f.get?f:{enumerable:!0,get:function(){return i[s]}})})),a}(Object.freeze({__proto__:null,default:{}}));s.exports=function(){var s=s||function(s,f){var l;if("undefined"!=typeof window&&window.crypto&&(l=window.crypto),"undefined"!=typeof self&&self.crypto&&(l=self.crypto),"undefined"!=typeof globalThis&&globalThis.crypto&&(l=globalThis.crypto),!l&&"undefined"!=typeof window&&window.msCrypto&&(l=window.msCrypto),!l&&void 0!==i&&i.crypto&&(l=i.crypto),!l)try{l=a}catch(i){}var o=function(){if(l){if("function"==typeof l.getRandomValues)try{return l.getRandomValues(new Uint32Array(1))[0]}catch(i){}if("function"==typeof l.randomBytes)try{return l.randomBytes(4).readInt32LE()}catch(i){}}throw new Error("Native crypto module could not be used to get secure random number.")},d=Object.create||function(){function t(){}return function(i){var s;return t.prototype=i,s=new t,t.prototype=null,s}}(),g={},v=g.lib={},w=v.Base={extend:function(i){var s=d(this);return i&&s.mixIn(i),s.hasOwnProperty("init")&&this.init!==s.init||(s.init=function(){s.$super.init.apply(this,arguments)}),s.init.prototype=s,s.$super=this,s},create:function(){var i=this.extend();return i.init.apply(i,arguments),i},init:function(){},mixIn:function(i){for(var s in i)i.hasOwnProperty(s)&&(this[s]=i[s]);i.hasOwnProperty("toString")&&(this.toString=i.toString)},clone:function(){return this.init.prototype.extend(this)}},_=v.WordArray=w.extend({init:function(i,s){i=this.words=i||[],this.sigBytes=null!=s?s:4*i.length},toString:function(i){return(i||E).stringify(this)},concat:function(i){var s=this.words,a=i.words,f=this.sigBytes,l=i.sigBytes;if(this.clamp(),f%4)for(var d=0;d<l;d++){var g=a[d>>>2]>>>24-d%4*8&255;s[f+d>>>2]|=g<<24-(f+d)%4*8}else for(var v=0;v<l;v+=4)s[f+v>>>2]=a[v>>>2];return this.sigBytes+=l,this},clamp:function(){var i=this.words,a=this.sigBytes;i[a>>>2]&=4294967295<<32-a%4*8,i.length=s.ceil(a/4)},clone:function(){var i=w.clone.call(this);return i.words=this.words.slice(0),i},random:function(i){for(var s=[],a=0;a<i;a+=4)s.push(o());return new _.init(s,i)}}),A=g.enc={},E=A.Hex={stringify:function(i){for(var s=i.words,a=i.sigBytes,f=[],l=0;l<a;l++){var d=s[l>>>2]>>>24-l%4*8&255;f.push((d>>>4).toString(16)),f.push((15&d).toString(16))}return f.join("")},parse:function(i){for(var s=i.length,a=[],f=0;f<s;f+=2)a[f>>>3]|=parseInt(i.substr(f,2),16)<<24-f%8*4;return new _.init(a,s/2)}},b=A.Latin1={stringify:function(i){for(var s=i.words,a=i.sigBytes,f=[],l=0;l<a;l++){var d=s[l>>>2]>>>24-l%4*8&255;f.push(String.fromCharCode(d))}return f.join("")},parse:function(i){for(var s=i.length,a=[],f=0;f<s;f++)a[f>>>2]|=(255&i.charCodeAt(f))<<24-f%4*8;return new _.init(a,s)}},B=A.Utf8={stringify:function(i){try{return decodeURIComponent(escape(b.stringify(i)))}catch(i){throw new Error("Malformed UTF-8 data")}},parse:function(i){return b.parse(unescape(encodeURIComponent(i)))}},R=v.BufferedBlockAlgorithm=w.extend({reset:function(){this._data=new _.init,this._nDataBytes=0},_append:function(i){"string"==typeof i&&(i=B.parse(i)),this._data.concat(i),this._nDataBytes+=i.sigBytes},_process:function(i){var a,f=this._data,l=f.words,d=f.sigBytes,g=this.blockSize,v=d/(4*g),w=(v=i?s.ceil(v):s.max((0|v)-this._minBufferSize,0))*g,A=s.min(4*w,d);if(w){for(var E=0;E<w;E+=g)this._doProcessBlock(l,E);a=l.splice(0,w),f.sigBytes-=A}return new _.init(a,A)},clone:function(){var i=w.clone.call(this);return i._data=this._data.clone(),i},_minBufferSize:0});v.Hasher=R.extend({cfg:w.extend(),init:function(i){this.cfg=this.cfg.extend(i),this.reset()},reset:function(){R.reset.call(this),this._doReset()},update:function(i){return this._append(i),this._process(),this},finalize:function(i){return i&&this._append(i),this._doFinalize()},blockSize:16,_createHelper:function(i){return function(s,a){return new i.init(a).finalize(s)}},_createHmacHelper:function(i){return function(s,a){return new S.HMAC.init(i,a).finalize(s)}}});var S=g.algo={};return g}(Math);return s}();var f,l=s.exports,d=function r(i){return i&&i.__esModule&&Object.prototype.hasOwnProperty.call(i,"default")?i.default:i}(l),g={exports:{}};var v,w={exports:{}};var _,A={exports:{}},E={exports:{}};var b,B,R={exports:{}};function m(){return B||(B=1,A.exports=function(i){return function(){var s=i,a=s.lib,f=a.Base,l=a.WordArray,d=s.algo,g=d.MD5,v=d.EvpKDF=f.extend({cfg:f.extend({keySize:4,hasher:g,iterations:1}),init:function(i){this.cfg=this.cfg.extend(i)},compute:function(i,s){for(var a,f=this.cfg,d=f.hasher.create(),g=l.create(),v=g.words,w=f.keySize,_=f.iterations;v.length<w;){a&&d.update(a),a=d.update(i).finalize(s),d.reset();for(var A=1;A<_;A++)a=d.finalize(a),d.reset();g.concat(a)}return g.sigBytes=4*w,g}});s.EvpKDF=function(i,s,a){return v.create(a).compute(i,s)}}(),i.EvpKDF}(l,function y(){return _||(_=1,E.exports=function(i){return a=(s=i).lib,f=a.WordArray,l=a.Hasher,d=s.algo,g=[],v=d.SHA1=l.extend({_doReset:function(){this._hash=new f.init([1732584193,4023233417,2562383102,271733878,3285377520])},_doProcessBlock:function(i,s){for(var a=this._hash.words,f=a[0],l=a[1],d=a[2],v=a[3],w=a[4],_=0;_<80;_++){if(_<16)g[_]=0|i[s+_];else{var A=g[_-3]^g[_-8]^g[_-14]^g[_-16];g[_]=A<<1|A>>>31}var E=(f<<5|f>>>27)+w+g[_];E+=_<20?1518500249+(l&d|~l&v):_<40?1859775393+(l^d^v):_<60?(l&d|l&v|d&v)-1894007588:(l^d^v)-899497514,w=v,v=d,d=l<<30|l>>>2,l=f,f=E}a[0]=a[0]+f|0,a[1]=a[1]+l|0,a[2]=a[2]+d|0,a[3]=a[3]+v|0,a[4]=a[4]+w|0},_doFinalize:function(){var i=this._data,s=i.words,a=8*this._nDataBytes,f=8*i.sigBytes;return s[f>>>5]|=128<<24-f%32,s[14+(f+64>>>9<<4)]=Math.floor(a/4294967296),s[15+(f+64>>>9<<4)]=a,i.sigBytes=4*s.length,this._process(),this._hash},clone:function(){var i=l.clone.call(this);return i._hash=this._hash.clone(),i}}),s.SHA1=l._createHelper(v),s.HmacSHA1=l._createHmacHelper(v),i.SHA1;var s,a,f,l,d,g,v}(l)),E.exports}(),(b||(b=1,R.exports=(s=(i=l).lib.Base,a=i.enc.Utf8,void(i.algo.HMAC=s.extend({init:function(i,s){i=this._hasher=new i.init,"string"==typeof s&&(s=a.parse(s));var f=i.blockSize,l=4*f;s.sigBytes>l&&(s=i.finalize(s)),s.clamp();for(var d=this._oKey=s.clone(),g=this._iKey=s.clone(),v=d.words,w=g.words,_=0;_<f;_++)v[_]^=1549556828,w[_]^=909522486;d.sigBytes=g.sigBytes=l,this.reset()},reset:function(){var i=this._hasher;i.reset(),i.update(this._iKey)},update:function(i){return this._hasher.update(i),this},finalize:function(i){var s=this._hasher,a=s.finalize(i);return s.reset(),s.finalize(this._oKey.clone().concat(a))}})))),R.exports))),A.exports;var i,s,a}var S;!function(i){(function(){var s=i,a=s.lib.BlockCipher,f=s.algo,l=[],d=[],g=[],v=[],w=[],_=[],A=[],E=[],b=[],B=[];!function(){for(var i=[],s=0;s<256;s++)i[s]=s<128?s<<1:s<<1^283;var a=0,f=0;for(s=0;s<256;s++){var R=f^f<<1^f<<2^f<<3^f<<4;R=R>>>8^255&R^99,l[a]=R,d[R]=a;var S=i[a],x=i[S],M=i[x],O=257*i[R]^16843008*R;g[a]=O<<24|O>>>8,v[a]=O<<16|O>>>16,w[a]=O<<8|O>>>24,_[a]=O,O=16843009*M^65537*x^257*S^16843008*a,A[R]=O<<24|O>>>8,E[R]=O<<16|O>>>16,b[R]=O<<8|O>>>24,B[R]=O,a?(a=S^i[i[i[M^S]]],f^=i[i[f]]):a=f=1}}();var R=[0,1,2,4,8,16,32,64,128,27,54],S=f.AES=a.extend({_doReset:function(){if(!this._nRounds||this._keyPriorReset!==this._key){for(var i=this._keyPriorReset=this._key,s=i.words,a=i.sigBytes/4,f=4*((this._nRounds=a+6)+1),d=this._keySchedule=[],g=0;g<f;g++)g<a?d[g]=s[g]:(_=d[g-1],g%a?a>6&&g%a==4&&(_=l[_>>>24]<<24|l[_>>>16&255]<<16|l[_>>>8&255]<<8|l[255&_]):(_=l[(_=_<<8|_>>>24)>>>24]<<24|l[_>>>16&255]<<16|l[_>>>8&255]<<8|l[255&_],_^=R[g/a|0]<<24),d[g]=d[g-a]^_);for(var v=this._invKeySchedule=[],w=0;w<f;w++){if(g=f-w,w%4)var _=d[g];else _=d[g-4];v[w]=w<4||g<=4?_:A[l[_>>>24]]^E[l[_>>>16&255]]^b[l[_>>>8&255]]^B[l[255&_]]}}},encryptBlock:function(i,s){this._doCryptBlock(i,s,this._keySchedule,g,v,w,_,l)},decryptBlock:function(i,s){var a=i[s+1];i[s+1]=i[s+3],i[s+3]=a,this._doCryptBlock(i,s,this._invKeySchedule,A,E,b,B,d),a=i[s+1],i[s+1]=i[s+3],i[s+3]=a},_doCryptBlock:function(i,s,a,f,l,d,g,v){for(var w=this._nRounds,_=i[s]^a[0],A=i[s+1]^a[1],E=i[s+2]^a[2],b=i[s+3]^a[3],B=4,R=1;R<w;R++){var S=f[_>>>24]^l[A>>>16&255]^d[E>>>8&255]^g[255&b]^a[B++],x=f[A>>>24]^l[E>>>16&255]^d[b>>>8&255]^g[255&_]^a[B++],M=f[E>>>24]^l[b>>>16&255]^d[_>>>8&255]^g[255&A]^a[B++],O=f[b>>>24]^l[_>>>16&255]^d[A>>>8&255]^g[255&E]^a[B++];_=S,A=x,E=M,b=O}S=(v[_>>>24]<<24|v[A>>>16&255]<<16|v[E>>>8&255]<<8|v[255&b])^a[B++],x=(v[A>>>24]<<24|v[E>>>16&255]<<16|v[b>>>8&255]<<8|v[255&_])^a[B++],M=(v[E>>>24]<<24|v[b>>>16&255]<<16|v[_>>>8&255]<<8|v[255&A])^a[B++],O=(v[b>>>24]<<24|v[_>>>16&255]<<16|v[A>>>8&255]<<8|v[255&E])^a[B++],i[s]=S,i[s+1]=x,i[s+2]=M,i[s+3]=O},keySize:8});s.AES=a._createHelper(S)})(),i.AES}(l,function u(){return f||(f=1,g.exports=function(i){return function(){var s=i,a=s.lib.WordArray;function n(i,s,f){for(var l=[],d=0,g=0;g<s;g++)if(g%4){var v=f[i.charCodeAt(g-1)]<<g%4*2|f[i.charCodeAt(g)]>>>6-g%4*2;l[d>>>2]|=v<<24-d%4*8,d++}return a.create(l,d)}s.enc.Base64={stringify:function(i){var s=i.words,a=i.sigBytes,f=this._map;i.clamp();for(var l=[],d=0;d<a;d+=3)for(var g=(s[d>>>2]>>>24-d%4*8&255)<<16|(s[d+1>>>2]>>>24-(d+1)%4*8&255)<<8|s[d+2>>>2]>>>24-(d+2)%4*8&255,v=0;v<4&&d+.75*v<a;v++)l.push(f.charAt(g>>>6*(3-v)&63));var w=f.charAt(64);if(w)for(;l.length%4;)l.push(w);return l.join("")},parse:function(i){var s=i.length,a=this._map,f=this._reverseMap;if(!f){f=this._reverseMap=[];for(var l=0;l<a.length;l++)f[a.charCodeAt(l)]=l}var d=a.charAt(64);if(d){var g=i.indexOf(d);-1!==g&&(s=g)}return n(i,s,f)},_map:"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/="}}(),i.enc.Base64}(l)),g.exports}(),function p(){return v||(v=1,w.exports=function(i){return function(s){var a=i,f=a.lib,l=f.WordArray,d=f.Hasher,g=a.algo,v=[];!function(){for(var i=0;i<64;i++)v[i]=4294967296*s.abs(s.sin(i+1))|0}();var w=g.MD5=d.extend({_doReset:function(){this._hash=new l.init([1732584193,4023233417,2562383102,271733878])},_doProcessBlock:function(i,s){for(var a=0;a<16;a++){var f=s+a,l=i[f];i[f]=16711935&(l<<8|l>>>24)|4278255360&(l<<24|l>>>8)}var d=this._hash.words,g=i[s+0],w=i[s+1],_=i[s+2],A=i[s+3],E=i[s+4],b=i[s+5],B=i[s+6],R=i[s+7],S=i[s+8],x=i[s+9],M=i[s+10],O=i[s+11],nt=i[s+12],gt=i[s+13],It=i[s+14],At=i[s+15],Et=d[0],bt=d[1],Bt=d[2],Rt=d[3];Et=u(Et,bt,Bt,Rt,g,7,v[0]),Rt=u(Rt,Et,bt,Bt,w,12,v[1]),Bt=u(Bt,Rt,Et,bt,_,17,v[2]),bt=u(bt,Bt,Rt,Et,A,22,v[3]),Et=u(Et,bt,Bt,Rt,E,7,v[4]),Rt=u(Rt,Et,bt,Bt,b,12,v[5]),Bt=u(Bt,Rt,Et,bt,B,17,v[6]),bt=u(bt,Bt,Rt,Et,R,22,v[7]),Et=u(Et,bt,Bt,Rt,S,7,v[8]),Rt=u(Rt,Et,bt,Bt,x,12,v[9]),Bt=u(Bt,Rt,Et,bt,M,17,v[10]),bt=u(bt,Bt,Rt,Et,O,22,v[11]),Et=u(Et,bt,Bt,Rt,nt,7,v[12]),Rt=u(Rt,Et,bt,Bt,gt,12,v[13]),Bt=u(Bt,Rt,Et,bt,It,17,v[14]),Et=h(Et,bt=u(bt,Bt,Rt,Et,At,22,v[15]),Bt,Rt,w,5,v[16]),Rt=h(Rt,Et,bt,Bt,B,9,v[17]),Bt=h(Bt,Rt,Et,bt,O,14,v[18]),bt=h(bt,Bt,Rt,Et,g,20,v[19]),Et=h(Et,bt,Bt,Rt,b,5,v[20]),Rt=h(Rt,Et,bt,Bt,M,9,v[21]),Bt=h(Bt,Rt,Et,bt,At,14,v[22]),bt=h(bt,Bt,Rt,Et,E,20,v[23]),Et=h(Et,bt,Bt,Rt,x,5,v[24]),Rt=h(Rt,Et,bt,Bt,It,9,v[25]),Bt=h(Bt,Rt,Et,bt,A,14,v[26]),bt=h(bt,Bt,Rt,Et,S,20,v[27]),Et=h(Et,bt,Bt,Rt,gt,5,v[28]),Rt=h(Rt,Et,bt,Bt,_,9,v[29]),Bt=h(Bt,Rt,Et,bt,R,14,v[30]),Et=c(Et,bt=h(bt,Bt,Rt,Et,nt,20,v[31]),Bt,Rt,b,4,v[32]),Rt=c(Rt,Et,bt,Bt,S,11,v[33]),Bt=c(Bt,Rt,Et,bt,O,16,v[34]),bt=c(bt,Bt,Rt,Et,It,23,v[35]),Et=c(Et,bt,Bt,Rt,w,4,v[36]),Rt=c(Rt,Et,bt,Bt,E,11,v[37]),Bt=c(Bt,Rt,Et,bt,R,16,v[38]),bt=c(bt,Bt,Rt,Et,M,23,v[39]),Et=c(Et,bt,Bt,Rt,gt,4,v[40]),Rt=c(Rt,Et,bt,Bt,g,11,v[41]),Bt=c(Bt,Rt,Et,bt,A,16,v[42]),bt=c(bt,Bt,Rt,Et,B,23,v[43]),Et=c(Et,bt,Bt,Rt,x,4,v[44]),Rt=c(Rt,Et,bt,Bt,nt,11,v[45]),Bt=c(Bt,Rt,Et,bt,At,16,v[46]),Et=p(Et,bt=c(bt,Bt,Rt,Et,_,23,v[47]),Bt,Rt,g,6,v[48]),Rt=p(Rt,Et,bt,Bt,R,10,v[49]),Bt=p(Bt,Rt,Et,bt,It,15,v[50]),bt=p(bt,Bt,Rt,Et,b,21,v[51]),Et=p(Et,bt,Bt,Rt,nt,6,v[52]),Rt=p(Rt,Et,bt,Bt,A,10,v[53]),Bt=p(Bt,Rt,Et,bt,M,15,v[54]),bt=p(bt,Bt,Rt,Et,w,21,v[55]),Et=p(Et,bt,Bt,Rt,S,6,v[56]),Rt=p(Rt,Et,bt,Bt,At,10,v[57]),Bt=p(Bt,Rt,Et,bt,B,15,v[58]),bt=p(bt,Bt,Rt,Et,gt,21,v[59]),Et=p(Et,bt,Bt,Rt,E,6,v[60]),Rt=p(Rt,Et,bt,Bt,O,10,v[61]),Bt=p(Bt,Rt,Et,bt,_,15,v[62]),bt=p(bt,Bt,Rt,Et,x,21,v[63]),d[0]=d[0]+Et|0,d[1]=d[1]+bt|0,d[2]=d[2]+Bt|0,d[3]=d[3]+Rt|0},_doFinalize:function(){var i=this._data,a=i.words,f=8*this._nDataBytes,l=8*i.sigBytes;a[l>>>5]|=128<<24-l%32;var d=s.floor(f/4294967296),g=f;a[15+(l+64>>>9<<4)]=16711935&(d<<8|d>>>24)|4278255360&(d<<24|d>>>8),a[14+(l+64>>>9<<4)]=16711935&(g<<8|g>>>24)|4278255360&(g<<24|g>>>8),i.sigBytes=4*(a.length+1),this._process();for(var v=this._hash,w=v.words,_=0;_<4;_++){var A=w[_];w[_]=16711935&(A<<8|A>>>24)|4278255360&(A<<24|A>>>8)}return v},clone:function(){var i=d.clone.call(this);return i._hash=this._hash.clone(),i}});function u(i,s,a,f,l,d,g){var v=i+(s&a|~s&f)+l+g;return(v<<d|v>>>32-d)+s}function h(i,s,a,f,l,d,g){var v=i+(s&f|a&~f)+l+g;return(v<<d|v>>>32-d)+s}function c(i,s,a,f,l,d,g){var v=i+(s^a^f)+l+g;return(v<<d|v>>>32-d)+s}function p(i,s,a,f,l,d,g){var v=i+(a^(s|~f))+l+g;return(v<<d|v>>>32-d)+s}a.MD5=d._createHelper(w),a.HmacMD5=d._createHmacHelper(w)}(Math),i.MD5}(l)),w.exports}(),m(),S||(S=1,function(i){i.lib.Cipher||function(s){var a=i,f=a.lib,l=f.Base,d=f.WordArray,g=f.BufferedBlockAlgorithm,v=a.enc;v.Utf8;var w=v.Base64,_=a.algo.EvpKDF,A=f.Cipher=g.extend({cfg:l.extend(),createEncryptor:function(i,s){return this.create(this._ENC_XFORM_MODE,i,s)},createDecryptor:function(i,s){return this.create(this._DEC_XFORM_MODE,i,s)},init:function(i,s,a){this.cfg=this.cfg.extend(a),this._xformMode=i,this._key=s,this.reset()},reset:function(){g.reset.call(this),this._doReset()},process:function(i){return this._append(i),this._process()},finalize:function(i){return i&&this._append(i),this._doFinalize()},keySize:4,ivSize:4,_ENC_XFORM_MODE:1,_DEC_XFORM_MODE:2,_createHelper:function(){function t(i){return"string"==typeof i?nt:M}return function(i){return{encrypt:function(s,a,f){return t(a).encrypt(i,s,a,f)},decrypt:function(s,a,f){return t(a).decrypt(i,s,a,f)}}}}()});f.StreamCipher=A.extend({_doFinalize:function(){return this._process(!0)},blockSize:1});var E=a.mode={},b=f.BlockCipherMode=l.extend({createEncryptor:function(i,s){return this.Encryptor.create(i,s)},createDecryptor:function(i,s){return this.Decryptor.create(i,s)},init:function(i,s){this._cipher=i,this._iv=s}}),B=E.CBC=function(){var i=b.extend();function e(i,s,a){var f,l=this._iv;l?(f=l,this._iv=undefined):f=this._prevBlock;for(var d=0;d<a;d++)i[s+d]^=f[d]}return i.Encryptor=i.extend({processBlock:function(i,s){var a=this._cipher,f=a.blockSize;e.call(this,i,s,f),a.encryptBlock(i,s),this._prevBlock=i.slice(s,s+f)}}),i.Decryptor=i.extend({processBlock:function(i,s){var a=this._cipher,f=a.blockSize,l=i.slice(s,s+f);a.decryptBlock(i,s),e.call(this,i,s,f),this._prevBlock=l}}),i}(),R=(a.pad={}).Pkcs7={pad:function(i,s){for(var a=4*s,f=a-i.sigBytes%a,l=f<<24|f<<16|f<<8|f,g=[],v=0;v<f;v+=4)g.push(l);var w=d.create(g,f);i.concat(w)},unpad:function(i){var s=255&i.words[i.sigBytes-1>>>2];i.sigBytes-=s}};f.BlockCipher=A.extend({cfg:A.cfg.extend({mode:B,padding:R}),reset:function(){var i;A.reset.call(this);var s=this.cfg,a=s.iv,f=s.mode;this._xformMode==this._ENC_XFORM_MODE?i=f.createEncryptor:(i=f.createDecryptor,this._minBufferSize=1),this._mode&&this._mode.__creator==i?this._mode.init(this,a&&a.words):(this._mode=i.call(f,this,a&&a.words),this._mode.__creator=i)},_doProcessBlock:function(i,s){this._mode.processBlock(i,s)},_doFinalize:function(){var i,s=this.cfg.padding;return this._xformMode==this._ENC_XFORM_MODE?(s.pad(this._data,this.blockSize),i=this._process(!0)):(i=this._process(!0),s.unpad(i)),i},blockSize:4});var S=f.CipherParams=l.extend({init:function(i){this.mixIn(i)},toString:function(i){return(i||this.formatter).stringify(this)}}),x=(a.format={}).OpenSSL={stringify:function(i){var s=i.ciphertext,a=i.salt;return(a?d.create([1398893684,1701076831]).concat(a).concat(s):s).toString(w)},parse:function(i){var s,a=w.parse(i),f=a.words;return 1398893684==f[0]&&1701076831==f[1]&&(s=d.create(f.slice(2,4)),f.splice(0,4),a.sigBytes-=16),S.create({ciphertext:a,salt:s})}},M=f.SerializableCipher=l.extend({cfg:l.extend({format:x}),encrypt:function(i,s,a,f){f=this.cfg.extend(f);var l=i.createEncryptor(a,f),d=l.finalize(s),g=l.cfg;return S.create({ciphertext:d,key:a,iv:g.iv,algorithm:i,mode:g.mode,padding:g.padding,blockSize:i.blockSize,formatter:f.format})},decrypt:function(i,s,a,f){return f=this.cfg.extend(f),s=this._parse(s,f.format),i.createDecryptor(a,f).finalize(s.ciphertext)},_parse:function(i,s){return"string"==typeof i?s.parse(i,this):i}}),O=(a.kdf={}).OpenSSL={execute:function(i,s,a,f,l){if(f||(f=d.random(8)),l)g=_.create({keySize:s+a,hasher:l}).compute(i,f);else var g=_.create({keySize:s+a}).compute(i,f);var v=d.create(g.words.slice(s),4*a);return g.sigBytes=4*s,S.create({key:g,iv:v,salt:f})}},nt=f.PasswordBasedCipher=M.extend({cfg:M.cfg.extend({kdf:O}),encrypt:function(i,s,a,f){var l=(f=this.cfg.extend(f)).kdf.execute(a,i.keySize,i.ivSize,f.salt,f.hasher);f.iv=l.iv;var d=M.encrypt.call(this,i,s,l.key,f);return d.mixIn(l),d},decrypt:function(i,s,a,f){f=this.cfg.extend(f),s=this._parse(s,f.format);var l=f.kdf.execute(a,i.keySize,i.ivSize,s.salt,f.hasher);return f.iv=l.iv,M.decrypt.call(this,i,s,l.key,f)}})}()}(l,m())));var x="undefined"!=typeof global?global:"undefined"!=typeof self?self:"undefined"!=typeof window?window:{},M=[],O=[],nt="undefined"!=typeof Uint8Array?Uint8Array:Array,gt=!1;function P(){gt=!0;for(var i="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/",s=0;s<64;++s)M[s]=i[s],O[i.charCodeAt(s)]=s;O["-".charCodeAt(0)]=62,O["_".charCodeAt(0)]=63}function k(i,s,a){for(var f,l,d=[],g=s;g<a;g+=3)f=(i[g]<<16)+(i[g+1]<<8)+i[g+2],d.push(M[(l=f)>>18&63]+M[l>>12&63]+M[l>>6&63]+M[63&l]);return d.join("")}function U(i){var s;gt||P();for(var a=i.length,f=a%3,l="",d=[],g=16383,v=0,w=a-f;v<w;v+=g)d.push(k(i,v,v+g>w?w:v+g));return 1===f?(s=i[a-1],l+=M[s>>2],l+=M[s<<4&63],l+="=="):2===f&&(s=(i[a-2]<<8)+i[a-1],l+=M[s>>10],l+=M[s>>4&63],l+=M[s<<2&63],l+="="),d.push(l),d.join("")}function T(i,s,a,f,l){var d,g,v=8*l-f-1,w=(1<<v)-1,_=w>>1,A=-7,E=a?l-1:0,b=a?-1:1,B=i[s+E];for(E+=b,d=B&(1<<-A)-1,B>>=-A,A+=v;A>0;d=256*d+i[s+E],E+=b,A-=8);for(g=d&(1<<-A)-1,d>>=-A,A+=f;A>0;g=256*g+i[s+E],E+=b,A-=8);if(0===d)d=1-_;else{if(d===w)return g?NaN:1/0*(B?-1:1);g+=Math.pow(2,f),d-=_}return(B?-1:1)*g*Math.pow(2,d-f)}function C(i,s,a,f,l,d){var g,v,w,_=8*d-l-1,A=(1<<_)-1,E=A>>1,b=23===l?Math.pow(2,-24)-Math.pow(2,-77):0,B=f?0:d-1,R=f?1:-1,S=s<0||0===s&&1/s<0?1:0;for(s=Math.abs(s),isNaN(s)||s===1/0?(v=isNaN(s)?1:0,g=A):(g=Math.floor(Math.log(s)/Math.LN2),s*(w=Math.pow(2,-g))<1&&(g--,w*=2),(s+=g+E>=1?b/w:b*Math.pow(2,1-E))*w>=2&&(g++,w/=2),g+E>=A?(v=0,g=A):g+E>=1?(v=(s*w-1)*Math.pow(2,l),g+=E):(v=s*Math.pow(2,E-1)*Math.pow(2,l),g=0));l>=8;i[a+B]=255&v,B+=R,v/=256,l-=8);for(g=g<<l|v,_+=l;_>0;i[a+B]=255&g,B+=R,g/=256,_-=8);i[a+B-R]|=128*S}var It={}.toString,At=Array.isArray||function(i){return"[object Array]"==It.call(i)};function D(){return I.TYPED_ARRAY_SUPPORT?2147483647:1073741823}function z(i,s){if(D()<s)throw new RangeError("Invalid typed array length");return I.TYPED_ARRAY_SUPPORT?(i=new Uint8Array(s)).__proto__=I.prototype:(null===i&&(i=new I(s)),i.length=s),i}function I(i,s,a){if(!(I.TYPED_ARRAY_SUPPORT||this instanceof I))return new I(i,s,a);if("number"==typeof i){if("string"==typeof s)throw new Error("If encoding is specified then the first argument must be a string");return F(this,i)}return Y(this,i,s,a)}function Y(i,s,a,f){if("number"==typeof s)throw new TypeError('"value" argument must not be a number');return"undefined"!=typeof ArrayBuffer&&s instanceof ArrayBuffer?function(i,s,a,f){if(s.byteLength,a<0||s.byteLength<a)throw new RangeError("'offset' is out of bounds");if(s.byteLength<a+(f||0))throw new RangeError("'length' is out of bounds");return s=void 0===a&&void 0===f?new Uint8Array(s):void 0===f?new Uint8Array(s,a):new Uint8Array(s,a,f),I.TYPED_ARRAY_SUPPORT?(i=s).__proto__=I.prototype:i=H(i,s),i}(i,s,a,f):"string"==typeof s?function(i,s,a){if("string"==typeof a&&""!==a||(a="utf8"),!I.isEncoding(a))throw new TypeError('"encoding" must be a valid string encoding');var f=0|K(s,a),l=(i=z(i,f)).write(s,a);return l!==f&&(i=i.slice(0,l)),i}(i,s,a):function(i,s){if(j(s)){var a=0|N(s.length);return 0===(i=z(i,a)).length||s.copy(i,0,0,a),i}if(s){if("undefined"!=typeof ArrayBuffer&&s.buffer instanceof ArrayBuffer||"length"in s)return"number"!=typeof s.length||(f=s.length)!=f?z(i,0):H(i,s);if("Buffer"===s.type&&At(s.data))return H(i,s.data)}var f;throw new TypeError("First argument must be a string, Buffer, ArrayBuffer, Array, or array-like object.")}(i,s)}function L(i){if("number"!=typeof i)throw new TypeError('"size" argument must be a number');if(i<0)throw new RangeError('"size" argument must not be negative')}function F(i,s){if(L(s),i=z(i,s<0?0:0|N(s)),!I.TYPED_ARRAY_SUPPORT)for(var a=0;a<s;++a)i[a]=0;return i}function H(i,s){var a=s.length<0?0:0|N(s.length);i=z(i,a);for(var f=0;f<a;f+=1)i[f]=255&s[f];return i}function N(i){if(i>=D())throw new RangeError("Attempt to allocate Buffer larger than maximum size: 0x"+D().toString(16)+" bytes");return 0|i}function j(i){return!(null==i||!i._isBuffer)}function K(i,s){if(j(i))return i.length;if("undefined"!=typeof ArrayBuffer&&"function"==typeof ArrayBuffer.isView&&(ArrayBuffer.isView(i)||i instanceof ArrayBuffer))return i.byteLength;"string"!=typeof i&&(i=""+i);var a=i.length;if(0===a)return 0;for(var f=!1;;)switch(s){case"ascii":case"latin1":case"binary":return a;case"utf8":case"utf-8":case void 0:return vt(i).length;case"ucs2":case"ucs-2":case"utf16le":case"utf-16le":return 2*a;case"hex":return a>>>1;case"base64":return wt(i).length;default:if(f)return vt(i).length;s=(""+s).toLowerCase(),f=!0}}function W(i,s,a){var f=!1;if((void 0===s||s<0)&&(s=0),s>this.length)return"";if((void 0===a||a>this.length)&&(a=this.length),a<=0)return"";if((a>>>=0)<=(s>>>=0))return"";for(i||(i="utf8");;)switch(i){case"hex":return st(this,s,a);case"utf8":case"utf-8":return et(this,s,a);case"ascii":return it(this,s,a);case"latin1":case"binary":return ot(this,s,a);case"base64":return rt(this,s,a);case"ucs2":case"ucs-2":case"utf16le":case"utf-16le":return at(this,s,a);default:if(f)throw new TypeError("Unknown encoding: "+i);i=(i+"").toLowerCase(),f=!0}}function X(i,s,a){var f=i[s];i[s]=i[a],i[a]=f}function V(i,s,a,f,l){if(0===i.length)return-1;if("string"==typeof a?(f=a,a=0):a>2147483647?a=2147483647:a<-2147483648&&(a=-2147483648),a=+a,isNaN(a)&&(a=l?0:i.length-1),a<0&&(a=i.length+a),a>=i.length){if(l)return-1;a=i.length-1}else if(a<0){if(!l)return-1;a=0}if("string"==typeof s&&(s=I.from(s,f)),j(s))return 0===s.length?-1:q(i,s,a,f,l);if("number"==typeof s)return s&=255,I.TYPED_ARRAY_SUPPORT&&"function"==typeof Uint8Array.prototype.indexOf?l?Uint8Array.prototype.indexOf.call(i,s,a):Uint8Array.prototype.lastIndexOf.call(i,s,a):q(i,[s],a,f,l);throw new TypeError("val must be string, number or Buffer")}function q(i,s,a,f,l){var d,g=1,v=i.length,w=s.length;if(void 0!==f&&("ucs2"===(f=String(f).toLowerCase())||"ucs-2"===f||"utf16le"===f||"utf-16le"===f)){if(i.length<2||s.length<2)return-1;g=2,v/=2,w/=2,a/=2}function u(i,s){return 1===g?i[s]:i.readUInt16BE(s*g)}if(l){var _=-1;for(d=a;d<v;d++)if(u(i,d)===u(s,-1===_?0:d-_)){if(-1===_&&(_=d),d-_+1===w)return _*g}else-1!==_&&(d-=d-_),_=-1}else for(a+w>v&&(a=v-w),d=a;d>=0;d--){for(var A=!0,E=0;E<w;E++)if(u(i,d+E)!==u(s,E)){A=!1;break}if(A)return d}return-1}function J(i,s,a,f){a=Number(a)||0;var l=i.length-a;f?(f=Number(f))>l&&(f=l):f=l;var d=s.length;if(d%2!=0)throw new TypeError("Invalid hex string");f>d/2&&(f=d/2);for(var g=0;g<f;++g){var v=parseInt(s.substr(2*g,2),16);if(isNaN(v))return g;i[a+g]=v}return g}function Z(i,s,a,f){return _t(vt(s,i.length-a),i,a,f)}function $(i,s,a,f){return _t(function(i){for(var s=[],a=0;a<i.length;++a)s.push(255&i.charCodeAt(a));return s}(s),i,a,f)}function G(i,s,a,f){return $(i,s,a,f)}function Q(i,s,a,f){return _t(wt(s),i,a,f)}function tt(i,s,a,f){return _t(function(i,s){for(var a,f,l,d=[],g=0;g<i.length&&!((s-=2)<0);++g)f=(a=i.charCodeAt(g))>>8,l=a%256,d.push(l),d.push(f);return d}(s,i.length-a),i,a,f)}function rt(i,s,a){return 0===s&&a===i.length?U(i):U(i.slice(s,a))}function et(i,s,a){a=Math.min(i.length,a);for(var f=[],l=s;l<a;){var d,g,v,w,_=i[l],A=null,E=_>239?4:_>223?3:_>191?2:1;if(l+E<=a)switch(E){case 1:_<128&&(A=_);break;case 2:128==(192&(d=i[l+1]))&&(w=(31&_)<<6|63&d)>127&&(A=w);break;case 3:d=i[l+1],g=i[l+2],128==(192&d)&&128==(192&g)&&(w=(15&_)<<12|(63&d)<<6|63&g)>2047&&(w<55296||w>57343)&&(A=w);break;case 4:d=i[l+1],g=i[l+2],v=i[l+3],128==(192&d)&&128==(192&g)&&128==(192&v)&&(w=(15&_)<<18|(63&d)<<12|(63&g)<<6|63&v)>65535&&w<1114112&&(A=w)}null===A?(A=65533,E=1):A>65535&&(A-=65536,f.push(A>>>10&1023|55296),A=56320|1023&A),f.push(A),l+=E}return function(i){var s=i.length;if(s<=Et)return String.fromCharCode.apply(String,i);for(var a="",f=0;f<s;)a+=String.fromCharCode.apply(String,i.slice(f,f+=Et));return a}(f)}I.TYPED_ARRAY_SUPPORT=void 0===x.TYPED_ARRAY_SUPPORT||x.TYPED_ARRAY_SUPPORT,D(),I.poolSize=8192,I._augment=function(i){return i.__proto__=I.prototype,i},I.from=function(i,s,a){return Y(null,i,s,a)},I.TYPED_ARRAY_SUPPORT&&(I.prototype.__proto__=Uint8Array.prototype,I.__proto__=Uint8Array),I.alloc=function(i,s,a){return function(i,s,a,f){return L(s),s<=0?z(i,s):void 0!==a?"string"==typeof f?z(i,s).fill(a,f):z(i,s).fill(a):z(i,s)}(null,i,s,a)},I.allocUnsafe=function(i){return F(null,i)},I.allocUnsafeSlow=function(i){return F(null,i)},I.isBuffer=function(i){return null!=i&&(!!i._isBuffer||mt(i)||function(i){return"function"==typeof i.readFloatLE&&"function"==typeof i.slice&&mt(i.slice(0,0))}(i))},I.compare=function(i,s){if(!j(i)||!j(s))throw new TypeError("Arguments must be Buffers");if(i===s)return 0;for(var a=i.length,f=s.length,l=0,d=Math.min(a,f);l<d;++l)if(i[l]!==s[l]){a=i[l],f=s[l];break}return a<f?-1:f<a?1:0},I.isEncoding=function(i){switch(String(i).toLowerCase()){case"hex":case"utf8":case"utf-8":case"ascii":case"latin1":case"binary":case"base64":case"ucs2":case"ucs-2":case"utf16le":case"utf-16le":return!0;default:return!1}},I.concat=function(i,s){if(!At(i))throw new TypeError('"list" argument must be an Array of Buffers');if(0===i.length)return I.alloc(0);var a;if(void 0===s)for(s=0,a=0;a<i.length;++a)s+=i[a].length;var f=I.allocUnsafe(s),l=0;for(a=0;a<i.length;++a){var d=i[a];if(!j(d))throw new TypeError('"list" argument must be an Array of Buffers');d.copy(f,l),l+=d.length}return f},I.byteLength=K,I.prototype._isBuffer=!0,I.prototype.swap16=function(){var i=this.length;if(i%2!=0)throw new RangeError("Buffer size must be a multiple of 16-bits");for(var s=0;s<i;s+=2)X(this,s,s+1);return this},I.prototype.swap32=function(){var i=this.length;if(i%4!=0)throw new RangeError("Buffer size must be a multiple of 32-bits");for(var s=0;s<i;s+=4)X(this,s,s+3),X(this,s+1,s+2);return this},I.prototype.swap64=function(){var i=this.length;if(i%8!=0)throw new RangeError("Buffer size must be a multiple of 64-bits");for(var s=0;s<i;s+=8)X(this,s,s+7),X(this,s+1,s+6),X(this,s+2,s+5),X(this,s+3,s+4);return this},I.prototype.toString=function(){var i=0|this.length;return 0===i?"":0===arguments.length?et(this,0,i):W.apply(this,arguments)},I.prototype.equals=function(i){if(!j(i))throw new TypeError("Argument must be a Buffer");return this===i||0===I.compare(this,i)},I.prototype.inspect=function(){var i="";return this.length>0&&(i=this.toString("hex",0,50).match(/.{2}/g).join(" "),this.length>50&&(i+=" ... ")),"<Buffer "+i+">"},I.prototype.compare=function(i,s,a,f,l){if(!j(i))throw new TypeError("Argument must be a Buffer");if(void 0===s&&(s=0),void 0===a&&(a=i?i.length:0),void 0===f&&(f=0),void 0===l&&(l=this.length),s<0||a>i.length||f<0||l>this.length)throw new RangeError("out of range index");if(f>=l&&s>=a)return 0;if(f>=l)return-1;if(s>=a)return 1;if(this===i)return 0;for(var d=(l>>>=0)-(f>>>=0),g=(a>>>=0)-(s>>>=0),v=Math.min(d,g),w=this.slice(f,l),_=i.slice(s,a),A=0;A<v;++A)if(w[A]!==_[A]){d=w[A],g=_[A];break}return d<g?-1:g<d?1:0},I.prototype.includes=function(i,s,a){return-1!==this.indexOf(i,s,a)},I.prototype.indexOf=function(i,s,a){return V(this,i,s,a,!0)},I.prototype.lastIndexOf=function(i,s,a){return V(this,i,s,a,!1)},I.prototype.write=function(i,s,a,f){if(void 0===s)f="utf8",a=this.length,s=0;else if(void 0===a&&"string"==typeof s)f=s,a=this.length,s=0;else{if(!isFinite(s))throw new Error("Buffer.write(string, encoding, offset[, length]) is no longer supported");s|=0,isFinite(a)?(a|=0,void 0===f&&(f="utf8")):(f=a,a=void 0)}var l=this.length-s;if((void 0===a||a>l)&&(a=l),i.length>0&&(a<0||s<0)||s>this.length)throw new RangeError("Attempt to write outside buffer bounds");f||(f="utf8");for(var d=!1;;)switch(f){case"hex":return J(this,i,s,a);case"utf8":case"utf-8":return Z(this,i,s,a);case"ascii":return $(this,i,s,a);case"latin1":case"binary":return G(this,i,s,a);case"base64":return Q(this,i,s,a);case"ucs2":case"ucs-2":case"utf16le":case"utf-16le":return tt(this,i,s,a);default:if(d)throw new TypeError("Unknown encoding: "+f);f=(""+f).toLowerCase(),d=!0}},I.prototype.toJSON=function(){return{type:"Buffer",data:Array.prototype.slice.call(this._arr||this,0)}};var Et=4096;function it(i,s,a){var f="";a=Math.min(i.length,a);for(var l=s;l<a;++l)f+=String.fromCharCode(127&i[l]);return f}function ot(i,s,a){var f="";a=Math.min(i.length,a);for(var l=s;l<a;++l)f+=String.fromCharCode(i[l]);return f}function st(i,s,a){var f=i.length;(!s||s<0)&&(s=0),(!a||a<0||a>f)&&(a=f);for(var l="",d=s;d<a;++d)l+=yt(i[d]);return l}function at(i,s,a){for(var f=i.slice(s,a),l="",d=0;d<f.length;d+=2)l+=String.fromCharCode(f[d]+256*f[d+1]);return l}function ft(i,s,a){if(i%1!=0||i<0)throw new RangeError("offset is not uint");if(i+s>a)throw new RangeError("Trying to access beyond buffer length")}function ut(i,s,a,f,l,d){if(!j(i))throw new TypeError('"buffer" argument must be a Buffer instance');if(s>l||s<d)throw new RangeError('"value" argument is out of bounds');if(a+f>i.length)throw new RangeError("Index out of range")}function ht(i,s,a,f){s<0&&(s=65535+s+1);for(var l=0,d=Math.min(i.length-a,2);l<d;++l)i[a+l]=(s&255<<8*(f?l:1-l))>>>8*(f?l:1-l)}function ct(i,s,a,f){s<0&&(s=4294967295+s+1);for(var l=0,d=Math.min(i.length-a,4);l<d;++l)i[a+l]=s>>>8*(f?l:3-l)&255}function pt(i,s,a,f,l,d){if(a+f>i.length)throw new RangeError("Index out of range");if(a<0)throw new RangeError("Index out of range")}function lt(i,s,a,f,l){return l||pt(i,0,a,4),C(i,s,a,f,23,4),a+4}function dt(i,s,a,f,l){return l||pt(i,0,a,8),C(i,s,a,f,52,8),a+8}I.prototype.slice=function(i,s){var a,f=this.length;if((i=~~i)<0?(i+=f)<0&&(i=0):i>f&&(i=f),(s=void 0===s?f:~~s)<0?(s+=f)<0&&(s=0):s>f&&(s=f),s<i&&(s=i),I.TYPED_ARRAY_SUPPORT)(a=this.subarray(i,s)).__proto__=I.prototype;else{var l=s-i;a=new I(l,void 0);for(var d=0;d<l;++d)a[d]=this[d+i]}return a},I.prototype.readUIntLE=function(i,s,a){i|=0,s|=0,a||ft(i,s,this.length);for(var f=this[i],l=1,d=0;++d<s&&(l*=256);)f+=this[i+d]*l;return f},I.prototype.readUIntBE=function(i,s,a){i|=0,s|=0,a||ft(i,s,this.length);for(var f=this[i+--s],l=1;s>0&&(l*=256);)f+=this[i+--s]*l;return f},I.prototype.readUInt8=function(i,s){return s||ft(i,1,this.length),this[i]},I.prototype.readUInt16LE=function(i,s){return s||ft(i,2,this.length),this[i]|this[i+1]<<8},I.prototype.readUInt16BE=function(i,s){return s||ft(i,2,this.length),this[i]<<8|this[i+1]},I.prototype.readUInt32LE=function(i,s){return s||ft(i,4,this.length),(this[i]|this[i+1]<<8|this[i+2]<<16)+16777216*this[i+3]},I.prototype.readUInt32BE=function(i,s){return s||ft(i,4,this.length),16777216*this[i]+(this[i+1]<<16|this[i+2]<<8|this[i+3])},I.prototype.readIntLE=function(i,s,a){i|=0,s|=0,a||ft(i,s,this.length);for(var f=this[i],l=1,d=0;++d<s&&(l*=256);)f+=this[i+d]*l;return f>=(l*=128)&&(f-=Math.pow(2,8*s)),f},I.prototype.readIntBE=function(i,s,a){i|=0,s|=0,a||ft(i,s,this.length);for(var f=s,l=1,d=this[i+--f];f>0&&(l*=256);)d+=this[i+--f]*l;return d>=(l*=128)&&(d-=Math.pow(2,8*s)),d},I.prototype.readInt8=function(i,s){return s||ft(i,1,this.length),128&this[i]?-1*(255-this[i]+1):this[i]},I.prototype.readInt16LE=function(i,s){s||ft(i,2,this.length);var a=this[i]|this[i+1]<<8;return 32768&a?4294901760|a:a},I.prototype.readInt16BE=function(i,s){s||ft(i,2,this.length);var a=this[i+1]|this[i]<<8;return 32768&a?4294901760|a:a},I.prototype.readInt32LE=function(i,s){return s||ft(i,4,this.length),this[i]|this[i+1]<<8|this[i+2]<<16|this[i+3]<<24},I.prototype.readInt32BE=function(i,s){return s||ft(i,4,this.length),this[i]<<24|this[i+1]<<16|this[i+2]<<8|this[i+3]},I.prototype.readFloatLE=function(i,s){return s||ft(i,4,this.length),T(this,i,!0,23,4)},I.prototype.readFloatBE=function(i,s){return s||ft(i,4,this.length),T(this,i,!1,23,4)},I.prototype.readDoubleLE=function(i,s){return s||ft(i,8,this.length),T(this,i,!0,52,8)},I.prototype.readDoubleBE=function(i,s){return s||ft(i,8,this.length),T(this,i,!1,52,8)},I.prototype.writeUIntLE=function(i,s,a,f){i=+i,s|=0,a|=0,f||ut(this,i,s,a,Math.pow(2,8*a)-1,0);var l=1,d=0;for(this[s]=255&i;++d<a&&(l*=256);)this[s+d]=i/l&255;return s+a},I.prototype.writeUIntBE=function(i,s,a,f){i=+i,s|=0,a|=0,f||ut(this,i,s,a,Math.pow(2,8*a)-1,0);var l=a-1,d=1;for(this[s+l]=255&i;--l>=0&&(d*=256);)this[s+l]=i/d&255;return s+a},I.prototype.writeUInt8=function(i,s,a){return i=+i,s|=0,a||ut(this,i,s,1,255,0),I.TYPED_ARRAY_SUPPORT||(i=Math.floor(i)),this[s]=255&i,s+1},I.prototype.writeUInt16LE=function(i,s,a){return i=+i,s|=0,a||ut(this,i,s,2,65535,0),I.TYPED_ARRAY_SUPPORT?(this[s]=255&i,this[s+1]=i>>>8):ht(this,i,s,!0),s+2},I.prototype.writeUInt16BE=function(i,s,a){return i=+i,s|=0,a||ut(this,i,s,2,65535,0),I.TYPED_ARRAY_SUPPORT?(this[s]=i>>>8,this[s+1]=255&i):ht(this,i,s,!1),s+2},I.prototype.writeUInt32LE=function(i,s,a){return i=+i,s|=0,a||ut(this,i,s,4,4294967295,0),I.TYPED_ARRAY_SUPPORT?(this[s+3]=i>>>24,this[s+2]=i>>>16,this[s+1]=i>>>8,this[s]=255&i):ct(this,i,s,!0),s+4},I.prototype.writeUInt32BE=function(i,s,a){return i=+i,s|=0,a||ut(this,i,s,4,4294967295,0),I.TYPED_ARRAY_SUPPORT?(this[s]=i>>>24,this[s+1]=i>>>16,this[s+2]=i>>>8,this[s+3]=255&i):ct(this,i,s,!1),s+4},I.prototype.writeIntLE=function(i,s,a,f){if(i=+i,s|=0,!f){var l=Math.pow(2,8*a-1);ut(this,i,s,a,l-1,-l)}var d=0,g=1,v=0;for(this[s]=255&i;++d<a&&(g*=256);)i<0&&0===v&&0!==this[s+d-1]&&(v=1),this[s+d]=(i/g>>0)-v&255;return s+a},I.prototype.writeIntBE=function(i,s,a,f){if(i=+i,s|=0,!f){var l=Math.pow(2,8*a-1);ut(this,i,s,a,l-1,-l)}var d=a-1,g=1,v=0;for(this[s+d]=255&i;--d>=0&&(g*=256);)i<0&&0===v&&0!==this[s+d+1]&&(v=1),this[s+d]=(i/g>>0)-v&255;return s+a},I.prototype.writeInt8=function(i,s,a){return i=+i,s|=0,a||ut(this,i,s,1,127,-128),I.TYPED_ARRAY_SUPPORT||(i=Math.floor(i)),i<0&&(i=255+i+1),this[s]=255&i,s+1},I.prototype.writeInt16LE=function(i,s,a){return i=+i,s|=0,a||ut(this,i,s,2,32767,-32768),I.TYPED_ARRAY_SUPPORT?(this[s]=255&i,this[s+1]=i>>>8):ht(this,i,s,!0),s+2},I.prototype.writeInt16BE=function(i,s,a){return i=+i,s|=0,a||ut(this,i,s,2,32767,-32768),I.TYPED_ARRAY_SUPPORT?(this[s]=i>>>8,this[s+1]=255&i):ht(this,i,s,!1),s+2},I.prototype.writeInt32LE=function(i,s,a){return i=+i,s|=0,a||ut(this,i,s,4,2147483647,-2147483648),I.TYPED_ARRAY_SUPPORT?(this[s]=255&i,this[s+1]=i>>>8,this[s+2]=i>>>16,this[s+3]=i>>>24):ct(this,i,s,!0),s+4},I.prototype.writeInt32BE=function(i,s,a){return i=+i,s|=0,a||ut(this,i,s,4,2147483647,-2147483648),i<0&&(i=4294967295+i+1),I.TYPED_ARRAY_SUPPORT?(this[s]=i>>>24,this[s+1]=i>>>16,this[s+2]=i>>>8,this[s+3]=255&i):ct(this,i,s,!1),s+4},I.prototype.writeFloatLE=function(i,s,a){return lt(this,i,s,!0,a)},I.prototype.writeFloatBE=function(i,s,a){return lt(this,i,s,!1,a)},I.prototype.writeDoubleLE=function(i,s,a){return dt(this,i,s,!0,a)},I.prototype.writeDoubleBE=function(i,s,a){return dt(this,i,s,!1,a)},I.prototype.copy=function(i,s,a,f){if(a||(a=0),f||0===f||(f=this.length),s>=i.length&&(s=i.length),s||(s=0),f>0&&f<a&&(f=a),f===a)return 0;if(0===i.length||0===this.length)return 0;if(s<0)throw new RangeError("targetStart out of bounds");if(a<0||a>=this.length)throw new RangeError("sourceStart out of bounds");if(f<0)throw new RangeError("sourceEnd out of bounds");f>this.length&&(f=this.length),i.length-s<f-a&&(f=i.length-s+a);var l,d=f-a;if(this===i&&a<s&&s<f)for(l=d-1;l>=0;--l)i[l+s]=this[l+a];else if(d<1e3||!I.TYPED_ARRAY_SUPPORT)for(l=0;l<d;++l)i[l+s]=this[l+a];else Uint8Array.prototype.set.call(i,this.subarray(a,a+d),s);return d},I.prototype.fill=function(i,s,a,f){if("string"==typeof i){if("string"==typeof s?(f=s,s=0,a=this.length):"string"==typeof a&&(f=a,a=this.length),1===i.length){var l=i.charCodeAt(0);l<256&&(i=l)}if(void 0!==f&&"string"!=typeof f)throw new TypeError("encoding must be a string");if("string"==typeof f&&!I.isEncoding(f))throw new TypeError("Unknown encoding: "+f)}else"number"==typeof i&&(i&=255);if(s<0||this.length<s||this.length<a)throw new RangeError("Out of range index");if(a<=s)return this;var d;if(s>>>=0,a=void 0===a?this.length:a>>>0,i||(i=0),"number"==typeof i)for(d=s;d<a;++d)this[d]=i;else{var g=j(i)?i:vt(new I(i,f).toString()),v=g.length;for(d=0;d<a-s;++d)this[d+s]=g[d%v]}return this};var bt=/[^+\/0-9A-Za-z-_]/g;function yt(i){return i<16?"0"+i.toString(16):i.toString(16)}function vt(i,s){var a;s=s||1/0;for(var f=i.length,l=null,d=[],g=0;g<f;++g){if((a=i.charCodeAt(g))>55295&&a<57344){if(!l){if(a>56319){(s-=3)>-1&&d.push(239,191,189);continue}if(g+1===f){(s-=3)>-1&&d.push(239,191,189);continue}l=a;continue}if(a<56320){(s-=3)>-1&&d.push(239,191,189),l=a;continue}a=65536+(l-55296<<10|a-56320)}else l&&(s-=3)>-1&&d.push(239,191,189);if(l=null,a<128){if((s-=1)<0)break;d.push(a)}else if(a<2048){if((s-=2)<0)break;d.push(a>>6|192,63&a|128)}else if(a<65536){if((s-=3)<0)break;d.push(a>>12|224,a>>6&63|128,63&a|128)}else{if(!(a<1114112))throw new Error("Invalid code point");if((s-=4)<0)break;d.push(a>>18|240,a>>12&63|128,a>>6&63|128,63&a|128)}}return d}function wt(i){return function(i){var s,a,f,l,d,g;gt||P();var v=i.length;if(v%4>0)throw new Error("Invalid string. Length must be a multiple of 4");d="="===i[v-2]?2:"="===i[v-1]?1:0,g=new nt(3*v/4-d),f=d>0?v-4:v;var w=0;for(s=0,a=0;s<f;s+=4,a+=3)l=O[i.charCodeAt(s)]<<18|O[i.charCodeAt(s+1)]<<12|O[i.charCodeAt(s+2)]<<6|O[i.charCodeAt(s+3)],g[w++]=l>>16&255,g[w++]=l>>8&255,g[w++]=255&l;return 2===d?(l=O[i.charCodeAt(s)]<<2|O[i.charCodeAt(s+1)]>>4,g[w++]=255&l):1===d&&(l=O[i.charCodeAt(s)]<<10|O[i.charCodeAt(s+1)]<<4|O[i.charCodeAt(s+2)]>>2,g[w++]=l>>8&255,g[w++]=255&l),g}(function(i){if((i=function(i){return i.trim?i.trim():i.replace(/^\s+|\s+$/g,"")}(i).replace(bt,"")).length<2)return"";for(;i.length%4!=0;)i+="=";return i}(i))}function _t(i,s,a,f){for(var l=0;l<f&&!(l+a>=s.length||l>=i.length);++l)s[l+a]=i[l];return l}function mt(i){return!!i.constructor&&"function"==typeof i.constructor.isBuffer&&i.constructor.isBuffer(i)}return{encrypt:i=>{const s=d.enc.Utf8.parse("xeNtBVqzDc6tuNTh"),a=d.enc.Utf8.parse("MAAAYAAAAAAAAABg"),f=d.AES.encrypt(i,s,{iv:a,mode:d.mode.CBC,padding:d.pad.Pkcs7}),l=f.ciphertext.words,g=f.ciphertext.sigBytes;if("undefined"!=typeof $task){const i=new ArrayBuffer(g),s=new Uint8Array(i);let a=0;for(let i=0;i<l.length;i++){const f=l[i]>>>0;a<g&&(s[a++]=f>>24&255),a<g&&(s[a++]=f>>16&255),a<g&&(s[a++]=f>>8&255),a<g&&(s[a++]=255&f)}return i}{const i=Buffer.allocUnsafe(g);let s=0;for(let a=0;a<l.length;a++){const f=l[a]<<0;if(i.writeUInt8(f>>>24&255,s++),i.writeUInt8(f>>>16&255,s++),i.writeUInt8(f>>>8&255,s++),i.writeUInt8(255&f,s++),s>=g)break}return i.slice(0,g)}}}}
