/* 节点纯净度详情 — 多源出口 IP 纯净度检测（event-interaction 任务，长按节点触发）
   清理整理：Muse — 2026-12-26 多源版
   原作者：ddgksf2013（IPPure 单源版）
   适配版本：未注明
   说明：
   - 在 QX 节点列表长按节点触发，$environment.params 为节点名，作为 policy 走该节点查询
   - 基础信息：IPinfo / IPPure / ip-api / ipwho.is；类型与风险因素：IPinfo / ipregistry / IP2Location / ip-api
   - 风险评分：IPPure / Scamalytics（IP2Location 免费版不返回评分，注明未返回）
   - 流媒体与 AI：TikTok 页面地区字段 / Disney+ inSupportedLocation / ChatGPT trace 地区
   - 全部免 key 接口（ipregistry 用官方 tryout 演示 key）；查不到的源跳过并注明本次未返回

   任务行（手动添加到 task_local，远程 snippet 里的 task 不生效）：
   event-interaction https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/serverinfo.js, tag=节点纯净度详情, img-url=checkmark.shield.fill.system, enabled=true
*/
const nodeName = $environment.params;
const UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";

function req(url, opts) {
  opts = opts || {};
  return $task.fetch({
    url: url,
    method: opts.method || "GET",
    headers: Object.assign({ "User-Agent": UA }, opts.headers || {}),
    body: opts.body,
    opts: { policy: nodeName },
    timeout: opts.timeout || 7000
  }).then((resp) => resp, () => null);
}
function reqJSON(url, opts) {
  return req(url, opts).then((resp) => {
    if (!resp || !resp.body) return null;
    try { return JSON.parse(resp.body); } catch (e) { return null; }
  });
}
function esc(s) {
  return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
function flagEmoji(cc) {
  if (!cc || cc.length !== 2) return "🌍";
  return String.fromCodePoint.apply(null, cc.toUpperCase().split("").map((c) => 127397 + c.charCodeAt()));
}
function dms(v, pos, neg) {
  if (v == null || isNaN(v)) return "";
  const dir = v >= 0 ? pos : neg;
  v = Math.abs(v);
  const d = Math.floor(v), m = Math.floor((v - d) * 60), s = ((v - d - m / 60) * 3600).toFixed(2);
  return d + "°" + m + "′" + s + "″" + dir;
}
const TYPE_CN = { isp: "家宽", hosting: "机房", business: "商宽", education: "教育网", mobile: "移动", government: "政府", other: "其他" };
function typeCN(t) { return t ? (TYPE_CN[String(t).toLowerCase()] || t) + " (" + t + ")" : "未返回"; }
function riskText(score) {
  if (score == null || isNaN(score)) return null;
  const dot = score <= 25 ? "🟢" : score <= 50 ? "🟡" : score <= 75 ? "🟠" : "🔴";
  const level = score <= 25 ? "低风险" : score <= 50 ? "中风险" : score <= 75 ? "高风险" : "极高风险";
  const color = score <= 25 ? "#0a9d6c" : score <= 50 ? "#d4a017" : score <= 75 ? "#e67e22" : "#dc3545";
  return dot + ' <font color="' + color + '"><b>' + score + " · " + level + "</b></font>";
}
function hitList(pairs) {
  const hits = pairs.filter((p) => p[1]).map((p) => p[0]);
  return hits.length ? '<font color="#dc3545">命中 ' + hits.join("、") + "</font>"
                     : '<font color="#0a9d6c">未命中 ' + pairs.map((p) => p[0]).join("、") + "</font>";
}

function checkTikTok() {
  return req("https://www.tiktok.com/", { timeout: 8000 }).then((resp) => {
    if (!resp || !resp.body) return null;
    const body = resp.body;
    let region = null;
    let m = body.match(/"vregion"\s*:\s*"([A-Za-z]{2})/) || body.match(/"region"\s*:\s*"([A-Z]{2})"/);
    if (m) region = m[1].toUpperCase();
    if (!region) return { ok: null, note: body.indexOf("Please wait") >= 0 ? "人机验证页" : "页面地区字段未返回" };
    const blocked = ["HK", "CN", "IN"].indexOf(region) >= 0;
    return { ok: !blocked, region: region, note: "页面地区字段" };
  });
}
function checkDisney() {
  const AUTH = "Bearer ZGlzbmV5JmJyb3dzZXImMS4wLjA.Cu56AgSfBTDag5NiRA81oLHkDZfu5L3CKadnefEAY84";
  const H = { "Authorization": AUTH, "Content-Type": "application/json" };
  return reqJSON("https://disney.api.edge.bamgrid.com/devices", {
    method: "POST", headers: H,
    body: JSON.stringify({ deviceFamily: "browser", applicationRuntime: "chrome", deviceProfile: "windows", attributes: {} })
  }).then((d1) => {
    if (!d1 || !d1.assertion) return null;
    const form = "grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Atoken-exchange&latitude=0&longitude=0&platform=browser&subject_token=" +
      encodeURIComponent(d1.assertion) + "&subject_token_type=urn%3Abamtech%3Aparams%3Aoauth%3Atoken-type%3Adevice";
    return reqJSON("https://disney.api.edge.bamgrid.com/token", {
      method: "POST",
      headers: { "Authorization": AUTH, "Content-Type": "application/x-www-form-urlencoded" },
      body: form
    });
  }).then((d2) => {
    if (!d2 || !d2.refresh_token) return null;
    return req("https://disney.api.edge.bamgrid.com/graph/v1/device/graphql", {
      method: "POST", headers: H,
      body: JSON.stringify({
        query: "mutation refreshToken($input: RefreshTokenInput!) { refreshToken(refreshToken: $input) { activeSession { sessionId } } }",
        variables: { input: { refreshToken: d2.refresh_token } }
      })
    });
  }).then((resp) => {
    if (!resp || !resp.body) return null;
    const sup = resp.body.match(/"inSupportedLocation"\s*:\s*(true|false)/);
    const cc = resp.body.match(/"countryCode"\s*:\s*"([A-Z]{2})"/);
    if (!sup) return null;
    return { ok: sup[1] === "true", region: cc ? cc[1] : null, note: "inSupportedLocation=" + sup[1] };
  }).catch(() => null);
}
function checkChatGPT() {
  return req("https://chatgpt.com/cdn-cgi/trace").then((resp) => {
    if (!resp || !resp.body) return null;
    const m = resp.body.match(/loc=([A-Z]{2})/);
    if (!m) return null;
    const blocked = ["CN", "HK", "MO", "RU", "BY", "IR", "KP", "SY", "CU"].indexOf(m[1]) >= 0;
    return { ok: !blocked, region: m[1], note: "trace 地区" };
  });
}
function mediaLine(name, r) {
  if (!r) return "⚪ " + name + ' <font color="#888">未返回</font>';
  if (r.ok == null) return "⚪ " + name + ' <font color="#888">' + esc(r.note || "未返回") + "</font>";
  return (r.ok ? "✅ " : "❌ ") + name + " " + (r.ok ? "解锁" : "未解锁") +
    (r.region ? " · [" + r.region + "]" : "") +
    (r.note ? '<br/><font color="#999" size="2">' + esc(r.note) + "</font>" : "");
}

(async () => {
  const [ippure, ipinfo, ipapi, ipwho] = await Promise.all([
    reqJSON("https://my.ippure.com/v1/info"),
    reqJSON("https://ipinfo.io/json"),
    reqJSON("http://ip-api.com/json/?fields=status,country,countryCode,regionName,city,lat,lon,timezone,isp,org,as,mobile,proxy,hosting,query"),
    reqJSON("https://ipwho.is/")
  ]);
  const ip = (ipapi && ipapi.query) || (ipinfo && ipinfo.ip) ||
    (ippure && ippure.ip) || (ipwho && ipwho.ip) || null;
  if (!ip) {
    $done({ title: "🔎 节点纯净度", htmlMessage: '<p style="text-align:center;font-family:-apple-system;">🛑 出口 IP 查询失败，节点可能不通</p>' });
    return;
  }
  const enc = encodeURIComponent(ip);
  const [ipregistry, ipinfoWidget, ip2loc, scamaResp, tiktok, disney, chatgpt] = await Promise.all([
    reqJSON("https://api.ipregistry.co/" + enc + "?key=tryout"),
    reqJSON("https://ipinfo.io/widget/demo/" + enc),
    reqJSON("https://api.ip2location.io/?ip=" + enc),
    req("https://scamalytics.com/ip/" + enc, { timeout: 8000 }),
    checkTikTok(), checkDisney(), checkChatGPT()
  ]);

  const missing = [];
  const cc = (ipinfo && ipinfo.country) || (ippure && ippure.countryCode) || (ipapi && ipapi.countryCode) || "";
  const city = (ipinfo && ipinfo.city) || (ippure && ippure.city) || (ipapi && ipapi.city) || "";
  const regionName = (ipinfo && ipinfo.region) || (ippure && ippure.region) || (ipapi && ipapi.regionName) || "";
  const tz = (ipinfo && ipinfo.timezone) || (ippure && ippure.timezone) || (ipapi && ipapi.timezone) || "";
  const org = (ipinfo && ipinfo.org) || ((ippure && ippure.asn) ? "AS" + ippure.asn + " " + (ippure.asOrganization || "") : "") || (ipapi && ipapi.as) || "";
  let lat = ipapi && ipapi.lat, lon = ipapi && ipapi.lon;
  if ((lat == null) && ipinfo && ipinfo.loc) { const p = ipinfo.loc.split(","); lat = parseFloat(p[0]); lon = parseFloat(p[1]); }
  if (lat == null && ippure) { lat = parseFloat(ippure.latitude); lon = parseFloat(ippure.longitude); }
  const route = ipregistry && ipregistry.connection && ipregistry.connection.route;

  let html = '<div style="font-family:-apple-system;font-size:15px;line-height:1.55;text-align:left;">';
  const sec = (t) => { html += '<div style="margin:12px 0 4px;"><font color="#1a7fd4"><b>▎' + t + "</b></font></div>"; };
  const row = (k, v) => { html += '<font color="#888">' + k + '</font>　' + v + "<br/>"; };

  sec("基础信息");
  row("IP", "<b>" + esc(ip) + "</b>");
  row("来源", "IPinfo" + (org ? " · " + esc(org) : ""));
  if (route) row("网段", esc(route));
  if (tz) row("时区", esc(tz));
  row("注册地", flagEmoji(cc) + " [" + esc(cc || "?") + "]" + (regionName || city ? " " + esc([regionName, city].filter(Boolean).join(" · ")) : ""));
  if (lat != null && !isNaN(lat)) row("坐标", dms(lat, "N", "S") + ", " + dms(lon, "E", "W"));

  sec("IP 类型属性");
  const w = ipinfoWidget && ipinfoWidget.data;
  if (w && (w.asn || w.company)) {
    html += "<b>IPinfo</b><br/>";
    row("使用", typeCN(w.asn && w.asn.type));
    row("公司", typeCN(w.company && w.company.type));
  } else missing.push("IPinfo 类型");
  if (ipregistry && ipregistry.connection) {
    html += "<b>ipregistry</b><br/>";
    row("使用", typeCN(ipregistry.connection.type));
    row("公司", typeCN(ipregistry.company && ipregistry.company.type));
  } else missing.push("ipregistry");
  if (ip2loc && ip2loc.country_code) {
    html += "<b>IP2Location</b><br/>";
    row("代理", ip2loc.is_proxy ? '<font color="#dc3545">是</font>' : '<font color="#0a9d6c">否</font>');
    row("使用/公司", '<font color="#888">免费版未返回</font>');
  } else missing.push("IP2Location");
  if (ippure && typeof ippure.isResidential === "boolean") {
    html += "<b>IPPure</b><br/>";
    row("住宅", ippure.isResidential ? '<font color="#0a9d6c">是 🏠</font>' : "否 🏢");
  }

  sec("风险评分");
  const pureScore = ippure && typeof ippure.fraudScore === "number" ? ippure.fraudScore : null;
  if (pureScore != null) html += "IPPure（补充）　" + riskText(pureScore) + "<br/>";
  else missing.push("IPPure 评分");
  let scamaScore = null;
  if (scamaResp && scamaResp.body) {
    const m = scamaResp.body.match(/Fraud Score:\s*(\d+)/);
    if (m) scamaScore = parseInt(m[1], 10);
  }
  if (scamaScore != null) html += "Scamalytics　" + riskText(scamaScore) + "<br/>";
  else missing.push("Scamalytics");
  html += 'IP2Location　<font color="#888">免费版未返回评分</font><br/>';
  if (missing.length) html += '<font color="#999" size="2">本次未返回：' + esc(missing.join("、")) + "</font><br/>";

  sec("风险因素");
  if (ipregistry && ipregistry.security) {
    const s = ipregistry.security;
    html += "<b>ipregistry</b> · " + flagEmoji(cc) + " [" + esc(cc) + "]<br/>" +
      hitList([["VPN", s.is_vpn], ["代理", s.is_proxy], ["Tor", s.is_tor || s.is_tor_exit],
               ["机房", s.is_cloud_provider], ["滥用", s.is_abuser], ["中继", s.is_relay]]) + "<br/>";
  }
  if (w && w.privacy) {
    const p = w.privacy;
    html += "<b>IPinfo</b> · " + flagEmoji(cc) + " [" + esc(cc) + "]<br/>" +
      hitList([["VPN", p.vpn], ["代理", p.proxy], ["Tor", p.tor], ["中继", p.relay], ["机房", p.hosting]]) + "<br/>";
  }
  if (ipapi && ipapi.status === "success") {
    html += "<b>ip-api</b><br/>" +
      hitList([["代理/VPN", ipapi.proxy], ["机房", ipapi.hosting], ["移动网络", ipapi.mobile]]) + "<br/>";
  }

  sec("流媒体与 AI");
  html += mediaLine("TikTok", tiktok) + "<br/>";
  html += mediaLine("Disney+", disney) + "<br/>";
  html += mediaLine("ChatGPT", chatgpt) + "<br/>";

  html += '<div style="margin-top:12px;"><font color="#6959CD"><b>节点</b> ➟ ' + esc(nodeName) + "</font></div></div>";
  $done({ title: "🔎 节点纯净度详情", htmlMessage: html });
})().catch(() => {
  $done({ title: "🔎 节点纯净度", htmlMessage: '<p style="text-align:center;font-family:-apple-system;">🛑 查询失败</p>' });
});
