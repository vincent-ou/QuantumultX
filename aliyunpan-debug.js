/*
阿里云盘 — 领取奖励抓包调试（临时，抓完即删）
原作者：Muse
适配版本：2026-12-11
清理整理：Muse — 2026-12-11

说明：v1 领取接口已返回 403「请升级最新客户端访问」，本调试脚本记录 App 实际领取奖励时调用的接口（只记路径、请求头名、请求体，令牌打码），抓完按真实接口修正式版。
*/

if (typeof $request !== "undefined") {
  const url = $request.url || "";
  if (url.indexOf("/activity/") !== -1) {
    const headers = $request.headers || {};
    const names = Object.keys(headers).join(",");
    const ua = headers["User-Agent"] || headers["user-agent"] || "";
    console.log("[aliyunpan-debug] " + ($request.method || "") + " " + url);
    console.log("[aliyunpan-debug] headers: " + names);
    console.log("[aliyunpan-debug] UA: " + ua);
    console.log("[aliyunpan-debug] body: " + ($request.body || "(empty)"));
    if (typeof $notify !== "undefined") $notify("阿里云盘抓包", "已记录一条活动请求", url.split("?")[0]);
  }
  $done({});
} else {
  $done();
}
