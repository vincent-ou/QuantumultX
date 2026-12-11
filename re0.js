/*
RE0 — 每日签到（抓包重放版）
原作者：Muse（按 re0.me 站内签到接口抓包实现）
适配版本：re0.me（2026-12-11）
清理整理：Muse — 2026-12-11

说明：
- 站内签到接口 POST /api/customer/user/checkin 带 action-proof 防机器人签名，本脚本走抓包重放：你手动签到时脚本存下完整请求，之后每天自动重放
- 首次使用：开着 RE0.snippet 手动签到一次，收到「已抓到签到请求」通知即完成设置；之后任务每天自动签
- 若重放失败（签名绑会话过期），通知会提示重新手动签到抓一次
- 赌狗模式：BoxJS「RE0签到」可开关（默认关=保底，随机 4~10 分；赌狗随机增减、可能扣分）
- 防封：触发后随机延迟 1~30 分钟、每天只签一次、失败只重试一次
- 分流：添加 ProxyFilter.list（策略选 proxy）
- OpenAPI 版已弃用（官方仅限公开应用/长期 V 用户），旧代码在仓库历史里

[rewrite_local]
^https://re0\.me/api/customer/user/checkin url script-request-body https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/re0.js
^https://re0\.me/api/public/security/session/refresh url script-request-body https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/re0.js
^https://re0\.me/api/customer/user/current url script-request-header https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/re0.js

[mitm]
hostname = re0.me

[task_local]
5 10,20 * * * https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/re0.js, tag=RE0签到, enabled=true
*/

const REQ_KEY = "re0_captured_request";
const REFRESH_REQ_KEY = "re0_captured_refresh";
const COOKIE_KEY = "re0_cookie";
const GAMBLER_KEY = "re0_gambler";
const LAST_KEY = "re0_last_sign_date";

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

// ---------- 抓包 ----------
function handleCapture() {
  const url = $request.url || "";
  const headers = $request.headers || {};
  const cookie = headerGet(headers, "Cookie");
  if (cookie) $prefs.setValueForKey(cookie, COOKIE_KEY);

  if (url.indexOf("/api/customer/user/checkin") !== -1) {
    const body = $request.body || "";
    const record = {
      url: url,
      method: $request.method || "POST",
      headers: headers,
      body: body,
      capturedAt: Date.now()
    };
    $prefs.setValueForKey(JSON.stringify(record), REQ_KEY);
    const names = Object.keys(headers).join(",");
    console.log("[re0-capture] checkin headers: " + names);
    console.log("[re0-capture] checkin body (" + body.length + " chars): " + (body || "(empty)"));
    if (!body) console.log("[re0-capture] WARN body empty — check snippet uses script-request-body and was refreshed");
    notify("RE0签到", "已抓到签到请求", "之后每天自动签到，不用再手动点了");
  } else if (url.indexOf("/api/public/security/session/refresh") !== -1) {
    const record = {
      url: url,
      method: $request.method || "POST",
      headers: headers,
      body: $request.body || "",
      capturedAt: Date.now()
    };
    $prefs.setValueForKey(JSON.stringify(record), REFRESH_REQ_KEY);
    console.log("[re0-capture] session refresh stored");
  }
  $done({});
}

// ---------- 重放 ----------
function loadRecord(key) {
  try {
    const raw = $prefs.valueForKey(key);
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
}

function buildReplay(record, overrideGambler) {
  const headers = {};
  for (const k in record.headers) {
    const lower = k.toLowerCase();
    if (lower === "host" || lower === "content-length" || lower === "connection") continue;
    headers[k] = record.headers[k];
  }
  const freshCookie = $prefs.valueForKey(COOKIE_KEY);
  if (freshCookie) headers["Cookie"] = freshCookie;
  let body = record.body || "";
  if (overrideGambler !== undefined && body) {
    try {
      const obj = JSON.parse(body);
      if (obj && typeof obj === "object" && "is_gambler" in obj && !!obj.is_gambler !== !!overrideGambler) {
        // 只有赌狗开关和抓包值不同时才改请求体，其余情况原样重放（签名可能认原始字节）
        obj.is_gambler = !!overrideGambler;
        body = JSON.stringify(obj);
      }
    } catch (e) { /* body 不是 JSON 就原样重放 */ }
  }
  return { url: record.url, method: record.method || "POST", headers: headers, body: body };
}

function fetchRecord(record, overrideGambler) {
  return new Promise((resolve) => {
    $task.fetch(buildReplay(record, overrideGambler)).then(
      (r) => resolve({ statusCode: r.statusCode, body: r.body || "" }),
      () => resolve({ statusCode: 0, body: "" })
    );
  });
}

function parseResult(body) {
  let data = null;
  try { data = JSON.parse(body || ""); } catch (e) { /* ignore */ }
  if (!data) return { ok: false, reason: "no_json" };
  const d = data.data || data;
  const message = d.message || data.message || "";
  const points = (d.points !== undefined) ? d.points : (data.points !== undefined ? data.points : null);
  const checked = (d.checked_in !== undefined) ? d.checked_in : (data.checked_in !== undefined ? data.checked_in : null);
  const success = data.success === true || data.code === "200" || data.code === 200 || checked !== null;
  const already = checked === false || /已签|已经签|重复/.test(message);
  const proofFail = /proof|session|签名|sign|stale|expired|过期/i.test(message) || /proof|session/i.test(String(data.code || data.error_code || ""));
  return { ok: success, already: already, points: points, message: message, proofFail: proofFail, raw: data };
}

async function runTask() {
  const today = todayStr();
  if ($prefs.valueForKey(LAST_KEY) === today) {
    console.log("RE0签到：今日已签，跳过");
    $done();
    return;
  }
  const record = loadRecord(REQ_KEY);
  if (!record) {
    notify("RE0签到", "还没抓到请求", "开着 RE0 规则手动签到一次，抓到后就自动了");
    $done();
    return;
  }

  const delayMin = randInt(1, 30);
  console.log("RE0签到：随机延迟 " + delayMin + " 分钟后签到");
  await sleep(delayMin * 60000);

  // 先重放会话刷新（若抓到过），给签名会话续命
  const refreshRecord = loadRecord(REFRESH_REQ_KEY);
  if (refreshRecord) {
    const rr = await fetchRecord(refreshRecord);
    console.log("[re0] session refresh replay HTTP " + rr.statusCode);
  }

  const gambler = $prefs.valueForKey(GAMBLER_KEY) === "true";
  const ageMin = record.capturedAt ? Math.round((Date.now() - record.capturedAt) / 60000) : -1;
  console.log("[re0] captured request age: " + ageMin + " min, body " + String(record.body || "").length + " chars");
  let resp = await fetchRecord(record, gambler);
  let result = parseResult(resp.body);
  console.log("[re0] checkin replay HTTP " + resp.statusCode + " body: " + resp.body.slice(0, 300));

  if (!result.ok && !result.already && !result.proofFail && resp.statusCode !== 401 && resp.statusCode !== 403) {
    await sleep(randInt(30, 90) * 1000);
    resp = await fetchRecord(record, gambler);
    result = parseResult(resp.body);
    console.log("[re0] checkin retry HTTP " + resp.statusCode + " body: " + resp.body.slice(0, 300));
  }

  if (result.ok || result.already) {
    $prefs.setValueForKey(today, LAST_KEY);
    if (result.already) {
      notify("RE0签到", "今日已签到", result.message || "今天已经签过了");
    } else {
      notify("RE0签到", "成功" + (result.points !== null ? " +" + result.points + " 积分" : ""), result.message || "签到成功");
    }
    $done();
    return;
  }

  if (result.proofFail || resp.statusCode === 401 || resp.statusCode === 403) {
    notify("RE0签到", "重放失效", "签名会话过期了，手动签到一次重新抓包即可");
  } else {
    notify("RE0签到", "失败", result.message || ("签到请求异常（HTTP " + resp.statusCode + "）"));
  }
  $done();
}

if (typeof $request !== "undefined") {
  handleCapture();
} else {
  runTask();
}
