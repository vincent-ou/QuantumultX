/*
RE0 — 每日签到（OpenAPI 版）
原作者：Muse（按 RE0 OpenAPI 文档实现）
适配版本：re0.me OpenAPI（2026-12-11）
清理整理：Muse — 2026-12-11

说明：
- 走 RE0 官方 OpenAPI：POST /api/open/checkin，普通模式随机 4~10 积分，高波动模式（is_gambler）积分波动更大
- 一次性设置（BoxJS「RE0签到」填）：应用 Secret、授权码（授权后地址栏里的 code）、授权时用的 redirect_uri；脚本自动换取并保存 Refresh Token，之后自动刷新 Access Token，不用再填
- 前置：先在 RE0「我的应用」创建 OpenAPI 应用（scope 含 write、query）并审核通过，再打开授权页完成授权拿到 code
- 防封：触发后随机延迟 1~30 分钟、每天只签一次、429 按 Retry-After 退避、5xx 只重试一次
- 分流：添加 ProxyFilter.list（策略选 proxy）

[task_local]
5 10,20 * * * https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/re0.js, tag=RE0签到, enabled=true
*/

const BASE = "https://re0.me";
const SECRET_KEY = "re0_app_secret";
const CODE_KEY = "re0_auth_code";
const REDIRECT_KEY = "re0_redirect_uri";
const GAMBLER_KEY = "re0_gambler";
const ACCESS_KEY = "re0_access_token";
const REFRESH_KEY = "re0_refresh_token";
const ACCESS_EXP_KEY = "re0_access_expires_at";
const LAST_KEY = "re0_last_sign_date";
const UA_POOL = [
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1",
  "Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1",
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"
];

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

function req(path, method, secret, accessToken, body) {
  return new Promise((resolve) => {
    const headers = {
      "Content-Type": "application/json",
      "Accept": "application/json, text/plain, */*",
      "User-Agent": UA_POOL[Math.floor(Math.random() * UA_POOL.length)],
      "X-API-Key": secret
    };
    if (accessToken) headers["Authorization"] = "Bearer " + accessToken;
    const opts = { url: BASE + path, method: method, headers: headers };
    if (body !== undefined) opts.body = JSON.stringify(body);
    $task.fetch(opts).then(
      (r) => {
        let data = null;
        try { data = JSON.parse(r.body || ""); } catch (e) { /* ignore */ }
        resolve({ statusCode: r.statusCode, data: data, raw: r.body || "", headers: r.headers || {} });
      },
      () => resolve({ statusCode: 0, data: null, raw: "", headers: {} })
    );
  });
}

function saveTokens(data) {
  if (!data) return false;
  if (data.access_token) $prefs.setValueForKey(data.access_token, ACCESS_KEY);
  if (data.refresh_token) $prefs.setValueForKey(data.refresh_token, REFRESH_KEY);
  if (data.expires_in) {
    $prefs.setValueForKey(String(Date.now() + Number(data.expires_in) * 1000), ACCESS_EXP_KEY);
  }
  return !!data.access_token;
}

async function exchangeCode(secret) {
  const code = $prefs.valueForKey(CODE_KEY);
  const redirectUri = $prefs.valueForKey(REDIRECT_KEY);
  if (!code || !redirectUri) return { ok: false, reason: "no_code" };
  const resp = await req("/api/public/openapi/oauth/token", "POST", secret, null, {
    grant_type: "authorization_code",
    code: code,
    redirect_uri: redirectUri
  });
  if (resp.data && resp.data.success && saveTokens(resp.data.data)) {
    $prefs.setValueForKey("", CODE_KEY);
    return { ok: true };
  }
  return { ok: false, reason: "exchange_failed", resp: resp };
}

async function refreshTokens(secret) {
  const refreshToken = $prefs.valueForKey(REFRESH_KEY);
  if (!refreshToken) return { ok: false, reason: "no_refresh" };
  const resp = await req("/api/public/openapi/oauth/refresh", "POST", secret, null, {
    refresh_token: refreshToken
  });
  if (resp.data && resp.data.success && saveTokens(resp.data.data)) return { ok: true };
  const code = resp.data && (resp.data.code || resp.data.error_code);
  if (code === "OPENAPI_REAUTH_REQUIRED") return { ok: false, reason: "reauth" };
  return { ok: false, reason: "refresh_failed", resp: resp };
}

async function ensureAccessToken(secret) {
  const access = $prefs.valueForKey(ACCESS_KEY);
  const exp = Number($prefs.valueForKey(ACCESS_EXP_KEY) || 0);
  if (access && exp > Date.now() + 60000) return { ok: true, token: access };
  if ($prefs.valueForKey(REFRESH_KEY)) {
    const r = await refreshTokens(secret);
    if (r.ok) return { ok: true, token: $prefs.valueForKey(ACCESS_KEY) };
    if (r.reason === "reauth") return { ok: false, reason: "reauth" };
  }
  const ex = await exchangeCode(secret);
  if (ex.ok) return { ok: true, token: $prefs.valueForKey(ACCESS_KEY) };
  return { ok: false, reason: ex.reason === "no_code" ? "need_setup" : "reauth" };
}

async function checkin(secret, token, gambler) {
  return req("/api/open/checkin", "POST", secret, token, { is_gambler: !!gambler });
}

async function runTask() {
  const today = todayStr();
  if ($prefs.valueForKey(LAST_KEY) === today) {
    console.log("RE0签到：今日已签，跳过");
    $done();
    return;
  }
  const secret = $prefs.valueForKey(SECRET_KEY);
  if (!secret) {
    notify("RE0签到", "未设置", "先在 BoxJS「RE0签到」填应用 Secret 并完成一次授权");
    $done();
    return;
  }

  const delayMin = randInt(1, 30);
  console.log("RE0签到：随机延迟 " + delayMin + " 分钟后签到");
  await sleep(delayMin * 60000);

  const ensured = await ensureAccessToken(secret);
  if (!ensured.ok) {
    notify("RE0签到", "授权失效", ensured.reason === "need_setup"
      ? "先在 BoxJS 填授权码完成一次授权"
      : "授权已过期，重新打开授权页授权后把新 code 填进 BoxJS");
    $done();
    return;
  }

  const gambler = $prefs.valueForKey(GAMBLER_KEY) === "true";
  let resp = await checkin(secret, ensured.token, gambler);

  // Access Token 过期：刷新后重试一次
  const errCode = resp.data && (resp.data.code || resp.data.error_code);
  if (resp.statusCode === 401 && errCode === "OPENAPI_REFRESH_REQUIRED") {
    const r = await refreshTokens(secret);
    if (r.ok) resp = await checkin(secret, $prefs.valueForKey(ACCESS_KEY), gambler);
  }
  // 429 按 Retry-After 退避一次；5xx/无响应重试一次
  if (resp.statusCode === 429) {
    const retryAfter = Number(headerGet(resp.headers, "Retry-After") || 60);
    await sleep(Math.min(retryAfter, 300) * 1000);
    resp = await checkin(secret, $prefs.valueForKey(ACCESS_KEY), gambler);
  } else if (!resp.data || resp.statusCode >= 500) {
    await sleep(randInt(30, 90) * 1000);
    resp = await checkin(secret, $prefs.valueForKey(ACCESS_KEY), gambler);
  }

  if (!resp.data) {
    notify("RE0签到", "失败", "签到请求无响应（HTTP " + resp.statusCode + "）");
    $done();
    return;
  }
  if (!resp.data.success) {
    const code2 = resp.data.code || resp.data.error_code || "";
    if (code2 === "OPENAPI_REAUTH_REQUIRED" || resp.statusCode === 401) {
      notify("RE0签到", "授权失效", "重新打开授权页授权后把新 code 填进 BoxJS");
    } else if (code2 === "SCOPE_NOT_ALLOWED" || code2 === "USER_SCOPE_NOT_ALLOWED") {
      notify("RE0签到", "权限不足", "应用或授权缺少 write 权限，重新授权并勾选 write");
    } else {
      notify("RE0签到", "失败", (resp.data.message || code2 || "未知错误"));
    }
    $done();
    return;
  }

  const d = resp.data.data || {};
  $prefs.setValueForKey(today, LAST_KEY);
  if (d.checked_in) {
    notify("RE0签到", "成功 +" + (d.points || 0) + " 积分", d.message || "签到成功");
  } else {
    notify("RE0签到", "今日已签到", d.message || "今天已经签过了");
  }
  $done();
}

runTask();
