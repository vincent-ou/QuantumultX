/*
什么值得买 — 每日自动签到 + 连续签到额外奖励（多账号版）
原作者：xiaotaiye88（smzdm_checkin.qx.js，签名算法与接口逻辑）
适配版本：什么值得买 iPhone 11.1.8（原作者 2026-08 抓包验证；本版自动保存真机 UA，App 升级后重新打开一次即可更新）
清理整理：Muse — 2026-12-11（按统一标准重写：随机延迟、每天只跑一次、失败分类重试、抓取去重通知）

说明：
- 抓取：打开什么值得买 App 任意页面即可（user-api.smzdm.com 任意请求触发），按 smzdm_id 识别账号，重复抓取只更新不新增；只有新账号或 sess 变化时才弹通知
- 定时任务：逐个账号签到 → 查签到奖励 → 有连续签到额外奖励时领取 → 查值会员等级；今日在 App 里手动签过的账号也会补领额外奖励
- 防封：触发后随机延迟 1~30 分钟（BoxJS 可关，首次测试关掉）、延迟后复查防双开、账号间随机停顿 10~30 秒、每账号每天只完成一次
- 失败处理：网络/429/5xx 重试一次，20:05 保底再试；鉴权失败通知重新抓取且当天不再重试（重新打开 App 抓到新 Cookie 后自动恢复）；签到成功但额外奖励没查清时不落完成标记，20:05 补领
- 响应 Set-Cookie 自动合并回账号 Cookie，延长登录态；Cookie 超过 25 天会在通知里提醒重新抓取
- 分流：国内站点直连，不需要加分流

[rewrite_local]
^https?:\/\/user-api\.smzdm\.com\/ url script-request-header https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/shenmezhidemai.js

[task_local]
5 10,20 * * * https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/shenmezhidemai.js, tag=什么值得买签到, enabled=true

[mitm]
hostname = user-api.smzdm.com
*/

const COOKIE_KEY = "smzdm_cookie";
const COOKIES_KEY = "smzdm_cookies";
const DELAY_KEY = "smzdm_delay";
const SIGN_KEY = "zok5JtAq3$QixaA%mncn*jGWlEpSL3E1";
const APP_VERSION = "11.1.8";
const APP_REV = "164.8";
const DEFAULT_UA = "smzdm " + APP_VERSION + " rv:" + APP_REV + " (iPhone 16 Pro Max; iOS 26.1; zh_CN)/iphone_smzdmapp/" + APP_VERSION;
const API_BASE = "https://user-api.smzdm.com";

function log(msg) {
console.log("[smzdm] " + msg);
}

function notify(title, subtitle, body) {
if (typeof $notify!== "undefined") $notify(title, subtitle, body);
}

function sleep(ms) {
return new Promise((resolve) => setTimeout(resolve, ms));
}

function randInt(min, max) {
return min + Math.floor(Math.random() * (max - min + 1));
}

function todayStr() {
const d = new Date();
return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}

function headerGet(headers, name) {
if (!headers) return "";
const lower = name.toLowerCase();
for (const k in headers) {
if (k.toLowerCase() === lower) return headers[k] || "";
}
return "";
}

function cookieField(cookie, name) {
const m = String(cookie || "").match(new RegExp("(?:^|;\\s*)" + name + "=([^;]*)"));
return m? m[1]: "";
}

function accountId(cookie) {
return cookieField(cookie, "smzdm_id");
}

function accountName(cookie) {
const nick = cookieField(cookie, "nickname");
if (nick) {
try { return decodeURIComponent(nick);} catch (e) { return nick;}
}
const id = accountId(cookie);
return id? "账号" + id: "账号";
}

function mergeCookieString(oldCookie, setCookie) {
if (!setCookie) return oldCookie || "";
const map = {};
const order = [];
const put = (pair) => {
const idx = pair.indexOf("=");
if (idx <= 0) return;
const k = pair.slice(0, idx).trim();
const v = pair.slice(idx + 1).trim();
if (!k || /^(path|domain|expires|max-age|secure|httponly|samesite)$/i.test(k)) return;
if (!(k in map)) order.push(k);
map[k] = v;
};
String(oldCookie || "").split(";").forEach(put);
String(setCookie).split(/,(?=[^;,]+=)/).forEach((part) => put(part.split(";")[0]));
return order.map((k) => k + "=" + map[k]).join("; ");
}

function readAccounts() {
let list = [];
try {
const raw = $prefs.valueForKey(COOKIES_KEY);
if (raw) {
const parsed = JSON.parse(raw);
if (Array.isArray(parsed)) list = parsed.filter((x) => x && x.cookie);
}
} catch (e) {}
if (!list.length) {
const legacy = $prefs.valueForKey(COOKIE_KEY);
if (legacy) {
list = [{ cookie: legacy, name: accountName(legacy), ua: "", ts: 0, doneDate: "", authFailDate: ""}];
saveAccounts(list);
}
}
return list;
}

function saveAccounts(list) {
$prefs.setValueForKey(JSON.stringify(list), COOKIES_KEY);
if (list.length) $prefs.setValueForKey(list[list.length - 1].cookie, COOKIE_KEY);
}

// ---------- MD5（纯 JS 实现，签名用） ----------
function md5(input) {
const safeAdd = (x, y) => {
const lsw = (x & 0xffff) + (y & 0xffff);
const msw = (x >> 16) + (y >> 16) + (lsw >> 16);
return (msw << 16) | (lsw & 0xffff);
};
const bitRotateLeft = (num, cnt) => (num << cnt) | (num >>> (32 - cnt));
const md5cmn = (q, a, b, x, s, t) => safeAdd(bitRotateLeft(safeAdd(safeAdd(a, q), safeAdd(x, t)), s), b);
const md5ff = (a, b, c, d, x, s, t) => md5cmn((b & c) | (~b & d), a, b, x, s, t);
const md5gg = (a, b, c, d, x, s, t) => md5cmn((b & d) | (c & ~d), a, b, x, s, t);
const md5hh = (a, b, c, d, x, s, t) => md5cmn(b ^ c ^ d, a, b, x, s, t);
const md5ii = (a, b, c, d, x, s, t) => md5cmn(c ^ (b | ~d), a, b, x, s, t);
const binlMD5 = (x, len) => {
x[len >> 5] |= 0x80 << (len % 32);
x[(((len + 64) >>> 9) << 4) + 14] = len;
let a = 1732584193, b = -271733879, c = -1732584194, d = 271733878;
for (let i = 0; i < x.length; i += 16) {
const olda = a, oldb = b, oldc = c, oldd = d;
a = md5ff(a, b, c, d, x[i], 7, -680876936);
d = md5ff(d, a, b, c, x[i + 1], 12, -389564586);
c = md5ff(c, d, a, b, x[i + 2], 17, 606105819);
b = md5ff(b, c, d, a, x[i + 3], 22, -1044525330);
a = md5ff(a, b, c, d, x[i + 4], 7, -176418897);
d = md5ff(d, a, b, c, x[i + 5], 12, 1200080426);
c = md5ff(c, d, a, b, x[i + 6], 17, -1473231341);
b = md5ff(b, c, d, a, x[i + 7], 22, -45705983);
a = md5ff(a, b, c, d, x[i + 8], 7, 1770035416);
d = md5ff(d, a, b, c, x[i + 9], 12, -1958414417);
c = md5ff(c, d, a, b, x[i + 10], 17, -42063);
b = md5ff(b, c, d, a, x[i + 11], 22, -1990404162);
a = md5ff(a, b, c, d, x[i + 12], 7, 1804603682);
d = md5ff(d, a, b, c, x[i + 13], 12, -40341101);
c = md5ff(c, d, a, b, x[i + 14], 17, -1502002290);
b = md5ff(b, c, d, a, x[i + 15], 22, 1236535329);
a = md5gg(a, b, c, d, x[i + 1], 5, -165796510);
d = md5gg(d, a, b, c, x[i + 6], 9, -1069501632);
c = md5gg(c, d, a, b, x[i + 11], 14, 643717713);
b = md5gg(b, c, d, a, x[i], 20, -373897302);
a = md5gg(a, b, c, d, x[i + 5], 5, -701558691);
d = md5gg(d, a, b, c, x[i + 10], 9, 38016083);
c = md5gg(c, d, a, b, x[i + 15], 14, -660478335);
b = md5gg(b, c, d, a, x[i + 4], 20, -405537848);
a = md5gg(a, b, c, d, x[i + 9], 5, 568446438);
d = md5gg(d, a, b, c, x[i + 14], 9, -1019803690);
c = md5gg(c, d, a, b, x[i + 3], 14, -187363961);
b = md5gg(b, c, d, a, x[i + 8], 20, 1163531501);
a = md5gg(a, b, c, d, x[i + 13], 5, -1444681467);
d = md5gg(d, a, b, c, x[i + 2], 9, -51403784);
c = md5gg(c, d, a, b, x[i + 7], 14, 1735328473);
b = md5gg(b, c, d, a, x[i + 12], 20, -1926607734);
a = md5hh(a, b, c, d, x[i + 5], 4, -378558);
d = md5hh(d, a, b, c, x[i + 8], 11, -2022574463);
c = md5hh(c, d, a, b, x[i + 11], 16, 1839030562);
b = md5hh(b, c, d, a, x[i + 14], 23, -35309556);
a = md5hh(a, b, c, d, x[i + 1], 4, -1530992060);
d = md5hh(d, a, b, c, x[i + 4], 11, 1272893353);
c = md5hh(c, d, a, b, x[i + 7], 16, -155497632);
b = md5hh(b, c, d, a, x[i + 10], 23, -1094730640);
a = md5hh(a, b, c, d, x[i + 13], 4, 681279174);
d = md5hh(d, a, b, c, x[i], 11, -358537222);
c = md5hh(c, d, a, b, x[i + 3], 16, -722521979);
b = md5hh(b, c, d, a, x[i + 6], 23, 76029189);
a = md5hh(a, b, c, d, x[i + 9], 4, -640364487);
d = md5hh(d, a, b, c, x[i + 12], 11, -421815835);
c = md5hh(c, d, a, b, x[i + 15], 16, 530742520);
b = md5hh(b, c, d, a, x[i + 2], 23, -995338651);
a = md5ii(a, b, c, d, x[i], 6, -198630844);
d = md5ii(d, a, b, c, x[i + 7], 10, 1126891415);
c = md5ii(c, d, a, b, x[i + 14], 15, -1416354905);
b = md5ii(b, c, d, a, x[i + 5], 21, -57434055);
a = md5ii(a, b, c, d, x[i + 12], 6, 1700485571);
d = md5ii(d, a, b, c, x[i + 3], 10, -1894986606);
c = md5ii(c, d, a, b, x[i + 10], 15, -1051523);
b = md5ii(b, c, d, a, x[i + 1], 21, -2054922799);
a = md5ii(a, b, c, d, x[i + 8], 6, 1873313359);
d = md5ii(d, a, b, c, x[i + 15], 10, -30611744);
c = md5ii(c, d, a, b, x[i + 6], 15, -1560198380);
b = md5ii(b, c, d, a, x[i + 13], 21, 1309151649);
a = md5ii(a, b, c, d, x[i + 4], 6, -145523070);
d = md5ii(d, a, b, c, x[i + 11], 10, -1120210379);
c = md5ii(c, d, a, b, x[i + 2], 15, 718787259);
b = md5ii(b, c, d, a, x[i + 9], 21, -343485551);
a = safeAdd(a, olda);
b = safeAdd(b, oldb);
c = safeAdd(c, oldc);
d = safeAdd(d, oldd);
}
return [a, b, c, d];
};
const binl2hex = (binarray) => {
const hexTab = "0123456789abcdef";
let str = "";
for (let i = 0; i < binarray.length * 4; i++) {
str += hexTab.charAt((binarray[i >> 2] >> ((i % 4) * 8 + 4)) & 0xf) + hexTab.charAt((binarray[i >> 2] >> ((i % 4) * 8)) & 0xf);
}
return str;
};
const utf8Encode = (str) => {
str = str.replace(/\r\n/g, "\n");
let utftext = "";
for (let n = 0; n < str.length; n++) {
const c = str.charCodeAt(n);
if (c < 128) utftext += String.fromCharCode(c);
else if (c > 127 && c < 2048) {
utftext += String.fromCharCode((c >> 6) | 192);
utftext += String.fromCharCode((c & 63) | 128);
} else {
utftext += String.fromCharCode((c >> 12) | 224);
utftext += String.fromCharCode(((c >> 6) & 63) | 128);
utftext += String.fromCharCode((c & 63) | 128);
}
}
return utftext;
};
const str2binl = (str) => {
const bin = [];
const mask = (1 << 8) - 1;
for (let i = 0; i < str.length * 8; i += 8) {
bin[i >> 5] |= (str.charCodeAt(i / 8) & mask) << (i % 32);
}
return bin;
};
const str = utf8Encode(String(input));
return binl2hex(binlMD5(str2binl(str), str.length * 8));
}

// 签名：参数按 key 排序拼 k=v&...，末尾加 &key=密钥，MD5 大写（原作者抓包反推验证）
function getSign(params) {
const keys = Object.keys(params).filter((k) => params[k]!== "" && params[k]!= null).sort();
const str = keys.map((k) => k + "=" + String(params[k]).replace(/\s+/g, "")).join("&");
return md5(str + "&key=" + SIGN_KEY).toUpperCase();
}

function buildParams() {
const params = {
basic_v: "0",
f: "iphone",
v: APP_VERSION,
weixin: "1",
zhuanzai_ab: "a",
time: String(Math.round(Date.now() / 1000)) + "000"
};
params.sign = getSign(params);
return params;
}

function classifyCheckin(json) {
if (!json || typeof json!== "object") return "transient";
if (json.error_code === "0") {
if (json.error_msg && json.error_msg.indexOf("已签到")!== -1) return "already";
return json.data? "success": "transient";
}
const msg = String(json.error_msg || "");
if (/登录|失效|过期|未登录|sess|token/i.test(msg)) return "auth";
return "fail";
}

function parseExtraView(json) {
if (!json || json.error_code!== "0" ||!json.data ||!Array.isArray(json.data.rows)) return { ok: false};
const row = json.data.rows.find((r) => r && r.cell_type === "18001");
if (!row ||!row.cell_data ||!row.cell_data.checkin_continue) return { ok: true, canExtra: false, days: null};
const cc = row.cell_data.checkin_continue;
return { ok: true, canExtra:!!cc.continue_checkin_reward_show, days: cc.continue_checkin_days!= null? cc.continue_checkin_days: null};
}

async function post(path, acc) {
const params = buildParams();
const body = Object.keys(params).map((k) => k + "=" + encodeURIComponent(params[k])).join("&");
const headers = {
"Content-Type": "application/x-www-form-urlencoded",
"User-Agent": acc.ua || DEFAULT_UA,
"Accept": "*/*",
"Accept-Language": "zh-Hans-CN;q=1, zh-Hant-CN;q=0.9",
"Connection": "keep-alive",
"request_key": String(randInt(100000, 999999)) + String(Date.now()),
"Cookie": acc.cookie
};
let resp;
try {
resp = await $task.fetch({ url: API_BASE + path, method: "POST", headers: headers, body: body});
} catch (e) {
log(path + " 网络错误: " + (e && e.error? e.error: e));
return { transient: true, json: null};
}
const setCookie = headerGet(resp.headers, "Set-Cookie");
if (setCookie) {
const merged = mergeCookieString(acc.cookie, setCookie);
if (merged!== acc.cookie) {
acc.cookie = merged;
const list = readAccounts();
const id = accountId(acc.cookie);
const hit = list.find((a) => (id && accountId(a.cookie) === id) || a.cookie === acc.cookie);
if (hit) { hit.cookie = merged; saveAccounts(list);}
}
}
const status = resp.statusCode || 200;
if (status === 429 || status >= 500) {
log(path + " HTTP " + status + "（可重试）");
return { transient: true, json: null};
}
let json = null;
try { json = JSON.parse(resp.body || "");} catch (e) {}
if (!json) {
log(path + " 响应解析失败 HTTP " + status + ": " + String(resp.body || "").slice(0, 200));
return { transient: true, json: null};
}
if (json.error_code!== "0") log(path + " error_code=" + json.error_code + " " + String(resp.body || "").slice(0, 300));
else log(path + " OK");
return { transient: false, json: json};
}

async function postWithRetry(path, acc) {
let r = await post(path, acc);
if (r.transient) {
await sleep(randInt(30, 60) * 1000);
r = await post(path, acc);
}
return r;
}

async function runAccount(acc, today) {
const name = acc.name || accountName(acc.cookie);
if (acc.doneDate === today) {
log(name + " 今日已完成，跳过");
return { status: "skip", text: ""};
}
if (acc.authFailDate === today) {
log(name + " 今日已判鉴权失败且未重新抓取，跳过");
return { status: "skip", text: ""};
}

const ck = await postWithRetry("/checkin", acc);
if (ck.transient) return { status: "fail", text: "[" + name + "] ❌ 签到网络失败，20:05 保底再试" };
const kind = classifyCheckin(ck.json);
if (kind === "auth") {
acc.authFailDate = today;
saveAccounts(readAccounts().map((a) => (accountId(a.cookie) === accountId(acc.cookie)? acc: a)));
return { status: "fail", text: "[" + name + "] ❌ Cookie 失效，请打开什么值得买 App 重新抓取" };
}
if (kind === "fail" || kind === "transient") {
return { status: "fail", text: "[" + name + "] ❌ 签到失败：" + ((ck.json && ck.json.error_msg) || "未知") + "，20:05 保底再试" };
}

let text = "";
if (kind === "success") {
const d = ck.json.data || {};
text += "✅ 签到成功 · 连续 " + (d.daily_num!= null? d.daily_num: "?") + " 天";
const parts = [];
if (d.cgold!= null) parts.push("金币 " + d.cgold);
if (d.pre_re_silver!= null) parts.push("碎银 " + d.pre_re_silver);
if (d.cards!= null) parts.push("补签卡 " + d.cards);
if (parts.length) text += "\n" + parts.join(" · ");
} else {
text += "ℹ️ 今日已签到";
}

await sleep(randInt(2, 5) * 1000);
const reward = await post("/checkin/all_reward", acc);
if (!reward.transient && reward.json && reward.json.error_code === "0" && reward.json.data && reward.json.data.normal_reward) {
const ra = reward.json.data.normal_reward.reward_add || {};
const label = [ra.title, ra.content].filter(Boolean).join(" ");
const expM = label.match(/经验\s*\+?(\d+)/);
if (expM) text = text.replace("✅ 签到成功", "✅ 签到成功 +" + expM[1] + " 经验");
else if (label) text += "\n🎁 " + label;
}

await sleep(randInt(2, 5) * 1000);
const view = await postWithRetry("/checkin/show_view_v2", acc);
const extra = view.transient? { ok: false}: parseExtraView(view.json);
if (!extra.ok) {
return { status: "pending", text: text + "\n⚠️ 额外奖励没查清，20:05 补领"};
}
if (extra.canExtra) {
await sleep(randInt(2, 5) * 1000);
const claim = await postWithRetry("/checkin/extra_reward", acc);
if (claim.transient ||!claim.json || claim.json.error_code!== "0") {
return { status: "pending", text: text + "\n⚠️ 连续签到额外奖励领取失败，20:05 补领"};
}
text += "\n🎁 连续签到额外奖励已领取" + (extra.days!= null? "（连续 " + extra.days + " 天）": "");
}

await sleep(randInt(2, 5) * 1000);
const vip = await post("/vip", acc);
if (!vip.transient && vip.json && vip.json.error_code === "0" && vip.json.data && vip.json.data.vip) {
const v = vip.json.data.vip;
text += " · 值会员" + v.exp_level + "（" + v.exp_current + "/" + v.exp_current_level + "）";
}

acc.doneDate = today;
acc.authFailDate = "";
const list = readAccounts().map((a) => (accountId(a.cookie) === accountId(acc.cookie)? acc: a));
saveAccounts(list);
return { status: "ok", text: text};
}

async function main() {
const today = todayStr();
let accounts = readAccounts();
if (!accounts.length) {
notify("什么值得买签到", "❌ 未找到 Cookie", "请先打开什么值得买 App 任意页面触发抓取");
$done({});
return;
}
const delayOn = $prefs.valueForKey(DELAY_KEY)!== "false";
if (delayOn) {
const waitMin = randInt(1, 30);
log("随机延迟 " + waitMin + " 分钟");
await sleep(waitMin * 60 * 1000);
accounts = readAccounts();
}
const results = [];
for (let i = 0; i < accounts.length; i++) {
try {
results.push(await runAccount(accounts[i], today));
} catch (e) {
log("账号异常: " + (e && e.message? e.message: e));
results.push({ status: "fail", text: "[" + (accounts[i].name || "账号") + "] ❌ 异常：" + (e && e.message? e.message: e)});
}
if (i < accounts.length - 1) await sleep(randInt(10, 30) * 1000);
}
const shown = results.filter((r) => r.status!== "skip");
if (shown.length) {
const okCount = results.filter((r) => r.status === "ok").length;
const failCount = results.filter((r) => r.status === "fail" || r.status === "pending").length;
const lines = shown.map((r) => r.text);
accounts.forEach((a) => {
if (a.ts && Math.floor((Date.now() - a.ts) / 86400000) > 25) {
lines.push("⚠️ " + (a.name || "账号") + " 的 Cookie 已超过 25 天，建议打开 App 刷新抓取");
}
});
const first = lines[0] || "";
const nl = first.indexOf("\n");
if (!failCount && shown.length === 1 && nl > 0) notify("什么值得买签到", first.slice(0, nl), lines.slice(1).join("\n") ? first.slice(nl + 1) + "\n" + lines.slice(1).join("\n") : first.slice(nl + 1));
else notify("什么值得买签到", failCount ? "⚠️ 完成 " + okCount + "，待处理 " + failCount : "✅ 签到完成", lines.join("\n"));
} else {
log("全部账号今日已完成，静默结束");
}
$done({});
}

function capture() {
const cookie = headerGet($request.headers, "Cookie");
if (!cookie || cookie.indexOf("sess=") === -1) {
log("未抓到有效 Cookie（缺 sess），跳过");
$done({});
return;
}
const id = accountId(cookie);
const sess = cookieField(cookie, "sess");
const list = readAccounts();
const hit = list.find((a) => (id && accountId(a.cookie) === id) || a.cookie === cookie);
const isNew =!hit;
const sessChanged = hit && cookieField(hit.cookie, "sess")!== sess;
const ua = headerGet($request.headers, "User-Agent");
if (hit) {
hit.cookie = cookie;
hit.name = accountName(cookie);
if (ua) hit.ua = ua;
hit.ts = Date.now();
hit.authFailDate = "";
} else {
list.push({ cookie: cookie, name: accountName(cookie), ua: ua || "", ts: Date.now(), doneDate: "", authFailDate: ""});
}
saveAccounts(list);
log("Cookie 已保存: " + accountName(cookie) + "（共 " + list.length + " 个账号）");
if (isNew || sessChanged) {
notify("什么值得买签到", "✅ Cookie 已保存", accountName(cookie) + " 已写入，共 " + list.length + " 个账号");
}
$done({});
}

if (typeof module!== "undefined" && module.exports) {
module.exports = { md5, getSign, classifyCheckin, parseExtraView, mergeCookieString, cookieField, accountId, accountName};
} else if (typeof $request!== "undefined" && $request.url && $request.url.indexOf("user-api.smzdm.com")!== -1) {
capture();
} else {
main();
}
