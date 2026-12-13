/* B站抓包调试 — 记录 bilibili 请求头形状 / 清理整理：Muse */
const h = $request.headers || {};
const cookie = h["Cookie"] || h["cookie"] || "";
console.log("[bilibili-debug] " + $request.method + " " + $request.url + " cookieLen=" + cookie.length + " hasSESSDATA=" + /SESSDATA=/.test(cookie) + " hasJct=" + /bili_jct=/.test(cookie));
$done({});
