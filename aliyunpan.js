/*
阿里云盘 — 每日签到领奖励（清理修复版）
原作者：Sliverkiss（阿里云盘任务）
适配版本：2024-04-19 版接口（2026-12-11 真机日志验证）
清理整理：Muse — 2026-12-11

说明：
- 修复原版领取签到奖励时 result.description 空引用报错（接口返回结构变化后必崩），领取失败时记录原始响应便于排查
- 保留：刷新令牌、签到、领取签到奖励、领取备份奖励、周五会员日（非会员自动跳过）、补签卡领取、好运瓶
- 移除：时光设备间备份上传任务（要往相册传文件，收益为 0）
- 首次使用：开着 AliYunPan.snippet 打开一次阿里云盘 App 抓 refresh_token；旧版脚本存的 aliyun_data 会自动导入，不用重新抓
- 防封：触发后随机延迟 1~30 分钟、每天只跑一次、请求间隔随机 1~3 秒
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
const SIG_HEADERS = ["x-timestamp", "X-Canary", "x-sgext", "x-signature", "x-sign", "x-mini-wua", "x-umt", "x-signature-v2", "x-nonce", "x-device-id"];
function handleCapture() {
  // 活动请求：存 App 的签名头套件，领取接口认它（缺了回 403 请升级客户端）
  if (($request.url || "").indexOf("/activity/") !== -1) {
    const headers = $request.headers || {};
    const suite = {};
    SIG_HEADERS.forEach((k) => { if (headers[k]) suite[k] = headers[k]; });
    if (suite["x-signature"] || suite["x-mini-wua"]) {
      $prefs.setValueForKey(JSON.stringify(suite), "aliyunpan_sig_headers");
      console.log("[aliyunpan-capture] sig headers saved (" + Object.keys(suite).length + ")");
    }
    $done({});
    return;
  }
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
      notify("阿里云盘签到", "令牌已保存", "之后每天自动签到领奖励");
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

function sigHeaders() {
  try { return JSON.parse($prefs.valueForKey("aliyunpan_sig_headers") || "{}"); } catch (e) { return {}; }
}

async function claimReward(token, url, signInCount, label) {
  const h = Object.assign({}, sigHeaders(), authHeaders(token));
  const resp = await post(url, h, { signInDay: String(signInCount) });
  const d = resp.data || {};
  const result = d.result;
  const msg = d.message || d.display_message || "";
  // 已领取类响应按成功处理（上午领过、晚上重领时不误报失败）
  if (/已领取|重复|already/i.test(msg)) return { ok: true, text: "已领取" };
  if (resp.statusCode === 200 && result && (result.description || result.name)) {
    return { ok: true, text: result.description || result.name };
  }
  if (resp.statusCode === 200 && result && !msg) return { ok: true, text: "已领取" };
  console.log("[aliyunpan] " + label + " claim resp HTTP " + resp.statusCode + " " + resp.raw.slice(0, 300));
  return { ok: false, text: msg || ("HTTP " + resp.statusCode) };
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
  console.log("[aliyunpan] rewards: " + JSON.stringify(rewards).slice(0, 500));
  lines.push("签到：第 " + signInCount + " 天" + (r.isSignIn ? "（今日新签）" : "（今日已签）"));
  if (rewards[0]) lines.push("签到奖励：" + rewards[0].name);
  if (rewards[1]) lines.push("备份奖励：" + rewards[1].name);

  // 领取签到奖励
  await sleep(randInt(1000, 3000));
  const signClaim = await claimReward(token, "https://member.aliyundrive.com/v1/activity/sign_in_reward?_rx-s=mobile", signInCount, "sign");
  lines.push("领取签到奖励：" + (signClaim.ok ? "成功 " + signClaim.text : "失败 " + signClaim.text));

  // 领取备份奖励（没有备份奖励、或备份任务未完成时跳过，不连带 guard 永不写入）
  let backClaim = { ok: true, text: "无备份奖励，跳过" };
  const backReward = rewards[1];
  if (backReward) {
    const st = String(backReward.status || backReward.rewardStatus || backReward.state || "");
    if (st && !/finish|complete|done|available|can|2|3/i.test(st)) {
      backClaim = { ok: true, text: "备份任务未完成，跳过" };
      lines.push("领取备份奖励：" + backClaim.text);
    } else {
      await sleep(randInt(1000, 3000));
      backClaim = await claimReward(token, "https://member.aliyundrive.com/v2/activity/sign_in_task_reward?_rx-s=mobile", signInCount, "backup");
      lines.push("领取备份奖励：" + (backClaim.ok ? "成功 " + backClaim.text : "失败 " + backClaim.text));
    }
  }

  // 周五会员日
  if (new Date().getDay() === 5) {
    await sleep(randInt(1000, 3000));
    const vipResp = await post("https://member.aliyundrive.com/v2/activity/vip_day_reward?_rx-s=mobile", authHeaders(token), {});
    const vd = vipResp.data || {};
    if (vipResp.statusCode === 200 && vipResp.data && !vd.message) lines.push("周五会员日：领取成功");
    else if (vd.message && !/并非会员|不是会员/.test(vd.message)) lines.push("周五会员日：" + vd.message);
  }

  // 补签卡（只领已完成的）
  await sleep(randInt(1000, 3000));
  const cardResp = await post("https://member.aliyundrive.com/v2/activity/complement_task_detail?_rx-s=mobile", authHeaders(token), {});
  const card = (cardResp.data && cardResp.data.result) || {};
  const finished = (card.tasks || []).find((t) => t.status === "finished");
  if (finished) {
    await sleep(randInt(1000, 3000));
    const claimResp = await post("https://member.aliyundrive.com/v2/activity/complement_task_reward?_rx-s=mobile", authHeaders(token), {
      period: card.period,
      taskId: finished.taskId
    });
    const cd = claimResp.data || {};
    if (claimResp.statusCode === 200 && claimResp.data && !cd.message) lines.push("补签卡：成功领取 1 张");
    else lines.push("补签卡：" + (cd.message || ("HTTP " + claimResp.statusCode)));
  }

  // 好运瓶（签到页版：按名称/类型选瓶子奖励的 goodsId，不盲取第一个）
  const bottleReward = rewards.find((x) => x && (x.goodsId || x.goods_id) && /瓶|bottle/i.test(String(x.name || "") + " " + String(x.type || x.rewardType || "")));
  if (bottleReward) {
    await sleep(randInt(1000, 3000));
    const now = new Date();
    const month = "" + now.getFullYear() + String(now.getMonth() + 1).padStart(2, "0");
    const lbResp = await post("https://member.aliyundrive.com/v2/activity/sign_in_luckyBottle?_rx-s=mobile", authHeaders(token), {
      month: month,
      signInDay: signInCount,
      goodsId: bottleReward.goodsId || bottleReward.goods_id
    });
    const lbd = lbResp.data || {};
    console.log("[aliyunpan] luckyBottle resp HTTP " + lbResp.statusCode + " " + lbResp.raw.slice(0, 200));
    if (lbResp.statusCode === 200 && lbResp.data && !lbd.message) lines.push("好运瓶：领取成功");
  } else if (rewards.some((x) => x && (x.goodsId || x.goods_id))) {
    console.log("[aliyunpan] rewards have goodsId but none looks like bottle, skip luckyBottle");
  }

  // 好运瓶（瓶子页版）
  let bottles = 0;
  for (let i = 0; i < 5; i++) {
    await sleep(randInt(1000, 3000));
    const bResp = await post("https://api.aliyundrive.com/adrive/v1/bottle/fish", authHeaders(token), {});
    const bd = bResp.data || {};
    if (bd.bottleName) { bottles++; continue; }
    break;
  }
  if (bottles > 0) lines.push("好运瓶：领取 " + bottles + " 个");

  if (signClaim.ok && backClaim.ok) {
    $prefs.setValueForKey(today, LAST_KEY);
  } else {
    lines.push("领取未完成，今晚 20:05 自动重试");
  }
  notify("阿里云盘签到" + (nick ? " · " + nick : ""), "第 " + signInCount + " 天", lines.join("\n"));
  $done();
}

if (typeof $request !== "undefined") {
  handleCapture();
} else {
  runTask();
}
