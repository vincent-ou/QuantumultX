/* Relay 节点 — relays API 转 Quantumult X VLESS Reality 节点
清理整理：Muse — 原作者：Muse / 适配版本：Quantumult X 1.5.5+（Reality TLS）
[server_remote]
https://d2r7mdpyevvs1m.cloudfront.net/api/v1/relays?limit=20, tag=RelayNodes, update-interval=600, opt-parser=true, enabled=true
[general]
resource_parser_url=https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/RelayParser.js
*/

function flagOf(code) {
  if (!code || code.length !== 2) return "";
  var a = 0x1F1E6;
  return String.fromCodePoint(a + code.charCodeAt(0) - 65, a + code.charCodeAt(1) - 65);
}

function cleanTag(s) {
  return String(s || "").replace(/,/g, " ").replace(/\s+/g, " ").trim();
}

function relayLine(r) {
  var tag = cleanTag([flagOf(r.country_code), r.city || r.country || r.country_code || "", r.label || ""].join(" "));
  var parts = [
    "vless=" + r.public_host + ":" + (r.public_port || 443),
    "method=none",
    "password=" + r.client_id,
    "obfs=over-tls",
    "obfs-host=" + (r.server_name || "www.cloudflare.com"),
    "reality-base64-pubkey=" + r.reality_public_key,
    "reality-hex-shortid=" + r.short_id
  ];
  if (r.flow) parts.push("vless-flow=" + r.flow);
  parts.push("udp-relay=true");
  parts.push("fast-open=false");
  parts.push("tag=" + tag);
  return parts.join(", ");
}

function parseRelays(content) {
  var data = JSON.parse(content);
  if (!data || !Array.isArray(data.relays)) return null;
  var lines = [];
  for (var i = 0; i < data.relays.length; i++) {
    var r = data.relays[i];
    if (r && r.public_host && r.client_id && r.reality_public_key && r.short_id) lines.push(relayLine(r));
  }
  return lines.length ? lines.join("\n") : null;
}

var out = null;
try {
  out = parseRelays($resource.content || "");
} catch (e) {
  out = null;
}
$done({ content: out === null ? ($resource.content || "") : out });
