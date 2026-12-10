/* 喵喵iOS 签到抓包 — 记录 admin-ajax 请求体/响应体到脚本日志
   清理整理：Muse — 调试用，抓完删除
   原作者：Muse
   适配版本：mmios.net（2026-12-10）
   [rewrite_local]
   ^https://www\.mmios\.net/wp-admin/admin-ajax\.php url script-request-body https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/miaomiaoios-debug.js
   ^https://www\.mmios\.net/wp-admin/admin-ajax\.php url script-response-body https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/miaomiaoios-debug.js
   [mitm]
   hostname = www.mmios.net
*/
if (typeof $request !== "undefined" && $request.body) {
  console.log("[mmios-capture] REQ " + $request.body);
}
if (typeof $response !== "undefined" && $response.body) {
  console.log("[mmios-capture] RESP " + String($response.body).slice(0, 800));
}
$done({});
