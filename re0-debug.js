/*
RE0 — 调试：令牌下发来源定位（临时，调完删）
原作者：Muse
适配版本：re0.me（2026-12-17）
清理整理：Muse — 2026-12-17
只记录字段名和令牌长度/前4位，不记录完整令牌和 Cookie 值。
*/
function mask(v){ v=String(v||""); return v.length? v.slice(0,4)+"...len"+v.length : "(empty)"; }
function scan(obj, path, out, depth){
  if(depth>4||!obj||typeof obj!=="object") return;
  for(const k in obj){
    const v=obj[k], p=path?path+"."+k:k;
    if(/token|proof|nonce|csrf|sign|session|action/i.test(k) && typeof v==="string") out.push(p+"="+mask(v));
    else if(v&&typeof v==="object") scan(v,p,out,depth+1);
  }
}
if(typeof $request!=="undefined" && typeof $response==="undefined"){
  const names=Object.keys($request.headers||{});
  console.log("[re0-debug] REQ "+($request.method||"")+" "+$request.url+" headers="+names.join(","));
  for(const k of names){ if(/token|proof|nonce|csrf|sign|action/i.test(k)) console.log("[re0-debug] REQ header "+k+"="+mask($request.headers[k])); }
  const ck=$request.headers["Cookie"]||$request.headers["cookie"]||"";
  if(ck) console.log("[re0-debug] cookie names="+ck.split(";").map(p=>p.split("=")[0].trim()).join(","));
  $done({});
} else if(typeof $response!=="undefined"){
  const h=$response.headers||{};
  const names=Object.keys(h);
  console.log("[re0-debug] RESP "+$response.statusCode+" "+$request.url+" headers="+names.join(","));
  for(const k of names){
    if(/token|proof|nonce|csrf|sign|action/i.test(k)) console.log("[re0-debug] RESP header "+k+"="+mask(h[k]));
    if(k.toLowerCase()==="set-cookie"){
      const cs=String(h[k]).split(/,(?=[^;]+?=)/).map(s=>s.split("=")[0].trim());
      console.log("[re0-debug] set-cookie names="+cs.join(","));
    }
  }
  const body=$response.body||"";
  console.log("[re0-debug] body len="+body.length);
  try{ const out=[]; scan(JSON.parse(body),"",out,0); console.log("[re0-debug] body token fields: "+(out.join(" | ")||"(none)")); }
  catch(e){
    const m=body.match(/[A-Za-z0-9_-]*(token|proof|nonce|csrf)[A-Za-z0-9_-]*/gi);
    console.log("[re0-debug] body non-JSON, token-like words: "+(m?Array.from(new Set(m)).slice(0,20).join(","):"(none)"));
  }
  $done({});
} else { $done(); }
