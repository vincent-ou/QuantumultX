/* RE0 抓包调试 — 记录 re0.me 及子域请求形状，POST 完整请求只存本机
原作者：Muse
适配版本：re0.me（2026-12-15）
清理整理：Muse — 2026-12-15

说明：
- 2026-12-14 签到成功但请求没进 RE0.snippet 规则，旧调试版只看 re0.me 本域、只记请求头名字，明天再抓可能又白等一天
- 本版放宽到 re0.me 全部子域，日志带 Next-Action / Content-Type / 请求体形状（长串打码）
- 2026-12-15 修复存活日志：QX 的 body 类重写在请求体为空时不执行，开账号页的 GET 只有 script-request-body 规则不会出日志；snippet 已加 script-request-header 规则出存活日志，POST 完整请求仍由 script-request-body 规则存本机（请求体为空时不存，避免同一 POST 在请求头阶段存一份空体）
- 所有 POST 的完整请求存本机 re0_debug_posts（最多 10 条，含 Cookie，只存手机本地不进仓库），抓到后改正式版直接取存档重放，不用再手动签一次
- 点签到前先打开账号页，脚本记录搜 re0-debug 有日志才说明规则活着，再点签到
*/
(function () {
  var STORE_KEY = "re0_debug_posts";
  var MAX_KEEP = 10;

  function headerGet(headers, name) {
    var lower = name.toLowerCase();
    for (var k in headers) {
      if (k.toLowerCase() === lower) {
        var v = headers[k];
        return Array.isArray(v) ? v.join(", ") : String(v);
      }
    }
    return "";
  }

  function maskLong(s) {
    return String(s).replace(/[A-Za-z0-9_\-+/=]{24,}/g, function (m) {
      return m.slice(0, 6) + "***(" + m.length + ")";
    });
  }

  function bodyShape(body) {
    if (!body) return "(empty)";
    try {
      var obj = JSON.parse(body);
      if (obj && typeof obj === "object") return "json keys=" + Object.keys(obj).join(",");
    } catch (e) { /* 非 JSON 看截断原文 */ }
    return maskLong(body.slice(0, 160));
  }

  var method = ($request.method || "GET").toUpperCase();
  var url = $request.url || "";
  var headers = $request.headers || {};
  var body = $request.body || "";
  var action = headerGet(headers, "Next-Action");
  var ctype = headerGet(headers, "Content-Type");

  console.log("[re0-debug] " + method + " " + url +
    " nextAction=" + (action ? action.slice(0, 8) + "***" : "-") +
    " contentType=" + (ctype || "-") +
    " bodyLen=" + body.length +
    " body=" + bodyShape(body));

  if (method === "POST" && body) {
    var list = [];
    try { list = JSON.parse($prefs.valueForKey(STORE_KEY) || "[]"); } catch (e) { list = []; }
    if (!Array.isArray(list)) list = [];
    var dup = list.some(function (r) { return r.url === url && r.body === body; });
    if (!dup) {
      list.push({ url: url, method: method, headers: headers, body: body, capturedAt: Date.now() });
      while (list.length > MAX_KEEP) list.shift();
      $prefs.setValueForKey(JSON.stringify(list), STORE_KEY);
    }
    if (action || /checkin|签到/i.test(url + " " + body)) {
      console.log("[re0-debug] POST 已存本机 #" + list.length + " " + url);
      if (typeof $notify !== "undefined") {
        $notify("RE0调试", "已存下POST请求", url + "（完整请求只存本机，截图脚本记录发我即可）");
      }
    }
  }
  $done({});
})();
