/* 节点纯净度详情 — IPPure 出口 IP 纯净度检测（event-interaction 任务，长按节点触发）
   清理整理：Muse — 2026-12-25
   原作者：ddgksf2013
   适配版本：未注明（原站链接已失效，按存档原版清理）
   说明：
   - 在 QX 节点列表长按节点触发，$environment.params 为节点名，作为 policy 走该节点查询
   - 查询 https://my.ippure.com/v1/info，展示 IP、ISP、ASN、位置、网络类型、欺诈值与风险等级

   任务行（手动添加到 task_local，远程 snippet 里的 task 不生效）：
   event-interaction https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/serverinfo.js, tag=节点纯净度详情, img-url=checkmark.shield.fill.system, enabled=true
*/
const nodeName = $environment.params;
const request = {
  url: "https://my.ippure.com/v1/info",
  headers: {
    "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1"
  },
  opts: { policy: nodeName },
  timeout: 5000
};

function flagEmoji(countryCode) {
  if (!countryCode) return "🌍";
  return String.fromCodePoint(...countryCode.toUpperCase().split("").map((c) => 127397 + c.charCodeAt()));
}

function riskLevel(score) {
  if (score <= 25) return "<font color='#28a745'>低风险 ✅</font>";
  if (score <= 50) return "<font color='#ffc107'>中风险 🟡</font>";
  if (score <= 75) return "<font color='#ff8c00'>高风险 ⚠️</font>";
  return "<font color='#dc3545'>极高风险 ‼️</font>";
}

function fail(msg) {
  $done({
    title: "🔎 IPPure 查询结果",
    htmlMessage: `<p style="text-align: center; font-family: -apple-system; font-size: large; font-weight: bold;">🛑 ${msg}</p>`
  });
}

$task.fetch(request).then(
  (resp) => {
    try {
      const info = JSON.parse(resp.body);
      let location = `${flagEmoji(info.countryCode)} ${info.countryCode || "N/A"}`;
      if (info.region) location += ` - ${info.region}`;
      if (info.city) location += ` - ${info.city}`;
      const score = info.fraudScore || 0;
      const rows = [
        ["IP", info.ip || "N/A"],
        ["ISP", info.asOrganization || "N/A"],
        ["ASN", info.asn ? `AS${info.asn}` : "N/A"],
        ["位置", location],
        ["类型", info.isResidential ? "住宅网络 🏠" : "数据中心 🏢"],
        ["欺诈值", `${score} 分`],
        ["风险等级", riskLevel(score)]
      ];
      let html = '<div style="text-align: center; font-family: -apple-system; font-size: 15px; line-height: 1.5;">';
      html += '<hr style="margin: 10px 0; border: 0; border-top: 1px solid #ddd;"/>';
      rows.forEach(([k, v]) => {
        html += `<b><font color="#888">${k} : </font></b><font color="#000">${v}</font><br/>`;
      });
      html += '<hr style="margin: 10px 0; border: 0; border-top: 1px solid #ddd;"/>';
      html += `<font color="#6959CD"><b>节点</b> ➟ ${nodeName}</font></div>`;
      $done({ title: "    🔎 IPPure 节点详情", htmlMessage: html });
    } catch (e) {
      fail("解析失败");
    }
  },
  () => fail("查询超时")
);
