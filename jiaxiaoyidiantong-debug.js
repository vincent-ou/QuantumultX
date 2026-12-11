/* 驾校一点通 — 抓包调试（只打日志，不改数据；抓完删除）
 * [rewrite_local]
 * ^https://[a-z0-9.-]*jxedt\.com/ url script-response-body https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/jiaxiaoyidiantong-debug.js
 * [mitm] hostname = *.jxedt.com
 */

(function () {
  var url = $request.url || "";
  // 只记会员卡相关接口，减少记录噪音
  if (!/(wallet|myPage|checkRights|getPageInitInfo|getUserRightsLabelSummary|userInfo|member|record\/(download|upload)|questionBank|getQuestionInfo|rights|vip|score\/get|camp|live|topic|train|function)/i.test(url)) { $done({}); return; }
  var path = url.replace(/^https?:\/\/[^/]+/, "").split("?")[0];
  var host = (url.match(/^https?:\/\/([^/]+)/) || [])[1] || "";
  var body = $response.body || "";
  var info = "";
  try {
    var obj = JSON.parse(body);
    function keys(o, depth) {
      if (!o || typeof o !== "object" || depth > 2) return "";
      if (Array.isArray(o)) return "[" + o.length + "]" + (o.length ? keys(o[0], depth + 1) : "");
      return "{" + Object.keys(o).slice(0, 20).map(function (k) {
        var v = o[k];
        var sub = (v && typeof v === "object") ? keys(v, depth + 1) : "";
        var val = "";
        if (typeof v === "string" && v.length <= 24) val = "=" + v;
        if (typeof v === "number" || typeof v === "boolean") val = "=" + v;
        return k + val + sub;
      }).join(",") + "}";
    }
    info = keys(obj, 0);
  } catch (e) {
    info = "(non-json, " + body.length + " chars)";
  }
  console.log("[jxydt-debug] " + $response.statusCode + " " + host + path + " " + info);
  // rights/checkRights 额外打第一项完整字段（看 enable/status 的真实形状）
  if (path.indexOf("/rights/checkRights") >= 0) {
    try {
      var r0 = JSON.parse(body).result.rights;
      var first = Array.isArray(r0) ? r0[0] : r0[Object.keys(r0)[0]];
      console.log("[jxydt-debug] rights[0]=" + JSON.stringify(first).slice(0, 600));
    } catch (e) { console.log("[jxydt-debug] rights parse fail"); }
  }
  $done({});
})();
