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
const BASE = "https://www.mmios.net";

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
      headers: { "Cookie": cookie, "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15" }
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
        "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15",
        "Referer": BASE + "/tuiguang"
      },
      body: body
    }).then((r) => resolve(r), () => resolve(null));
  });
}

async function signIn() {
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
  }
  if (!nonce) {
    notify("喵喵iOS签到", "失败", "页面里没找到 nonce，可能 Cookie 过期，打开喵喵iOS 重新登录后再试");
    $done();
    return;
  }
  const r = await httpPost(BASE + "/wp-admin/admin-ajax.php", cookie, "action=user_qiandao&nonce=" + nonce);
  if (!r) {
    notify("喵喵iOS签到", "失败", "签到请求无响应");
    $done();
    return;
  }
  const res = parseSignResult(r.body);
  notify("喵喵iOS签到", res.ok ? "成功" : "失败", res.text);
  $done();
}

if (typeof $request !== "undefined" && $request.headers) {
  const cookie = $request.headers["Cookie"] || $request.headers["cookie"];
  if (cookie && /wordpress_logged_in|wp-settings/.test(cookie)) {
    $prefs.setValueForKey(cookie, COOKIE_KEY);
  }
  $done({});
} else {
  signIn();
}
