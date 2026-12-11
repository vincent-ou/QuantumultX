/* 驾校一点通 — 会员权益解锁（字段级改写，保留服务端真实响应结构）
 * 原作者：superuv
 * 适配版本：未注明
 * 清理整理：Muse — 修复 batchCheckRights 被 checkRights 子串误匹配、整包替换改为字段级改写（App 新增字段不丢）、到期与剩余秒数动态计算、解析失败原样放行
 * [rewrite_local]
 * ^https://vipapi\.jxedt\.com/.*(batchCheckRights|checkRights|popRealExamProcess|getUserRightsLabelSummary|getPageInitInfo) url script-response-body https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/jiaxiaoyidiantong.js
 * [mitm] hostname = vipapi.jxedt.com
 */

(function () {
  var body = $response.body;
  var url = $request.url || "";
  var END_DATE = "2099-07-01";
  var END_TS = Date.UTC(2099, 6, 1) / 1000;

  function residual() {
    return String(Math.max(0, END_TS - Math.floor(Date.now() / 1000)));
  }

  // 权益对象：有 rightsType，或同时有 status 与 endTime
  function isRights(o) {
    return o && typeof o === "object" && !Array.isArray(o) &&
      (typeof o.rightsType === "string" || ("status" in o && "endTime" in o));
  }

  function patchRights(o) {
    o.status = "2";
    if ("endTime" in o) o.endTime = String(o.endTime).indexOf("到期") >= 0 ? END_DATE + "到期" : END_DATE;
    if ("beginTime" in o && !o.beginTime) o.beginTime = "2022-06-29";
    if ("residualSecond" in o) o.residualSecond = residual();
    if ("overdueSecond" in o) o.overdueSecond = "0";
    if ("deviceOverflow" in o) o.deviceOverflow = "0";
    if ("level" in o && !o.level) o.level = 1;
  }

  function walk(o) {
    if (!o || typeof o !== "object") return;
    if (isRights(o)) patchRights(o);
    if (Array.isArray(o)) { o.forEach(walk); return; }
    Object.keys(o).forEach(function (k) { walk(o[k]); });
  }

  var obj;
  try {
    obj = JSON.parse(body);
  } catch (e) {
    $done({}); // 非 JSON 原样放行，不让脚本报错拖垮页面
    return;
  }

  if (!obj || typeof obj !== "object" || !("result" in obj)) {
    $done({});
    return;
  }

  if (url.indexOf("popRealExamProcess") >= 0) {
    // 隐藏真考流程的付费弹窗，其余字段保留服务端原样
    if (obj.result && typeof obj.result === "object") obj.result.isShow = "0";
  } else if (url.indexOf("getUserRightsLabelSummary") >= 0) {
    if (obj.result && typeof obj.result === "object") {
      obj.result.userRightsLabelSummary = "500113,200113,201113,300113,301113,302113,400113,401113,100113,101113,102113";
    }
  } else {
    // checkRights / batchCheckRights / getPageInitInfo：遍历改写所有权益对象，
    // 覆盖服务端返回的每种 rightsType，不再写死清单
    walk(obj.result);
    obj.code = 0;
    if (!obj.msg) obj.msg = "ok";
  }

  $done({ body: JSON.stringify(obj) });
})();
