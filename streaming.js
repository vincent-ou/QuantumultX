/* 流媒体服务查询 — 节点流媒体/AI 解锁检测（event-interaction 任务，长按节点触发，与节点纯净度详情配套）
   清理整理：Muse — 2026-12-26
   原作者：KOP-XIAO（streaming-ui-check 检测方法）
   适配版本：未注明
   说明：
   - 在 QX 节点列表长按节点触发，$environment.params 为节点名，作为 policy 走该节点查询
   - Dazn / Discovery+ / Paramount+ / Disney+ / ChatGPT / Netflix / YouTube Premium / TikTok
   - 状态：解锁 / 部分可用 / 不可用 / 检测失败 / 检测超时，带地区代码
   - 界面按纯净度图下半截流媒体段：▌分区、✅❌🟠 图标开头、名称加粗、
     状态配色（解锁绿/不可用红/部分可用橙），每项下面一行灰字说明检测依据

   任务行（手动添加到 task_local，远程 snippet 里的 task 不生效）：
   event-interaction https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/streaming.js, tag=流媒体服务查询, img-url=arrowtriangle.right.square.system, enabled=true
*/
const nodeName = $environment.params;
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

function req(url, opts) {
  opts = opts || {};
  const o = { policy: nodeName };
  if (opts.noRedirect) o.redirection = false;
  return $task.fetch({
    url: url,
    method: opts.method || "GET",
    headers: Object.assign({ "User-Agent": UA }, opts.headers || {}),
    body: opts.body,
    opts: o,
    timeout: opts.timeout || 7000
  }).then((resp) => ({ resp: resp }), () => ({ error: true }));
}
// 带超时判定：race 计时先到 = 检测超时，fetch 报错 = 检测失败
function reqT(url, opts, ms) {
  ms = ms || 7000;
  return Promise.race([
    req(url, opts),
    new Promise((resolve) => setTimeout(() => resolve({ timeout: true }), ms))
  ]);
}
function flagEmoji(cc) {
  if (!cc || cc.length !== 2) return "🌍";
  return String.fromCodePoint.apply(null, cc.toUpperCase().split("").map((c) => 127397 + c.charCodeAt()));
}
function esc(s) {
  return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
function header(resp, name) {
  const h = (resp && resp.headers) || {};
  for (const k in h) if (k.toLowerCase() === name) return h[k];
  return null;
}
const FAIL = { state: "fail" }, TIMEOUT = { state: "timeout" }, NO = { state: "no" };
function ok(region) { return { state: "ok", region: region || null }; }

function checkDazn() {
  return reqT("https://startup.core.indazn.com/misl/v5/Startup", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ LandingPageKey: "generic", Platform: "web", PlatformAttributes: {}, Manufacturer: "", PromoCode: "", Version: "2" })
  }).then((r) => {
    if (r.timeout) return TIMEOUT;
    if (r.error || !r.resp || r.resp.statusCode !== 200) return FAIL;
    const body = r.resp.body || "";
    const m = body.match(/"GeolocatedCountry"\s*:\s*"([A-Za-z]{2})"/);
    if (!m || /"isAllowed"\s*:\s*false/.test(body)) return NO;
    return ok(m[1].toUpperCase());
  });
}
function checkDiscovery() {
  return reqT("https://us1-prod-direct.discoveryplus.com/token?deviceId=d1a4a5d25212400d1e6985984604d740&realm=go&shortlived=true", { noRedirect: true }).then((r) => {
    if (r.timeout) return TIMEOUT;
    if (r.error || !r.resp || r.resp.statusCode !== 200) return FAIL;
    let token = null;
    try { token = JSON.parse(r.resp.body).data.attributes.token; } catch (e) {}
    if (!token) return FAIL;
    return reqT("https://us1-prod-direct.discoveryplus.com/users/me", {
      noRedirect: true, headers: { "Cookie": "st=" + token }
    }).then((r2) => {
      if (r2.timeout) return TIMEOUT;
      if (r2.error || !r2.resp || !r2.resp.body) return FAIL;
      let territory = null;
      try { territory = JSON.parse(r2.resp.body).data.attributes.currentLocationTerritory; } catch (e) {}
      if (!territory) return FAIL;
      return territory.toLowerCase() === "us" ? ok("US") : NO;
    });
  });
}
function checkParamount() {
  return reqT("https://www.paramountplus.com/", { noRedirect: true }).then((r) => {
    if (r.timeout) return TIMEOUT;
    if (r.error || !r.resp) return FAIL;
    if (r.resp.statusCode === 200) return ok(null);
    if (r.resp.statusCode >= 300 && r.resp.statusCode < 400) return NO;
    return FAIL;
  });
}
function checkDisney() {
  const AUTH = "Bearer ZGlzbmV5JmJyb3dzZXImMS4wLjA.Cu56AgSfBTDag5NiRA81oLHkDZfu5L3CKadnefEAY84";
  const H = { "Authorization": AUTH, "Content-Type": "application/json" };
  const step = (p) => p.then((r) => {
    if (r.timeout) throw TIMEOUT;
    if (r.error || !r.resp || !r.resp.body) throw FAIL;
    return r.resp;
  });
  return step(reqT("https://disney.api.edge.bamgrid.com/devices", {
    method: "POST", headers: H,
    body: JSON.stringify({ deviceFamily: "browser", applicationRuntime: "chrome", deviceProfile: "windows", attributes: {} })
  }, 9000)).then((resp) => {
    const d1 = JSON.parse(resp.body);
    if (!d1.assertion) throw FAIL;
    const form = "grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Atoken-exchange&latitude=0&longitude=0&platform=browser&subject_token=" +
      encodeURIComponent(d1.assertion) + "&subject_token_type=urn%3Abamtech%3Aparams%3Aoauth%3Atoken-type%3Adevice";
    return step(reqT("https://disney.api.edge.bamgrid.com/token", {
      method: "POST",
      headers: { "Authorization": AUTH, "Content-Type": "application/x-www-form-urlencoded" },
      body: form
    }, 9000));
  }).then((resp) => {
    const d2 = JSON.parse(resp.body);
    if (!d2.refresh_token) throw FAIL;
    return step(reqT("https://disney.api.edge.bamgrid.com/graph/v1/device/graphql", {
      method: "POST", headers: H,
      body: JSON.stringify({
        query: "mutation refreshToken($input: RefreshTokenInput!) { refreshToken(refreshToken: $input) { activeSession { sessionId } } }",
        variables: { input: { refreshToken: d2.refresh_token } }
      })
    }, 9000));
  }).then((resp) => {
    const sup = resp.body.match(/"inSupportedLocation"\s*:\s*(true|false)/);
    const cc = resp.body.match(/"countryCode"\s*:\s*"([A-Z]{2})"/);
    if (!sup) return FAIL;
    return sup[1] === "true" ? ok(cc ? cc[1] : null) : NO;
  }).catch((e) => (e === TIMEOUT || e === FAIL) ? e : FAIL);
}
function checkChatGPT() {
  return reqT("https://chatgpt.com/cdn-cgi/trace").then((r) => {
    if (r.timeout) return TIMEOUT;
    if (r.error || !r.resp || !r.resp.body) return FAIL;
    const m = r.resp.body.match(/loc=([A-Z]{2})/);
    if (!m) return FAIL;
    const blocked = ["CN", "HK", "MO", "RU", "BY", "IR", "KP", "SY", "CU"].indexOf(m[1]) >= 0;
    return blocked ? NO : ok(m[1]);
  });
}
function checkNetflix() {
  return reqT("https://www.netflix.com/title/81280792").then((r) => {
    if (r.timeout) return TIMEOUT;
    if (r.error || !r.resp) return FAIL;
    const code = r.resp.statusCode;
    if (code === 404) return { state: "partial" };
    if (code === 403) return NO;
    if (code !== 200) return FAIL;
    let region = "US";
    const url = header(r.resp, "x-originating-url");
    if (url) {
      const seg = (url.split("/")[3] || "").split("-")[0];
      if (/^[a-z]{2}$/.test(seg)) region = seg.toUpperCase();
    }
    return { state: "full", region: region };
  });
}
function checkYouTube() {
  return reqT("https://www.youtube.com/premium", { timeout: 9000 }, 9000).then((r) => {
    if (r.timeout) return TIMEOUT;
    if (r.error || !r.resp || r.resp.statusCode !== 200 || !r.resp.body) return FAIL;
    const body = r.resp.body;
    if (body.indexOf("Premium is not available in your country") !== -1) return NO;
    const m = body.match(/"GL"\s*:\s*"([A-Z]{2})"/);
    const region = m ? m[1] : (body.indexOf("www.google.cn") !== -1 ? "CN" : "US");
    return region === "CN" ? NO : ok(region);
  });
}
function checkTikTok() {
  return reqT("https://www.tiktok.com/", { timeout: 9000 }, 9000).then((r) => {
    if (r.timeout) return TIMEOUT;
    if (r.error || !r.resp || !r.resp.body) return FAIL;
    const m = r.resp.body.match(/"vregion"\s*:\s*"([A-Za-z]{2})/) || r.resp.body.match(/"region"\s*:\s*"([A-Z]{2})"/);
    if (!m) return FAIL;
    const region = m[1].toUpperCase();
    return ["HK", "CN", "IN"].indexOf(region) >= 0 ? NO : ok(region);
  });
}
/* ---------- 渲染（按纯净度图下半截流媒体段：▌分区、✅❌🟠 开头、名称加粗、
   状态配色解锁绿/不可用红/部分可用橙，每项下面一行灰字说明） ---------- */
function section(title, content) {
  return '<div style="margin-top:5px"><div style="color:#0A84FF;font-weight:700;font-size:12px;margin-bottom:1px">▌' +
    esc(title) + "</div>" + content + "</div>";
}
function para(html) {
  return '<div style="font-size:11px;line-height:1.32">' + html + "</div>";
}
function row(label, value) { // 原版排版：标签灰字、值黑字，一项一行
  return para('<span style="color:#8e8e93">' + esc(label) + "</span>&nbsp;&nbsp;" + value);
}
function muted(text) {
  return '<div style="color:#8e8e93;font-size:10px;line-height:1.32;margin-bottom:1px">' + esc(text) + "</div>";
}
function statusOf(r) {
  if (!r || r.state === "fail") return { icon: "🟠", label: "检测失败", color: "#ff9500" };
  if (r.state === "timeout") return { icon: "🟠", label: "检测超时", color: "#ff9500" };
  if (r.state === "no") return { icon: "❌", label: "不可用", color: "#ff453a" };
  if (r.state === "partial") return { icon: "🟠", label: "部分可用", color: "#ff9500" };
  return { icon: "✅", label: "解锁", color: "#00a67d" };
}
// 每项下面一行灰字：说明判定依据（按各检测实际读的字段/状态码写，不编造）
const NOTES = {
  "Dazn": { ok: "GeolocatedCountry 地区字段", no: "地区受限" },
  "Discovery+": { ok: "currentLocationTerritory", no: "非美区领地 · 地区受限" },
  "Paramount+": { ok: "首页可访问", no: "首页重定向 · 地区受限" },
  "Disney+": { ok: "inSupportedLocation=true", no: "地区受限" },
  "ChatGPT": { ok: "trace 地区字段", no: "地区受限" },
  "Netflix": { ok: "测试片可播", partial: "测试片不可用（仅自制剧）", no: "地区受限" },
  "YouTube Premium": { ok: "Premium 页面及地区字段", no: "Premium 地区不可用" },
  "TikTok": { ok: "页面地区字段", no: "地区受限" }
};
function noteOf(name, r) {
  if (!r || r.state === "fail") return "请求无响应";
  if (r.state === "timeout") return "请求超时";
  const n = NOTES[name] || {};
  if (r.state === "partial") return n.partial || "部分可用";
  if (r.state === "no") return n.no || "地区受限";
  return n.ok || "";
}
function item(name, r) { // ✅ 名称 状态 · [地区]，下面一行灰字说明（同图流媒体段）
  const s = statusOf(r);
  const region = r && r.region && (r.state === "ok" || r.state === "full" || r.state === "partial")
    ? " · [" + esc(r.region) + "]" : "";
  return para(s.icon + " <b>" + esc(name) +
    '</b>&nbsp;&nbsp;<span style="color:' + s.color + ';font-weight:600">' +
    esc(s.label) + region + "</span>") +
    '<div style="color:#8e8e93;font-size:10px;line-height:1.32;padding-left:1.7em">' +
    esc(noteOf(name, r)) + "</div>";
}
function render(results) {
  const unlocked = results.filter((x) => x.r && (x.r.state === "ok" || x.r.state === "full")).length;
  const partial = results.filter((x) => x.r && x.r.state === "partial").length;
  const unsupported = results.filter((x) => x.r && x.r.state === "no").length;
  const failed = results.length - unlocked - partial - unsupported;
  const regions = [];
  results.forEach((x) => {
    if (x.r && x.r.region && (x.r.state === "ok" || x.r.state === "full") &&
        regions.indexOf(x.r.region) < 0) regions.push(x.r.region);
  });

  let html = '<div style="font-family:-apple-system;font-size:11px;line-height:1.32;text-align:left;overflow-wrap:anywhere">';

  // 摘要：解锁数+徽章一行，地区一行，节点名一行（同纯净度摘要三行）
  html += '<div style="font-size:16px;font-weight:800;line-height:1.2">解锁 ' + unlocked + "/" + results.length +
    (partial ? '&nbsp;<span style="color:#0A84FF;font-size:11px;font-weight:600">部分可用 ' + partial + "</span>" : "") + "</div>";
  if (regions.length) {
    html += '<div style="font-weight:600;margin-top:2px">' +
      regions.map((cc) => flagEmoji(cc) + " [" + esc(cc) + "]").join(" · ") + "</div>";
  }
  html += '<div style="color:#8e8e93;font-size:10px">' + esc(nodeName) + "</div>";

  html += section("流媒体与 AI", results.map((x) => item(x.name, x.r)).join(""));

  const auditParts = ["检测成功 " + (unlocked + partial + unsupported) + "/" + results.length,
    unsupported ? "不可用 " + unsupported : "",
    failed ? "失败/超时 " + failed : ""].filter(Boolean);
  html += section("数据状态", muted(auditParts.join(" · ")));

  html += "</div>";
  $done({ title: "📺 流媒体服务查询", htmlMessage: html });
}

(async () => {
  if (!nodeName) {
    $done({ title: "📺 流媒体服务查询", htmlMessage: '<p style="text-align:left;font-family:-apple-system;">🛑 未获取到节点名称，请在节点列表长按节点触发</p>' });
    return;
  }
  const [dazn, discovery, paramount, disney, chatgpt, netflix, youtube, tiktok] = await Promise.all([
    checkDazn(), checkDiscovery(), checkParamount(), checkDisney(),
    checkChatGPT(), checkNetflix(), checkYouTube(), checkTikTok()
  ]);
  render([
    { name: "Dazn", r: dazn },
    { name: "Discovery+", r: discovery },
    { name: "Paramount+", r: paramount },
    { name: "Disney+", r: disney },
    { name: "ChatGPT", r: chatgpt },
    { name: "Netflix", r: netflix },
    { name: "YouTube Premium", r: youtube },
    { name: "TikTok", r: tiktok }
  ]);
})().catch((e) => {
  $done({ title: "📺 流媒体服务查询", htmlMessage: '<p style="text-align:left;font-family:-apple-system;">🛑 查询失败：' + esc(e && e.message || e) + "</p>" });
});
