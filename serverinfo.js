/* 节点纯净度详情 — 多源出口 IP 质量检测（event-interaction 任务，长按节点触发）
   清理整理：Muse — 2026-12-26 按 Loon 版移植升级
   原作者：MaYIHEI（节点 IP 质量检测 Loon 版）；类型/评分/风险字段口径参考 xykt/IPQuality
   适配版本：Quantumult X event-interaction
   说明：
   - 长按节点触发，$environment.params 为节点名，全部请求经该节点（policy）发出
   - 出口 IP 多探针共识（check.place/ip-api/ipify/ident.me/icanhazip/IPPure/ipapi），
     探针不一致时标注分流差异；IPPure 出口与主出口不同时保留为「分流出口」补充，不参与评价
   - 基础信息按整组来源选择（MaxMind/IPinfo/ipapi/IPWhois/ip-api/IPPure/IP2Location/proxycheck），
     不把不同库的国家/坐标/ASN 拼成合成记录；注册地与实际地区不同标注广播 IP
   - 类型 5 源、风险评分 7 源、风险因素 8 源独立展示，不生成综合结论；
     缺失字段不参与判断（未返回 ≠ 未命中/低风险），未返回来源在「数据状态」列明
   - 聚合后端 ipinfo.check.place（MaxMind/AbuseIPDB/IP2Location 全量/ipdata/IPQS/Scamalytics）
     不可用时自动保留直连结果（IPinfo widget/ipregistry tryout/IP2Location 免费版/Scamalytics 官网/DB-IP）

   任务行（手动添加到 task_local，远程 snippet 里的 task 不生效）：
   event-interaction https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/serverinfo.js, tag=节点纯净度详情, img-url=checkmark.shield.fill.system, enabled=true
*/
const nodeName = $environment.params;
const UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const BACKEND = "https://ipinfo.check.place";

/* ---------- 请求 ---------- */
function req(url, opts) {
  opts = opts || {};
  return $task.fetch({
    url: url,
    method: opts.method || "GET",
    headers: Object.assign({ "User-Agent": UA }, opts.headers || {}),
    body: opts.body,
    opts: { policy: nodeName },
    timeout: opts.timeout || 7000
  }).then((r) => ({ status: r.statusCode || 0, body: r.body || "" }), () => null);
}
function reqJSON(url, opts) {
  return req(url, opts).then((r) => {
    if (!r || !r.body) return null;
    try { return JSON.parse(r.body); } catch (e) { return null; }
  });
}
function backendJSON(url) { // 聚合后端偶发 403，重试至多 3 次
  const attempt = (n) => req(url).then((r) => {
    if (r && r.status === 403 && n < 3) return attempt(n + 1);
    if (!r || !r.body) return null;
    try { return JSON.parse(r.body); } catch (e) { return null; }
  });
  return attempt(1);
}

/* ---------- 工具 ---------- */
function esc(s) {
  return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
function clean(v) {
  if (v == null) return "";
  const s = String(v).trim();
  return /^(null|undefined|-|unknown)$/i.test(s) ? "" : s;
}
function num(v) {
  if (v == null || v === "") return null;
  const n = Number(v);
  return isFinite(n) ? n : null;
}
function boolOrNull(v) {
  if (typeof v === "boolean") return v;
  if (v === 1 || v === "1" || /^yes$/i.test(String(v || ""))) return true;
  if (v === 0 || v === "0" || /^no$/i.test(String(v || ""))) return false;
  return null;
}
function anyTrue(list) { // 任一为真→真；全为明确假→假；否则未知（不参与判断）
  let sawFalse = false;
  for (const v of list) {
    const b = boolOrNull(v);
    if (b === true) return true;
    if (b === false) sawFalse = true;
  }
  return sawFalse ? false : null;
}
function at(obj, path) {
  let cur = obj;
  for (const k of path.split(".")) {
    if (cur == null || typeof cur !== "object") return null;
    cur = cur[k];
  }
  return cur == null ? null : cur;
}
function flag(cc) {
  cc = clean(cc).toUpperCase();
  if (!/^[A-Z]{2}$/.test(cc)) return "🌍";
  return String.fromCodePoint.apply(null, cc.split("").map((c) => 127397 + c.charCodeAt()));
}
function dms(v, pos, neg) {
  const dir = v >= 0 ? pos : neg;
  v = Math.abs(v);
  const d = Math.floor(v), m = Math.floor((v - d) * 60), s = ((v - d - m / 60) * 3600).toFixed(2);
  return d + "°" + m + "′" + s + "″" + dir;
}
function isIPv4(s) { return /^(\d{1,3}\.){3}\d{1,3}$/.test(s || ""); }
function normIP(s) {
  s = clean(s).replace(/^\[|\]$/g, "").toLowerCase();
  if (isIPv4(s)) return s.split(".").every((p) => Number(p) <= 255) ? s : "";
  return /^[0-9a-f:]+$/.test(s) && s.indexOf(":") >= 0 ? s : "";
}
function firstMatch(body, patterns) {
  for (const p of patterns) {
    const m = String(body || "").match(p);
    if (m && m[1]) return m[1].toUpperCase();
  }
  return "";
}

/* ---------- 类型名（xykt 口径） ---------- */
const TYPE_CN = {
  "isp": "家宽", "fixed line isp": "家宽", "mobile isp": "移动",
  "hosting": "机房", "data center/web hosting/transit": "机房", "data center/transit": "机房",
  "business": "商宽", "education": "教育网", "government": "政府", "mobile": "移动",
  "dch": "机房", "web": "机房", "isp/mob": "家宽/移动", "isp": "家宽", "mob": "移动",
  "com": "商宽", "org": "组织", "gov": "政府", "edu": "教育网", "mil": "军用",
  "cdn": "CDN", "other": "其他"
};
function typeText(t) {
  t = clean(t);
  if (!t) return "";
  const parts = t.split("/").map((p) => TYPE_CN[p.trim().toLowerCase()] || "").filter(Boolean);
  const cn = parts.length ? parts.join("/") : (TYPE_CN[t.toLowerCase()] || "");
  return cn ? (cn === t ? cn : cn + " (" + t + ")") : t;
}

/* ---------- 出口 IP 多探针 ---------- */
function probeIPPure() {
  const attempt = (n) => reqJSON("https://my.ippure.com/v1/info", { timeout: 6000 }).then((v) => {
    if (v && normIP(v.ip)) return v;
    return n < 3 ? attempt(n + 1) : null;
  });
  return attempt(1);
}
async function discoverIP() {
  const defs = [
    ["ipinfo.check.place", req(BACKEND + "/cdn-cgi/trace").then((r) => r && (r.body.match(/^ip=(.+)$/m) || [])[1])],
    ["myip.check.place", req("https://myip.check.place").then((r) => r && r.body.trim())],
    ["ip-api", reqJSON("http://ip-api.com/json/?fields=status,query").then((v) => v && v.query)],
    ["ipify", reqJSON("https://api4.ipify.org?format=json").then((v) => v && v.ip)],
    ["ident.me", req("https://v4.ident.me/").then((r) => r && r.body.trim())],
    ["icanhazip", req("https://ipv4.icanhazip.com/").then((r) => r && r.body.trim())],
    ["IPPure", probeIPPure()],
    ["ipapi", reqJSON("https://api.ipapi.is/")]
  ];
  const settled = await Promise.all(defs.map((d) => d[1].then((v) => v, () => null)));
  const obs = [];
  let ippure = null, ipapi = null;
  defs.forEach((d, i) => {
    const v = settled[i];
    if (d[0] === "IPPure") ippure = v;
    if (d[0] === "ipapi") ipapi = v;
    const cand = (d[0] === "IPPure" || d[0] === "ipapi") ? (v && v.ip) : v;
    const ip = normIP(cand);
    if (ip) obs.push({ source: d[0], ip: ip });
  });
  if (!obs.length) return { ip: "", ippure: null, ipapi: null, probe: { matched: 0, total: 0, unique: 0 } };
  const counts = {};
  obs.forEach((o) => { counts[o.ip] = (counts[o.ip] || 0) + 1; });
  const backendIPs = obs.filter((o) => o.source === "ipinfo.check.place" || o.source === "myip.check.place")
    .map((o) => o.ip);
  const ip = obs.map((o) => o.ip).sort((a, b) =>
    (counts[b] - counts[a]) ||
    (Number(backendIPs.indexOf(b) >= 0) - Number(backendIPs.indexOf(a) >= 0)) ||
    (Number(isIPv4(b)) - Number(isIPv4(a))) ||
    (obs.findIndex((o) => o.ip === a) - obs.findIndex((o) => o.ip === b)))[0];
  return {
    ip: ip,
    ippure: ippure,
    ipapi: ipapi && normIP(ipapi.ip) === ip ? ipapi : null,
    probe: { matched: counts[ip], total: obs.length, unique: Object.keys(counts).length }
  };
}

/* ---------- 数据库采集 ---------- */
function mismatchIP(reported, ip) {
  const r = normIP(reported);
  return r && r !== ip;
}
async function collectDB(ip, discovery) {
  const p = encodeURIComponent(ip);
  const tasks = {
    maxmind: backendJSON(BACKEND + "/" + p + "?lang=cn"),
    maxmindEn: backendJSON(BACKEND + "/" + p + "?lang=en"),
    ipapi: discovery.ipapi ? Promise.resolve(discovery.ipapi) : reqJSON("https://api.ipapi.is/?q=" + p),
    ipinfo: reqJSON("https://ipinfo.io/widget/demo/" + p),
    ipwhois: reqJSON("https://ipwho.is/" + p),
    abuseipdb: backendJSON(BACKEND + "/" + p + "?db=abuseipdb"),
    ip2full: backendJSON(BACKEND + "/" + p + "?db=ip2location"),
    ipdata: backendJSON(BACKEND + "/" + p + "?db=ipdata"),
    ipqs: backendJSON(BACKEND + "/" + p + "?db=ipqualityscore"),
    scamaBackend: backendJSON(BACKEND + "/" + p + "?db=scamalytics"),
    ip2page: req("https://www.ip2location.io/" + p, { timeout: 8000 }).then((r) => r && r.body),
    ip2free: reqJSON("https://api.ip2location.io/?ip=" + p),
    proxycheck: reqJSON("https://proxycheck.io/v2/" + p + "?vpn=1&asn=1&risk=1"),
    dbip: req("https://db-ip.com/" + p, { timeout: 8000 }).then((r) => r && r.body),
    ipregistry: reqJSON("https://api.ipregistry.co/" + p + "?hostname=true&key=tryout")
  };
  if (isIPv4(ip)) {
    tasks.ipApiCom = reqJSON("http://ip-api.com/json/" + p +
      "?fields=status,country,countryCode,regionName,city,lat,lon,timezone,isp,org,as,asname,mobile,proxy,hosting,query");
  }
  const keys = Object.keys(tasks);
  const settled = await Promise.all(keys.map((k) => tasks[k].then((v) => v, () => null)));
  const data = { probe: discovery.probe };
  keys.forEach((k, i) => { data[k] = settled[i]; });

  // 响应 IP 与检测 IP 不一致的库整组丢弃（缺失不参与判断）
  const reportedPaths = {
    maxmind: ["IP", "ip"], maxmindEn: ["IP", "ip"], ipapi: ["ip"], ipinfo: ["data.ip"],
    ipwhois: ["ip"], abuseipdb: ["data.ipAddress"], ip2full: ["ip"], ipdata: ["ip"],
    ipregistry: ["ip"], ipApiCom: ["query"], ip2free: ["ip"]
  };
  Object.keys(reportedPaths).forEach((k) => {
    if (!data[k]) return;
    for (const path of reportedPaths[k]) {
      const rep = clean(at(data[k], path));
      if (rep) { if (mismatchIP(rep, ip)) data[k] = null; break; }
    }
  });
  if (data.proxycheck && data.proxycheck.status !== "ok") data.proxycheck = null;

  // IPPure：出口不一致保留为分流出口补充
  data.ippure = discovery.ippure || null;
  data.ippureMismatch = !!(data.ippure && normIP(data.ippure.ip) && normIP(data.ippure.ip) !== ip);

  // Scamalytics：聚合优先，官网页面兜底
  data.scamalytics = null;
  if (data.scamaBackend && num(at(data.scamaBackend, "scamalytics.scamalytics_score")) != null &&
      !mismatchIP(at(data.scamaBackend, "ip"), ip)) {
    data.scamalytics = data.scamaBackend;
  } else {
    const page = await req("https://scamalytics.com/ip/" + p, { timeout: 8000 });
    data.scamalytics = parseScamalyticsHtml(page && page.body, ip);
  }
  return data;
}
function parseScamalyticsHtml(html, ip) {
  if (!html || /Attention Required|unable to access/i.test(html)) return null;
  if (!/Scamalytics/i.test(html) || html.indexOf(ip) < 0) return null;
  const m = html.match(/Fraud\s*Score\s*[:：]?\s*(?:<[^>]+>\s*){0,3}(\d{1,3})(?!\d)/i);
  if (!m) return null;
  const score = Number(m[1]);
  if (score < 0 || score > 100) return null;
  return { ip: ip, scamalytics: { scamalytics_score: score, scamalytics_proxy: {}, is_blacklisted_external: null } };
}
function parseIp2Page(html) {
  if (!html) return null;
  const usage = html.match(/Usage\s*Type<\/label>\s*<p[^>]*>\s*\(?([A-Z]+(?:\/[A-Z]+)*)\)?/i);
  const fraud = html.match(/Fraud\s*Score<\/label>\s*<p[^>]*>\s*(\d+(?:\.\d+)?)/i);
  const proxyBlock = html.match(/>Proxy<\/label>\s*<p[^>]*>([\s\S]{0,300}?)<\/p>/i);
  const proxy = proxyBlock ? proxyBlock[1].match(/\b(Yes|No)\b/i) : null;
  if (!usage && !fraud && !proxy) return null;
  return {
    usage_type: usage ? usage[1].toUpperCase() : null,
    fraud_score: fraud ? Number(fraud[1]) : null,
    is_proxy: proxy ? proxy[1].toLowerCase() === "yes" : null,
    proxy: {}
  };
}
function getIp2(data) {
  const full = data.ip2full;
  if (full && typeof full === "object" && (clean(full.usage_type) || num(full.fraud_score) != null || full.proxy)) return full;
  const page = parseIp2Page(data.ip2page);
  if (page) return page;
  const free = data.ip2free;
  if (free && clean(free.country_code)) {
    return { country_code: free.country_code, country_name: free.country_name, city_name: free.city_name,
             latitude: free.latitude, longitude: free.longitude, asn: free.asn, as: free.as,
             is_proxy: free.is_proxy, proxy: {} };
  }
  return null;
}
function parseDbip(html) {
  if (!html) return null;
  const risk = html.match(/Estimated threat level for this IP address is\s*<span[^>]*>\s*([^<\s]+)/i);
  const start = html.search(/<th class=['"]text-center['"]>Crawler/i);
  let robot = null, proxy = null, abuser = null;
  if (start >= 0) {
    const block = html.slice(start, start + 8000);
    const vals = [];
    const re = /<span class="sr-only">\s*(Yes|No)(?:&nbsp;|\s)*<\/span>/gi;
    let m;
    while ((m = re.exec(block)) && vals.length < 3) vals.push(m[1].toLowerCase() === "yes");
    if (vals.length > 0) robot = vals[0];
    if (vals.length > 1) proxy = vals[1];
    if (vals.length > 2) abuser = vals[2];
  }
  const cc = html.match(/"countryCode"\s*:\s*"([A-Z]{2})"/i) || html.match(/\/img\/flags\/([A-Z]{2})\.png/i);
  if (!risk && robot == null && proxy == null) return null;
  return { risk: risk ? risk[1].toLowerCase() : "", country: cc ? cc[1].toUpperCase() : null,
           robot: robot, proxy: proxy, abuser: abuser };
}
function proxycheckRecord(v) {
  if (!v || typeof v !== "object") return null;
  const key = Object.keys(v).find((k) => normIP(k));
  return key ? v[key] : null;
}

/* ---------- 基础信息（整组来源） ---------- */
function buildBasic(ip, data) {
  const ipapi = data.ipapi || {};
  const ippure = data.ippure && !data.ippureMismatch ? data.ippure : {};
  const ip2 = getIp2(data) || {};
  const ipinfo = (data.ipinfo && data.ipinfo.data) || {};
  const ipwhois = data.ipwhois && data.ipwhois.success !== false ? data.ipwhois : {};
  const ipApiCom = data.ipApiCom && data.ipApiCom.status === "success" ? data.ipApiCom : {};
  const pc = proxycheckRecord(data.proxycheck) || {};
  const mm = Object.assign({}, data.maxmindEn || {}, data.maxmind || {});
  const mmASN = mm.ASN || {}, mmCity = mm.City || {}, mmCountry = mm.Country || {};
  const mmReg = mmCountry.RegisteredCountry || {};
  const loc = ipapi.location || {}, asnObj = (ipapi.asn && typeof ipapi.asn === "object") ? ipapi.asn : {};
  const cityParts = [];
  (mmCity.Subdivisions || []).forEach((s) => { const n = clean(s && s.Name); if (n && cityParts.indexOf(n) < 0) cityParts.push(n); });
  if (clean(mmCity.Name) && cityParts.indexOf(clean(mmCity.Name)) < 0) cityParts.push(clean(mmCity.Name));
  const locOf = (s) => { const p = clean(s).split(","); return [num(p[0]), num(p[1])]; };
  const ipinfoLoc = locOf(ipinfo.loc);
  const profiles = [
    { source: "MaxMind", cc: clean(mmCountry.IsoCode), country: clean(mmCountry.Name),
      regCode: clean(mmReg.IsoCode), regName: clean(mmReg.Name), city: cityParts,
      asn: clean(mmASN.AutonomousSystemNumber), org: clean(mmASN.AutonomousSystemOrganization),
      lat: num(mmCity.Latitude), lon: num(mmCity.Longitude),
      tz: clean(at(mmCity, "Location.TimeZone")), route: clean(mmASN.Network) || clean(mm.Network) },
    { source: "IPinfo", cc: clean(ipinfo.country), country: clean(ipinfo.country_name),
      regCode: clean(at(ipinfo, "abuse.country")), regName: "",
      city: [clean(ipinfo.region), clean(ipinfo.city)].filter(Boolean),
      asn: clean(at(ipinfo, "asn.asn")).replace(/^AS/i, ""), org: clean(at(ipinfo, "asn.name")),
      lat: ipinfoLoc[0], lon: ipinfoLoc[1], tz: clean(ipinfo.timezone), route: clean(at(ipinfo, "asn.route")) },
    { source: "ipapi", cc: clean(loc.country_code) || clean(ipapi.country_code),
      country: clean(loc.country) || clean(ipapi.country), regCode: "", regName: "",
      city: [clean(loc.state) || clean(ipapi.region), clean(loc.city) || clean(ipapi.city)].filter(Boolean),
      asn: clean(asnObj.asn || ipapi.asn).replace(/^AS(\d+).*$/i, "$1"),
      org: clean(asnObj.org) || (typeof ipapi.company === "string" ? clean(ipapi.company) : clean(at(ipapi, "company.name"))),
      lat: num(loc.latitude != null ? loc.latitude : ipapi.lat), lon: num(loc.longitude != null ? loc.longitude : ipapi.lon),
      tz: clean(loc.timezone) || clean(ipapi.timezone), route: clean(asnObj.route) },
    { source: "IPWhois", cc: clean(ipwhois.country_code), country: clean(ipwhois.country),
      regCode: "", regName: "", city: [clean(ipwhois.region), clean(ipwhois.city)].filter(Boolean),
      asn: clean(at(ipwhois, "connection.asn")), org: clean(at(ipwhois, "connection.org")),
      lat: num(ipwhois.latitude), lon: num(ipwhois.longitude),
      tz: clean(at(ipwhois, "timezone.id")), route: "" },
    { source: "ip-api", cc: clean(ipApiCom.countryCode), country: clean(ipApiCom.country),
      regCode: "", regName: "", city: [clean(ipApiCom.regionName), clean(ipApiCom.city)].filter(Boolean),
      asn: clean(ipApiCom.as).replace(/^AS(\d+).*$/i, "$1"), org: clean(ipApiCom.asname) || clean(ipApiCom.org),
      lat: num(ipApiCom.lat), lon: num(ipApiCom.lon), tz: clean(ipApiCom.timezone), route: "" },
    { source: "IPPure", cc: clean(ippure.countryCode), country: clean(ippure.country),
      regCode: "", regName: "", city: [clean(ippure.region), clean(ippure.city)].filter(Boolean),
      asn: clean(ippure.asn), org: clean(ippure.asOrganization),
      lat: num(ippure.latitude), lon: num(ippure.longitude), tz: clean(ippure.timezone), route: "" },
    { source: "IP2Location", cc: clean(ip2.country_code), country: clean(ip2.country_name),
      regCode: "", regName: "", city: [clean(ip2.city_name)].filter(Boolean),
      asn: clean(ip2.asn), org: clean(ip2.as), lat: num(ip2.latitude), lon: num(ip2.longitude),
      tz: clean(ip2.time_zone), route: "" },
    { source: "proxycheck", cc: clean(pc.isocode), country: clean(pc.country),
      regCode: "", regName: "", city: [clean(pc.region), clean(pc.city)].filter(Boolean),
      asn: clean(pc.asn).replace(/^AS/i, ""), org: clean(pc.organisation),
      lat: num(pc.latitude), lon: num(pc.longitude), tz: clean(pc.timezone), route: clean(pc.range) }
  ];
  const profile = profiles.find((x) => x.cc || x.country) ||
    profiles.find((x) => x.asn || x.org || x.city.length) || { source: "", city: [] };
  const net = profiles.find((x) => x.asn) || profiles.find((x) => x.org) || profile;
  const sourceParts = [profile.source];
  if (net.source && net.source !== profile.source) sourceParts.push("网络 " + net.source);
  const cc = clean(profile.cc).toUpperCase(), regCode = clean(profile.regCode).toUpperCase();
  const nature = cc && regCode ? (cc === regCode ? "原生 IP" : "广播 IP") : "";
  const hasCoord = profile.lat != null && profile.lon != null;
  return {
    ip: ip,
    source: sourceParts.filter(Boolean).join(" · "),
    asn: net.asn ? "AS" + net.asn : "",
    org: clean(net.org),
    route: clean(net.route) || clean(at(data.ipregistry, "connection.route")),
    tz: clean(profile.tz),
    actual: cc ? (flag(cc) + " [" + cc + "] " + clean(profile.country)).trim() : clean(profile.country),
    registered: regCode ? ("[" + regCode + "] " + (clean(profile.regName) || (regCode === cc ? clean(profile.country) : ""))).trim() : "",
    city: profile.city.slice(0, 2).join(" · "),
    coords: hasCoord ? dms(profile.lat, "N", "S") + ", " + dms(profile.lon, "E", "W") : "",
    nature: nature,
    residential: data.ippure && !data.ippureMismatch ? boolOrNull(data.ippure.isResidential) : null
  };
}

/* ---------- 类型 / 风险 / 因素 ---------- */
function buildTypes(data) {
  const ipinfo = (data.ipinfo && data.ipinfo.data) || null;
  const abuse = (data.abuseipdb && data.abuseipdb.data) || null;
  const ip2 = getIp2(data);
  const rows = [
    ["IPinfo", at(ipinfo, "asn.type"), at(ipinfo, "company.type")],
    ["ipregistry", at(data.ipregistry, "connection.type"), at(data.ipregistry, "company.type")],
    ["ipapi", at(data.ipapi, "asn.type"), at(data.ipapi, "company.type")],
    ["IP2Location", ip2 && ip2.usage_type, at(ip2, "as_info.as_usage_type")],
    ["AbuseIPDB", abuse && abuse.usageType, null]
  ].map((r) => ({ name: r[0], usage: typeText(r[1]), company: typeText(r[2]) }));
  return rows.filter((r) => r.usage || r.company);
}
function scoreRisk(name, score, thresholds) {
  if (score == null) return { name: name, available: false };
  for (const t of thresholds) {
    if (score >= t[0]) return { name: name, available: true, severity: t[1], label: t[2],
                                detail: String(Math.round(score * 100) / 100) };
  }
  return { name: name, available: false };
}
function buildRisks(data) {
  const ip2 = getIp2(data);
  const scam = data.scamalytics && data.scamalytics.scamalytics;
  const ipqs = data.ipqs && data.ipqs.success !== false ? data.ipqs : null;
  const ipqsSkipped = !!(data.ipqs && data.ipqs.success === false &&
    /insufficient\s+credits?/i.test(data.ipqs.message || ""));
  const dbip = parseDbip(data.dbip);
  const ippureRisk = scoreRisk(data.ippureMismatch ? "IPPure（分流出口）" : "IPPure（补充）",
    num(data.ippure && data.ippure.fraudScore),
    [[80, 4, "极高风险"], [70, 3, "高风险"], [40, 2, "中风险"], [0, 0, "低风险"]]);
  if (ippureRisk.available && data.ippureMismatch) {
    ippureRisk.detail += " · " + normIP(data.ippure.ip);
    ippureRisk.affects = false;
  }
  const abuserText = clean(at(data.ipapi, "company.abuser_score"));
  const abuserMatch = abuserText.match(/([0-9.]+)\s*\(([^)]+)\)/);
  const levelCN = { "very low": "极低风险", "low": "低风险", "elevated": "较高风险",
                    "high": "高风险", "very high": "极高风险" };
  const sev = { "very high": 4, "high": 3, "elevated": 2 };
  const rows = [
    ippureRisk,
    abuserMatch ? { name: "ipapi", available: true, severity: sev[abuserMatch[2].toLowerCase()] || 0,
                    label: levelCN[abuserMatch[2].toLowerCase()] || abuserMatch[2],
                    detail: (Math.round(Number(abuserMatch[1]) * 10000) / 100) + "%" }
                : { name: "ipapi", available: false },
    scoreRisk("IP2Location", num(ip2 && ip2.fraud_score),
      [[66, 3, "高风险"], [33, 2, "中风险"], [0, 0, "低风险"]]),
    scoreRisk("Scamalytics", num(scam && scam.scamalytics_score),
      [[90, 4, "极高风险"], [60, 3, "高风险"], [20, 2, "中风险"], [0, 0, "低风险"]]),
    scoreRisk("AbuseIPDB", num(at(data, "abuseipdb.data.abuseConfidenceScore")),
      [[75, 4, "建议封禁"], [25, 3, "高风险"], [0, 0, "低风险"]]),
    ipqsSkipped ? null : scoreRisk("IPQS", num(ipqs && ipqs.fraud_score),
      [[90, 4, "高风险"], [85, 3, "存在风险"], [75, 2, "可疑"], [0, 0, "低风险"]]),
    dbip && dbip.risk ? { name: "DB-IP", available: true,
                          severity: dbip.risk === "high" ? 3 : dbip.risk === "medium" ? 2 : 0,
                          label: dbip.risk === "high" ? "高风险" : dbip.risk === "medium" ? "中风险" : "低风险",
                          detail: dbip.risk }
                      : { name: "DB-IP", available: false }
  ].filter(Boolean);
  return { rows: rows, ipqsSkipped: ipqsSkipped };
}
function factorSource(name, country, checks) {
  const known = Object.keys(checks).filter((k) => boolOrNull(checks[k]) !== null);
  return known.length ? { name: name, country: clean(country).toUpperCase(), checks: checks } : null;
}
function buildFactors(data) {
  const ipinfo = (data.ipinfo && data.ipinfo.data) || null;
  const ip2 = getIp2(data);
  const ip2p = (ip2 && ip2.proxy) || {};
  const ipqs = data.ipqs && data.ipqs.success !== false ? data.ipqs : null;
  const scamRoot = data.scamalytics || {};
  const scam = scamRoot.scamalytics || null;
  const dbip = parseDbip(data.dbip);
  const reg = data.ipregistry, regSec = (reg && reg.security) || {};
  const ipapi = data.ipapi || {};
  return [
    factorSource("IP2Location", ip2 && ip2.country_code, {
      "代理": anyTrue([ip2 && ip2.is_proxy, ip2p.is_public_proxy, ip2p.is_web_proxy]),
      "Tor": ip2p.is_tor, "VPN": ip2p.is_vpn, "机房": ip2p.is_data_center,
      "滥用": ip2p.is_spammer,
      "机器人": anyTrue([ip2p.is_web_crawler, ip2p.is_scanner, ip2p.is_botnet])
    }),
    factorSource("ipapi", at(ipapi, "location.country_code") || ipapi.country_code, {
      "VPN": ipapi.is_vpn, "代理": ipapi.is_proxy, "Tor": ipapi.is_tor,
      "机房": ipapi.is_datacenter, "滥用": ipapi.is_abuser, "爬虫": ipapi.is_crawler
    }),
    factorSource("ipregistry", at(reg, "location.country.code"), {
      "VPN": regSec.is_vpn, "代理": regSec.is_proxy,
      "Tor": anyTrue([regSec.is_tor, regSec.is_tor_exit]),
      "中继": regSec.is_relay, "机房": regSec.is_cloud_provider, "滥用": regSec.is_abuser,
      "匿名": regSec.is_anonymous, "威胁": regSec.is_threat
    }),
    factorSource("IPQS", ipqs && ipqs.country_code, {
      "代理": ipqs && ipqs.proxy, "Tor": ipqs && ipqs.tor, "VPN": ipqs && ipqs.vpn,
      "滥用": ipqs && ipqs.recent_abuse, "机器人": ipqs && ipqs.bot_status
    }),
    factorSource("Scamalytics", at(scamRoot, "external_datasources.maxmind_geolite2.ip_country_code"), {
      "代理": at(scamRoot, "external_datasources.firehol.is_proxy"),
      "Tor": at(scamRoot, "external_datasources.x4bnet.is_tor"),
      "VPN": at(scam, "scamalytics_proxy.is_vpn"),
      "机房": at(scam, "scamalytics_proxy.is_datacenter"),
      "滥用": scam && scam.is_blacklisted_external,
      "机器人": anyTrue([at(scamRoot, "external_datasources.x4bnet.is_blacklisted_spambot"),
                         at(scamRoot, "external_datasources.x4bnet.is_bot_operamini"),
                         at(scamRoot, "external_datasources.x4bnet.is_bot_semrush")])
    }),
    factorSource("ipdata", data.ipdata && data.ipdata.country_code, {
      "代理": at(data.ipdata, "threat.is_proxy"), "Tor": at(data.ipdata, "threat.is_tor"),
      "机房": at(data.ipdata, "threat.is_datacenter"),
      "滥用": anyTrue([at(data.ipdata, "threat.is_threat"), at(data.ipdata, "threat.is_known_abuser"),
                       at(data.ipdata, "threat.is_known_attacker")]),
      "匿名": at(data.ipdata, "threat.is_anonymous")
    }),
    factorSource("IPinfo", ipinfo && ipinfo.country, {
      "VPN": at(ipinfo, "privacy.vpn"), "代理": at(ipinfo, "privacy.proxy"),
      "Tor": at(ipinfo, "privacy.tor"), "中继": at(ipinfo, "privacy.relay"),
      "机房": at(ipinfo, "privacy.hosting")
    }),
    factorSource("DB-IP", dbip && dbip.country, {
      "代理": dbip && dbip.proxy, "爬虫": dbip && dbip.robot, "攻击源": dbip && dbip.abuser
    }),
    factorSource("ip-api", at(data.ipApiCom, "countryCode"), {
      "代理/VPN": at(data.ipApiCom, "proxy"), "机房": at(data.ipApiCom, "hosting"),
      "移动网络": at(data.ipApiCom, "mobile")
    })
  ].filter(Boolean);
}
function buildAudit(data, ipqsSkipped) {
  const checks = [
    ["MaxMind", !!((data.maxmind && (data.maxmind.Country || data.maxmind.ASN)) ||
                   (data.maxmindEn && (data.maxmindEn.Country || data.maxmindEn.ASN)))],
    data.ippureMismatch ? null : ["IPPure", !!(data.ippure && normIP(data.ippure.ip))],
    ["ipapi", !!(data.ipapi && normIP(data.ipapi.ip))],
    ["IPinfo", !!(data.ipinfo && data.ipinfo.data)],
    ["IPWhois", !!(data.ipwhois && data.ipwhois.success !== false && data.ipwhois.ip)],
    ["IP2Location", !!getIp2(data)],
    ["Scamalytics", !!(data.scamalytics && num(at(data.scamalytics, "scamalytics.scamalytics_score")) != null)],
    ["AbuseIPDB", !!(data.abuseipdb && data.abuseipdb.data &&
      (clean(data.abuseipdb.data.usageType) || num(data.abuseipdb.data.abuseConfidenceScore) != null))],
    ipqsSkipped ? null : ["IPQS", !!(data.ipqs && data.ipqs.success !== false && num(data.ipqs.fraud_score) != null)],
    ["ipdata", !!(data.ipdata && (data.ipdata.ip || data.ipdata.country_code))],
    ["proxycheck", !!proxycheckRecord(data.proxycheck)],
    ["ipregistry", !!(data.ipregistry && (at(data.ipregistry, "connection.type") || at(data.ipregistry, "security.is_vpn") != null))],
    ["DB-IP", !!parseDbip(data.dbip)]
  ].filter(Boolean);
  if ("ipApiCom" in data) checks.push(["ip-api", !!(data.ipApiCom && data.ipApiCom.status === "success")]);
  return {
    total: checks.length,
    success: checks.filter((c) => c[1]).map((c) => c[0]),
    failed: checks.filter((c) => !c[1]).map((c) => c[0]),
    skipped: ipqsSkipped ? ["IPQS（上游额度不足）"] : [],
    supplemental: data.ippureMismatch ? ["IPPure（分流出口 " + normIP(data.ippure.ip) + "）"] : []
  };
}

/* ---------- 渲染（照搬 MaYIHEI ipquality.js 排版代码，仅去掉媒体段与 Loon 滚动占位） ---------- */
function section(title, content) {
  return '<div style="font-size:8px;line-height:8px">&nbsp;</div>'
    + '<div>'
    + '<div style="color:#0A84FF;font-weight:700;font-size:15px;margin-bottom:9px">▌' + esc(title) + '</div>'
    + content + '</div>';
}
function infoLine(label, value) {
  return '<div style="margin-bottom:8px;line-height:1.4">'
    + '<span style="color:#8e8e93;font-size:12px">' + esc(label) + '</span>&nbsp;&nbsp;'
    + '<span style="font-weight:600">' + esc(value) + '</span>'
    + '</div>';
}
function mutedLine(value) {
  return '<div style="color:#8e8e93;font-size:11px;margin:5px 0;line-height:1.45">' + esc(value) + '</div>';
}
function riskColor(sev) {
  if (sev >= 4) return "#8e0000";
  if (sev >= 3) return "#ff3b30";
  if (sev >= 2) return "#ff9500";
  return "#00a67d";
}
function summaryCard(basic) {
  const asn = [basic.asn, basic.org].filter(Boolean).join(" · ");
  const nature = [basic.nature,
    basic.residential === true ? "住宅🏠" : basic.residential === false ? "非住宅🏢" : ""]
    .filter(Boolean).join(" · ");
  return '<div style="margin-bottom:16px">'
    + '<div style="font-size:24px;font-weight:800;line-height:1.15;letter-spacing:0.2px">' + esc(basic.ip) + '</div>'
    + (nature ? '<div style="margin-top:5px;color:#0A84FF;font-size:12px;font-weight:600">' + esc(nature) + '</div>' : "")
    + (basic.actual ? '<div style="margin-top:7px;font-size:14px;font-weight:600;line-height:1.35">' + esc(basic.actual) + '</div>' : "")
    + (basic.city ? '<div style="margin-top:2px;color:#8e8e93;font-size:12px;line-height:1.4">' + esc(basic.city) + '</div>' : "")
    + (asn ? '<div style="margin-top:5px;color:#8e8e93;font-size:11px;line-height:1.35">' + esc(asn) + '</div>' : "")
    + "</div>";
}
function renderBasic(basic) {
  const rows = [
    ["来源", basic.source], ["网段", basic.route], ["时区", basic.tz],
    ["注册地", basic.registered], ["坐标", basic.coords]
  ].filter((r) => r[1]);
  return rows.length ? rows.map((r) => infoLine(r[0], r[1])).join("") : mutedLine("无可验证的基础信息");
}
function renderTypeList(rows) {
  if (!rows.length) return mutedLine("本次没有可验证的网络类型");
  return rows.map((row) => {
    const details = [];
    if (row.usage) details.push('<span style="color:#8e8e93">使用</span>&nbsp;' + esc(row.usage));
    if (row.company) details.push('<span style="color:#8e8e93">公司</span>&nbsp;' + esc(row.company));
    return '<div style="margin-bottom:11px">'
      + '<div style="font-weight:700">' + esc(row.name) + '</div>'
      + '<div style="margin-top:2px;font-size:12px;line-height:1.5">' + details.join("<br/>") + '</div>'
      + "</div>";
  }).join("");
}
function renderRiskList(rows) {
  const available = rows.filter((r) => r.available);
  const unavailable = rows.filter((r) => !r.available).map((r) => r.name);
  const body = available.map((row) => {
    const color = riskColor(row.severity);
    return '<div style="margin-bottom:9px">'
      + '<span style="color:' + color + ';font-size:11px">●</span>&nbsp;'
      + '<span style="font-weight:700">' + esc(row.name) + '</span>&nbsp;&nbsp;'
      + '<span style="color:' + color + ';font-weight:600">' +
        esc([row.detail, row.label].filter(Boolean).join(" · ")) + '</span>'
      + "</div>";
  }).join("");
  const missing = unavailable.length ? mutedLine("本次未返回：" + unavailable.join("、")) : "";
  return (body || mutedLine("本次没有可验证的风险评分")) + missing;
}
function renderFactorCards(sources) {
  if (!sources.length) return mutedLine("本次没有可验证的风险标记");
  const ORDER = ["IP2Location", "ipregistry", "IPinfo", "ip-api", "ipapi", "IPQS", "Scamalytics", "ipdata", "DB-IP"];
  const sorted = sources.slice().sort((a, b) => ORDER.indexOf(a.name) - ORDER.indexOf(b.name));
  return sorted.map((source) => {
    const hit = [], clear = [];
    Object.keys(source.checks).forEach((key) => {
      const v = boolOrNull(source.checks[key]);
      if (v === true) hit.push(key);
      if (v === false) clear.push(key);
    });
    const lines = [];
    if (hit.length) lines.push('<span style="color:#ff453a;font-weight:600">命中 ' + esc(hit.join("、")) + "</span>");
    if (clear.length) lines.push('<span style="color:#30d158">未命中 ' + esc(clear.join("、")) + "</span>");
    const title = source.country && source.country.length === 2
      ? source.name + " · " + flag(source.country) + " [" + source.country.toUpperCase() + "]"
      : source.name;
    return '<div style="margin-bottom:11px">'
      + '<div style="font-weight:700">' + esc(title) + '</div>'
      + '<div style="margin-top:2px;font-size:12px;line-height:1.5">' + lines.join("<br/>") + '</div>'
      + "</div>";
  }).join("");
}
function renderAudit(audit, probe) {
  const sourceStatus = "来源 " + audit.success.length + "/" + audit.total;
  const probeStatus = probe && probe.total
    ? "出口 " + probe.matched + "/" + probe.total + (probe.unique > 1 ? " · 存在分流差异" : " · 一致") : "";
  const summary = [sourceStatus, probeStatus].filter(Boolean).join("　");
  const missing = audit.failed.length
    ? mutedLine("未返回 · " + audit.failed.join("、")) : mutedLine("全部数据来源已返回");
  const skipped = audit.skipped && audit.skipped.length
    ? mutedLine("已跳过 · " + audit.skipped.join("、")) : "";
  const supplemental = audit.supplemental && audit.supplemental.length
    ? mutedLine("补充来源 · " + audit.supplemental.join("、")) : "";
  return infoLine("状态", summary) + missing + skipped + supplemental;
}
function render(ip, data) {
  const basic = buildBasic(ip, data);
  const types = buildTypes(data);
  const risks = buildRisks(data);
  const factors = buildFactors(data);
  const audit = buildAudit(data, risks.ipqsSkipped);
  const html = [
    '<div style="font-family:-apple-system,BlinkMacSystemFont;font-size:14px;line-height:1.5;text-align:left;overflow-wrap:anywhere">',
    '<div style="color:#8e8e93;font-size:11px;margin-bottom:10px">节点 · ' + esc(nodeName) + '</div>',
    summaryCard(basic),
    section("基础信息", renderBasic(basic)),
    section("IP 类型属性", renderTypeList(types)),
    section("风险评分", renderRiskList(risks.rows)),
    section("风险因素", renderFactorCards(factors)),
    section("数据状态", renderAudit(audit, data.probe)),
    "</div>"
  ].join("");
  $done({ title: "🔎 节点纯净度详情", htmlMessage: html });
}

/* ---------- 主流程 ---------- */
(async () => {
  if (!nodeName) {
    $done({ title: "🔎 节点纯净度", htmlMessage: '<p style="text-align:center;font-family:-apple-system;">🛑 未获取到节点名称，请在节点列表长按节点触发</p>' });
    return;
  }
  const discovery = await discoverIP();
  if (!discovery.ip) {
    $done({ title: "🔎 节点纯净度", htmlMessage: '<p style="text-align:center;font-family:-apple-system;">🛑 出口 IP 查询失败，节点可能不通</p>' });
    return;
  }
  const data = await collectDB(discovery.ip, discovery);
  render(discovery.ip, data);
})().catch((e) => {
  $done({ title: "🔎 节点纯净度", htmlMessage: '<p style="text-align:center;font-family:-apple-system;">🛑 查询失败：' + esc(e && e.message || e) + "</p>" });
});
