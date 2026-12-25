/*
RE0 — 每日签到（抓包重放版）
原作者：Muse（按 re0.me 站内签到接口抓包实现）
适配版本：re0.me（2026-12-25）
清理整理：Muse — 2026-12-25

说明：
- 站内签到走页面动作（POST /manager/account 带 Next-Action 头，2026-12-12 实测）或旧 REST 接口 /api/customer/user/checkin，本脚本走抓包重放：你手动签到时脚本存下完整请求，之后每天自动重放
- 抓包前先打开账号页看脚本记录有没有存活日志（account page seen），没有说明规则没生效，先别点签到
- 首次使用：开着 RE0.snippet 手动签到一次，收到「已抓到签到请求」通知即完成设置；之后任务每天自动签
- 若重放失败（签名绑会话过期），通知会提示重新手动签到抓一次
- 站点部署更新会换 Next-Action ID（2026-12-25 实测旧 ID 返回 404 Server action not found）：签到前/重试前先开账号页+管理页+首页，从 layout chunk 解析当前签到 action ID（checkIn）再重放；解析不到且旧 ID 已失效时明确提示手动签抓新包
- 赌狗模式：BoxJS「RE0签到」可开关（默认关=保底，随机 4~10 分；赌狗随机增减、可能扣分）
- 防封：触发后随机延迟 1~30 分钟、每天只签一次、失败只重试一次
- 分流：添加 ProxyFilter.list（策略选 proxy）
- OpenAPI 版已弃用（官方仅限公开应用/长期 V 用户），旧代码在仓库历史里

[rewrite_local]
^https://re0\.me/manager/account url script-request-header https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/re0.js
^https://re0\.me/manager/account url script-request-body https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/re0.js
^https://re0\.me/manager/account url script-response-body https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/re0.js
^https://re0\.me/api/customer/user/checkin url script-request-body https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/re0.js
^https://re0\.me/api/public/security/session/refresh url script-request-header https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/re0.js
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
const ACTION_CHUNK_KEY = "re0_action_chunk_url";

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
  if (typeof $response !== "undefined") {
    // 2026-12-18 实测：签到 POST 响应 Set-Cookie 下发新 hdh_sa_token（一次性动作令牌轮换），
    // 必须回写存档 Cookie，否则下次重放带旧令牌被 action_token_invalid 拒绝
    const sc = collectSetCookie($response.headers || {});
    if (sc) {
      const merged = mergeCookieStr($prefs.valueForKey(COOKIE_KEY) || "", sc);
      $prefs.setValueForKey(merged, COOKIE_KEY);
      const rec = loadRecord(REQ_KEY);
      if (rec && rec.headers) { rec.headers["Cookie"] = merged; $prefs.setValueForKey(JSON.stringify(rec), REQ_KEY); }
      console.log("[re0-capture] response set-cookie merged: " + sc.split(";").map(p=>p.split("=")[0].trim()).join(","));
    }
    $done({}); return;
  }
  const headers = $request.headers || {};
  const cookie = headerGet(headers, "Cookie");
  if (cookie) $prefs.setValueForKey(cookie, COOKIE_KEY);

  if (url.indexOf("/manager/account") !== -1) {
    // 页面动作签到（2026-12-12 实测：签到 POST 到账号页本身，带 Next-Action 头）
    const method = ($request.method || "GET").toUpperCase();
    const action = headerGet(headers, "Next-Action");
    const body = $request.body || "";
    if (method === "POST") {
      console.log("[re0-capture] action checkin: action=" + String(action).slice(0, 8) + " body=" + body.length + " chars hasCheckin=" + /checkin|签到/i.test(body));
      // 2026-12-15 实测：签到 POST 请求体为空（body 类规则不触发），请求头阶段即可存档，body 按 [] 重放
      const record = { url: url, method: method, headers: headers, body: body || "[]", kind: "action", actionId: action || "", capturedAt: Date.now() };
      $prefs.setValueForKey(JSON.stringify(record), REQ_KEY);
      notify("RE0签到", "已抓到签到请求", "之后每天自动签到，不用再手动点了");
    } else {
      console.log("[re0-capture] account page seen (rule alive) method=" + method + " action=" + !!action + " bodyLen=" + body.length);
    }
    $done({}); return;
  }

  if (url.indexOf("/api/customer/user/checkin") !== -1) {
    const body = $request.body || "";
    const method = ($request.method || "POST").toUpperCase();
    const names = Object.keys(headers).join(",");
    console.log("[re0-capture] checkin headers: " + names);
    console.log("[re0-capture] checkin body (" + body.length + " chars): " + (body || "(empty)"));
    if (method !== "POST") {
      console.log("[re0-capture] skip non-POST checkin");
      $done({}); return;
    }
    let bodyOk = false;
    try { bodyOk = !!JSON.parse(body); } catch (e) { bodyOk = false; }
    if (!body || !bodyOk) {
      // 空/坏 body 不写存档、不覆盖旧记录：多半是规则没刷新到 script-request-body
      console.log("[re0-capture] WARN body empty/invalid — not stored, refresh snippet and re-capture");
      notify("RE0签到", "抓包不完整", "没抓到请求体：请在 QX 里刷新 RE0.snippet 后，重新手动签到一次");
      $done({}); return;
    }
    const record = {
      url: url,
      method: method,
      headers: headers,
      body: body,
      capturedAt: Date.now()
    };
    $prefs.setValueForKey(JSON.stringify(record), REQ_KEY);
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

function buildReplay(record, cookieOverride, actionIdOverride) {
  const headers = {};
  for (const k in record.headers) {
    const lower = k.toLowerCase();
    if (lower === "host" || lower === "content-length" || lower === "connection") continue;
    if (actionIdOverride && lower === "next-action") continue;
    headers[k] = record.headers[k];
  }
  // 默认用抓包时的 Cookie（签名可能绑定会话）；仅当刷新成功拿到新 Cookie 时才替换
  if (cookieOverride) headers["Cookie"] = cookieOverride;
  if (actionIdOverride) headers["Next-Action"] = actionIdOverride;
  // body 一律原样重放：签名可能认原始字节，改一个字节都会挂
  return { url: record.url, method: record.method || "POST", headers: headers, body: record.body || "" };
}

// ---------- Next-Action ID 刷新 ----------
// 站点每次部署都可能换 Server Action ID，旧抓包的 ID 会 404。
// 当前 ID 写在页面 JS chunk 的 createServerReference(id, callServer, void 0, findSourceMapURL, "函数名") 里，
// 按函数名认签到 action，绝不按位置猜（同页还有删分享、注销等危险 action）。
function extractServerRefs(text) {
  const s = String(text || "").replace(/\\"/g, '"');
  const re = /createServerReference\)?\s*\(\s*"([0-9a-f]{40,42})"[^)]*?"([A-Za-z0-9_$]+)"\s*\)/g;
  const refs = [];
  let m;
  while ((m = re.exec(s)) !== null) refs.push({ id: m[1], name: m[2] });
  return refs;
}

function isCheckinActionName(name) {
  // 2026-12-25 实测函数名是 checkIn，藏在 manager/app 的 layout chunk 里，账号页 chunk 没有
  if (/delete|deactivate|remove|unbind|logout|change|bind|verify|send|update|setLocale/i.test(name)) return false;
  return /check_?in|daily_?(sign|check|attendance)|attendance|sign_?in_?daily/i.test(name);
}

function extractCheckinActionId(text) {
  const refs = extractServerRefs(text);
  for (const r of refs) if (isCheckinActionName(r.name)) return r;
  return null;
}

function scriptUrlsFromHtml(html) {
  const urls = [];
  const seen = {};
  const text = String(html || "").replace(/\\\//g, "/");
  // script 标签 + RSC payload 里出现的 chunk 路径都收（懒加载 chunk 只在 RSC 里露头）
  const re = /(?:src=\\?"([^"\\]+\.js[^"\\]*)\\?")|(\/_next\/static\/chunks\/[A-Za-z0-9_@%()\/.\-]+\.js)/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    let u = (m[1] || m[2] || "").replace(/\\u0026/g, "&");
    if (u.indexOf("//") === 0) u = "https:" + u;
    else if (u.charAt(0) === "/") u = "https://re0.me" + u;
    if (u.indexOf("https://re0.me/") !== 0) continue;
    if (!seen[u]) { seen[u] = true; urls.push(u); }
  }
  // 签到 action 在 layout chunk（manager/layout、(app)/layout），先查它们，省流量
  urls.sort((a, b) => {
    const rank = (u) => /manager\/layout/.test(u) ? 0 : /\(app\)\/layout/.test(u) ? 1 : /manager\/account\/page/.test(u) ? 2 : /app\/layout/.test(u) ? 3 : /main-app|webpack|polyfills/.test(u) ? 5 : 4;
    return rank(a) - rank(b);
  });
  return urls.slice(0, 60);
}

async function findCurrentActionId(pageHtml, record, cookie) {
  // 返回 { id, cookie }：扫页面途中下发的新 Cookie 一并带回，调用方合并
  let curCookie = cookie || "";
  const seenNames = {};
  const noteRefs = (text) => { extractServerRefs(text).forEach((r) => { seenNames[r.name] = true; }); };
  const inHtml = extractCheckinActionId(pageHtml);
  noteRefs(pageHtml);
  if (inHtml) { console.log("[re0] action id from page html: " + inHtml.name + " " + inHtml.id.slice(0, 8)); return { id: inHtml.id, cookie: curCookie }; }
  const ua = headerGet(record.headers, "User-Agent");
  const fetchChunk = async (u) => {
    const r = await $task.fetch({ url: u, method: "GET", headers: ua ? { "User-Agent": ua } : {} });
    noteRefs(r.body || "");
    return extractCheckinActionId(r.body || "");
  };
  // 上次命中的 chunk 先查（部署换 hash 后自然失效，再全扫）
  const cachedChunk = $prefs.valueForKey(ACTION_CHUNK_KEY);
  if (cachedChunk) {
    try {
      const hit = await fetchChunk(cachedChunk);
      if (hit) { console.log("[re0] action id from cached chunk: " + hit.name + " " + hit.id.slice(0, 8)); return { id: hit.id, cookie: curCookie }; }
    } catch (e) { /* 缓存 chunk 拉不到就全扫 */ }
  }
  // 账号页 chunk 没有签到 action（2026-12-25 真机+本地实测）：它在 /manager 的 manager/layout
  // 和首页的 (app)/layout 里。三页 chunk 合并去重、layout 优先扫。
  const htmls = [String(pageHtml || "")];
  for (const path of ["/manager", "/"]) {
    try {
      const p = await fetchPage(record, curCookie, path);
      const pc = collectSetCookie(p.headers || {});
      if (pc) { curCookie = mergeCookieStr(curCookie, pc); $prefs.setValueForKey(curCookie, COOKIE_KEY); }
      htmls.push(p.body || "");
      const hitHtml = extractCheckinActionId(p.body || "");
      noteRefs(p.body || "");
      if (hitHtml) { console.log("[re0] action id from " + path + " html: " + hitHtml.name + " " + hitHtml.id.slice(0, 8)); return { id: hitHtml.id, cookie: curCookie }; }
    } catch (e) { console.log("[re0] fetch " + path + " for action scan failed"); }
  }
  const seenUrl = {};
  let urls = [];
  htmls.forEach((h) => { scriptUrlsFromHtml(h).forEach((u) => { if (!seenUrl[u]) { seenUrl[u] = true; urls.push(u); } }); });
  urls.sort((a, b) => {
    const rank = (u) => /manager\/layout/.test(u) ? 0 : /\(app\)\/layout/.test(u) ? 1 : /manager\/account\/page/.test(u) ? 2 : /app\/layout/.test(u) ? 3 : /main-app|webpack|polyfills/.test(u) ? 5 : 4;
    return rank(a) - rank(b);
  });
  urls = urls.slice(0, 60);
  console.log("[re0] scanning " + urls.length + " chunks (account+manager+home) for checkin action");
  for (const u of urls) {
    try {
      const hit = await fetchChunk(u);
      if (hit) { $prefs.setValueForKey(u, ACTION_CHUNK_KEY); console.log("[re0] action id from chunk: " + hit.name + " " + hit.id.slice(0, 8)); return { id: hit.id, cookie: curCookie }; }
    } catch (e) { /* 单个 chunk 拉不到继续下一个 */ }
  }
  console.log("[re0] checkin action id not found; server action names seen: " + (Object.keys(seenNames).join(",") || "(none)"));
  return { id: "", cookie: curCookie };
}

function applyActionId(record, actionId) {
  if (!actionId) return false;
  const old = headerGet(record.headers, "Next-Action");
  if (old === actionId) return false;
  for (const k in record.headers) if (k.toLowerCase() === "next-action") delete record.headers[k];
  record.headers["Next-Action"] = actionId;
  record.actionId = actionId;
  record.actionRefreshedAt = Date.now();
  $prefs.setValueForKey(JSON.stringify(record), REQ_KEY);
  console.log("[re0] next-action refreshed: " + String(old).slice(0, 8) + " -> " + actionId.slice(0, 8));
  return true;
}

async function fetchPage(record, cookie, path) {
  const headers = Object.assign({}, record.headers, cookie ? { Cookie: cookie } : {});
  delete headers["Next-Action"];
  for (const k in headers) if (k.toLowerCase() === "next-action" || k.toLowerCase() === "content-length" || k.toLowerCase() === "content-type") delete headers[k];
  const r = await $task.fetch({ url: "https://re0.me" + path, method: "GET", headers: headers });
  return { statusCode: r.statusCode, body: r.body || "", headers: r.headers || {} };
}

function fetchAccountPage(record, cookie) {
  return fetchPage(record, cookie, "/manager/account");
}

function collectSetCookie(headers) {
  const raw = headerGet(headers, "Set-Cookie");
  if (!raw) return "";
  const pairs = [];
  const re = /(?:^|,\s*)([A-Za-z0-9!#$%&'*+\-.^_`|~]+)=([^;,]*)/g;
  const attrs = ["expires", "max-age", "path", "domain", "samesite", "secure", "httponly"];
  let m;
  while ((m = re.exec(raw)) !== null) {
    if (attrs.indexOf(m[1].toLowerCase()) !== -1) continue;
    pairs.push(m[1] + "=" + m[2].trim());
  }
  return pairs.join("; ");
}

function mergeCookieStr(oldStr, newPairs) {
  const map = {};
  const order = [];
  const add = (s) => {
    String(s || "").split(";").forEach((part) => {
      const i = part.indexOf("=");
      if (i > 0) {
        const k = part.slice(0, i).trim();
        if (k) { if (!(k in map)) order.push(k); map[k] = part.slice(i + 1).trim(); }
      }
    });
  };
  add(oldStr); add(newPairs);
  return order.map((k) => k + "=" + map[k]).join("; ");
}

function fetchRecord(record, cookieOverride, actionIdOverride) {
  return new Promise((resolve) => {
    $task.fetch(buildReplay(record, cookieOverride, actionIdOverride)).then(
      (r) => {
        const sc = collectSetCookie(r.headers || {});
        if (sc) {
          const merged = mergeCookieStr($prefs.valueForKey(COOKIE_KEY) || cookieOverride || "", sc);
          $prefs.setValueForKey(merged, COOKIE_KEY);
          console.log("[re0] response set-cookie merged: " + sc.split(";").map(p=>p.split("=")[0].trim()).join(","));
        }
        resolve({ statusCode: r.statusCode, body: r.body || "", headers: r.headers || {} });
      },
      () => resolve({ statusCode: 0, body: "", headers: {} })
    );
  });
}

function parseResult(body) {
  let data = null;
  try { data = JSON.parse(body || ""); } catch (e) { /* ignore */ }
  // 站点部署换了 action ID：明确判定失效，不当 inconclusive
  if (/Server action not found/i.test(String(body || ""))) {
    return { ok: false, already: false, points: null, message: "Server action not found", proofFail: false, actionStale: true };
  }
  if (!data) {
    // 页面动作重放返回 RSC 流式文本：按字样判定，判定不出不写今日已签标记
    const text = String(body || "");
    const pm = text.match(/\+(\d+)\s*(积分|分)/);
    const bm = text.match(/(?:余额|总积分|积分余额|当前积分)[^0-9]{0,6}(\d+)/);
    const days = bm ? Number(bm[1]) : null;
    if (/已签到|已经签到|今日已签|重复签到/.test(text)) return { ok: false, already: true, points: null, days: days, message: "今日已签到", proofFail: false };
    if (/签到成功/.test(text) || pm) return { ok: true, already: false, points: pm ? Number(pm[1]) : null, days: days, message: "签到成功", proofFail: false };
    if (/proof|签名|过期|安全验证|expired|stale|action_token/i.test(text)) return { ok: false, already: false, points: null, message: "", proofFail: true };
    return { ok: false, already: false, points: null, message: "", proofFail: false, inconclusive: true };
  }
  const d = data.data || data;
  const message = d.message || data.message || "";
  const points = (d.points !== undefined) ? d.points : (data.points !== undefined ? data.points : null);
  const checked = (d.checked_in !== undefined) ? d.checked_in : (data.checked_in !== undefined ? data.checked_in : null);
  const proofFail = /proof|session|签名|sign|stale|expired|过期|安全验证/i.test(message) || /proof|session|action_token/i.test(String(data.code || data.error_code || ""));
  const success = data.success === true || data.code === "200" || data.code === 200 || data.code === 0 || checked === true;
  // already 必须带成功码且无签名失败特征：签名失效也可能返回 checked_in=false，不能误判已签
  const already = !proofFail && success && (checked === false || /已签|已经签|重复/.test(message));
  return { ok: success && checked !== false, already: already, points: points, message: message, proofFail: proofFail, raw: data };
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

  if ($prefs.valueForKey("re0_delay") !== "false") {
    const delayMin = randInt(1, 30);
    console.log("RE0签到：随机延迟 " + delayMin + " 分钟后签到");
    await sleep(delayMin * 60000);
  }
  if ($prefs.valueForKey(LAST_KEY) === today) {
    console.log("RE0签到：延迟期间已签，跳过");
    $done();
    return;
  }

  // 赌狗模式由抓包时决定：开关与抓包值不一致时改 body 会毁签名，要求按当前设置重抓
  // 页面动作记录的请求体是框架编码、读不出赌狗字段，跳过判定（按抓包时页面选择重放）
  if (record.kind === "action") console.log("[re0] action record: gambler check skipped");
  const gambler = record.kind === "action" ? false : $prefs.valueForKey(GAMBLER_KEY) === "true";
  let capturedGambler = null;
  try {
    const obj = JSON.parse(record.body || "");
    if (obj && typeof obj === "object" && "is_gambler" in obj) capturedGambler = !!obj.is_gambler;
  } catch (e) { /* ignore */ }
  if (capturedGambler === null && gambler) {
    notify("RE0签到", "赌狗设置未生效", "抓包请求里没有赌狗字段：明天手动签到时选赌狗模式再签一次，脚本会重新抓包");
    $done();
    return;
  }
  if (capturedGambler !== null && capturedGambler !== gambler) {
    notify("RE0签到", "赌狗设置已变更", "抓包是" + (capturedGambler ? "赌狗" : "保底") + "模式、开关是" + (gambler ? "赌狗" : "保底") + "：明天按当前设置手动签到一次重新抓包");
    $done();
    return;
  }

  // 一律用最新存档 Cookie（含上次签到响应轮换的 hdh_sa_token），不用抓包那一刻的旧值
  let cookieOverride = $prefs.valueForKey(COOKIE_KEY) || null;
  // 先开一次账号页（真人流程），接住新 Cookie，并解析当前签到 action ID（站点部署会换 ID）
  let pageHtml = "";
  try {
    const pageResp = await fetchAccountPage(record, cookieOverride);
    pageHtml = pageResp.body;
    const pageCookie = collectSetCookie(pageResp.headers || {});
    if (pageCookie) {
      cookieOverride = mergeCookieStr(cookieOverride || "", pageCookie);
      $prefs.setValueForKey(cookieOverride, COOKIE_KEY);
      console.log("[re0] account page set-cookie merged");
    }
    if (record.kind === "action") {
      const found1 = await findCurrentActionId(pageHtml, record, cookieOverride);
      if (found1.cookie) cookieOverride = found1.cookie;
      if (found1.id) applyActionId(record, found1.id);
    }
    await sleep(randInt(2000, 6000));
  } catch (e) { console.log("[re0] account page prefetch failed, continue"); }
  // 先重放会话刷新（若抓到过），给签名会话续命；刷新下发的新 Cookie 回写后再签到
  const refreshRecord = loadRecord(REFRESH_REQ_KEY);
  if (refreshRecord) {
    const rr = await fetchRecord(refreshRecord);
    console.log("[re0] session refresh replay HTTP " + rr.statusCode);
    if (rr.statusCode === 401 || rr.statusCode === 403) {
      notify("RE0签到", "重放失效", "签名会话过期了：今天还没签就现在开着规则手动签（保积分+抓新请求）；今天已签过就等明天手动签时抓");
      $done();
      return;
    }
    const newCookie = collectSetCookie(rr.headers);
    if (newCookie) {
      const merged = mergeCookieStr($prefs.valueForKey(COOKIE_KEY) || "", newCookie);
      $prefs.setValueForKey(merged, COOKIE_KEY);
      cookieOverride = merged;
    }
  }

  // 真人流程里会话刷新是页面后台动作、点签到在几秒后，刷新与签到之间留真人间隔
  if (refreshRecord) await sleep(randInt(2000, 6000));

  const ageMin = record.capturedAt ? Math.round((Date.now() - record.capturedAt) / 60000) : -1;
  console.log("[re0] captured request age: " + ageMin + " min, body " + String(record.body || "").length + " chars");
  let resp = await fetchRecord(record, cookieOverride);
  let result = parseResult(resp.body);
  console.log("[re0] checkin replay HTTP " + resp.statusCode + " body: " + resp.body.slice(0, 300));

  // 2026-12-17/23 实测：跨日重放返回 409「安全验证已更新，请重试」，且失败响应本身
  // Set-Cookie 下发新 hdh_sa_token（fetchRecord 已回写 COOKIE_KEY）。服务端明说请重试：
  // 带新令牌重试一次；有会话刷新记录时先刷新再重试，没有也不能跳过重试（旧版卡在这里）
  if (!result.ok && !result.already && result.proofFail) {
    console.log("[re0] proofFail, retry once with rotated token");
    cookieOverride = $prefs.valueForKey(COOKIE_KEY) || cookieOverride;
    if (refreshRecord) {
      const rr2 = await fetchRecord(refreshRecord, cookieOverride);
      console.log("[re0] session refresh retry HTTP " + rr2.statusCode);
      cookieOverride = $prefs.valueForKey(COOKIE_KEY) || cookieOverride;
    }
    // 重试前再开账号页刷新 action ID：2026-12-25 就是带新令牌但旧 ID 重试撞 404
    if (record.kind === "action") {
      try {
        const page2 = await fetchAccountPage(record, cookieOverride);
        const pc2 = collectSetCookie(page2.headers || {});
        if (pc2) { cookieOverride = mergeCookieStr(cookieOverride || "", pc2); $prefs.setValueForKey(cookieOverride, COOKIE_KEY); }
        const found2 = await findCurrentActionId(page2.body, record, cookieOverride);
        if (found2.cookie) cookieOverride = found2.cookie;
        if (found2.id) applyActionId(record, found2.id);
      } catch (e) { console.log("[re0] action id refresh before retry failed, continue"); }
    }
    await sleep(randInt(2000, 6000));
    resp = await fetchRecord(record, cookieOverride);
    result = parseResult(resp.body);
    console.log("[re0] checkin retry-after-refresh HTTP " + resp.statusCode + " body: " + resp.body.slice(0, 300));
  }

  // 404 Server action not found：旧 ID 已失效。刷新到新 ID 才重试一次，解析不到就明确报手动抓包
  if (!result.ok && !result.already && result.actionStale && record.kind === "action") {
    const usedId = headerGet(record.headers, "Next-Action");
    let freshId = "";
    try {
      const page3 = await fetchAccountPage(record, cookieOverride);
      const pc3 = collectSetCookie(page3.headers || {});
      if (pc3) { cookieOverride = mergeCookieStr(cookieOverride || "", pc3); $prefs.setValueForKey(cookieOverride, COOKIE_KEY); }
      const found3 = await findCurrentActionId(page3.body, record, cookieOverride);
      if (found3.cookie) cookieOverride = found3.cookie;
      freshId = found3.id;
    } catch (e) { console.log("[re0] action id refresh after 404 failed"); }
    if (freshId && freshId !== usedId) {
      applyActionId(record, freshId);
      await sleep(randInt(2000, 6000));
      resp = await fetchRecord(record, cookieOverride);
      result = parseResult(resp.body);
      console.log("[re0] checkin retry-new-action HTTP " + resp.statusCode + " body: " + resp.body.slice(0, 300));
      // 新 ID 撞上令牌轮换（409）时带新令牌再试一次
      if (!result.ok && !result.already && result.proofFail) {
        cookieOverride = $prefs.valueForKey(COOKIE_KEY) || cookieOverride;
        await sleep(randInt(2000, 6000));
        resp = await fetchRecord(record, cookieOverride);
        result = parseResult(resp.body);
        console.log("[re0] checkin retry-new-action-token HTTP " + resp.statusCode + " body: " + resp.body.slice(0, 300));
      }
    } else {
      console.log("[re0] action stale and no fresh id parsed");
    }
  }

  if (!result.ok && !result.already && !result.proofFail && (resp.statusCode === 0 || resp.statusCode === 429 || resp.statusCode >= 500)) {
    await sleep(randInt(30, 90) * 1000);
    resp = await fetchRecord(record, cookieOverride);
    result = parseResult(resp.body);
    console.log("[re0] checkin retry HTTP " + resp.statusCode + " body: " + resp.body.slice(0, 300));
  }

  if (result.ok || result.already) {
    $prefs.setValueForKey(today, LAST_KEY);
    if (result.already) {
      notify("RE0签到", "✅ 今日已签到", (result.days ? "余额 " + result.days + " 积分" : result.message || "今天已经签过了"));
    } else {
      notify("RE0签到", "✅ 签到成功" + (result.points !== null ? " +" + result.points + " 积分" : ""), (result.days ? "余额 " + result.days + " 积分" : result.message || "签到成功"));
    }
    $done();
    return;
  }

  if (result.actionStale) {
    notify("RE0签到", "❌ 站点更新", "签到 action 已失效且解析不到新 ID：开着 RE0 规则手动签一次抓新包（保积分）");
  } else if (result.inconclusive) {
    console.log("[re0] inconclusive replay body head: " + resp.body.slice(0, 300));
    notify("RE0签到", "结果待确认", "重放响应判定不出结论，20:05 自动再试；仍不行把脚本记录发回");
  } else if (result.proofFail || resp.statusCode === 401 || resp.statusCode === 403) {
    notify("RE0签到", "重放失效", "签名会话过期了：今天还没签就现在开着规则手动签（保积分+抓新请求）；今天已签过就等明天手动签时抓");
  } else if (resp.statusCode === 0) {
    notify("RE0签到", "失败", "网络异常，20:05 将自动重试");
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
