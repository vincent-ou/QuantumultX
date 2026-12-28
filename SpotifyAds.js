/* Spotify 广告接口 — 本地回空广告/空响应，对应原模块 Map Local（配合 Spotify.snippet 使用）
 * 清理整理：Muse — 2026-12-29 由 Reukix 的 Surge 模块转 Quantumult X 原生；script-echo-response 本地响应
 * 原作者：Reukix
 * 适配版本：2026.12.24.1（模块版本，2026-12-24）
 * [mitm] hostname = spclient.wg.spotify.com, *spclient.spotify.com, *-spclient.wg.spotify.com
 */

const url = $request.url || "";
if (/\/ads\/v\d+\/ads\/?(?:\?[^#]*)?$/.test(url)) {
  $done({
    status: "HTTP/1.1 200 OK",
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    body: "{\"pod\":{}}",
  });
} else {
  $done({
    status: "HTTP/1.1 200 OK",
    headers: { "Cache-Control": "no-cache", "Content-Length": "0" },
    body: "",
  });
}
