/* 阿里云盘 — 每日签到（只签到不领取）
原作者：Sliverkiss（阿里云盘任务）
适配版本：2026-12-11
清理整理：Muse — 2026-12-11

说明：
- 只签到不领取：签到奖励均为临时容量，用户不需要（2026-12-11 定）
- 保留：刷新令牌、签到、签到天数与奖励名称记录
- 首次使用：开着 AliYunPan.snippet 打开一次阿里云盘 App 抓 refresh_token；旧版脚本存的 aliyun_data 会自动导入，不用重新抓
- 防封：触发后随机延迟 1~30 分钟（BoxJS 可关）、每天只跑一次、请求间隔随机 1~3 秒
- 分流：阿里云盘是国内站，走直连即可，不用加海外分流

[rewrite_local]
^https://(auth|aliyundrive)\.alipan\.com/v2/account/token url script-request-body https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/aliyunpan.js
^https://auth\.aliyundrive\.com/v2/account/token url script-request-body https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/aliyunpan.js

[mitm]
hostname = auth.alipan.com, auth.aliyundrive.com, aliyundrive.alipan.com

[task_local]
5 10,20 * * * https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/aliyunpan.js, tag=阿里云盘签到, enabled=true
*/

const RT_KEY = "aliyunpan_refresh_token";
const NICK_KEY = "aliyunpan_nick_name";
const DEVICE_KEY = "aliyunpan_device_id";
const LAST_KEY = "aliyunpan_last_sign_date";
const LEGACY_KEY = "aliyun_data";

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

const FALLBACK_UA = "AliApp(AYSD/6.22.1) com.alicloud.smartdrive/6.22.1 Version/27.0.1 Channel/201200 Language/zh-Hans-CN /iOS Mobile/iPhone19,7";
// 优先用抓包存下的真机 UA（App 升级后重新打开一次即更新），没有才用兜底
const APP_UA = $prefs.valueForKey("aliyunpan_ua") || FALLBACK_UA;

function post(url, headers, body) {
  return new Promise((resolve) => {
    const h = Object.assign({
      "Content-Type": "application/json",
      "User-Agent": APP_UA,
      "Accept-Language": "zh-Hans-CN",
      "Referer": "https://member.aliyundrive.com/"
    }, headers || {});
    $task.fetch({ url: url, method: "POST", headers: h, body: JSON.stringify(body || {}) }).then(
      (r) => {
        let data = null;
        try { data = JSON.parse(r.body || ""); } catch (e) { /* ignore */ }
        resolve({ statusCode: r.statusCode, data: data, raw: r.body || "" });
      },
      () => resolve({ statusCode: 0, data: null, raw: "" })
    );
  });
}

// 瞬时失败（网络/429/5xx）重试一次
async function postRetry(url, headers, body) {
  let resp = await post(url, headers, body);
  if (resp.statusCode === 0 || resp.statusCode === 429 || resp.statusCode >= 500) {
    await sleep(randInt(5000, 15000));
    resp = await post(url, headers, body);
  }
  return resp;
}

// ---------- 抓包：存 refresh_token ----------
function handleCapture() {
  // 顺带保存真机 UA，签到请求用它回放
  const ua = ($request.headers && ($request.headers["User-Agent"] || $request.headers["user-agent"])) || "";
  if (ua && ua.indexOf("AliApp") >= 0 && $prefs.valueForKey("aliyunpan_ua") !== ua) {
    $prefs.setValueForKey(ua, "aliyunpan_ua");
    console.log("[aliyunpan-capture] UA saved");
  }
  let token = "";
  try {
    const body = JSON.parse($request.body || "{}");
    if (body && body.refresh_token) token = body.refresh_token;
  } catch (e) { /* 非 JSON 再试 form 编码 */ }
  if (!token) {
    const m = String($request.body || "").match(/(?:^|&)refresh_token=([^&]+)/);
    if (m) token = decodeURIComponent(m[1]);
  }
  if (token) {
    const old = $prefs.valueForKey(RT_KEY);
    if (old !== token) {
      $prefs.setValueForKey(token, RT_KEY);
      console.log("[aliyunpan-capture] refresh_token saved");
      notify("阿里云盘签到", "令牌已保存", "之后每天自动签到");
    }
  }
  $done({});
}

// ---------- 任务 ----------
function importLegacy() {
  if ($prefs.valueForKey(RT_KEY)) return;
  try {
    const raw = $prefs.valueForKey(LEGACY_KEY);
    if (!raw) return;
    const list = JSON.parse(raw);
    if (Array.isArray(list) && list[0] && list[0].refresh_token) {
      $prefs.setValueForKey(list[0].refresh_token, RT_KEY);
      if (list[0].name) $prefs.setValueForKey(list[0].name, NICK_KEY);
      if (list[0].device_id) $prefs.setValueForKey(list[0].device_id, DEVICE_KEY);
      console.log("[aliyunpan] imported legacy aliyun_data");
    }
  } catch (e) { /* ignore */ }
}

async function refreshAccessToken() {
  const rt = $prefs.valueForKey(RT_KEY);
  const resp = await postRetry("https://auth.aliyundrive.com/v2/account/token", {}, {
    grant_type: "refresh_token",
    refresh_token: rt
  });
  const d = resp.data;
  if (!d || !d.access_token) {
    console.log("[aliyunpan] token refresh failed HTTP " + resp.statusCode + " " + resp.raw.slice(0, 200));
    return { token: null, network: resp.statusCode === 0 || resp.statusCode >= 500 };
  }
  if (d.refresh_token) $prefs.setValueForKey(d.refresh_token, RT_KEY);
  if (d.nick_name) $prefs.setValueForKey(d.nick_name, NICK_KEY);
  if (d.device_id) $prefs.setValueForKey(d.device_id, DEVICE_KEY);
  return { token: d.access_token, network: false };
}

function authHeaders(token) {
  const h = { authorization: "Bearer " + token };
  const dev = $prefs.valueForKey(DEVICE_KEY);
  if (dev) h["x-device-id"] = dev;
  return h;
}

async function runTask() {
  const today = todayStr();
  if ($prefs.valueForKey(LAST_KEY) === today) {
    console.log("阿里云盘签到：今日已跑，跳过");
    $done();
    return;
  }
  importLegacy();
  if (!$prefs.valueForKey(RT_KEY)) {
    notify("阿里云盘签到", "还没抓到令牌", "开着 AliYunPan 规则打开一次阿里云盘 App");
    $done();
    return;
  }

  if ($prefs.valueForKey("aliyunpan_delay") !== "false") {
    const delayMin = randInt(1, 30);
    console.log("阿里云盘签到：随机延迟 " + delayMin + " 分钟后执行");
    await sleep(delayMin * 60000);
  }
  if ($prefs.valueForKey(LAST_KEY) === today) {
    console.log("阿里云盘签到：延迟期间已跑，跳过");
    $done();
    return;
  }

  const refreshed = await refreshAccessToken();
  const token = refreshed.token;
  if (!token) {
    notify("阿里云盘签到", refreshed.network ? "网络异常" : "令牌失效",
      refreshed.network ? "令牌刷新没发出去，20:05 将自动重试" : "打开阿里云盘 App 重新抓一次令牌");
    $done();
    return;
  }
  const nick = $prefs.valueForKey(NICK_KEY) || "";
  const lines = [];

  // 签到
  await sleep(randInt(1000, 3000));
  const signResp = await postRetry("https://member.aliyundrive.com/v2/activity/sign_in_list", authHeaders(token), {});
  const signData = signResp.data || {};
  if (signData.message || !signData.result) {
    console.log("[aliyunpan] sign_in_list resp HTTP " + signResp.statusCode + " " + signResp.raw.slice(0, 300));
    notify("阿里云盘签到", "签到失败", signResp.statusCode === 0 ? "网络异常，20:05 将自动重试" : (signData.message || ("HTTP " + signResp.statusCode)));
    $done();
    return;
  }
  const r = signData.result;
  const signInCount = Number(r.signInCount);
  if (!isFinite(signInCount) || signInCount <= 0) {
    console.log("[aliyunpan] signInCount abnormal: " + JSON.stringify(r).slice(0, 300));
    notify("阿里云盘签到", "签到失败", "签到天数异常，20:05 将自动重试");
    $done();
    return;
  }
  const infos = r.signInInfos || [];
  const info = infos.find((e) => Number(e.day) === signInCount) || infos[signInCount - 1] || {};
  const rewards = info.rewards || [];
  lines.push("签到：第 " + signInCount + " 天" + (r.isSignIn ? "（今日新签）" : "（今日已签）"));
  if (rewards[0]) lines.push("今日奖励：" + rewards[0].name + "（临时容量，未领取）");

  // 只签到不领取（奖励为临时容量，用户不需要）
  $prefs.setValueForKey(today, LAST_KEY);
  notify("阿里云盘签到" + (nick ? " · " + nick : ""), "第 " + signInCount + " 天", lines.join("\n"));
  $done();
}

if (typeof $request !== "undefined") {
  handleCapture();
} else {
  runTask();
}
