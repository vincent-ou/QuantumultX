/* 驾校一点通 — 会员权益解锁（字段级改写，保留服务端真实响应结构）
 * 原作者：superuv、Blueagle、Loner1024、89996462
 * 适配版本：未注明
 * 清理整理：Muse — 权益接口已迁到 vipapi.ksedt.com（2026-12-11 真机抓包确认），合并新旧两代接口：store 权益查验、答题技巧、3D 模拟试用、直播回放与考场视频门禁、自有广告瀑布流；权益对象遍历改写并补齐缺失权益键，到期与剩余秒数动态计算，解析失败原样放行，命中时打一行日志便于真机核对
 * ^https://vipapi\.(ksedt|jxedt)\.com/(store/(h5/)?(batchCheckRights|checkRights|checkRightsOnFunction)|rights/checkRights|store/vip/check|.*(popRealExamProcess|getUserRightsLabelSummary|getPageInitInfo)) url script-response-body https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/jiaxiaoyidiantong.js
 * ^https://kaoshiapi\.ksedt\.com/(sns/exam/getQuestionInfo|u3d/v2/conf|exam/place/video/list|realPlace/getResourceBycityId) url script-response-body https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/jiaxiaoyidiantong.js
 * ^https://op\.ksedt\.com/jxedtLive/h5/topicDetail url script-response-body https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/jiaxiaoyidiantong.js
 * ^https://richmanrules\.ksedt\.com/intellectWaterfall(Bidding)?/find url script-response-body https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/jiaxiaoyidiantong.js
 * [mitm] hostname = vipapi.ksedt.com, vipapi.jxedt.com, kaoshiapi.ksedt.com, op.ksedt.com, richmanrules.ksedt.com
 */

(function () {
  var body = $response.body;
  var url = $request.url || "";
  var path = url.replace(/^https?:\/\/[^/]+/, "").split("?")[0];
  // 到期取 10 年后：2099 的 residualSecond 约 23 亿秒，超过 32 位整数上限，
  // 客户端模型按 Int32 解析会失败报"网络不给力"（2026-12-11 真机）
  var END_DATE = "2036-12-31";
  var END_TS = Date.UTC(2036, 11, 31) / 1000;
  var BEGIN_DATE = "2022-06-29";

  // 命中日志：真机在脚本记录搜 [jxydt] 即可确认规则有没有打中
  try { console.log("[jxydt] hit " + path); } catch (e) {}

  function residual() {
    return String(Math.max(0, END_TS - Math.floor(Date.now() / 1000)));
  }

  // 权益对象：有 rightsType，或同时有 status 与 endTime
  function isRights(o) {
    return o && typeof o === "object" && !Array.isArray(o) &&
      (typeof o.rightsType === "string" || ("status" in o && "endTime" in o));
  }

  // 保持服务端原类型：数字字段写数字，字符串字段写字符串
  function like(orig, num) { return typeof orig === "number" ? num : String(num); }

  function patchRights(o) {
    // *_EXP 是体验权益：保持未开通（整键删除会让 App 解析失败，已真机验证）
    if (typeof o.rightsType === "string" && /_EXP$/.test(o.rightsType)) {
      o.status = like(o.status, 5);
      if ("residualSecond" in o) o.residualSecond = like(o.residualSecond, 0);
      if (Array.isArray(o.experienceStrategyList)) o.experienceStrategyList = [];
      else if (o.experienceStrategyList && typeof o.experienceStrategyList === "object") o.experienceStrategyList = {};
      return;
    }
    // 清空体验策略，免得卡片按它显示体验会员
    if (Array.isArray(o.experienceStrategyList)) o.experienceStrategyList = [];
    else if (o.experienceStrategyList && typeof o.experienceStrategyList === "object") o.experienceStrategyList = {};
    o.status = like(o.status, 2);
    if ("endTime" in o) o.endTime = String(o.endTime).indexOf("到期") >= 0 ? END_DATE + "到期" : END_DATE;
    if ("beginTime" in o && !o.beginTime) o.beginTime = BEGIN_DATE;
    if ("residualSecond" in o) o.residualSecond = like(o.residualSecond, Number(residual()));
    if ("overdueSecond" in o) o.overdueSecond = like(o.overdueSecond, 0);
    if ("deviceOverflow" in o) o.deviceOverflow = like(o.deviceOverflow, 0);
    if ("level" in o && !o.level) o.level = 1;
    // ordinary=0 是体验会员标记，正式会员置 1（2026-12-11 真机：徽章已亮但卡片显示体验会员待升级）
    if ("ordinary" in o) o.ordinary = like(o.ordinary, 1);
    // 次数型权益：剩余次数补满
    var total = Number(o.numTotal) || Number(o.totalNum) || 0;
    if ("residueNum" in o && total > 0) o.residueNum = like(o.residueNum, total);
  }

  function dropExp(o) {
    if (!o || typeof o !== "object") return;
    if (Array.isArray(o)) { o.forEach(dropExp); return; }
    Object.keys(o).forEach((k) => {
      const v = o[k];
      if (v && typeof v === "object" && v.__dropExp) delete o[k];
      else dropExp(v);
    });
  }
  function walk(o, strict) {
    if (!o || typeof o !== "object") return;
    if (strict ? (typeof o.rightsType === "string") : isRights(o)) patchRights(o);
    // rights/checkRights 的 {enable, rightsNo} 项：不管嵌在哪一层都置 1（类型保持服务端原样）
    if ("enable" in o && "rightsNo" in o) o.enable = like(o.enable, 1);
    if (Array.isArray(o)) { o.forEach(function (v) { walk(v, strict); }); return; }
    Object.keys(o).forEach(function (k) { walk(o[k], strict); });
  }

  // 服务端未返回的权益键补齐：克隆服务端已有权益对象的完整形状再改字段，
  // 避免手写形状与客户端模型对不上导致解析失败（真机出现过"网络不给力"）
  var KNOWN_RIGHTS = [
    "VIP", "SVIP", "SVIP_LIVECAMP",
    "RELIABLE_VIP_KM1", "RELIABLE_VIP_KM4",
    "SPEED_VIP_KM1", "SPEED_VIP_KM2", "SPEED_VIP_KM3", "SPEED_VIP_KM4",
    "EXAM_SKILL_KM1", "OVER_REPEAT_WRONG_KM1", "REAL_SIMULATE_KM1",
    "U3D_KM2", "U3D_KM3", "U3D_ALL_KM2"
  ];
  function fillMissingRights(result) {
    var template = null;
    Object.keys(result).forEach(function (k) {
      if (!template && result[k] && typeof result[k] === "object" && typeof result[k].rightsType === "string") template = result[k];
    });
    if (!template) return;
    KNOWN_RIGHTS.forEach(function (name) {
      if (!result[name] || typeof result[name] !== "object") {
        var o = JSON.parse(JSON.stringify(template));
        o.rightsType = name;
        o.status = like(o.status, 2);
        if ("endTime" in o) o.endTime = END_DATE;
        if ("beginTime" in o) o.beginTime = BEGIN_DATE;
        if ("residualSecond" in o) o.residualSecond = like(o.residualSecond, Number(residual()));
        if ("overdueSecond" in o) o.overdueSecond = like(o.overdueSecond, 0);
        if ("deviceOverflow" in o) o.deviceOverflow = like(o.deviceOverflow, 0);
        if ("level" in o) o.level = 1;
        if ("ordinary" in o) o.ordinary = like(o.ordinary, 1);
        if (Array.isArray(o.experienceStrategyList)) o.experienceStrategyList = [];
        else if (o.experienceStrategyList && typeof o.experienceStrategyList === "object") o.experienceStrategyList = {};
        result[name] = o;
      }
    });
  }

  var obj;
  try {
    obj = JSON.parse(body);
  } catch (e) {
    $done({}); // 非 JSON 原样放行，不让脚本报错拖垮页面
    return;
  }
  if (!obj || typeof obj !== "object") { $done({}); return; }
  var result = obj.result;

  // 旧代加密查验接口：返回已验证的会员查验结果（89996462 版数值）
  if (path.indexOf("/store/vip/check") >= 0) {
    $done({ body: JSON.stringify({ code: 0, result: { vipCheckResult: "zlW9SsBvibu+JT9FUFFUy2VSnXcs//FxdzKwYaofC9ij7Z6NpblTKPxI+GeUOs+zxvDy8jq7/Hwv75MAqZ7402iKtz9IATt3yQk6I1gABuJbFKyid8E8+4f0I+0VK96ELJFm3tswVWzx9Z6EM2QLYDg3ixfhUASjTZi6GIwerPxyxQgBjK8vh5YLw7WGn/PXrdHN4tSIpn8p0T5886YR5sB5m2qjG/NRxkNaVpFEmUXR3fc9MeaZiYRMTdho/vMH9JR8VPKaoRV/IT30Tyv8aL6e/+WzDw3Qlvw2vjlHdt0b3LTNRNTec51CT9KakoqYBjidFZ6vl2oyCsjA8/HRDQ==" }, msg: "ok" }) });
    return;
  }

  if (!result || typeof result !== "object") { $done({}); return; }

  if (path.indexOf("/store/batchCheckRights") >= 0 || path.indexOf("/store/h5/batchCheckRights") >= 0) {
    walk(result); dropExp(result);
    fillMissingRights(result);
    obj.code = 0;
    if (!obj.msg) obj.msg = "ok";
  } else if (path.indexOf("/rights/checkRights") >= 0) {
    // 新代权益清单：逐项 enable 置 1
    if (result.rights && typeof result.rights === "object") {
      Object.keys(result.rights).forEach(function (k) {
        var r = result.rights[k];
        if (r && typeof r === "object" && "enable" in r) r.enable = like(r.enable, 1);
      });
    }
    walk(result); dropExp(result);
  } else if (path.indexOf("/store/checkRightsOnFunction") >= 0) {
    // 按功能查验：答题技巧 / 顽固错题 / 训练考场类放行
    if (/placeType=(TRAIN_EXAM|OverRepeatWrong|EXAM_SKILL)/i.test(url) && "replyResult" in result) {
      result.replyResult = true;
    }
    walk(result); dropExp(result);
  } else if (path.indexOf("/store/checkRights") >= 0 || path.indexOf("/store/h5/checkRights") >= 0) {
    walk(result); dropExp(result);
    obj.code = 0;
    if (!obj.msg) obj.msg = "ok";
  } else if (path.indexOf("/sns/exam/getQuestionInfo") >= 0) {
    // 答题技巧：解析本来就下发，客户端按 vipStatus 隐藏
    var wasVip = String(result.vipStatus) === "1";
    result.vipStatus = typeof result.vipStatus === "number" ? 1 : "1";
    if (!wasVip) {
      if (typeof result.buttonText === "string") result.buttonText = "速记口诀";
      if (typeof result.usesButtonText === "string") result.usesButtonText = "速记口诀";
    }
  } else if (path.indexOf("/u3d/v2/conf") >= 0) {
    // 科二科三 3D 模拟免费试用次数
    if (result.tryTimes && typeof result.tryTimes === "object") {
      result.tryTimes.lxms = 9999;
      result.tryTimes.jxms = 9999;
      result.tryTimes.ksms = 9999;
    }
  } else if (path.indexOf("/jxedtLive/h5/topicDetail") >= 0) {
    if (result.topicIntro && typeof result.topicIntro === "object") result.topicIntro.boughtState = "1";
  } else if (path.indexOf("/exam/place/video/list") >= 0) {
    result.buyStatus = 1;
    result.vipStatus = 1;
    if (result.videoList && typeof result.videoList === "object") {
      Object.keys(result.videoList).forEach(function (k) {
        var v = result.videoList[k];
        if (v && typeof v === "object" && v.m3u8Video && !v.src) { v.src = v.m3u8Video; v.isM3U8 = 1; }
      });
    }
  } else if (path.indexOf("/realPlace/getResourceBycityId") >= 0) {
    result.beginTime = "1970-01-01";
    result.endTime = END_DATE;
    result.status = "1";
  } else if (path.indexOf("/intellectWaterfallBidding/find") >= 0) {
    result.data = [];
  } else if (path.indexOf("/intellectWaterfall/find") >= 0) {
    result.data = null;
  } else if (path.indexOf("popRealExamProcess") >= 0) {
    if ("isShow" in result) result.isShow = like(result.isShow, 0); // 隐藏真考流程付费弹窗，其余字段保留服务端原样
  } else if (path.indexOf("getUserRightsLabelSummary") >= 0) {
    result.userRightsLabelSummary = "500113,200113,201113,300113,301113,302113,400113,401113,100113,101113,102113";
  } else {
    // getPageInitInfo 等页面初始化响应：只改 rightsType 明确的权益对象，
    // 宽松匹配会误改页面里的 status/endTime 字段导致解析失败（真机"网络不给力"）
    walk(result, true); dropExp(result);
  }

  $done({ body: JSON.stringify(obj) });
})();
