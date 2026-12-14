/* RE0 抓包调试 — 记录 re0.me 请求形状（凭据打码）/ 清理整理：Muse */
const h = $request.headers || {};
console.log("[re0-debug] " + $request.method + " " + $request.url + " headers=" + Object.keys(h).join(",") + " bodyLen=" + String($request.body || "").length);
$done({});
