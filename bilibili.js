/* B站每日任务 — 登录/观看/分享/投币/银瓜子自动完成（网页 Cookie 路线，随机延迟防封）
   清理整理：Muse — 以 ClydeTime 底本改造：去充电、分享投币走网页接口、补 -412/-352 退避、单账号
   原作者：ClydeTime
   适配版本：未注明
   [rewrite_local]
   ^https://app\.bilibili\.com/x/(resource/fingerprint|v2/account/myinfo) url script-request-header https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/bilibili.js
   [task_local]
   5 10,20 * * * https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/bilibili.js, tag=B站每日任务, enabled=true, img-url=https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/icons/bilibili.png
   [mitm]
   hostname = app.bilibili.com
*/
const PREF = {
  cookie: "bilibili_cookie",
  ua: "bilibili_ua",
  last: "bilibili_last_task_date",
  delay: "bilibili_delay",
  coinOn: "bilibili_coin_on",
  coinNum: "bilibili_coin_num",
  silverOn: "bilibili_silver_on"
};
const DEFAULT_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";

function log(msg) { console.log("[B站每日任务] " + msg); }
function notify(subtitle, body) {
  if (typeof $notify !== "undefined") $notify("B站每日任务", subtitle || "", body || "");
  log((subtitle || "") + " " + (body || ""));
}
function prefGet(key) { try { return $prefs.valueForKey(key) || ""; } catch (e) { return ""; } }
function prefSet(key, value) { try { $prefs.setValueForKey(value, key); } catch (e) { log("保存失败 " + key); } }
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function randInt(a, b) { return a + Math.floor(Math.random() * (b - a + 1)); }
function todayStr() { const d = new Date(); return d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate(); }
function humanGap() { return sleep(randInt(2000, 6000)); }
function cookieField(cookie, name) {
  const m = String(cookie || "").match(new RegExp("(?:^|;\\s*)" + name + "=([^;]*)"));
  return m ? m[1] : "";
}
function isRisk(code) { return code === -412 || code === -352; }

// ---------- 抓包：存 Cookie + UA（只存本地，日志不带值） ----------
function capture() {
  const headers = $request.headers || {};
  let cookie = "", ua = "";
  for (const k in headers) {
    const lk = k.toLowerCase();
    if (lk === "cookie") cookie = headers[k];
    if (lk === "user-agent") ua = headers[k];
  }
  if (cookie && /SESSDATA=/.test(cookie) && /bili_jct=/.test(cookie)) {
    const old = prefGet(PREF.cookie);
    if (old !== cookie) {
      prefSet(PREF.cookie, cookie);
      if (ua) prefSet(PREF.ua, ua);
      notify("Cookie 已抓到", old ? "Cookie 已更新，每日任务继续有效" : "每日任务已就绪，10:05 首次运行");
    }
  }
  $done({});
}

// ---------- HTTP ----------
let COOKIE = "", UA = DEFAULT_UA, CSRF = "";
function req(method, url, body) {
  const headers = {
    "Cookie": COOKIE,
    "User-Agent": UA,
    "Referer": "https://www.bilibili.com/",
    "Origin": "https://www.bilibili.com",
    "Accept-Language": "zh-CN,zh;q=0.9"
  };
  if (method === "POST") headers["Content-Type"] = "application/x-www-form-urlencoded";
  const opts = { url: url, method: method, headers: headers };
  if (body) opts.body = body;
  return $task.fetch(opts).then((resp) => {
    let j = null;
    try { j = JSON.parse(resp.body); } catch (e) {}
    return { status: resp.statusCode, json: j, body: resp.body || "" };
  }, () => null);
}
function form(obj) {
  return Object.keys(obj).map((k) => k + "=" + encodeURIComponent(obj[k])).join("&");
}


// ---------- buvid 指纹（分享等写接口缺它返回 -403） ----------
async function ensureBuvid(force) {
  if (!force && cookieField(COOKIE, "buvid3") && cookieField(COOKIE, "buvid4")) return true;
  const r = await req("GET", "https://api.bilibili.com/x/frontend/finger/spi");
  if (!r || !r.json || r.json.code !== 0 || !r.json.data) return false;
  const b3 = r.json.data.b_3 || "", b4 = r.json.data.b_4 || "";
  if (!b3) return false;
  COOKIE = COOKIE.replace(/;\s*buvid3=[^;]*/g, "").replace(/;\s*buvid4=[^;]*/g, "");
  COOKIE += "; buvid3=" + b3 + (b4 ? "; buvid4=" + b4 : "");
  prefSet(PREF.cookie, COOKIE);
  log("buvid 指纹已补齐");
  return true;
}

// ---------- 任务 ----------
async function getReward() {
  const r = await req("GET", "https://api.bilibili.com/x/member/web/exp/reward");
  if (!r || !r.json) return null;
  return r.json;
}
async function getNav() {
  const r = await req("GET", "https://api.bilibili.com/x/web-interface/nav");
  if (!r || !r.json || r.json.code !== 0) return null;
  return r.json.data;
}
async function getVideos() {
  const r = await req("GET", "https://api.bilibili.com/x/web-interface/popular?ps=20&pn=1");
  if (r && r.json && r.json.code === 0 && r.json.data && r.json.data.list) {
    return r.json.data.list.filter((v) => v.aid && v.cid).map((v) => ({ aid: v.aid, bvid: v.bvid, cid: v.cid }));
  }
  if (r && r.json && isRisk(r.json.code)) return "risk";
  return [];
}

async function main() {
  COOKIE = prefGet(PREF.cookie);
  UA = prefGet(PREF.ua) || DEFAULT_UA;
  CSRF = cookieField(COOKIE, "bili_jct");
  if (!COOKIE || !CSRF) {
    notify("失败", "还没抓到 Cookie，打开 B站 App 一次再试");
    $done();
    return;
  }
  if (prefGet(PREF.last) === todayStr()) {
    log("今日已完成，跳过");
    $done();
    return;
  }
  if (prefGet(PREF.delay) !== "false") {
    const wait = randInt(60, 1800);
    log("随机延迟 " + wait + " 秒");
    await sleep(wait * 1000);
  }

  const lines = [];
  let risk = false;

  // 查状态
  let reward = await getReward();
  if (!reward) { notify("失败", "查任务状态无响应"); $done(); return; }
  if (isRisk(reward.code)) { notify("失败", "触发风控（" + reward.code + "），今天先停，明天再试"); $done(); return; }
  if (reward.code === -101) { notify("失败", "Cookie 已失效，打开 B站 App 重新抓一次"); $done(); return; }
  let st = reward.data || {};
  log("状态 login=" + !!st.login + " watch=" + !!st.watch + " share=" + !!st.share + " coins=" + (st.coins || 0));

  await ensureBuvid(false);
  const coinOn = prefGet(PREF.coinOn) === "true";
  const coinTarget = Math.max(0, Math.min(5, parseInt(prefGet(PREF.coinNum) || "1", 10) || 0));
  const silverOn = prefGet(PREF.silverOn) === "true";
  const coinDone = (st.coins || 0) >= coinTarget * 10;

  if (st.watch && st.share && (!coinOn || coinDone) && !silverOn) {
    prefSet(PREF.last, todayStr());
    const nav = await getNav();
    notify("✅ 今日已完成", summary(st, nav));
    $done();
    return;
  }

  // 取视频（观看/分享/投币共用）
  let videos = [];
  if (!st.watch || !st.share || (coinOn && !coinDone)) {
    await humanGap();
    videos = await getVideos();
    if (videos === "risk") { notify("失败", "触发风控（-412/-352），今天先停"); $done(); return; }
    if (!videos.length) { notify("失败", "没取到视频列表"); $done(); return; }
  }
  const v = videos[0];

  // 观看
  if (!st.watch) {
    await humanGap();
    const r = await req("POST", "https://api.bilibili.com/x/click-interface/web/heartbeat", form({
      aid: v.aid, cid: v.cid, bvid: v.bvid, mid: cookieField(COOKIE, "DedeUserID"),
      csrf: CSRF, played_time: randInt(5, 30), real_played_time: randInt(5, 30),
      realtime: randInt(5, 30), start_ts: Math.floor(Date.now() / 1000),
      type: 3, dt: 2, play_type: 0, from_spmid: 0, spmid: 0, auto_continued_play: 0
    }));
    if (r && r.json && isRisk(r.json.code)) risk = true;
    else if (r && r.json && r.json.code === 0) lines.push("观看 ✓");
    else lines.push("观看失败" + (r && r.json ? "（" + r.json.code + "）" : ""));
  }

  // 分享（网页路线）
  if (!risk && !st.share) {
    await humanGap();
    let r = await req("POST", "https://api.bilibili.com/x/web-interface/share/add", form({ aid: v.aid, csrf: CSRF }));
    if (r && r.json && r.json.code === -403) {
      // 缺/旧 buvid 指纹：换新指纹重试一次
      log("分享 -403，换 buvid 指纹重试");
      if (await ensureBuvid(true)) {
        await humanGap();
        r = await req("POST", "https://api.bilibili.com/x/web-interface/share/add", form({ aid: v.aid, csrf: CSRF }));
      }
    }
    if (r && r.json && isRisk(r.json.code)) risk = true;
    else if (r && r.json && r.json.code === 0) lines.push("分享 ✓");
    else lines.push("分享失败" + (r && r.json ? "（" + r.json.code + "）" : ""));
  }

  // 投币（开关开时；单视频上限原创2/转载1，逐个视频投1枚）
  if (!risk && coinOn && !coinDone && coinTarget > 0) {
    const nav0 = await getNav();
    let balance = nav0 ? Math.floor(nav0.money || 0) : 0;
    let need = coinTarget - Math.floor((st.coins || 0) / 10);
    let cast = 0;
    for (let i = 0; i < videos.length && need > 0 && balance > 0; i++) {
      await humanGap();
      const r = await req("POST", "https://api.bilibili.com/x/web-interface/coin/add", form({
        aid: videos[i].aid, multiply: 1, select_like: 0, csrf: CSRF
      }));
      if (r && r.json && isRisk(r.json.code)) { risk = true; break; }
      if (r && r.json && r.json.code === 0 && (r.json.message === "0" || r.json.message === "OK")) {
        cast++; need--; balance--;
      } else if (r && r.json && r.json.code === 34005) {
        continue; // 该视频投币已达上限，换下一个
      } else {
        lines.push("投币失败" + (r && r.json ? "（" + r.json.code + "）" : ""));
        break;
      }
    }
    if (cast > 0) lines.push("投币 " + cast + " 枚 ✓");
    if (balance <= 0 && need > 0) lines.push("硬币不足，跳过剩余投币");
  }

  // 银瓜子转硬币（开关开时）
  if (!risk && silverOn) {
    await humanGap();
    const r = await req("POST", "https://api.live.bilibili.com/xlive/revenue/v1/wallet/silver2coin", form({ csrf: CSRF }));
    if (r && r.json && isRisk(r.json.code)) risk = true;
    else if (r && r.json && r.json.code === 0) lines.push("银瓜子兑币 ✓");
    else lines.push("银瓜子兑币" + (r && r.json && r.json.code === 403 ? "（今日已兑/不足）" : "失败"));
  }

  if (risk) {
    notify("⚠️ 触发风控，已停", lines.join(" · ") || "今天先停，明天再试");
    $done();
    return;
  }

  // 复查状态 + 汇总
  await humanGap();
  reward = await getReward();
  st = (reward && reward.data) || st;
  const nav = await getNav();
  const allDone = st.watch && st.share && (!coinOn || (st.coins || 0) >= coinTarget * 10);
  if (allDone) prefSet(PREF.last, todayStr());
  notify(allDone ? "✅ 任务完成" : "⚠️ 部分完成", (lines.length ? lines.join(" · ") + "\n" : "") + summary(st, nav));
  $done();
}

function summary(st, nav) {
  const exp = (st.login ? 5 : 0) + (st.watch ? 5 : 0) + (st.share ? 5 : 0) + (st.coins || 0);
  let s = "今日经验 " + exp + "/65";
  if (nav && nav.level_info) {
    const li = nav.level_info;
    s += " · Lv" + li.current_level + "（" + li.current_exp + "/" + (li.next_exp > 0 ? li.next_exp : "满") + "）";
    s += " · 硬币 " + Math.floor(nav.money || 0);
  }
  return s;
}

if (typeof $request !== "undefined" && $request.headers) {
  capture();
} else {
  main().catch((e) => { notify("失败", "脚本异常：" + (e && e.message ? e.message : e)); $done(); });
}
