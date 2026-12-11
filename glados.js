/*
GLaDOS — 自动签到 + 积分兑换（多账号版）
原作者：Curtinp118（Scripthub glados.js v1.4.0 接口逻辑）、ddgksf2013（墨鱼 glados.autosign.js 请求头回放法）、evil（签到记录解析与 Authorization 抓取）
适配版本：GLaDOS / Railgun（2026-12-11 集三家之长重写为多账号版；500 点兑换 100 天）
清理整理：Muse — 2026-12-11（旧 Walvez 脚本链接已 404，重写为统一版）

说明：
- 抓取：手动签到一次保存签到请求头（优先回放），或打开 /console/account 保存 Cookie + UA + Authorization；按「域名+邮箱」自动识别账号，重复抓取只更新不新增
- 兼容旧版存储：自动导入 GLaDOS_Cookies:<域名>、GLaDOS_Domains 及旧单账号键里的 Cookie
- 定时任务：逐个账号查状态 → 签到 → 查积分；积分兑换可选（BoxJS 开关，默认关），开启后积分达到门槛（默认 500）才兑换：优先 plan500（500 分兑 100 天），被拒才退 plan100（100 分兑 10 天）；未达门槛不兑换、继续攒分（今日已手动签过的账号也会兑换，兑换后重新查积分）
- 防封：触发后随机延迟 1~30 分钟、账号间随机停顿 20~60 秒、每账号每天只签一次、失败按类型重试（网络/429/5xx 重试，鉴权失败不重试）
- 响应 Set-Cookie 自动合并回账号 Cookie，延长登录态
- 分流：添加 ProxyFilter.list（策略选 proxy）

[rewrite_local]
^https:\/\/(?:[a-z0-9-]+\.)?(glados\.(network|rocks|one|space|cloud|vip)|glados-facility\.com|railgun\.info)\/console\/account url script-request-header https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/glados.js
^https:\/\/(?:[a-z0-9-]+\.)?(glados\.(network|rocks|one|space|cloud|vip)|glados-facility\.com|railgun\.info)\/api\/user\/status url script-request-header https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/glados.js
^https:\/\/(?:[a-z0-9-]+\.)?(glados\.(network|rocks|one|space|cloud|vip)|glados-facility\.com|railgun\.info)\/api\/user\/checkin url script-request-header https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/glados.js

[task_local]
5 10,20 * * * https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/glados.js, tag=GLaDOS签到, enabled=true

[mitm]
hostname = glados.network, *.glados.network, glados.rocks, *.glados.rocks, glados.one, *.glados.one, glados.space, *.glados.space, glados.cloud, *.glados.cloud, glados.vip, *.glados.vip, glados-facility.com, *.glados-facility.com, railgun.info, *.railgun.info
*/

const ACCOUNTS_KEY = "glados_accounts";
const EXCHANGE_SWITCH_KEY = "glados_exchange";
const EXCHANGE_THRESHOLD_KEY = "glados_exchange_threshold";
const DEFAULT_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
const LEGACY_COOKIES_PREFIX = "GLaDOS_Cookies";
const LEGACY_DOMAINS_KEY = "GLaDOS_Domains";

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
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}

function rootDomain(host) {
  const h = String(host || "").toLowerCase();
  const m = h.match(/(glados\.(?:network|rocks|one|space|cloud|vip)|glados-facility\.com|railgun\.info)$/);
  return m ? m[1] : h;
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

function maskEmail(email) {
  const text = String(email || "");
  const at = text.lastIndexOf("@");
  if (at <= 0) return text || "未知账户";
  const name = text.slice(0, at);
  const domain = text.slice(at + 1);
  const masked = name.length <= 2 ? "***" : name.slice(0, 2) + "***" + name.slice(-1);
  return masked + "@" + domain;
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
  if (["repeat", "already", "please try tomorrow", "return tomorrow", "重复", "已签到", "签到过", "请勿", "明天再试"].some((k) => text.indexOf(k) !== -1)) return 1;
  return n;
}

function classifyFailure(message) {
  const text = String(message || "").toLowerCase();
  if (["turnstile", "captcha", "verification required", "cloudflare", "人机验证", "验证码"].some((k) => text.indexOf(k) !== -1)) {
    return "人机验证拦截（打开 GLaDOS 手动签到一次）";
  }
  if (text.indexOf("automated check-in detected") !== -1 || text.indexOf("device-mismatch") !== -1) {
    return "设备校验失败（重新登录手动签到一次刷新请求头）";
  }
  if (["没有权限", "权限不足", "未登录", "登录已失效", "unauthorized", "forbidden", "invalid token", "token error", "not login"].some((k) => text.indexOf(k) !== -1)) {
    return "鉴权失败（重新登录抓取）";
  }
  return "签到失败";
}

function parseEarnedPoints(message) {
  const m = String(message || "").match(/(?:got\s+|获得\s*)(\d+)\s*(?:points?|点|积分)?/i);
  return m ? String(parseInt(m[1], 10)) : "0";
}

function fmtPoints(value) {
  const n = parseFloat(value);
  if (!isFinite(n)) return "0";
  return String(Math.round(n * 100) / 100);
}

function parseSwitch(raw) {
  return raw === true || raw === 1 || ["true", "1", "on", "yes"].indexOf(String(raw || "").trim().toLowerCase()) !== -1;
}

// 从签到响应 list 里找今日签到记录（evil 版解析法：business=system:checkin，change=今日所得）
function findCheckinRecord(data) {
  const records = Array.isArray(data && data.list)
    ? data.list.filter((r) => r && typeof r === "object")
    : [];
  const checkinRecords = records.filter((r) => r.business === "system:checkin");
  if (checkinRecords.length > 0) {
    // 只认今日记录：昨日记录不能把今日的失败洗成成功
    return checkinRecords.find((r) => r.detail === todayStr());
  }
  if (records.some((r) => r.business)) return undefined;
  const first = records[0];
  return first && (!first.detail || first.detail === todayStr()) ? first : undefined;
}

// 把响应 Set-Cookie 合并进已有 Cookie（只更新同名键）
function mergeSetCookie(cookie, setCookieHeader) {
  if (!setCookieHeader) return cookie;
  const jar = {};
  const order = [];
  String(cookie || "").split(";").forEach((part) => {
    const idx = part.indexOf("=");
    if (idx === -1) return;
    const k = part.slice(0, idx).trim();
    if (!k) return;
    jar[k] = part.slice(idx + 1).trim();
    order.push(k);
  });
  const rawList = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader];
  rawList.forEach((raw) => {
    String(raw).split(/,(?=\s*[A-Za-z0-9_.-]+=)/).forEach((piece) => {
      const first = piece.split(";")[0];
      const idx = first.indexOf("=");
      if (idx === -1) return;
      const k = first.slice(0, idx).trim();
      const v = first.slice(idx + 1).trim();
      if (!k) return;
      if (!(k in jar)) order.push(k);
      jar[k] = v;
    });
  });
  return order.map((k) => k + "=" + jar[k]).join("; ");
}

function loadAccounts() {
  let accounts = [];
  try {
    const raw = $prefs.valueForKey(ACCOUNTS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) accounts = parsed.filter((a) => a && a.domain && a.cookie);
    }
  } catch (e) { accounts = []; }
  // 存量账号域名归一化到根域名，避免镜像重复建档
  accounts.forEach((a) => { a.domain = rootDomain(a.domain); });
  if (accounts.length > 0) return accounts;
  // 首次运行：导入旧版存储
  try {
    const domains = JSON.parse($prefs.valueForKey(LEGACY_DOMAINS_KEY) || "[]");
    domains.forEach((domain) => {
      const list = JSON.parse($prefs.valueForKey(LEGACY_COOKIES_PREFIX + ":" + domain) || "[]");
      if (!Array.isArray(list)) return;
      list.forEach((item) => {
        if (typeof item === "string" && item) {
          accounts.push({ domain: domain, cookie: item, ua: DEFAULT_UA, auth: "", signHeaders: null, email: "", lastSignDate: "" });
        } else if (item && typeof item.cookie === "string" && item.cookie) {
          accounts.push({ domain: domain, cookie: item.cookie, ua: item.userAgent || DEFAULT_UA, auth: "", signHeaders: null, email: "", lastSignDate: "" });
        }
      });
    });
  } catch (e) { /* ignore */ }
  try {
    const singleCookie = $prefs.valueForKey("glados_cookie");
    const singleDomain = $prefs.valueForKey("glados_domain");
    if (singleCookie && singleDomain && !accounts.some((a) => a.cookie === singleCookie)) {
      let signHeaders = null;
      try { signHeaders = JSON.parse($prefs.valueForKey("glados_sign_headers") || "null"); } catch (e) { signHeaders = null; }
      accounts.push({
        domain: singleDomain,
        cookie: singleCookie,
        ua: $prefs.valueForKey("glados_ua") || DEFAULT_UA,
        auth: $prefs.valueForKey("glados_authorization") || "",
        signHeaders: signHeaders && signHeaders.headers ? signHeaders.headers : null,
        email: "",
        lastSignDate: $prefs.valueForKey("glados_last_sign_date") || ""
      });
    }
  } catch (e) { /* ignore */ }
  if (accounts.length > 0) saveAccounts(accounts);
  return accounts;
}

function saveAccounts(accounts) {
  $prefs.setValueForKey(JSON.stringify(accounts), ACCOUNTS_KEY);
}

function upsertAccount(accounts, incoming) {
  incoming.domain = rootDomain(incoming.domain);
  let idx = -1;
  if (incoming.email) {
    idx = accounts.findIndex((a) => rootDomain(a.domain) === incoming.domain && a.email === incoming.email);
  }
  if (idx === -1) {
    idx = accounts.findIndex((a) => a.cookie === incoming.cookie);
  }
  // 旧版导入的账号没有邮箱：同域名只有一个无邮箱账号时认领它，避免同一账号重复建档
  if (idx === -1 && incoming.email) {
    const emptyIdxs = accounts
      .map((a, i) => (rootDomain(a.domain) === incoming.domain && !a.email ? i : -1))
      .filter((i) => i !== -1);
    if (emptyIdxs.length === 1) idx = emptyIdxs[0];
  }
  if (idx === -1) {
    accounts.push(incoming);
    return { isNew: true, index: accounts.length - 1 };
  }
  const old = accounts[idx];
  accounts[idx] = {
    domain: incoming.domain,
    // 新 Cookie 校验不过（残缺）时保留旧的好 Cookie，只更新请求头
    cookie: validateCookie(incoming.cookie).valid ? incoming.cookie : (old.cookie || incoming.cookie),
    ua: incoming.ua || old.ua,
    auth: incoming.auth || old.auth,
    signHeaders: incoming.signHeaders || old.signHeaders,
    email: incoming.email || old.email,
    lastSignDate: old.lastSignDate || "",
    lastExchangeDate: old.lastExchangeDate || ""
  };
  return { isNew: false, index: idx };
}

function api(account, path, method, body, useSignHeaders) {
  return new Promise((resolve) => {
    const headers = {
      "Content-Type": "application/json;charset=UTF-8",
      "Accept": "application/json, text/plain, */*",
      "Origin": "https://" + account.domain,
      "Referer": "https://" + account.domain + "/console/checkin",
      "User-Agent": account.ua || DEFAULT_UA,
      "Cookie": account.cookie
    };
    if (useSignHeaders && account.signHeaders) {
      const auth = headerGet(account.signHeaders, "Authorization");
      const extra = headerGet(account.signHeaders, "Extra-Data");
      if (auth) headers["Authorization"] = auth;
      if (extra) headers["Extra-Data"] = extra;
    }
    if (!headers["Authorization"] && account.auth) headers["Authorization"] = account.auth;
    const opts = { url: "https://" + account.domain + path, method: method, headers: headers };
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

function shouldRetry(resp) {
  if (!resp.data && resp.statusCode === 0) return true;
  return resp.statusCode === 429 || resp.statusCode >= 500;
}

async function apiWithRetry(account, path, method, body, useSignHeaders) {
  let resp = await api(account, path, method, body, useSignHeaders);
  if (shouldRetry(resp)) {
    await sleep(randInt(30, 90) * 1000);
    resp = await api(account, path, method, body, useSignHeaders);
  }
  const setCookie = headerGet(resp.headers, "Set-Cookie");
  if (setCookie) {
    const merged = mergeSetCookie(account.cookie, setCookie);
    if (merged !== account.cookie) account.cookie = merged;
  }
  return resp;
}

async function fetchPointsFor(account) {
  const resp = await apiWithRetry(account, "/api/user/points", "GET");
  if (resp.data) {
    const p = resp.data.points !== undefined ? resp.data.points : (resp.data.data && resp.data.data.points);
    if (p !== undefined && p !== null && isFinite(parseFloat(p))) return parseFloat(p);
  }
  return null;
}

// 积分兑换：门槛先行，优先 plan500；仅当 plan500 收到明确拒绝时才退 plan100，
// 无响应视为结果未知直接停，避免 plan500 已成功又花 plan100 双花
async function tryExchange(account, exchangeThreshold, pointsNum) {
  if (pointsNum < exchangeThreshold) return { text: "积分不足", pointsNum: pointsNum, settled: true };
  const plans = [];
  if (pointsNum >= 500) plans.push("plan500");
  if (pointsNum >= 100) plans.push("plan100");
  if (plans.length === 0) return { text: "积分不足", pointsNum: pointsNum, settled: true };
  for (let p = 0; p < plans.length; p++) {
    // 兑换是花积分的动作，真人会停顿确认，提交前留间隔
    await sleep(randInt(1000, 3000));
    const ex = await api(account, "/api/user/exchange", "POST", { planType: plans[p] });
    const exSetCookie = headerGet(ex.headers, "Set-Cookie");
    if (exSetCookie) account.cookie = mergeSetCookie(account.cookie, exSetCookie);
    if (!ex.data) {
      return { text: "兑换结果未知（无响应），明天再试", pointsNum: pointsNum, settled: false };
    }
    if (ex.data.code === 0) {
      await sleep(randInt(1000, 3000));
      const fresh = await fetchPointsFor(account);
      return {
        text: "兑换成功(" + plans[p] + ")",
        pointsNum: fresh !== null ? fresh : Math.max(0, pointsNum - (plans[p] === "plan500" ? 500 : 100)),
        settled: true
      };
    }
    // 明确拒绝：继续试下一个 plan（若有）
    if (p === plans.length - 1) {
      return { text: "兑换失败: " + (ex.data.message || "被拒"), pointsNum: pointsNum, settled: false };
    }
  }
  return { text: "兑换失败", pointsNum: pointsNum, settled: false };
}

async function signOneAccount(account, exchangeEnabled, exchangeThreshold, seenKeys) {
  const today = todayStr();
  const label = account.email ? maskEmail(account.email) : account.domain;
  if (account.lastSignDate === today) {
    // 已签但兑换未完成（上午兑换失败/积分接口失败）：20:05 补走兑换通道
    if (exchangeEnabled && account.lastExchangeDate !== today) {
      const validation = validateCookie(account.cookie);
      if (!validation.valid) return { code: -1, label: label, text: "Cookie 无效：" + validation.message };
      const pointsNum = await fetchPointsFor(account);
      if (pointsNum === null) return { code: 1, label: label, text: "今日已签（本地记录）| 积分接口失败，兑换明天再试" };
      const ex = await tryExchange(account, exchangeThreshold, pointsNum);
      if (ex.settled) account.lastExchangeDate = today;
      return { code: 1, label: label, text: "今日已签（本地记录）| 总积分 " + fmtPoints(ex.pointsNum) + " | " + ex.text };
    }
    return { code: 1, label: label, text: "今日已签（本地记录）" };
  }
  const validation = validateCookie(account.cookie);
  if (!validation.valid) {
    return { code: -1, label: label, text: "Cookie 无效：" + validation.message };
  }

  const statusBefore = await apiWithRetry(account, "/api/user/status", "GET");
  if (statusBefore.statusCode === 401 || (statusBefore.data && statusBefore.data.code !== undefined && statusBefore.data.code !== 0 && !statusBefore.data.data)) {
    return { code: -1, label: label, text: "鉴权失败：Cookie 已失效，重新登录抓取" };
  }
  if (statusBefore.data && statusBefore.data.data && statusBefore.data.data.email) {
    account.email = statusBefore.data.data.email;
  }
  // 状态接口补出邮箱后若与已签账号重复（旧数据重复建档），跳过签到并标记合并删除
  if (seenKeys && account.email) {
    const key = rootDomain(account.domain) + "|" + account.email;
    if (seenKeys.has(key)) {
      return { code: 1, label: maskEmail(account.email), text: "重复账号，已合并删除", dup: true };
    }
    seenKeys.add(key);
  }
  await sleep(randInt(1500, 5000));

  let checkin = await apiWithRetry(account, "/api/user/checkin", "POST", { token: rootDomain(account.domain) }, true);
  if (!checkin.data) {
    return { code: -2, label: label, text: "签到请求无响应（HTTP " + checkin.statusCode + "）" };
  }
  let message = checkin.data.message || "";
  let record = findCheckinRecord(checkin.data);
  let code = classifyCheckin(checkin.data.code !== undefined ? checkin.data.code : -2, message);
  if (record && record.change !== undefined && code !== 1) code = 0;
  // 回放的请求头可能过期（如手动签到时带的一次性验证信息）：失败时退回 Cookie+UA+Authorization 再试一次
  if (code !== 0 && code !== 1 && account.signHeaders) {
    await sleep(randInt(2000, 6000));
    const plain = await apiWithRetry(account, "/api/user/checkin", "POST", { token: rootDomain(account.domain) }, false);
    if (plain.data) {
      const plainMessage = plain.data.message || "";
      const plainRecord = findCheckinRecord(plain.data);
      let plainCode = classifyCheckin(plain.data.code !== undefined ? plain.data.code : -2, plainMessage);
      if (plainRecord && plainRecord.change !== undefined && plainCode !== 1) plainCode = 0;
      if (plainCode === 0 || plainCode === 1) {
        checkin = plain;
        message = plainMessage;
        record = plainRecord;
        code = plainCode;
      }
    }
  }
  const earned = record && record.change !== undefined
    ? fmtPoints(record.change)
    : (checkin.data.points !== undefined ? fmtPoints(checkin.data.points) : parseEarnedPoints(message));

  await sleep(randInt(1000, 4000));
  // 实时积分优先；积分接口失败时回退签到记录里的余额快照，别误报 0 分
  let pointsNum = await fetchPointsFor(account);
  const pointsFetched = pointsNum !== null;
  if (pointsNum === null) {
    pointsNum = record && record.balance !== undefined && isFinite(parseFloat(record.balance)) ? parseFloat(record.balance) : 0;
  }

  let exchangeText = "跳过";
  // 今日已手动签过（code=1）的账号同样兑换：抓请求头那次手动签到不该把兑换挡掉
  if ((code === 0 || code === 1) && exchangeEnabled) {
    if (!pointsFetched) {
      exchangeText = "积分接口失败，兑换明天再试";
    } else {
      const ex = await tryExchange(account, exchangeThreshold, pointsNum);
      exchangeText = ex.text;
      pointsNum = ex.pointsNum;
      if (ex.settled) account.lastExchangeDate = today;
    }
  }

  await sleep(randInt(1000, 3000));
  const statusAfter = await apiWithRetry(account, "/api/user/status", "GET");
  let leftDays = "N/A";
  const sd = statusAfter.data && statusAfter.data.data;
  if (sd && sd.leftDays !== undefined && sd.leftDays !== null) {
    leftDays = parseInt(parseFloat(sd.leftDays), 10) + " 天";
  }

  if (code === 0) {
    account.lastSignDate = today;
    return { code: 0, label: label, text: "+" + earned + " 积分 | 剩余 " + leftDays + " | 总积分 " + fmtPoints(pointsNum) + " | " + exchangeText };
  }
  if (code === 1) {
    account.lastSignDate = today;
    return { code: 1, label: label, text: "今日已签到 | 剩余 " + leftDays + " | 总积分 " + fmtPoints(pointsNum) + (exchangeEnabled ? " | " + exchangeText : "") };
  }
  return { code: code, label: label, text: classifyFailure(message) + (message ? "：" + message : "") };
}

async function runTask() {
  const accounts = loadAccounts();
  if (accounts.length === 0) {
    notify("GLaDOS签到", "无账号", "先手动签到一次或打开 /console/account 抓取登录凭据");
    $done();
    return;
  }
  const exchangeEnabled = parseSwitch($prefs.valueForKey(EXCHANGE_SWITCH_KEY));
  const thresholdRaw = parseInt($prefs.valueForKey(EXCHANGE_THRESHOLD_KEY) || "", 10);
  const exchangeThreshold = isFinite(thresholdRaw) && thresholdRaw > 0 ? thresholdRaw : 500;

  if ($prefs.valueForKey("glados_delay") !== "false") {
    const delayMin = randInt(1, 30);
    console.log("GLaDOS签到：共 " + accounts.length + " 个账号，随机延迟 " + delayMin + " 分钟后开始");
    await sleep(delayMin * 60000);
  }

  const results = [];
  const seenKeys = new Set();
  const dupIndexes = new Set();
  for (let i = 0; i < accounts.length; i++) {
    if (i > 0) await sleep(randInt(20, 60) * 1000);
    let result;
    try {
      result = await signOneAccount(accounts[i], exchangeEnabled, exchangeThreshold, seenKeys);
    } catch (e) {
      result = { code: -9, label: accounts[i].email ? maskEmail(accounts[i].email) : accounts[i].domain, text: "脚本异常：" + (e && e.message ? e.message : e) };
    }
    if (result.dup) dupIndexes.add(i);
    results.push(result);
    saveAccounts(accounts.filter((a, idx) => !dupIndexes.has(idx)));
  }
  if (dupIndexes.size > 0) {
    saveAccounts(accounts.filter((a, idx) => !dupIndexes.has(idx)));
  }

  const ok = results.filter((r) => r.code === 0).length;
  const dup = results.filter((r) => r.code === 1).length;
  const fail = results.length - ok - dup;
  notify("GLaDOS签到", "完成", "账号 " + results.length + " | ✅" + ok + " 🔁" + dup + " ❌" + fail);
  results.forEach((r) => {
    const icon = r.code === 0 ? "✅" : r.code === 1 ? "🔁" : "❌";
    notify(icon + " " + r.label, r.code === 0 ? "签到成功" : r.code === 1 ? "今日已签" : "失败", r.text);
  });
  $done();
}

async function runRewrite() {
  const url = $request.url || "";
  const host = headerGet($request.headers, "Host") || ((url.match(/^https?:\/\/([^/]+)/) || [])[1]) || "";
  const cookie = headerGet($request.headers, "Cookie");
  const ua = headerGet($request.headers, "User-Agent") || DEFAULT_UA;
  const auth = headerGet($request.headers, "Authorization");
  const isCheckin = url.indexOf("/api/user/checkin") !== -1;
  const kind = isCheckin ? "checkin" : (url.indexOf("/api/user/status") !== -1 ? "status" : "account-page");

  if (!host || !cookie) {
    console.log("[glados-capture] drop kind=" + kind + " host=" + (host || "none") + " cookie=" + (cookie ? "yes" : "no"));
    $done({}); return;
  }
  const validation = validateCookie(cookie);
  if (!validation.valid && !isCheckin) {
    console.log("[glados-capture] drop kind=" + kind + " host=" + host + " sess-pair=no reason=" + validation.message);
    $done({}); return;
  }

  const incoming = {
    domain: host,
    cookie: cookie,
    ua: ua,
    auth: auth,
    signHeaders: isCheckin ? $request.headers : null,
    email: "",
    lastSignDate: ""
  };

  // 用状态接口识别账号邮箱，按「域名+邮箱」去重；最多等 4 秒，别把原请求拖住
  const status = await Promise.race([
    api(incoming, "/api/user/status", "GET"),
    sleep(4000).then(() => null)
  ]);
  if (status && status.data && status.data.data && status.data.data.email) {
    incoming.email = status.data.data.email;
  }

  const accounts = loadAccounts();
  const before = JSON.stringify(accounts);
  const result = upsertAccount(accounts, incoming);
  saveAccounts(accounts);
  const changed = JSON.stringify(accounts) !== before;
  console.log("[glados-capture] kind=" + kind + " host=" + host + " sess-pair=yes email=" + (incoming.email ? "yes" : "no") +
    " result=" + (result.isNew ? "new" : (changed ? "updated" : "unchanged")) + " accounts=" + accounts.length);
  if (changed) {
    notify("GLaDOS抓包", result.isNew ? "新账号已保存" : "账号凭据已更新",
      (incoming.email ? maskEmail(incoming.email) : host) + " | 共 " + accounts.length + " 个账号");
  }
  $done({});
}

if (typeof $request !== "undefined") {
  runRewrite();
} else {
  runTask();
}
