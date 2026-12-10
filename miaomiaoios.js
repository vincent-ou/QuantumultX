/* 喵喵iOS — 每日签到自动脚本（抓 Cookie + 定时签到）
   清理整理：Muse
   原作者：Muse
   适配版本：mmios.net（2026-12-11 抓包确认 action=user_qiandao）
   [rewrite_local]
   ^https://www\.mmios\.net/ url script-request-header https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/miaomiaoios.js
   [task_local]
   5 0 * * * https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/miaomiaoios.js, tag=喵喵iOS签到, enabled=true
   [mitm]
   hostname = www.mmios.net
*/
const COOKIE_KEY = "mmios_cookie";
const LAST_KEY = "mmios_last_sign_date";
const BASE = "https://www.mmios.net";
const UA_POOL = [
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1",
  "Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1",
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"
];
const UA = UA_POOL[Math.floor(Math.random() * UA_POOL.length)];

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
  let j = null;
  try { j = JSON.parse(body); } catch (e) {}
  if (!j) return { ok: false, text: "响应无法解析：" + String(body).slice(0, 120) };
  const msg = j.msg || "";
  if (String(j.status) === "1") {
    return { ok: true, text: msg + "，+" + (j.coin || "?") + " 积分，总计 " + (j.total ?? "?") };
  }
  if (/已签到|已经签到|重复/.test(msg)) return { ok: true, text: "今日已签到（" + msg + "）" };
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

async function signIn() {
  if ($prefs.valueForKey(LAST_KEY) === todayStr()) {
    console.log("喵喵iOS签到：今日已签，跳过");
    $done();
    return;
  }
  // 防封：触发后随机延迟 1~30 分钟，避免每天同一秒请求
  const delayMs = (60 + Math.floor(Math.random() * 1740)) * 1000;
  console.log("喵喵iOS签到：随机延迟 " + Math.round(delayMs / 60000) + " 分钟后签到");
  await sleep(delayMs);
  const cookie = $prefs.valueForKey(COOKIE_KEY);
  if (!cookie) {
    notify("喵喵iOS签到", "失败", "还没抓到 Cookie，先打开一次喵喵iOS 页面再等明天自动签到");
    $done();
    return;
  }
  const pages = [BASE + "/tuiguang", BASE + "/user", BASE + "/"];
  let nonce = null;
  for (const p of pages) {
    const r = await httpGet(p, cookie);
    if (r && r.body) {
      nonce = extractNonce(r.body);
      if (nonce) break;
    }
    await sleep(2000 + Math.floor(Math.random() * 4000));
  }
  if (!nonce) {
    notify("喵喵iOS签到", "失败", "页面里没找到 nonce，可能 Cookie 过期，打开喵喵iOS 重新登录后再试");
    $done();
    return;
  }
  await sleep(1500 + Math.floor(Math.random() * 3500));
  let r = await httpPost(BASE + "/wp-admin/admin-ajax.php", cookie, "action=user_qiandao&nonce=" + nonce);
  if (!r) {
    // 防封：失败只重试一次，间隔随机，不轰炸
    await sleep(30000 + Math.floor(Math.random() * 60000));
    r = await httpPost(BASE + "/wp-admin/admin-ajax.php", cookie, "action=user_qiandao&nonce=" + nonce);
  }
  if (!r) {
    notify("喵喵iOS签到", "失败", "签到请求无响应");
    $done();
    return;
  }
  const res = parseSignResult(r.body);
  if (res.ok) $prefs.setValueForKey(todayStr(), LAST_KEY);
  notify("喵喵iOS签到", res.ok ? "成功" : "失败", res.text);
  $done();
}

if (typeof $request !== "undefined" && $request.headers) {
  const cookie = $request.headers["Cookie"] || $request.headers["cookie"];
  if (cookie && /wordpress_logged_in|wp-settings/.test(cookie)) {
    const old = $prefs.valueForKey(COOKIE_KEY);
    if (old !== cookie) {
      $prefs.setValueForKey(cookie, COOKIE_KEY);
      notify("喵喵iOS签到", "Cookie 已抓到", old ? "Cookie 已更新，自动签到继续有效" : "自动签到已就绪，10:05 首次运行");
    }
  }
  $done({});
} else {
  signIn();
}
