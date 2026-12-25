/* 喵喵iOS — 每日签到自动脚本（双账号：抓 Cookie + 定时签到）
   清理整理：Muse
   原作者：Muse
   适配版本：mmios.net 双账号版（2026-12-25；账号1沿用旧键，账号2用 mmios2_* 键）
   [rewrite_local]
   ^https://www\.mmios\.net/ url script-request-header https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/miaomiaoios.js
   [task_local]
   5 10,20 * * * https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/miaomiaoios.js, tag=喵喵iOS签到, enabled=true
   [mitm]
   hostname = www.mmios.net
*/
// 双账号配置：账号1沿用旧键，账号2用 mmios2_* 键；只填一个账号就只签那个
const ACCOUNTS = [
  {
    label: "账号1",
    userKey: "mmios_username",
    passKey: "mmios_password",
    cookieKey: "mmios_cookie",
    lastKey: "mmios_last_sign_date"
  },
  {
    label: "账号2",
    userKey: "mmios2_username",
    passKey: "mmios2_password",
    cookieKey: "mmios2_cookie",
    lastKey: "mmios2_last_sign_date"
  }
];
const BASE = "https://www.mmios.net";
const UA_POOL = [
  "Mozilla/5.0 (iPhone; CPU iPhone OS 27_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Mobile/15E148 Safari/604.1",
  "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1",
  "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1"
];
// 真人设备 UA 长期稳定、只随系统升级变化：选定后持久化，不再每次随机
function stableUA(key) {
  let ua = $prefs.valueForKey(key);
  if (!ua || UA_POOL.indexOf(ua) < 0) {
    ua = UA_POOL[Math.floor(Math.random() * UA_POOL.length)];
    $prefs.setValueForKey(ua, key);
  }
  return ua;
}
const UA = stableUA("mmios_ua");

function todayStr() {
  const d = new Date();
  return d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate();
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function notify(title, sub, body) {
  if (typeof $notify !== "undefined") $notify(title, sub, body);
  console.log(title + " " + sub + " " + body);
}

function extractNonce(html) {
  if (!html) return null;
  const patterns = [
    /user_qiandao[^<>]{0,300}?nonce["']?\s*[:=]\s*["']([a-f0-9]{8,})["']/i,
    /qiandao[^<>]{0,100}?nonce["']?\s*[:=]\s*["']([a-f0-9]{8,})["']/i,
    /nonce["']?\s*[:=]\s*["']([a-f0-9]{8,})["'][^<>]{0,300}?qiandao/i,
    /data-nonce=["']([a-f0-9]{8,})["']/i,
    /["']nonce["']\s*:\s*["']([a-f0-9]{8,})["']/i,
    /nonce=([a-f0-9]{8,})/i,
    /_wpnonce["']?\s*[:=]\s*["']([a-f0-9]{8,})["']/i
  ];
  for (const p of patterns) {
    const m = html.match(p);
    if (m) return m[1];
  }
  return null;
}

function parseSignResult(body) {
  const raw = String(body == null ? "" : body).trim();
  // WP admin-ajax 在 nonce 校验失败时返回纯文本 -1，未登录/动作无效返回 0
  if (raw === "-1" || raw === "0") {
    return { ok: false, authOrNonce: true, text: "服务端拒绝（返回 " + raw + "），nonce 或登录态失效" };
  }
  let j = null;
  try { j = JSON.parse(body); } catch (e) {}
  if (!j || typeof j !== "object") return { ok: false, text: "响应无法解析：" + raw.slice(0, 120) };
  const msg = j.msg || "";
  if (String(j.status) === "1") {
    return { ok: true, coin: j.coin, total: j.total, text: msg + "，+" + (j.coin || "?") + " 积分，总计 " + (j.total ?? "?") };
  }
  if (/已签到|已经签到|今日已签/.test(msg)) return { ok: true, already: true, total: j.total, text: "今日已签到（" + msg + "）" };
  if (/请登录|未登录|登录后/.test(msg)) return { ok: false, authOrNonce: true, text: msg };
  return { ok: false, text: msg || ("status=" + j.status) };
}

function httpGet(url, cookie) {
  return new Promise((resolve) => {
    $task.fetch({
      url: url,
      method: "GET",
      headers: { "Cookie": cookie, "User-Agent": UA }
    }).then((r) => resolve(r), () => resolve(null));
  });
}

function httpPost(url, cookie, body) {
  return new Promise((resolve) => {
    $task.fetch({
      url: url,
      method: "POST",
      headers: {
        "Cookie": cookie,
        "Content-Type": "application/x-www-form-urlencoded",
        "User-Agent": UA,
        "Referer": BASE + "/tuiguang"
      },
      body: body
    }).then((r) => resolve(r), () => resolve(null));
  });
}

function collectSetCookies(headers) {
  let raw = "";
  if (!headers) return raw;
  for (const k in headers) {
    if (k.toLowerCase() === "set-cookie") {
      raw = Array.isArray(headers[k]) ? headers[k].join(", ") : String(headers[k]);
    }
  }
  const pairs = [];
  const re = /(?:^|,\s*)([A-Za-z0-9!#$%&'*+\-.^_`|~]+)=([^;,]*)/g;
  let m;
  const attrs = ["expires", "max-age", "path", "domain", "samesite", "secure", "httponly"];
  while ((m = re.exec(raw)) !== null) {
    if (attrs.indexOf(m[1].toLowerCase()) !== -1) continue;
    pairs.push(m[1] + "=" + m[2].trim());
  }
  return pairs.join("; ");
}

// 从 wordpress_logged_in_* Cookie 解析用户名：值格式 用户名|过期时间|令牌|签名（| 常被编码成 %7C）
function cookieUsername(cookie) {
  if (!cookie) return null;
  const m = String(cookie).match(/wordpress_logged_in_[^=;]+?=([^;]+)/);
  if (!m) return null;
  let v = m[1].trim();
  try { v = decodeURIComponent(v); } catch (e) {}
  const name = v.split("|")[0].trim();
  return name || null;
}

// 通知里显示的账号标识：优先实际用户名（Cookie 解析到的，其次 BoxJS 填的账号名），没有就显示「账号1/账号2」
function displayName(acct) {
  return cookieUsername($prefs.valueForKey(acct.cookieKey)) ||
    $prefs.valueForKey(acct.userKey) || acct.label;
}

async function loginWithPassword(acct, username, password) {
  // 自定义登录（2026-12-12 抓包实测）：POST admin-ajax.php action=user_login
  const loginUrl = BASE + "/wp-admin/admin-ajax.php";
  // 真人要填账号密码，提交登录前留打字间隔
  await sleep(2000 + Math.floor(Math.random() * 3000));
  const body = "action=user_login" +
    "&username=" + encodeURIComponent(username) +
    "&password=" + encodeURIComponent(password) +
    "&rememberme=1";
  const r = await new Promise((resolve) => {
    $task.fetch({
      url: loginUrl,
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
        "User-Agent": UA,
        "Referer": BASE + "/user",
        "X-Requested-With": "XMLHttpRequest"
      },
      body: body,
      opts: { redirection: false }
    }).then((resp) => resolve(resp), () => resolve(null));
  });
  if (!r) return null;
  const set = collectSetCookies(r.headers);
  if (/wordpress_logged_in/.test(set)) {
    $prefs.setValueForKey(set, acct.cookieKey);
    console.log("喵喵iOS签到（" + displayName(acct) + "）：密码登录成功，Cookie 已更新");
    return set;
  }
  console.log("喵喵iOS签到（" + displayName(acct) + "）：密码登录未拿到登录 Cookie，HTTP " + r.statusCode + "，响应片段：" + String(r.body || "").slice(0, 200));
  return null;
}

async function fetchNonce(cookie) {
  const pages = [BASE + "/tuiguang", BASE + "/user", BASE + "/"];
  for (const p of pages) {
    const r = await httpGet(p, cookie);
    if (r && r.body) {
      const nonce = extractNonce(r.body);
      if (nonce) return nonce;
    }
    await sleep(2000 + Math.floor(Math.random() * 4000));
  }
  return null;
}

// 单个账号签到；通知沿用 2026-12-19 定版：标题站点+动作、副标题结果、正文账号+余额
async function signAccount(acct) {
  const username = $prefs.valueForKey(acct.userKey);
  const password = $prefs.valueForKey(acct.passKey);
  const hasPassword = !!(username && password);
  let cookie = $prefs.valueForKey(acct.cookieKey);
  if (!cookie && hasPassword) {
    cookie = await loginWithPassword(acct, username, password);
    if (!cookie) {
      notify("喵喵iOS签到", "❌ 登录失败", displayName(acct) + " · 密码登录没成功，检查 BoxJS 账号密码，或打开喵喵iOS 页面抓 Cookie");
      return;
    }
  }
  let nonce = await fetchNonce(cookie);
  if (!nonce && hasPassword) {
    console.log("喵喵iOS签到（" + displayName(acct) + "）：Cookie 可能失效，尝试密码重新登录");
    const fresh = await loginWithPassword(acct, username, password);
    if (fresh) {
      cookie = fresh;
      nonce = await fetchNonce(cookie);
    }
  }
  if (!nonce) {
    notify("喵喵iOS签到", "❌ 签到失败", displayName(acct) + " · 页面里没找到 nonce，打开喵喵iOS 重新登录后再试");
    return;
  }
  await sleep(1500 + Math.floor(Math.random() * 3500));
  let r = await httpPost(BASE + "/wp-admin/admin-ajax.php", cookie, "action=user_qiandao&nonce=" + nonce);
  if (!r || r.statusCode === 429 || r.statusCode >= 500) {
    // 防封：瞬时失败只重试一次，间隔随机，不轰炸
    await sleep(30000 + Math.floor(Math.random() * 60000));
    r = await httpPost(BASE + "/wp-admin/admin-ajax.php", cookie, "action=user_qiandao&nonce=" + nonce);
  }
  if (!r) {
    notify("喵喵iOS签到", "❌ 签到失败", displayName(acct) + " · 签到请求无响应");
    return;
  }
  let res = parseSignResult(r.body);
  if (!res.ok && (res.authOrNonce || /nonce|过期|失效|invalid/i.test(res.text))) {
    // nonce 可能轮换或登录态半失效：先重抓 nonce 再签一次，仍失败且有密码则重登录后再签
    console.log("喵喵iOS签到（" + displayName(acct) + "）：nonce/登录态可能失效，重抓 nonce 后重试");
    const freshNonce = await fetchNonce(cookie);
    if (freshNonce && freshNonce !== nonce) {
      await sleep(1500 + Math.floor(Math.random() * 3500)); // 与主路径一致：拿到 nonce 后停顿再点签到
      const r2 = await httpPost(BASE + "/wp-admin/admin-ajax.php", cookie, "action=user_qiandao&nonce=" + freshNonce);
      if (r2) res = parseSignResult(r2.body);
    }
    if (!res.ok && res.authOrNonce && hasPassword) {
      console.log("喵喵iOS签到（" + displayName(acct) + "）：重登录后重试");
      const fresh = await loginWithPassword(acct, username, password);
      if (fresh) {
        cookie = fresh;
        const n3 = await fetchNonce(cookie);
        if (n3) {
          const r3 = await httpPost(BASE + "/wp-admin/admin-ajax.php", cookie, "action=user_qiandao&nonce=" + n3);
          if (r3) res = parseSignResult(r3.body);
        }
      }
    }
  }
  if (res.ok) {
    $prefs.setValueForKey(todayStr(), acct.lastKey);
    const sub = res.already ? "✅ 今日已签到" : "✅ 签到成功" + (res.coin != null ? " +" + res.coin + " 积分" : "");
    const body = displayName(acct) + (res.total != null ? " · 余额 " + res.total : " · " + res.text);
    notify("喵喵iOS签到", sub, body);
  } else {
    notify("喵喵iOS签到", "❌ 签到失败", displayName(acct) + " · " + res.text);
  }
}

function accountConfigured(acct) {
  const username = $prefs.valueForKey(acct.userKey);
  const password = $prefs.valueForKey(acct.passKey);
  return !!((username && password) || $prefs.valueForKey(acct.cookieKey));
}

async function signIn() {
  const configured = ACCOUNTS.filter(accountConfigured);
  if (configured.length === 0) {
    notify("喵喵iOS签到", "❌ 签到失败", "还没抓到 Cookie 且未填账号密码：打开一次喵喵iOS 页面，或在 BoxJS 填账号密码");
    $done();
    return;
  }
  const pending = configured.filter((a) => $prefs.valueForKey(a.lastKey) !== todayStr());
  if (pending.length === 0) {
    console.log("喵喵iOS签到：两个账号今日都已签，跳过");
    $done();
    return;
  }
  // 防封：触发后随机延迟 1~30 分钟，避免每天同一秒请求（双账号共用开关）
  if ($prefs.valueForKey("mmios_delay") !== "false") {
    const delayMs = (60 + Math.floor(Math.random() * 1740)) * 1000;
    console.log("喵喵iOS签到：随机延迟 " + Math.round(delayMs / 60000) + " 分钟后签到");
    await sleep(delayMs);
  }
  let first = true;
  for (const acct of pending) {
    if ($prefs.valueForKey(acct.lastKey) === todayStr()) {
      console.log("喵喵iOS签到（" + displayName(acct) + "）：延迟期间已签，跳过");
      continue;
    }
    if (!first) {
      // 双账号之间留真人节奏间隔，不连发
      const gapMs = (30 + Math.floor(Math.random() * 60)) * 1000;
      console.log("喵喵iOS签到：间隔 " + Math.round(gapMs / 1000) + " 秒后签下一个账号");
      await sleep(gapMs);
    }
    first = false;
    await signAccount(acct);
  }
  $done();
}

// 抓 Cookie：先判断属于哪个账号再存，绝不把一个账号的 Cookie 覆盖另一个账号
function captureCookie(cookie) {
  const name = cookieUsername(cookie);
  const lower = name ? name.toLowerCase() : null;
  let target = null;
  let how = "";
  if (lower) {
    for (const acct of ACCOUNTS) {
      const filled = $prefs.valueForKey(acct.userKey);
      const storedName = cookieUsername($prefs.valueForKey(acct.cookieKey));
      if ((filled && filled.toLowerCase() === lower) ||
          (storedName && storedName.toLowerCase() === lower)) {
        target = acct;
        how = "按用户名「" + name + "」匹配";
        break;
      }
    }
  }
  if (!target) {
    // 解析不出或匹配不上：保守存账号2槽位，绝不动账号1，并在通知里写清
    target = ACCOUNTS[1];
    how = name ? "用户名「" + name + "」匹配不上已填账号" : "Cookie 里解析不出用户名";
  }
  const old = $prefs.valueForKey(target.cookieKey);
  if (old !== cookie) {
    $prefs.setValueForKey(cookie, target.cookieKey);
    notify("喵喵iOS签到", "Cookie 已抓到",
      how + "，已存到" + (target === ACCOUNTS[0] ? "账号1" : "账号2") +
      (old ? "，Cookie 已更新" : "，自动签到已就绪"));
  }
}

if (typeof $request !== "undefined" && $request.headers) {
  const cookie = $request.headers["Cookie"] || $request.headers["cookie"];
  if (cookie && /wordpress_logged_in/.test(cookie)) {
    captureCookie(cookie);
  }
  $done({});
} else {
  signIn();
}
