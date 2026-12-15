/*
拼多多 — 评论区视频直链抓取
原作者：Muse
适配版本：拼多多 App（2026-12-16）
清理整理：Muse — 2026-12-16
说明：开规则后在拼多多打开评论区视频播放，脚本截到视频直链发通知，点通知打开直链；日志在脚本记录底部中间铅笔分类搜 pinduoduo
[rewrite_local]
^https://video[^/]*\.pddpic\.com/ url script-request-header https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/pinduoduo.js
^https://[^/]*\.(pinduoduo|yangkeduo|pddpic)\.com/.*\.(mp4|m3u8|mov)(\?|$) url script-request-header https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/pinduoduo.js
[mitm]
hostname = *.pinduoduo.com, *.yangkeduo.com, *.pddpic.com
*/
(function () {
  var url = ($request && $request.url) || "";
  var isVideoHost = /^https:\/\/video[^/]*\.pddpic\.com\//i.test(url);
  var isVideoFile = /\.(mp4|m3u8|mov)(\?|$)/i.test(url);
  if (isVideoHost || isVideoFile) {
    console.log("[pinduoduo] video: " + url);
    var now = Date.now();
    var last = null;
    try { last = JSON.parse($prefs.valueForKey("pdd_last_video") || "null"); } catch (e) { last = null; }
    if (typeof last === "string") last = { url: last, ts: 0 };
    var sameRecent = last && last.url === url && now - (last.ts || 0) < 60000;
    if (!sameRecent) {
      $prefs.setValueForKey(JSON.stringify({ url: url, ts: now }), "pdd_last_video");
      if (typeof $notify !== "undefined") $notify("拼多多视频", "已抓到直链", url, { "open-url": url });
    }
  }
  $done({});
})();
