/*
观影GYING — 每日自动登录（累计登录天数解锁邀请码）
原作者：Muse（原创）
适配版本：观影GYING（hgeme 镜像站，2026-12-24 验证新 PoW overlay 流程：API 回 code 419/refresh 时重解 PoW 再重试；SPA 外壳标记已改为 _BT.mount）
清理整理：Muse — 2026-12-11

说明：
- 站点入口有 RSW 时间锁 PoW 验证（/res/pow），脚本自动解算（BigInt 分片平方，避免卡死）；登录接口回 code 419（验证过期）时按 overlay 流程重解 PoW 后重试登录
- 每天用账号密码登录一次（POST /user/login）；登录被点选验证码拦截时，改用已有会话保活
- 域名逐个尝试：hgeme.com/.net/.org + 中文镜像域名（punycode）
- 账号密码在 BoxJS「观影GYING登录」里填，只存本地；重写模式可抓 Cookie 备用
- 站点对大陆 IP 不可用，分流需走海外节点（添加 ProxyFilter.list 分流资源，策略选 proxy）

[rewrite_local]
^https?:\/\/(www\.)?(hgeme\.(com|net|org)|xn--wcv59z\.com|xn--kivn76b41nnhi\.com|xn--10vr61a3xc5x3b\.com|xn--vcsx1ip8b8w4i\.com|xn--74qz10cqsltibh40akss\.com)\/ url script-request-header https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/guanying.js

[task_local]
5 10,20 * * * https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/guanying.js, tag=观影登录, enabled=true

[mitm]
hostname = www.hgeme.com, hgeme.com, www.hgeme.net, hgeme.net, www.hgeme.org, hgeme.org, xn--wcv59z.com, xn--kivn76b41nnhi.com, xn--10vr61a3xc5x3b.com, xn--vcsx1ip8b8w4i.com, xn--74qz10cqsltibh40akss.com
*/

const COOKIE_KEY = "guanying_cookie";
const LAST_KEY = "guanying_last_login_date";
const USER_KEY = "guanying_username";
const PASS_KEY = "guanying_password";

const DOMAINS = [
  "www.hgeme.com",
  "www.hgeme.net",
  "www.hgeme.org",
  "xn--wcv59z.com",
  "xn--kivn76b41nnhi.com",
  "xn--10vr61a3xc5x3b.com",
  "xn--vcsx1ip8b8w4i.com",
  "xn--74qz10cqsltibh40akss.com"
];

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
const UA = stableUA("guanying_ua");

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

// ---------- Cookie 工具 ----------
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

function collectSetCookies(headers) {
  const raw = headerGet(headers, "set-cookie");
  const pairs = [];
  if (!raw) return pairs;
  const re = /(?:^|,\s*)([A-Za-z0-9!#$%&'*+\-.^_`|~]+)=([^;,]*)/g;
  const attrs = ["expires", "max-age", "path", "domain", "samesite", "secure", "httponly"];
  let m;
  while ((m = re.exec(raw)) !== null) {
    if (attrs.indexOf(m[1].toLowerCase()) !== -1) continue;
    pairs.push(m[1] + "=" + m[2].trim());
  }
  return pairs;
}

function mergeCookie(cookieStr, pairs) {
  const map = {};
  const order = [];
  (cookieStr || "").split(";").forEach((part) => {
    const i = part.indexOf("=");
    if (i > 0) {
      const k = part.slice(0, i).trim();
      if (k) { map[k] = part.slice(i + 1).trim(); order.push(k); }
    }
  });
  pairs.forEach((p) => {
    const i = p.indexOf("=");
    const k = p.slice(0, i);
    const v = p.slice(i + 1);
    if (v === "deleted") { delete map[k]; return; } // PoW 通过后站点删 browser_pow，别把 deleted 带回去
    if (!(k in map)) order.push(k);
    map[k] = v;
  });
  return order.filter((k) => k in map).map((k) => k + "=" + map[k]).join("; ");
}

function saveCookie(cookieStr) {
  if (cookieStr) $prefs.setValueForKey(cookieStr, COOKIE_KEY);
}

// ---------- HTTP ----------
function httpReq(url, method, cookie, body, extraHeaders) {
  return new Promise((resolve) => {
    const headers = { "User-Agent": UA };
    if (cookie) headers["Cookie"] = cookie;
    if (extraHeaders) for (const k in extraHeaders) headers[k] = extraHeaders[k];
    const opts = { url: url, method: method, headers: headers };
    if (body) opts.body = body;
    $task.fetch(opts).then((r) => resolve(r), () => resolve(null));
  });
}

// ---------- PoW（RSW 时间锁：y = x^(2^t) mod N，分片平方避免阻塞） ----------
function rswSolve(Nhex, xhex, t) {
  return new Promise((resolve) => {
    const N = BigInt("0x" + Nhex);
    let y = BigInt("0x" + xhex);
    const total = t | 0;
    const chunk = 4000;
    let i = 0;
    (function step() {
      const end = Math.min(total, i + chunk);
      for (; i < end; i++) y = (y * y) % N;
      if (i < total) setTimeout(step, 0);
      else resolve(y.toString(16));
    })();
  });
}

// 解一题 PoW 并提交；cid 为空时按 overlay 流程直接取题（GET /res/pow 不带 X-Pow-Id）
async function solvePow(base, cookie, cid) {
  const ch = await httpReq(base + "/res/pow", "GET", cookie, null, cid ? { "X-Pow-Id": cid } : null);
  if (!ch || !ch.body) return { cookie: cookie, ok: false, detail: "取PoW题无响应" };
  cookie = mergeCookie(cookie, collectSetCookies(ch.headers));
  let j = null;
  try { j = JSON.parse(ch.body); } catch (e) { /* ignore */ }
  if (!j || !/^[0-9a-fA-F]+$/.test(j.N || "") || !/^[0-9a-fA-F]+$/.test(j.x || "") || !j.t) return { cookie: cookie, ok: false, detail: "PoW题格式变了(len=" + ch.body.length + ")" };
  console.log("观影登录：解算 PoW（t=" + j.t + "）");
  const y = await rswSolve(j.N, j.x, j.t);
  const sub = await httpReq(base + "/res/pow", "POST", cookie,
    "y=" + y + "&id=" + encodeURIComponent(j.challenge_id || cid || ""),
    { "Content-Type": "application/x-www-form-urlencoded" });
  if (!sub) return { cookie: cookie, ok: false, detail: "PoW提交无响应" };
  cookie = mergeCookie(cookie, collectSetCookies(sub.headers));
  let ok = false;
  try { ok = JSON.parse(sub.body).success === true; } catch (e) { /* ignore */ }
  console.log("观影登录：PoW 提交" + (ok ? "成功" : "失败"));
  if (!ok) return { cookie: cookie, ok: false, detail: "PoW提交被拒(len=" + String(sub.body || "").length + ")" };
  return { cookie: cookie, ok: true, detail: "PoW通过" };
}

async function passPow(base, cookie) {
  try {
    const page = await httpReq(base + "/user/login", "GET", cookie, null, { "Accept": "text/html,application/xhtml+xml" });
    if (!page || !page.body) return { cookie: cookie, ok: false, detail: "登录页无响应" };
    cookie = mergeCookie(cookie, collectSetCookies(page.headers));
    const m = page.body.match(/powChallengeId\s*[:=]\s*["']([0-9a-fA-F]+)["']/);
    if (!m && /"refresh"\s*:\s*1|"code"\s*:\s*419/.test(page.body)) {
      // 登录页直接回 419 JSON（无验证页 HTML）：按 overlay 流程取题解算，再刷新登录页拿 PHPSESSID
      const solved = await solvePow(base, cookie, "");
      cookie = solved.cookie;
      if (!solved.ok) return solved;
      const again = await httpReq(base + "/user/login", "GET", cookie, null, { "Accept": "text/html,application/xhtml+xml" });
      if (again && again.body) cookie = mergeCookie(cookie, collectSetCookies(again.headers));
      return { cookie: cookie, ok: true, detail: "PoW通过(419overlay)" };
    }
    if (!m) {
      // 安全验证页却抓不到 challenge id = 流程变了，不能误判已通过；
      // Loading/SPA 外壳页无 PoW 才是已通过（已有会话时外壳带用户数据，长度更大）
      if (/浏览器安全验证|安全验证/.test(page.body)) return { cookie: cookie, ok: false, detail: "验证页抓不到challengeId(len=" + page.body.length + ")" };
      return { cookie: cookie, ok: true, detail: "免PoW(len=" + page.body.length + ")" };
    }
    const solved = await solvePow(base, cookie, m[1]);
    cookie = solved.cookie;
    if (!solved.ok) return solved;
    // 真人浏览器解完 PoW 会整页刷新再进登录页，刷新时还会下发新 Cookie（PHPSESSID）；
    // 不刷新直接 POST 可能缺这一步的会话 Cookie，补上刷新并确认已离开验证页
    const again = await httpReq(base + "/user/login", "GET", cookie, null, { "Accept": "text/html,application/xhtml+xml" });
    if (again && again.body) {
      cookie = mergeCookie(cookie, collectSetCookies(again.headers));
      if (/浏览器安全验证|安全验证/.test(again.body) && /powChallengeId/.test(again.body)) {
        return { cookie: cookie, ok: false, detail: "PoW后刷新仍在验证页" };
      }
    }
    return { cookie: cookie, ok: true, detail: "PoW通过" };
  } catch (e) {
    console.log("观影登录：PoW 异常 " + (e && e.message ? e.message : e));
    return { cookie: cookie, ok: false, detail: "PoW异常" };
  }
}

// ---------- 登录与会话检查 ----------
async function doLogin(base, cookie, username, password) {
  // 真人要填账号密码再点登录，提交前留打字间隔
  await sleep(3000 + Math.floor(Math.random() * 5000));
  const body = "code=&siteid=1&dosubmit=1&cookietime=10506240" +
    "&username=" + encodeURIComponent(username) +
    "&password=" + encodeURIComponent(password);
  const r = await httpReq(base + "/user/login", "POST", cookie, body, {
    "Content-Type": "application/x-www-form-urlencoded",
    "Referer": base + "/user/login",
    // 站点按 AJAX 请求返回 JSON；缺这两个头时会回 SPA 的 Loading 外壳页
    "X-Requested-With": "XMLHttpRequest",
    "Accept": "application/json, text/javascript, */*; q=0.01"
  });
  if (!r) return { cookie: cookie, status: "network" };
  cookie = mergeCookie(cookie, collectSetCookies(r.headers));
  let j = null;
  try { j = JSON.parse(r.body); } catch (e) { /* ignore */ }
  if (!j) {
    const text = String(r.body || "");
    if (/<title>Loading\.\.\.<\/title>|_BT\.M\.HTML|<!DOCTYPE html>/i.test(text)) {
      return { cookie: cookie, status: "loading", text: "Loading(http" + (r.statusCode || r.status || "?") + ",len" + text.length + ")" };
    }
    return { cookie: cookie, status: "unknown", text: text.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || "空响应" };
  }
  if (j.code == 200) return { cookie: cookie, status: "ok" };
  // 新流程：验证过期回 code 419 + refresh=1，浏览器弹 overlay 重解 PoW 后重试原请求
  if (j.code == 419 || j.refresh == 1) return { cookie: cookie, status: "pow419", text: j.msg || "" };
  if (j.captcha && j.captcha != 2) return { cookie: cookie, status: "captcha", text: j.msg || "" };
  return { cookie: cookie, status: "fail", text: j.msg || ("code=" + j.code) };
}

let inviteProgress = "";
function parseInviteProgress(body) {
  const text = String(body || "").replace(/<[^>]*>/g, " ");
  const m = text.match(/已登录\s*(\d+)\s*\/\s*(\d+)\s*天[^0-9]*还差\s*(\d+)\s*天/) || text.match(/再登录\s*(\d+)\s*天可获取下一个邀请码/) || text.match(/还差\s*(\d+)\s*天/);
  if (!m) return "";
  return m.length === 4 ? ("已登录 " + m[1] + "/" + m[2] + " 天 · 还差 " + m[3] + " 天") : ("还差 " + m[1] + " 天");
}
async function sessionAlive(base, cookie) {
  const r = await httpReq(base + "/user/invite", "GET", cookie);
  if (!r || !r.body) return false;
  // 未登录返回「提示」页（请先登录）；已登录返回 SPA 外壳。
  // 外壳标记 2026-12 已由 _BT.M.HTML 改为 _BT.mount()，两个都认，另以 Loading 标题+静态资源兜底
  const alive = !/浏览器安全验证/.test(r.body) &&
    (r.body.indexOf("_BT.mount") !== -1 || r.body.indexOf("_BT.M.HTML") !== -1 ||
     (/<title>Loading\.\.\.<\/title>/.test(r.body) && r.body.indexOf("/static/cache/js/") !== -1));
  inviteProgress = parseInviteProgress(r.body);
  console.log("观影登录：邀请页检查 alive=" + alive + " len=" + r.body.length + " progress=" + (inviteProgress || "(页面文本未含，数据走接口)"));
  return alive;
}

// ---------- 主流程 ----------
// 中文域名转 punycode（QX 无 URL/IDNA 转换，发布页清单是中文域名）
function punyLabel(label) {
  if (/^[\x00-\x7f]*$/.test(label)) return label;
  const input = [];
  for (let i = 0; i < label.length; i++) input.push(label.codePointAt(i));
  let output = input.filter((c) => c < 128).map((c) => String.fromCharCode(c)).join("");
  const basic = output.length;
  if (basic) output += "-";
  let n = 128, delta = 0, bias = 72, handled = basic;
  const adapt = (d, numPoints, first) => {
    d = first ? Math.floor(d / 700) : Math.floor(d / 2);
    d += Math.floor(d / numPoints);
    let k = 0;
    while (d > 455) { d = Math.floor(d / 35); k += 36; }
    return k + Math.floor(36 * d / (d + 38));
  };
  while (handled < input.length) {
    let m = Infinity;
    for (const c of input) if (c >= n && c < m) m = c;
    delta += (m - n) * (handled + 1);
    n = m;
    for (const c of input) {
      if (c < n) delta++;
      else if (c === n) {
        let q = delta;
        for (let k = 36; ; k += 36) {
          const t = k <= bias ? 1 : (k >= bias + 26 ? 26 : k - bias);
          if (q < t) break;
          output += "abcdefghijklmnopqrstuvwxyz0123456789"[t + ((q - t) % (36 - t))];
          q = Math.floor((q - t) / (36 - t));
        }
        output += "abcdefghijklmnopqrstuvwxyz0123456789"[q];
        bias = adapt(delta, handled + 1, handled === basic);
        delta = 0;
        handled++;
      }
    }
    delta++; n++;
  }
  return "xn--" + output;
}
function toPunycode(host) {
  return host.split(".").map(punyLabel).join(".");
}

async function fetchNewDomains() {
  // 域名全失效时去发布页（挂了.com）抓新域名：清单不在首页 HTML 里，
  // 要先走 /auth?count=1 拿 Cookie，再抓 check.js 解析 urlData
  const auth = await httpReq("https://xn--ykq321c.com/auth?count=1", "GET", "");
  const cookie = auth ? mergeCookie("", collectSetCookies(auth.headers)) : "";
  const r = await httpReq("https://xn--ykq321c.com/check.js", "GET", cookie);
  if (!r || !r.body) return [];
  const found = [];
  const re = /url\s*:\s*['"]https?:\/\/([^/'"]+)['"]/gi;
  let m;
  while ((m = re.exec(r.body)) !== null) {
    const d = toPunycode(m[1].toLowerCase());
    if (DOMAINS.indexOf(d) === -1 && found.indexOf(d) === -1 && !/google|baidu|cloudflare|xn--ykq321c/.test(d)) found.push(d);
  }
  return found.slice(0, 5);
}

async function runTask() {
  // 防封：触发后随机延迟 1~30 分钟再登录，每天只登录一次
  const today = todayStr();
  if ($prefs.valueForKey(LAST_KEY) === today) {
    console.log("观影登录：今日已登录，跳过");
    $done();
    return;
  }
  if ($prefs.valueForKey("guanying_delay") !== "false") {
    const delayMin = 1 + Math.floor(Math.random() * 30);
    console.log("观影登录：随机延迟 " + delayMin + " 分钟后登录");
    await sleep(delayMin * 60000);
  }
  if ($prefs.valueForKey(LAST_KEY) === today) {
    console.log("观影登录：延迟期间已登录，跳过");
    $done();
    return;
  }

  const username = $prefs.valueForKey(USER_KEY);
  const password = $prefs.valueForKey(PASS_KEY);
  // browser_verified 是 PoW 按域名/IP 下发的证明，抓包存下的旧值带到镜像站只会干扰，
  // 每站都剔掉让 PoW 重新下发；auth/session 类会话 Cookie 保留作保活兜底
  const baseCookie = ($prefs.valueForKey(COOKIE_KEY) || "")
    .split(";").map((x) => x.trim()).filter((x) => x && !/^browser_(verified|pow)=/i.test(x)).join("; ");
  let lastError = "";
  const allErrors = [];
  const captchaDomains = []; // {domain, cookie}，cookie 按域名隔离不串站

  const tryDomains = async (domains) => {
    let firstTry = true;
    for (const domain of domains) {
      // 换域名重试之间留间隔，避免多域名连打像扫描
      if (!firstTry) await sleep(3000 + Math.floor(Math.random() * 5000));
      firstTry = false;
      const base = "https://" + domain;
      // 每个域名从同一份初始 Cookie 起步，本站新发的 Cookie 不带到下一个镜像站
      let cookie = baseCookie;
      console.log("观影登录：尝试域名 " + domain);
      const pow = await passPow(base, cookie);
      cookie = pow.cookie;
      console.log("观影登录：" + domain + " " + (pow.detail || ""));
      if (!pow.ok) { lastError = domain + " PoW未通过(" + (pow.detail || "") + ")"; allErrors.push(lastError); continue; }

      if (username && password) {
        let login = await doLogin(base, cookie, username, password);
        cookie = login.cookie;
        // 419 = PoW 验证过期（代理出口 IP 变化也会触发）：按 overlay 流程重解后重试，最多 2 次
        for (let retry = 0; login.status === "pow419" && retry < 2; retry++) {
          console.log("观影登录：" + domain + " 验证过期(419)，重解 PoW 后重试登录");
          const solved = await solvePow(base, cookie, "");
          cookie = solved.cookie;
          if (!solved.ok) { login = { cookie: cookie, status: "fail", text: "419后重解PoW失败(" + (solved.detail || "") + ")" }; break; }
          await sleep(1000 + Math.floor(Math.random() * 2000));
          login = await doLogin(base, cookie, username, password);
          cookie = login.cookie;
        }
        if (login.status === "ok") {
          saveCookie(cookie);
          await sleep(2000 + Math.floor(Math.random() * 4000)); // 登录后停顿再进邀请页
          const inv = await httpReq(base + "/user/invite", "GET", cookie); inviteProgress = parseInviteProgress(inv && inv.body); // 访问邀请页登记活跃
          $prefs.setValueForKey(today, LAST_KEY);
          notify("观影登录", "✅ 登录成功", inviteProgress || "今日已登录");
          return true;
        }
        if (login.status === "loading") {
          // 回 Loading 外壳页不等于没登录：可能已发会话 Cookie，查邀请页确认
          if (await sessionAlive(base, cookie)) {
            saveCookie(cookie);
            $prefs.setValueForKey(today, LAST_KEY);
            notify("观影登录", "✅ 登录成功", inviteProgress || "今日已登录");
            return true;
          }
          lastError = domain + " " + login.text + "且会话未生效"; allErrors.push(lastError);
          continue;
        }
        if (login.status === "captcha") {
          // 验证码常是单域名触发：先记下，继续试其余域名，全部失败后再保活
          captchaDomains.push({ domain: domain, cookie: cookie });
          lastError = domain + " 触发验证码"; allErrors.push(lastError);
          continue;
        }
        if (/密码|账号.*错误|用户不存在|账号不存在/.test(login.text || "")) {
          notify("观影登录", "账号密码错误", (login.text || "") + "，请检查 BoxJS 里的账号密码");
          return true; // 凭据问题换域名也没用，直接停
        }
        lastError = domain + " 登录失败：" + (login.text || login.status); allErrors.push(lastError);
        continue;
      }

      // 未填账号密码：只靠已抓 Cookie 保活
      if (await sessionAlive(base, cookie)) {
        saveCookie(cookie);
        $prefs.setValueForKey(today, LAST_KEY);
        notify("观影登录", "✅ 会话保活", inviteProgress || "今日会话有效");
        return true;
      }
      lastError = domain + " 会话失效且未填账号密码"; allErrors.push(lastError);
    }
    return false;
  };

  if (await tryDomains(DOMAINS)) { $done(); return; }

  // 全部域名都触发验证码时，用已有会话保活兜底
  for (const item of captchaDomains) {
    if (await sessionAlive("https://" + item.domain, item.cookie)) {
      saveCookie(item.cookie);
      $prefs.setValueForKey(today, LAST_KEY);
      notify("观影登录", "✅ 会话保活", inviteProgress || "今日会话有效");
      $done();
      return;
    }
  }
  if (captchaDomains.length > 0) {
    notify("观影登录", "需要手动登录", "各域名均触发点选验证码且会话失效，请在 Safari 手动登录一次观影");
    $done();
    return;
  }

  // 域名可能全换了：去发布页抓新域名再试一轮
  const fresh = await fetchNewDomains();
  if (fresh.length > 0) {
    console.log("观影登录：发布页新域名 " + fresh.join(", "));
    if (await tryDomains(fresh)) { $done(); return; }
  }

  // 8 个域名逐个报原因，只报最后一个会掩盖前面几站的死法
  notify("观影登录", "失败", allErrors.length ? allErrors.join("；").slice(0, 500) : (lastError || "所有域名均不可用"));
  $done();
}

// ---------- 重写模式：抓 Cookie 备用 ----------
function runRewrite() {
  const cookie = $request.headers["Cookie"] || $request.headers["cookie"] || "";
  if (cookie && /browser_verified|auth|session|token/i.test(cookie)) {
    const old = $prefs.valueForKey(COOKIE_KEY);
    const merged = mergeCookie(old || "", cookie.split(";").map((s) => s.trim()).filter(Boolean));
    if (merged !== old) {
      $prefs.setValueForKey(merged, COOKIE_KEY);
      console.log("观影登录：Cookie 已更新");
      notify("观影登录", "Cookie 已抓取", "自动登录备用 Cookie 已保存");
    }
  }
  $done({});
}

if (typeof $request !== "undefined") {
  runRewrite();
} else {
  runTask();
}
