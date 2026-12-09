/* 易截图网页版 — 调试抓包（记录会员接口返回，不改任何数据）
   清理整理：Muse — 2026-12-09
   原作者：易截图（1jietu） / 适配版本：网页版 app.1jietu.link
   [rewrite_local]
   ^https://app\.1jietu\.link/v1/members/(me|me/heartbeat|types) url script-response-body https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/yijietuweb-debug.js
   [mitm]
   hostname = app.1jietu.link
*/

const url = $request.url;
let body = $response.body || "";
console.log("=== YiJieTuWeb DEBUG ===");
console.log("URL: " + url);
console.log("STATUS: " + $response.status);
console.log("BODY: " + body.slice(0, 8000));
$notify("易截图网页版抓包", url.split("/v1/")[1] || url, "已记录到 QX 脚本日志，截图发我");
$done({});
