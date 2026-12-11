/*
GLaDOS — 自动签到 + 积分兑换
原作者：Curtinp118（Scripthub glados.js v1.4.0 接口逻辑）、ddgksf2013（墨鱼 glados.autosign.js 请求头回放法）、evil（签到记录解析与 Authorization 抓取）
适配版本：GLaDOS / Railgun（2026-12-11 合并两版重写；500 点兑换 100 天）
清理整理：Muse — 2026-12-11（旧 Walvez 脚本链接已 404，重写为统一版）

说明：
- 抓取方式二选一，脚本自动优先请求头回放：在 GLaDOS 签到页手动签到一次，脚本保存签到请求的完整请求头（含 Authorization、Extra-Data）；或打开 /console/account 页面保存 Cookie（须含成对 sess 与 sess.sig）并记录浏览器 UA
- 兼容旧版存储：自动读取 GLaDOS_Cookies:<域名> 与 GLaDOS_Domains 里已存的 Cookie，不用重新抓
- 定时任务：查状态 → 签到 → 查积分；积分兑换默认关闭，BoxJS 里打开开关后满 500 分自动兑换 plan500
- 防封：触发后随机延迟 1~30 分钟、每天只签一次、请求间随机停顿、失败只重试一次
- 分流：添加 ProxyFilter.list（策略选 proxy）

[rewrite_local]
^https:\/\/(glados\.(network|rocks|one|space|cloud|vip)|glados-facility\.com|railgun\.info)\/console\/account url script-request-header https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/glados.js
^https:\/\/(glados\.(network|rocks|one|space|cloud|vip)|glados-facility\.com|railgun\.info)\/api\/user\/checkin url script-request-header https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/glados.js

[task_local]
5 10,20 * * * https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/glados.js, tag=GLaDOS签到, enabled=true

[mitm]
hostname = glados.network, glados.rocks, glados.one, glados.space, glados.cloud, glados.vip, glados-facility.com, railgun.info
*/

const COOKIE_KEY = "glados_cookie";
const UA_KEY = "glados_ua";
const DOMAIN_KEY = "glados_domain";
const LAST_KEY = "glados_last_sign_date";
const EXCHANGE_SWITCH_KEY = "glados_exchange";
const SIGN_HEADERS_KEY = "glados_sign_headers";
const AUTH_KEY = "glados_authorization";
const LEGACY_COOKIES_PREFIX = "GLaDOS_Cookies";
const LEGACY_DOMAINS_KEY = "GLaDOS_Domains";
const EXCHANGE_PLAN = "plan500";
const EXCHANGE_THRESHOLD = 500;
const DEFAULT_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

function notify(title, subtitle, body) {
  if (typeof $notify !== "undefined") $notify(title, subtitle, body);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function todayStr() {
  const d = new Date();
  return d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate();
}

function headerGet(headers, name) {
  if (!headers) return "";
  const lower = name.toLowerCase();
  for (const k in headers) {
    if (k.toLowerCase() === lower) {
      const v = headers[k];
      return Array.isArray(v) ? v.join(", ") : String(v);
    }
  }
  return "";
}

function validateCookie(cookie) {
  if (!cookie) return { valid: false, message: "Cookie 为空" };
  const groups = {};
  cookie.split(";").forEach((part) => {
    const key = part.trim().split("=", 1)[0].trim();
    const m = key.match(/^([A-Za-z0-9_.-]+):sess(\.sig)?$/);
    if (!m) return;
    if (!groups[m[1]]) groups[m[1]] = { sess: false, sig: false };
    groups[m[1]][m[2] ? "sig" : "sess"] = true;
  });
  for (const p in groups) {
    if (groups[p].sess && groups[p].sig) return { valid: true };
  }
  return { valid: false, message: "Cookie 缺少成对的 sess 与 sess.sig" };
}

function classifyCheckin(code, message) {
  const n = parseInt(code, 10);
  if (n === 0) return 0;
  if (n === 1) return 1;
  const text = String(message || "").toLowerCase();
  if (/got\s+\d+\s+points?/.test(text)) return 0;
  if (["repeat", "already", "重复", "已签到", "签到过", "请勿"].some((k) => text.indexOf(k) !== -1)) return 1;
  return n;
}

function classifyFailure(message) {
  const text = String(message || "").toLowerCase();
  if (text.indexOf("automated check-in detected") !== -1 || text.indexOf("device-mismatch") !== -1) {
    return "设备校验失败（重新登录抓 Cookie 同步 UA）";
  }
  if (["没有权限", "权限不足", "未登录", "登录已失效", "unauthorized", "forbidden", "invalid token"].some((k) => text.indexOf(k) !== -1)) {
    return "鉴权失败（重新抓 Cookie）";
  }
  return "签到失败";
}

function parseEarnedPoints(message) {
  const m = String(message || "").match(/(?:got\s+|获得\s*)(\d+)\s*(?:points?|点|积分)?/i);
  return m ? String(parseInt(m[1], 10)) : "0";
}

// 从签到响应 list 里找今日签到记录（evil 版解析法：business=system:checkin，change=今日所得）
function findCheckinRecord(data) {
  const records = Array.isArray(data && data.list)
    ? data.list.filter((r) => r && typeof r === "object")
    : [];
  const checkinRecords = records.filter((r) => r.business === "system:checkin");
  if (checkinRecords.length > 0) {
    const d = new Date();
    const todayKey = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
    return checkinRecords.find((r) => r.detail === todayKey) || checkinRecords[0];
  }
  return records.some((r) => r.business) ? undefined : records[0];
}

function api(domain, path, method, cookie, ua, body, extraHeaders) {
  return new Promise((resolve) => {
    const headers = {
      "Content-Type": "application/json;charset=UTF-8",
      "Accept": "application/json, text/plain, */*",
      "Origin": "https://" + domain,
      "Referer": "https://" + domain + "/console/checkin",
      "User-Agent": ua || DEFAULT_UA,
      "Cookie": cookie
    };
    if (extraHeaders) {
      const auth = headerGet(extraHeaders, "Authorization");
      const extra = headerGet(extraHeaders, "Extra-Data");
      if (auth) headers["Authorization"] = auth;
      if (extra) headers["Extra-Data"] = extra;
    }
    if (!headers["Authorization"]) {
      const storedAuth = $prefs.valueForKey(AUTH_KEY);
      if (storedAuth) headers["Authorization"] = storedAuth;
    }
    const opts = {
      url: "https://" + domain + path,
      method: method,
      headers: headers
    };
    if (body !== undefined) opts.body = JSON.stringify(body);
    $task.fetch(opts).then(
      (r) => {
        let data = null;
        try { data = JSON.parse(r.body || ""); } catch (e) { /* ignore */ }
        resolve({ statusCode: r.statusCode, data: data, raw: r.body || "" });
      },
      () => resolve({ statusCode: 0, data: null, raw: "" })
    );
  });
}

async function runTask() {
  const today = todayStr();
  if ($prefs.valueForKey(LAST_KEY) === today) {
    console.log("GLaDOS签到：今日已签，跳过");
    $done();
    return;
  }
  let cookie = $prefs.valueForKey(COOKIE_KEY);
  let domain = $prefs.valueForKey(DOMAIN_KEY);
  let ua = $prefs.valueForKey(UA_KEY) || DEFAULT_UA;
  // 优先用手动签到时抓到的完整请求头回放（墨鱼版做法，含 Authorization / Extra-Data）
  let signHeaders = null;
  try { signHeaders = JSON.parse($prefs.valueForKey(SIGN_HEADERS_KEY) || "null"); } catch (e) { signHeaders = null; }
  if (signHeaders && signHeaders.headers && signHeaders.domain) {
    cookie = headerGet(signHeaders.headers, "Cookie") || cookie;
    domain = signHeaders.domain;
    ua = headerGet(signHeaders.headers, "User-Agent") || ua;
  }
  if (!cookie || !domain) {
    // 兼容旧版存储（GLaDOS_Cookies:<域名> + GLaDOS_Domains）
    try {
      const domains = JSON.parse($prefs.valueForKey(LEGACY_DOMAINS_KEY) || "[]");
      for (let i = 0; i < domains.length; i++) {
        const list = JSON.parse($prefs.valueForKey(LEGACY_COOKIES_PREFIX + ":" + domains[i]) || "[]");
        if (Array.isArray(list) && list.length > 0) {
          const first = list[0];
          if (typeof first === "string") {
            cookie = first;
          } else if (first && typeof first.cookie === "string") {
            cookie = first.cookie;
            if (typeof first.userAgent === "string" && first.userAgent.trim()) ua = first.userAgent.trim();
          }
          if (cookie) { domain = domains[i]; break; }
        }
      }
    } catch (e) { /* ignore */ }
  }
  if (!cookie || !domain) {
    notify("GLaDOS签到", "无 Cookie", "先打开 GLaDOS 的 /console/account 页面抓一次 Cookie");
    $done();
    return;
  }
  const validation = validateCookie(cookie);
  if (!validation.valid) {
    notify("GLaDOS签到", "Cookie 无效", validation.message + "，重新抓一次");
    $done();
    return;
  }

  const delayMin = 1 + Math.floor(Math.random() * 30);
  console.log("GLaDOS签到：随机延迟 " + delayMin + " 分钟后签到");
  await sleep(delayMin * 60000);

  // 先查状态（仿真人顺序）
  const statusBefore = await api(domain, "/api/user/status", "GET", cookie, ua);
  await sleep(1500 + Math.floor(Math.random() * 3500));

  let checkin = await api(domain, "/api/user/checkin", "POST", cookie, ua, { token: domain }, signHeaders && signHeaders.headers);
  if (!checkin.data) {
    await sleep(30000 + Math.floor(Math.random() * 60000));
    checkin = await api(domain, "/api/user/checkin", "POST", cookie, ua, { token: domain }, signHeaders && signHeaders.headers);
  }
  if (!checkin.data) {
    notify("GLaDOS签到", "失败", "签到请求无响应");
    $done();
    return;
  }
  const message = checkin.data.message || "";
  const record = findCheckinRecord(checkin.data);
  let code = classifyCheckin(checkin.data.code !== undefined ? checkin.data.code : -2, message);
  if (record && record.change !== undefined && code !== 1) code = 0;
  const earned = record && record.change !== undefined
    ? String(parseInt(parseFloat(record.change), 10))
    : (checkin.data.points !== undefined ? String(checkin.data.points) : parseEarnedPoints(message));

  await sleep(1000 + Math.floor(Math.random() * 3000));
  const pointsResp = await api(domain, "/api/user/points", "GET", cookie, ua);
  let pointsNum = 0;
  if (pointsResp.data) {
    const p = pointsResp.data.points !== undefined ? pointsResp.data.points : (pointsResp.data.data && pointsResp.data.data.points);
    if (p !== undefined && p !== null) pointsNum = parseInt(parseFloat(p), 10);
  }

  const exchangeEnabled = $prefs.valueForKey(EXCHANGE_SWITCH_KEY) === "true";
  let exchangeText = "跳过";
  if (code === 0 && exchangeEnabled && pointsNum >= EXCHANGE_THRESHOLD) {
    const ex = await api(domain, "/api/user/exchange", "POST", cookie, ua, { planType: EXCHANGE_PLAN });
    exchangeText = ex.data && ex.data.code === 0 ? "兑换成功(" + EXCHANGE_PLAN + ")" : "兑换失败: " + ((ex.data && ex.data.message) || "无响应");
  } else if (code === 0) {
    exchangeText = "积分不足";
  }

  const statusAfter = await api(domain, "/api/user/status", "GET", cookie, ua);
  let leftDays = "N/A";
  const sd = statusAfter.data && statusAfter.data.data;
  if (sd && sd.leftDays !== undefined && sd.leftDays !== null) {
    leftDays = parseInt(parseFloat(sd.leftDays), 10) + " 天";
  }

  if (code === 0) {
    $prefs.setValueForKey(today, LAST_KEY);
    notify("GLaDOS签到", "成功 +" + earned + " 积分", "剩余 " + leftDays + " | 总积分 " + pointsNum + " | " + exchangeText);
  } else if (code === 1) {
    $prefs.setValueForKey(today, LAST_KEY);
    notify("GLaDOS签到", "今日已签到", "剩余 " + leftDays + " | 总积分 " + pointsNum);
  } else {
    notify("GLaDOS签到", classifyFailure(message), message || "未知错误");
  }
  $done();
}

function runRewrite() {
  const url = $request.url || "";
  const host = headerGet($request.headers, "Host") || ((url.match(/^https?:\/\/([^/]+)/) || [])[1]) || "";
  const auth = headerGet($request.headers, "Authorization");
  if (auth) $prefs.setValueForKey(auth, AUTH_KEY);
  if (url.indexOf("/api/user/checkin") !== -1) {
    // 手动签到时保存完整请求头，定时任务回放（墨鱼版做法）
    const saved = $prefs.valueForKey(SIGN_HEADERS_KEY);
    const payload = JSON.stringify({ domain: host, headers: $request.headers });
    $prefs.setValueForKey(payload, SIGN_HEADERS_KEY);
    if (payload !== saved) {
      notify("GLaDOS抓包", "签到请求头已保存", host + "，定时任务将回放签到");
    }
    $done({});
    return;
  }
  const cookie = headerGet($request.headers, "Cookie");
  const ua = headerGet($request.headers, "User-Agent") || DEFAULT_UA;
  const validation = validateCookie(cookie);
  if (!validation.valid) {
    notify("GLaDOS抓包失败", "Cookie 格式无效", validation.message);
    $done({});
    return;
  }
  const old = $prefs.valueForKey(COOKIE_KEY);
  $prefs.setValueForKey(cookie, COOKIE_KEY);
  $prefs.setValueForKey(ua, UA_KEY);
  $prefs.setValueForKey(host, DOMAIN_KEY);
  if (cookie !== old) {
    notify("GLaDOS抓包", "Cookie 已保存", host + "，定时任务将自动签到");
  }
  $done({});
}

if (typeof $request !== "undefined") {
  runRewrite();
} else {
  runTask();
}
