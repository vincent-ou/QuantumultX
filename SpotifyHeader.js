/* Spotify — 删除配置接口请求的 If-None-Match 请求头（配合 Spotify.snippet 使用）
 * 清理整理：Muse — 2026-12-29 由 Reukix 的 Surge 模块转 Quantumult X 原生；对应原模块 Header Rewrite
 * 原作者：Reukix
 * 适配版本：2026.12.24.1（模块版本，2026-12-24）
 * [mitm] hostname = spclient.wg.spotify.com, *spclient.spotify.com, *-spclient.wg.spotify.com
 */

let headers = $request.headers;
for (const key of Object.keys(headers)) {
  if (key.toLowerCase() === "if-none-match") delete headers[key];
}
$done({ headers });
