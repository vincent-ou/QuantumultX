/*
拼多多 — 评论区视频直链抓取
原作者：Muse
适配版本：拼多多 App（2026-12-16）
清理整理：Muse — 2026-12-16
说明：开规则后在拼多多打开评论区视频播放，脚本截到 mp4/m3u8 直链发通知，点通知复制链接下载
*/
(function () {
  var url = ($request && $request.url) || "";
  if (/\.(mp4|m3u8)(\?|$)/i.test(url)) {
    console.log("[pinduoduo] video: " + url);
    var last = $prefs.valueForKey("pdd_last_video") || "";
    if (last !== url) {
      $prefs.setValueForKey(url, "pdd_last_video");
      if (typeof $notify !== "undefined") $notify("拼多多视频", "已抓到直链，点开复制", url, { "open-url": url });
    }
  }
  $done({});
})();
