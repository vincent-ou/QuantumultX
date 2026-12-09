/* 易截图网页版 — 解锁 VIP（改写会员资料 type/typeActive/typeExpiresAt）
   清理整理：Muse — 2026-12-09
   原作者：易截图（1jietu） / 适配版本：网页版 app.1jietu.link（2026-12-09 抓包）
   [rewrite_local]
   ^https://app\.1jietu\.link/v1/members/me$ url script-response-body https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/yijietuweb.js
   [mitm]
   hostname = app.1jietu.link
*/

let body = $response.body || "";
try {
  const obj = JSON.parse(body);
  if (obj && typeof obj === "object" && obj.typeActive !== true) {
    obj.type = {
      id: "70ebe4f8-c2e7-411d-8946-53e25a4f8aae",
      code: "vip",
      name: "VIP",
      priceCents: 0,
      maxDevices: null,
      noWatermark: true,
      syncData: true,
      sortOrder: 1,
      isActive: true,
      createdAt: "2026-11-27T07:33:30.084Z",
      updatedAt: "2026-12-08T15:29:28.357Z"
    };
    obj.typeActive = true;
    obj.typeExpiresAt = "2099-09-09T00:00:00.000Z";
    obj.syncData = true;
    body = JSON.stringify(obj);
  }
} catch (e) {}
$done({ body });
