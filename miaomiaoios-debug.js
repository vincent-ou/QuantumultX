/* 喵喵iOS 密码登录抓包 — 记录登录请求体/响应体到脚本日志（密码自动打码）
   清理整理：Muse — 调试用，抓完删除
   原作者：Muse
   适配版本：mmios.net（2026-12-11，自定义登录 /user）
   [rewrite_local]
   ^https://www\.mmios\.net/ url script-request-body https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/miaomiaoios-debug.js
   ^https://www\.mmios\.net/ url script-response-body https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/miaomiaoios-debug.js
   [mitm]
   hostname = www.mmios.net
*/
const SECRET_FIELDS = ["password", "pwd", "pass", "user_pass", "passwd", "login_password"];

function isLoginRequest(url, body) {
  if (!body) return false;
  if (/pass|pwd/i.test(body)) return true;
  if (/action=[^&]*(login|sign_?in|auth)/i.test(body)) return true;
  if (/(wp-login|login|signin)/i.test(url) && /(log|user|account|email)/i.test(body)) return true;
  return false;
}

function redactBody(body) {
  let out = String(body);
  for (const f of SECRET_FIELDS) {
    const formRe = new RegExp("(^|[&?])(" + f + ")=([^&]*)", "gi");
    out = out.replace(formRe, "$1$2=***");
    const jsonRe = new RegExp('("' + f + '"\\s*:\\s*")[^"]*(")', "gi");
    out = out.replace(jsonRe, "$1***$2");
  }
  return out;
}

function cookieNames(headers) {
  const names = [];
  if (!headers) return names;
  for (const k in headers) {
    if (k.toLowerCase() !== "set-cookie") continue;
    const raw = Array.isArray(headers[k]) ? headers[k].join(", ") : String(headers[k]);
    const re = /(?:^|,\s*)([A-Za-z0-9!#$%&'*+\-.^_`|~]+)=/g;
    let m;
    const attrs = ["expires", "max-age", "path", "domain", "samesite", "secure", "httponly"];
    while ((m = re.exec(raw)) !== null) {
      if (attrs.indexOf(m[1].toLowerCase()) === -1) names.push(m[1]);
    }
  }
  return names;
}

if (typeof $request !== "undefined" && typeof $response === "undefined") {
  const url = $request.url || "";
  const body = $request.body || "";
  if (isLoginRequest(url, body)) {
    const ct = ($request.headers && ($request.headers["Content-Type"] || $request.headers["content-type"])) || "";
    console.log("[mmios-login] REQ " + ($request.method || "POST") + " " + url);
    console.log("[mmios-login] REQ-CT " + ct);
    console.log("[mmios-login] REQ-BODY " + redactBody(body).slice(0, 1000));
  }
}

if (typeof $response !== "undefined") {
  const url = (typeof $request !== "undefined" && $request.url) || "";
  const reqBody = (typeof $request !== "undefined" && $request.body) || "";
  if (isLoginRequest(url, reqBody)) {
    console.log("[mmios-login] RESP-STATUS " + ($response.status || $response.statusCode || "?") + " " + url);
    const names = cookieNames($response.headers);
    if (names.length) console.log("[mmios-login] RESP-SET-COOKIE-NAMES " + names.join(", "));
    console.log("[mmios-login] RESP-BODY " + redactBody($response.body || "").slice(0, 800));
    if (typeof $notify !== "undefined") {
      $notify("喵喵iOS 登录抓包", "登录请求已抓到", "到脚本记录里找 [mmios-login] 截图发回，密码已自动打码");
    }
  }
}

$done({});
