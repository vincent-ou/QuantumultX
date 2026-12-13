/* B站分享抓包调试 — 记录 share 请求形状（凭据打码）/ 清理整理：Muse */
const u = $request.url;
const masked = u.replace(/(csrf|access_key)=[^&]+/g, "$1=***");
console.log("[bilibili-debug] " + $request.method + " " + masked);
console.log("[bilibili-debug] headers=" + Object.keys($request.headers || {}).join(","));
if ($request.body) console.log("[bilibili-debug] body=" + String($request.body).replace(/(csrf|access_key)=[^&]+/g, "$1=***").slice(0, 300));
$done({});
