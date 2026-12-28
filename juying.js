/* 聚影 — 每日自动签到（个人 API Key 官方接口，随机延迟防封）
   清理整理：Muse — 2026-12-28
   原作者：Muse
   适配版本：jying.top 个人 Key 接口（2026-12-25 实测：签到成功 +5 积分、5 EXP）
   说明：
   - 官方个人 Key 接口，无需 AppID：POST /api/key/v1/checkin/do/，Header X-API-Key，请求体 {}
   - 接口无积分余额字段：通知余额按累计签到天数推算并在本地累加（未计积分消费与其他来源），
     若接口以后返回余额字段则优先用真实余额
   - Key 在 BoxJS「聚影签到」里填，只存本地，不要写进仓库
   - 每天只签一次，10:05 主跑、20:05 保底；随机延迟 1~30 分钟（BoxJS 开关）
   - 站点直连可达（2026-12-25 实测），不用海外分流；若本地网络打不开，再把 jying.top 并入 ProxyFilter.list

   任务行（手动添加到 task_local，远程 snippet 里的 task 不生效）：
   5 10,20 * * * https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/juying.js, tag=聚影签到, enabled=true, img-url=https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/icons/juying.png
*/
const BASE = "https://www.jying.top";
const PREF = {
  key: "juying_api_key",
  delay: "juying_delay",
  last: "juying_last_sign_date",
  ua: "juying_ua",
  balance: "juying_points_balance",
  balanceDays: "juying_points_balance_days"
};
const UA_POOL = [
  "Mozilla/5.0 (iPhone; CPU iPhone OS 27_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Mobile/15E148 Safari/604.1",
  "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1",
  "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1"
];

function log(msg) { console.log("[聚影签到] " + msg); }
function notify(subtitle, body) {
  if (typeof $notify !== "undefined") $notify("聚影签到", subtitle || "", body || "");
  log((subtitle || "") + " " + (body || ""));
}
function prefGet(key) { try { return $prefs.valueForKey(key) || ""; } catch (e) { return ""; } }
function prefSet(key, value) { try { $prefs.setValueForKey(value, key); } catch (e) { log("保存失败 " + key); } }
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function todayStr() { const d = new Date(); return d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate(); }
// 真人设备 UA 长期稳定：选定后持久化，不再每次随机
function stableUA() {
  let ua = prefGet(PREF.ua);
  if (!ua || UA_POOL.indexOf(ua) < 0) {
    ua = UA_POOL[Math.floor(Math.random() * UA_POOL.length)];
    prefSet(PREF.ua, ua);
  }
  return ua;
}

function req(method, path, key, body) {
  const opts = {
    url: BASE + path,
    method: method,
    headers: {
      "X-API-Key": key,
      "Content-Type": "application/json",
      "User-Agent": stableUA(),
      "Accept-Language": "zh-CN,zh;q=0.9"
    },
    timeout: 20000
  };
  if (body !== undefined) opts.body = body;
  return $task.fetch(opts).then((resp) => {
    let json = null;
    try { json = JSON.parse(resp.body || ""); } catch (e) {}
    return { status: resp.statusCode, json: json, body: resp.body || "" };
  }).catch((e) => {
    log("请求失败 " + path + " " + (e && e.error ? e.error : e));
    return null;
  });
}

// 接口无余额字段（2026-12-28 核开发者手册：签到只返回 points_awarded / my_total_days）。
// 先找可能的真实余额字段，找不到按累计天数推算并本地累加，避免奖励变动时整体重算。
function realBalance(j) {
  const names = ["points_balance", "balance_points", "my_points", "total_points",
    "current_points", "user_points", "points", "balance", "credits", "credit"];
  const objs = [j, j.data, j.user, j.account].filter((o) => o && typeof o === "object");
  for (const o of objs) {
    for (const n of names) {
      const v = Number(o[n]);
      if (o[n] !== undefined && o[n] !== null && o[n] !== "" && isFinite(v)) return v;
    }
  }
  return null;
}
function fmtNum(v) { return String(Math.round(v * 100) / 100); }
function balanceBody(j, awarded) {
  const days = Number(j.my_total_days);
  const hasDays = j.my_total_days !== undefined && isFinite(days);
  const perDay = Number(awarded) > 0 ? Number(awarded)
    : (Number(j.reward_points) > 0 ? Number(j.reward_points) : 5);
  let balance = realBalance(j);
  if (balance === null) {
    const stored = parseFloat(prefGet(PREF.balance));
    const storedDays = parseInt(prefGet(PREF.balanceDays), 10);
    if (isFinite(stored) && isFinite(storedDays) && hasDays && days >= storedDays) {
      balance = stored + (days - storedDays) * perDay;
    } else if (hasDays) {
      balance = days * perDay;
    } else if (isFinite(stored)) {
      balance = stored + (Number(awarded) > 0 ? Number(awarded) : 0);
    }
  }
  if (balance !== null && isFinite(balance)) {
    prefSet(PREF.balance, String(balance));
    if (hasDays) prefSet(PREF.balanceDays, String(days));
  }
  const parts = [];
  if (balance !== null && isFinite(balance)) parts.push("余额 " + fmtNum(balance) + " 积分");
  if (hasDays) parts.push("累计 " + days + " 天");
  return parts.join(" · ");
}

async function main() {
  if (prefGet(PREF.last) === todayStr()) {
    log("今日已签，跳过");
    $done();
    return;
  }
  const key = prefGet(PREF.key).trim();
  if (!key) {
    notify("❌ 签到失败", "还没填 API Key：BoxJS「聚影签到」里填个人 Key");
    $done();
    return;
  }
  // 防封：触发后随机延迟 1~30 分钟，避免每天同一秒请求
  if (prefGet(PREF.delay) !== "false") {
    const delayMs = (60 + Math.floor(Math.random() * 1740)) * 1000;
    log("随机延迟 " + Math.round(delayMs / 60000) + " 分钟后签到");
    await sleep(delayMs);
    if (prefGet(PREF.last) === todayStr()) {
      log("延迟期间已签，跳过");
      $done();
      return;
    }
  }
  let r = await req("POST", "/api/key/v1/checkin/do/", key, "{}");
  if (!r || r.status === 429 || r.status >= 500) {
    // 瞬时失败只重试一次，间隔随机，不轰炸
    await sleep(30000 + Math.floor(Math.random() * 60000));
    r = await req("POST", "/api/key/v1/checkin/do/", key, "{}");
  }
  if (!r) {
    notify("❌ 签到失败", "签到请求无响应");
    $done();
    return;
  }
  const j = r.json || {};
  if (r.status === 200 && j.status === "success") {
    prefSet(PREF.last, todayStr());
    const pts = j.points_awarded !== undefined ? j.points_awarded : (j.reward_points !== undefined ? j.reward_points : "");
    notify("✅ 签到成功" + (pts !== "" ? " +" + pts + " 积分" : ""), balanceBody(j, pts));
  } else if (j.checked_today || /已签到/.test(j.message || "")) {
    prefSet(PREF.last, todayStr());
    notify("✅ 今日已签到", balanceBody(j, ""));
  } else if (r.status === 401 || r.status === 403) {
    notify("❌ 签到失败", "API Key 无效或已重置，BoxJS 里更新 Key");
  } else {
    notify("❌ 签到失败", (j.message || ("HTTP " + r.status)).slice(0, 80));
  }
  $done();
}

main().catch((e) => {
  notify("❌ 签到失败", String(e && e.message ? e.message : e).slice(0, 80));
  $done();
});
