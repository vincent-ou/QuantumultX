/* B站每日任务 — 登录/观看/分享/投币/银瓜子自动完成（网页 Cookie 路线，随机延迟防封）
   清理整理：Muse — 以 ClydeTime 底本改造：去充电、分享投币走网页接口、分享带 WBI 签名、补 -412/-352 退避、单账号
   原作者：ClydeTime
   适配版本：未注明
   [rewrite_local]
   ^https://api\.bilibili\.com/x/(member/web/exp/reward|web-interface/nav) url script-request-header https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/bilibili.js
   [task_local]
   5 10,20 * * * https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/bilibili.js, tag=B站每日任务, enabled=true, img-url=https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/icons/bilibili.png
   [mitm]
   hostname = api.bilibili.com
*/
const PREF = {
  cookie: "bilibili_cookie",
  ua: "bilibili_ua",
  last: "bilibili_last_task_date",
  delay: "bilibili_delay",
  coinOn: "bilibili_coin_on",
  coinNum: "bilibili_coin_num",
  silverOn: "bilibili_silver_on",
  gaia: "bilibili_gaia_enrolled"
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
    // 保留已激活的设备指纹字段，避免重抓覆盖掉 gaia 档案绑定；
    // gaia 已上报时已上报的 buvid3/buvid4/_uuid 优先于 Safari 自带的（后者上报会被判 130212）
    const enrolled = prefGet(PREF.gaia) === "true";
    for (const f of ["buvid3", "buvid4", "b_nut", "_uuid"]) {
      const oldV = cookieField(old, f);
      if (!oldV) continue;
      if (enrolled && f !== "b_nut") {
        cookie = cookie.replace(new RegExp("(?:^|;\\s*)" + f + "=[^;]*"), "").replace(/^;\s*/, "");
        cookie += "; " + f + "=" + oldV;
      } else if (!cookieField(cookie, f)) cookie += "; " + f + "=" + oldV;
    }
    if (old !== cookie) {
      // buvid3 变了 = 换了设备指纹，旧 gaia 档案不适用，清标记下次重新上报
      if (cookieField(old, "buvid3") && cookieField(old, "buvid3") !== cookieField(cookie, "buvid3")) {
        prefSet(PREF.gaia, "");
      }
      prefSet(PREF.cookie, cookie);
      if (ua) prefSet(PREF.ua, ua);
      notify("Cookie 已抓到", old ? "Cookie 已更新，每日任务继续有效" : "每日任务已就绪，10:05 首次运行");
    }
  }
  $done({});
}

// ---------- HTTP ----------
let COOKIE = "", UA = DEFAULT_UA, CSRF = "";
function req(method, url, body, extraHeaders) {
  const headers = Object.assign({
    "Cookie": COOKIE,
    "User-Agent": UA,
    "Referer": "https://www.bilibili.com/",
    "Origin": "https://www.bilibili.com",
    "Accept-Language": "zh-CN,zh;q=0.9"
  }, extraHeaders || {});
  if (method === "POST" && !headers["Content-Type"]) headers["Content-Type"] = "application/x-www-form-urlencoded";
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


// ---------- gaia 设备档案上报（spi 生成的 buvid 无档案，分享 -403；上报一次激活） ----------
const GAIA_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36 Edg/151.0.0.0";
const GAIA_PAYLOAD_TEMPLATE = "{\"3064\":1,\"5062\":\"1789442985458\",\"03bf\":\"https%3A%2F%2Fwww.bilibili.com%2F\",\"39c8\":\"333.1007.fp.risk\",\"34f1\":\"\",\"d402\":\"\",\"654a\":\"\",\"6e7c\":\"801x956\",\"3c43\":{\"2673\":0,\"5766\":24,\"6527\":0,\"7003\":1,\"807e\":1,\"b8ce\":\"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36 Edg/151.0.0.0\",\"641c\":0,\"07a4\":\"zh-CN\",\"1c57\":32,\"0bd0\":6,\"748e\":[1920,1080],\"d61f\":[1920,1032],\"fc9d\":-480,\"6aa9\":\"Asia/Shanghai\",\"75b8\":1,\"3b21\":1,\"8a1c\":0,\"d52f\":\"not available\",\"adca\":\"Win32\",\"80c9\":[[\"PDF Viewer\",\"Portable Document Format\",[[\"application/pdf\",\"pdf\"],[\"text/pdf\",\"pdf\"]]],[\"Chrome PDF Viewer\",\"Portable Document Format\",[[\"application/pdf\",\"pdf\"],[\"text/pdf\",\"pdf\"]]],[\"Chromium PDF Viewer\",\"Portable Document Format\",[[\"application/pdf\",\"pdf\"],[\"text/pdf\",\"pdf\"]]],[\"Microsoft Edge PDF Viewer\",\"Portable Document Format\",[[\"application/pdf\",\"pdf\"],[\"text/pdf\",\"pdf\"]]],[\"WebKit built-in PDF\",\"Portable Document Format\",[[\"application/pdf\",\"pdf\"],[\"text/pdf\",\"pdf\"]]]],\"13ab\":\"4PqbAAAAAElFTkSuQmCC\",\"bfe9\":\"//TgNIfAAAAAZJREFUAwBde+3wgcxEHQAAAABJRU5ErkJggg==\",\"a3c1\":[\"extensions:ANGLE_instanced_arrays;EXT_blend_minmax;EXT_clip_control;EXT_color_buffer_half_float;EXT_depth_clamp;EXT_disjoint_timer_query;EXT_float_blend;EXT_frag_depth;EXT_polygon_offset_clamp;EXT_shader_texture_lod;EXT_texture_compression_bptc;EXT_texture_compression_rgtc;EXT_texture_filter_anisotropic;EXT_texture_mirror_clamp_to_edge;EXT_sRGB;KHR_parallel_shader_compile;OES_element_index_uint;OES_fbo_render_mipmap;OES_standard_derivatives;OES_texture_float;OES_texture_float_linear;OES_texture_half_float;OES_texture_half_float_linear;OES_vertex_array_object;WEBGL_blend_func_extended;WEBGL_color_buffer_float;WEBGL_compressed_texture_s3tc;WEBGL_compressed_texture_s3tc_srgb;WEBGL_debug_renderer_info;WEBGL_debug_shaders;WEBGL_depth_texture;WEBGL_draw_buffers;WEBGL_lose_context;WEBGL_multi_draw;WEBGL_polygon_mode\",\"webgl aliased line width range:[1, 1]\",\"webgl aliased point size range:[1, 1024]\",\"webgl alpha bits:8\",\"webgl antialiasing:yes\",\"webgl blue bits:8\",\"webgl depth bits:24\",\"webgl green bits:8\",\"webgl max anisotropy:16\",\"webgl max combined texture image units:32\",\"webgl max cube map texture size:16384\",\"webgl max fragment uniform vectors:1024\",\"webgl max render buffer size:16384\",\"webgl max texture image units:16\",\"webgl max texture size:16384\",\"webgl max varying vectors:30\",\"webgl max vertex attribs:16\",\"webgl max vertex texture image units:16\",\"webgl max vertex uniform vectors:4095\",\"webgl max viewport dims:[32767, 32767]\",\"webgl red bits:8\",\"webgl renderer:WebKit WebGL\",\"webgl shading language version:WebGL GLSL ES 1.0 (OpenGL ES GLSL ES 1.0 Chromium)\",\"webgl stencil bits:0\",\"webgl vendor:WebKit\",\"webgl version:WebGL 1.0 (OpenGL ES 2.0 Chromium)\",\"webgl unmasked vendor:Google Inc. (NVIDIA)\",\"webgl unmasked renderer:ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Laptop GPU (0x00002520) Direct3D11 vs_5_0 ps_5_0, D3D11)\",\"webgl vertex shader high float precision:23\",\"webgl vertex shader high float precision rangeMin:127\",\"webgl vertex shader high float precision rangeMax:127\",\"webgl vertex shader medium float precision:23\",\"webgl vertex shader medium float precision rangeMin:127\",\"webgl vertex shader medium float precision rangeMax:127\",\"webgl vertex shader low float precision:23\",\"webgl vertex shader low float precision rangeMin:127\",\"webgl vertex shader low float precision rangeMax:127\",\"webgl fragment shader high float precision:23\",\"webgl fragment shader high float precision rangeMin:127\",\"webgl fragment shader high float precision rangeMax:127\",\"webgl fragment shader medium float precision:23\",\"webgl fragment shader medium float precision rangeMin:127\",\"webgl fragment shader medium float precision rangeMax:127\",\"webgl fragment shader low float precision:23\",\"webgl fragment shader low float precision rangeMin:127\",\"webgl fragment shader low float precision rangeMax:127\",\"webgl vertex shader high int precision:0\",\"webgl vertex shader high int precision rangeMin:31\",\"webgl vertex shader high int precision rangeMax:30\",\"webgl vertex shader medium int precision:0\",\"webgl vertex shader medium int precision rangeMin:31\",\"webgl vertex shader medium int precision rangeMax:30\",\"webgl vertex shader low int precision:0\",\"webgl vertex shader low int precision rangeMin:31\",\"webgl vertex shader low int precision rangeMax:30\",\"webgl fragment shader high int precision:0\",\"webgl fragment shader high int precision rangeMin:31\",\"webgl fragment shader high int precision rangeMax:30\",\"webgl fragment shader medium int precision:0\",\"webgl fragment shader medium int precision rangeMin:31\",\"webgl fragment shader medium int precision rangeMax:30\",\"webgl fragment shader low int precision:0\",\"webgl fragment shader low int precision rangeMin:31\",\"webgl fragment shader low int precision rangeMax:30\"],\"6bc5\":\"Google Inc. (NVIDIA)~ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Laptop GPU (0x00002520) Direct3D11 vs_5_0 ps_5_0, D3D11)\",\"ed31\":0,\"72bd\":0,\"097b\":0,\"52cd\":[10,0,0],\"a658\":[\"Arial\",\"Arial Black\",\"Arial Narrow\",\"Calibri\",\"Cambria\",\"Cambria Math\",\"Comic Sans MS\",\"Consolas\",\"Courier\",\"Courier New\",\"Georgia\",\"Helvetica\",\"Impact\",\"Lucida Console\",\"Lucida Sans Unicode\",\"Microsoft Sans Serif\",\"MS Gothic\",\"MS PGothic\",\"MS Sans Serif\",\"MS Serif\",\"Palatino Linotype\",\"Segoe Print\",\"Segoe Script\",\"Segoe UI\",\"Segoe UI Light\",\"Segoe UI Semibold\",\"Segoe UI Symbol\",\"Tahoma\",\"Times\",\"Times New Roman\",\"Trebuchet MS\",\"Verdana\",\"Wingdings\"],\"d02f\":\"124.04347527516074\"},\"54ef\":\"{\\\"b_ut\\\":\\\"5\\\",\\\"home_version\\\":\\\"V8\\\",\\\"in_new_ab\\\":true,\\\"ab_version\\\":{\\\"for_ai_home_version\\\":\\\"V8\\\",\\\"rcmd_timeout_config\\\":\\\"550\\\"},\\\"ab_split_num\\\":{\\\"for_ai_home_version\\\":111,\\\"rcmd_timeout_config\\\":65},\\\"uniq_page_id\\\":\\\"682530328781\\\",\\\"is_modern\\\":true}\",\"8b94\":\"\",\"df35\":\"73A2A10D2-D1052-10D3C-2978-10AFBB4A27D91021955infoc\",\"07a4\":\"zh-CN\",\"5f45\":null,\"db46\":0}";
function genDeviceUuid() {
  const hex = () => Math.floor(Math.random() * 65536).toString(16).padStart(4, "0").toUpperCase();
  const h = () => hex() + hex();
  return (h() + hex().slice(0,1)) + "-" + hex() + "-" + hex() + hex().slice(0,1) + "-" + hex() + "-" + h() + hex() + randInt(100000, 999999) + "infoc";
}
async function ensureGaiaEnrolled(force) {
  // 上游（BiliBiliToolPro）只给 spi 新生成的 buvid3 + 新 _uuid 上报建档；
  // 拿浏览器已有的 buvid3/_uuid 去报会被判 130212（真机实测）。所以未建档/强制时
  // 一律换新 buvid + 新 _uuid 上报，成功后这套指纹存回 Cookie 供分享使用。
  if (!force && prefGet(PREF.gaia) === "true") { log("gaia 已上报过，跳过"); return true; }
  log(force ? "gaia 强制换新指纹再上报" : "gaia 未上报，换新指纹上报设备档案");
  if (!await ensureBuvid(true)) { log("gaia 上报失败：buvid 取不到"); return false; }
  const uuid = genDeviceUuid();
  let payload;
  try {
    const p = JSON.parse(GAIA_PAYLOAD_TEMPLATE);
    p["5062"] = String(Date.now());
    p["03bf"] = "https%3A%2F%2Fwww.bilibili.com%2F";
    p["39c8"] = "333.1007.fp.risk";
    p["df35"] = uuid;
    // 上游同款扰动：屏幕档位 + canvas 尾部随机，避免多设备指纹完全一致
    const fp = p["3c43"];
    const screens = [[1920,1080,1048],[1600,900,868],[1536,864,832],[1440,900,868],[2560,1440,1408]];
    const s = screens[randInt(0, screens.length - 1)];
    fp["748e"] = [s[0], s[1]];
    fp["d61f"] = [s[0], s[2]];
    const perturb = (v) => {
      const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
      const chars = String(v).split("");
      for (let i = Math.max(0, chars.length - 16); i < chars.length; i++) {
        if (chars[i] !== "=") chars[i] = alphabet[randInt(0, alphabet.length - 1)];
      }
      return chars.join("");
    };
    fp["13ab"] = perturb(fp["13ab"]);
    fp["bfe9"] = perturb(fp["bfe9"]);
    payload = JSON.stringify(p);
  } catch (e) { return false; }
  const parts = [];
  for (const f of ["buvid3", "buvid4", "b_nut"]) {
    const v = cookieField(COOKIE, f); if (v) parts.push(f + "=" + v);
  }
  parts.push("_uuid=" + uuid);
  const r = await req("POST", "https://api.bilibili.com/x/internal/gaia-gateway/ExClimbWuzhi",
    JSON.stringify({ payload: payload }),
    { "Cookie": parts.join("; "), "User-Agent": GAIA_UA, "Content-Type": "application/json; charset=utf-8" });
  if (r && r.json && r.json.code === 0) {
    COOKIE = COOKIE.replace(/;\s*_uuid=[^;]*/g, "") + "; _uuid=" + uuid;
    prefSet(PREF.cookie, COOKIE);
    prefSet(PREF.gaia, "true");
    log("gaia 设备档案已上报激活");
    return true;
  }
  log("gaia 上报失败" + (r && r.json ? "（" + r.json.code + (r.json.message ? " " + r.json.message : "") + "）" : "（无响应）"));
  return false;
}

// ---------- WBI 签名（share/add 缺签名返回 -403） ----------
// 纯 JS MD5（QX 无 crypto），标准 RFC 1321 算法
function md5hex(input) {
  const S = [7,12,17,22,7,12,17,22,7,12,17,22,7,12,17,22,
             5,9,14,20,5,9,14,20,5,9,14,20,5,9,14,20,
             4,11,16,23,4,11,16,23,4,11,16,23,4,11,16,23,
             6,10,15,21,6,10,15,21,6,10,15,21,6,10,15,21];
  const K = [];
  for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) >>> 0;
  // UTF-8 编码
  const bytes = [];
  const str = unescape(encodeURIComponent(String(input)));
  for (let i = 0; i < str.length; i++) bytes.push(str.charCodeAt(i) & 0xff);
  const bitLen = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  for (let i = 0; i < 8; i++) bytes.push(Math.floor(bitLen / Math.pow(2, 8 * i)) & 0xff);
  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  const rotl = (x, c) => ((x << c) | (x >>> (32 - c))) >>> 0;
  for (let off = 0; off < bytes.length; off += 64) {
    const M = [];
    for (let i = 0; i < 16; i++) {
      M[i] = (bytes[off + i * 4] | (bytes[off + i * 4 + 1] << 8) |
              (bytes[off + i * 4 + 2] << 16) | (bytes[off + i * 4 + 3] << 24)) >>> 0;
    }
    let A = a0, B = b0, C = c0, D = d0;
    for (let i = 0; i < 64; i++) {
      let F, g;
      if (i < 16) { F = (B & C) | (~B & D); g = i; }
      else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16; }
      else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; }
      else { F = C ^ (B | ~D); g = (7 * i) % 16; }
      F = (F + A + K[i] + M[g]) >>> 0;
      A = D; D = C; C = B;
      B = (B + rotl(F, S[i])) >>> 0;
    }
    a0 = (a0 + A) >>> 0; b0 = (b0 + B) >>> 0; c0 = (c0 + C) >>> 0; d0 = (d0 + D) >>> 0;
  }
  return [a0, b0, c0, d0].map((n) => {
    let out = "";
    for (let i = 0; i < 4; i++) out += ("0" + ((n >>> (8 * i)) & 0xff).toString(16)).slice(-2);
    return out;
  }).join("");
}
const MIXIN_KEY_ENC_TAB = [46,47,18,2,53,8,23,32,15,50,10,31,58,3,45,35,27,43,5,49,33,9,42,19,29,28,14,39,12,38,41,13,37,48,7,16,24,55,40,61,26,17,0,1,60,51,30,4,22,25,54,21,56,59,6,63,57,62,11,36,20,34,44,52];
function wbiKeyFromUrl(url) {
  const m = String(url || "").match(/\/([^\/]+)\.[a-zA-Z]+(?:\?.*)?$/);
  return m ? m[1] : "";
}
function wbiMixinKey(imgUrl, subUrl) {
  const orig = wbiKeyFromUrl(imgUrl) + wbiKeyFromUrl(subUrl);
  if (orig.length < 64) return "";
  return MIXIN_KEY_ENC_TAB.map((i) => orig[i]).join("").slice(0, 32);
}
function wbiSignQuery(params, mixinKey) {
  const p = Object.assign({}, params, { wts: Math.floor(Date.now() / 1000) });
  const query = Object.keys(p).sort().map((k) =>
    encodeURIComponent(k) + "=" + encodeURIComponent(String(p[k]).replace(/[!'()*]/g, ""))
  ).join("&");
  return query + "&w_rid=" + md5hex(query + mixinKey);
}
let WBI_MIXIN = "";
async function getWbiMixin() {
  if (WBI_MIXIN) return WBI_MIXIN;
  const nav = await getNav();
  if (nav && nav.wbi_img) WBI_MIXIN = wbiMixinKey(nav.wbi_img.img_url, nav.wbi_img.sub_url);
  return WBI_MIXIN;
}
async function doShare(v) {
  const base = "https://api.bilibili.com/x/web-interface/share/add";
  // 真请求形状（Ou Safari 桌面版 2026-12-13 抓包）：查询串带 locale/device 两参数，
  // body 顺序 aid/eab_x=2/ramval=0/source/ga/csrf
  const localeQuery = "x-bili-locale-json=" + encodeURIComponent(JSON.stringify({ c_locale: { language: "zh", script: "Hans" }, always_translate: false })) +
    "&x-bili-device-req-json=" + encodeURIComponent(JSON.stringify({ platform: "web", device: "pc", spmid: "333.788", mobi_app: "web_cn" }));
  const bodyParams = { aid: v.aid, eab_x: "2", ramval: "0", source: "web_normal", ga: "1", csrf: CSRF };
  const mixin = await getWbiMixin();
  const attempts = [];
  // 1) 真请求同款：无 WBI，locale/device 查询串 + eab_x=2/ramval=0，靠 gaia 档案过风控
  attempts.push(() => req("POST", base + "?" + localeQuery, form(bodyParams)));
  if (mixin) {
    attempts.push(() => req("POST", base + "?" + localeQuery + "&" + wbiSignQuery(bodyParams, mixin), form(bodyParams)));
    attempts.push(() => req("POST", base + "?" + localeQuery, wbiSignQuery(bodyParams, mixin)));
  }
  let r = null;
  for (let i = 0; i < attempts.length; i++) {
    if (i > 0) await humanGap();
    r = await attempts[i]();
    if (!r || !r.json) continue;
    if (r.json.code === 0 || isRisk(r.json.code)) return r;
    if (r.json.code !== -403) return r;
    log("分享 -403，换签名方式重试（" + (i + 1) + "/" + attempts.length + "）");
  }
  // 全 -403：强制再上报一次 gaia 档案后重试（标记已存在也上报；绝不换 buvid，换了档案就没了）
  if (r && r.json && r.json.code === -403 && await ensureGaiaEnrolled(true)) {
    await humanGap();
    r = await req("POST", base + "?" + localeQuery, form(bodyParams));
  }
  return r;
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
    notify("失败", "还没抓到 Cookie，Safari 打开 bilibili.com 登录一次再试");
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
  if (reward.code === -101) { notify("失败", "Cookie 已失效，Safari 打开 bilibili.com 重新登录抓一次"); $done(); return; }
  let st = reward.data || {};
  log("状态 login=" + !!st.login + " watch=" + !!st.watch + " share=" + !!st.share + " coins=" + (st.coins || 0));

  await ensureGaiaEnrolled();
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

  // 分享（网页路线 + WBI 签名）
  if (!risk && !st.share) {
    await humanGap();
    const r = await doShare(v);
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
