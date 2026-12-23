/*
PopVPN — 抓包调试（只记接口形状，不记凭据值）
原作者：Muse
适配版本：PopVPN 1.1.2（2026-12-23）
清理整理：Muse — 2026-12-23

[rewrite_local]
^https://(api|cfg)\.popvpn\.app/ url script-request-header https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/popvpn-debug.js
^https://(api|cfg)\.popvpn\.app/ url script-response-body https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/popvpn-debug.js

[mitm]
hostname = api.popvpn.app, cfg.popvpn.app
*/
function keysOf(o, depth) {
  if (!o || typeof o !== "object") return typeof o;
  if (Array.isArray(o)) return "array[" + o.length + "]" + (o.length && depth > 0 ? " of " + keysOf(o[0], depth - 1) : "");
  var ks = Object.keys(o);
  if (depth <= 0) return "{" + ks.join(",") + "}";
  return "{" + ks.map(function (k) { return k + ":" + keysOf(o[k], depth - 1); }).join(", ") + "}";
}
var url = ($request && $request.url) || "";
var path = url.replace(/^https:\/\/[^/]+/, "");
if (typeof $response !== "undefined") {
  var body = $response.body || "";
  var shape = "";
  try { shape = keysOf(JSON.parse(body), 2); } catch (e) { shape = "non-json head=" + body.slice(0, 80); }
  console.log("[popvpn-debug v1] RESP " + path + " HTTP " + $response.statusCode + " len=" + body.length + " " + shape.slice(0, 900));
  if (/connect|config|tunnel|envelope|servers/.test(path)) {
    $notify("PopVPN抓包", path, "HTTP " + $response.statusCode + " len=" + body.length);
  }
} else {
  console.log("[popvpn-debug v1] REQ " + (($request && $request.method) || "?") + " " + path);
}
$done({});
