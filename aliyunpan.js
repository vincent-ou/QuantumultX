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
const UA_POOL = [
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1",
  "Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1",
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1"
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

const APP_UA = "AliApp(AYSD/6.22.1) com.alicloud.smartdrive/6.22.1 Version/27.0.1 Channel/201200 Language/zh-Hans-CN /iOS Mobile/iPhone19,7";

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

// ---------- 抓包：存 refresh_token ----------
function handleCapture() {
  try {
    const body = JSON.parse($request.body || "{}");
    if (body && body.refresh_token) {
      $prefs.setValueForKey(body.refresh_token, RT_KEY);
      console.log("[aliyunpan-capture] refresh_token saved");
      notify("阿里云盘签到", "令牌已保存", "之后每天自动签到领奖励");
    }
  } catch (e) { /* 非 JSON 忽略 */ }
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
  const resp = await post("https://auth.aliyundrive.com/v2/account/token", {}, {
    grant_type: "refresh_token",
    refresh_token: rt
  });
  const d = resp.data;
  if (!d || !d.access_token) {
    console.log("[aliyunpan] token refresh failed HTTP " + resp.statusCode + " " + resp.raw.slice(0, 200));
    return null;
  }
  if (d.refresh_token) $prefs.setValueForKey(d.refresh_token, RT_KEY);
  if (d.nick_name) $prefs.setValueForKey(d.nick_name, NICK_KEY);
  if (d.device_id) $prefs.setValueForKey(d.device_id, DEVICE_KEY);
  return d.access_token;
}

function authHeaders(token) {
  const h = { authorization: "Bearer " + token };
  const dev = $prefs.valueForKey(DEVICE_KEY);
  if (dev) h["x-device-id"] = dev;
  return h;
}

async function claimReward(token, url, signInCount, label) {
  const resp = await post(url, authHeaders(token), { signInDay: String(signInCount) });
  const d = resp.data || {};
  const result = d.result;
  if (result && (result.description || result.name)) {
    return { ok: true, text: result.description || result.name };
  }
  if (!d.message && result) return { ok: true, text: "已领取" };
  console.log("[aliyunpan] " + label + " claim resp HTTP " + resp.statusCode + " " + resp.raw.slice(0, 300));
  return { ok: false, text: d.message || d.display_message || ("HTTP " + resp.statusCode) };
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

  const delayMin = randInt(1, 30);
  console.log("阿里云盘签到：随机延迟 " + delayMin + " 分钟后执行");
  await sleep(delayMin * 60000);

  const token = await refreshAccessToken();
  if (!token) {
    notify("阿里云盘签到", "令牌失效", "打开阿里云盘 App 重新抓一次令牌");
    $done();
    return;
  }
  const nick = $prefs.valueForKey(NICK_KEY) || "";
  const lines = [];

  // 签到
  await sleep(randInt(1000, 3000));
  const signResp = await post("https://member.aliyundrive.com/v2/activity/sign_in_list", authHeaders(token), {});
  const signData = signResp.data || {};
  if (signData.message || !signData.result) {
    console.log("[aliyunpan] sign_in_list resp HTTP " + signResp.statusCode + " " + signResp.raw.slice(0, 300));
    notify("阿里云盘签到", "签到失败", signData.message || ("HTTP " + signResp.statusCode));
    $done();
    return;
  }
  const r = signData.result;
  const signInCount = r.signInCount;
  const info = (r.signInInfos || []).find((e) => Number(e.day) === Number(signInCount)) || {};
  const rewards = info.rewards || [];
  lines.push("签到：第 " + signInCount + " 天" + (r.isSignIn ? "（今日新签）" : "（今日已签）"));
  if (rewards[0]) lines.push("签到奖励：" + rewards[0].name);
  if (rewards[1]) lines.push("备份奖励：" + rewards[1].name);

  // 领取签到奖励
  await sleep(randInt(1000, 3000));
  const signClaim = await claimReward(token, "https://member.aliyundrive.com/v1/activity/sign_in_reward?_rx-s=mobile", signInCount, "sign");
  lines.push("领取签到奖励：" + (signClaim.ok ? "成功 " + signClaim.text : "失败 " + signClaim.text));

  // 领取备份奖励
  await sleep(randInt(1000, 3000));
  const backClaim = await claimReward(token, "https://member.aliyundrive.com/v2/activity/sign_in_task_reward?_rx-s=mobile", signInCount, "backup");
  lines.push("领取备份奖励：" + (backClaim.ok ? "成功 " + backClaim.text : "失败 " + backClaim.text));

  // 周五会员日
  if (new Date().getDay() === 5) {
    await sleep(randInt(1000, 3000));
    const vipResp = await post("https://member.aliyundrive.com/v2/activity/vip_day_reward", authHeaders(token), {});
    const vd = vipResp.data || {};
    if (!vd.message) lines.push("周五会员日：领取成功");
    else if (!/并非会员|不是会员/.test(vd.message)) lines.push("周五会员日：" + vd.message);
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
    lines.push("补签卡：" + (cd.message || "成功领取 1 张"));
  }

  // 好运瓶（签到页版：按奖励里的 goodsId 领取）
  const goodsIds = rewards.map((x) => x && (x.goodsId || x.goods_id)).filter(Boolean);
  if (goodsIds.length > 0) {
    await sleep(randInt(1000, 3000));
    const now = new Date();
    const month = "" + now.getFullYear() + String(now.getMonth() + 1).padStart(2, "0");
    const lbResp = await post("https://member.aliyundrive.com/v2/activity/sign_in_luckyBottle?_rx-s=mobile", authHeaders(token), {
      month: month,
      signInDay: signInCount,
      goodsId: goodsIds[0]
    });
    const lbd = lbResp.data || {};
    console.log("[aliyunpan] luckyBottle resp HTTP " + lbResp.statusCode + " " + lbResp.raw.slice(0, 200));
    if (!lbd.message) lines.push("好运瓶：领取成功");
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
