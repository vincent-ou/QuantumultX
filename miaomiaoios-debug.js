/* 喵喵iOS 签到抓包 — 占位脚本，仅为让 QX 接受 MITM 抓包
   清理整理：Muse — 调试用，抓完删除
   原作者：Muse
   适配版本：mmios.net（2026-12-10）
   [rewrite_local]
   ^https://www\.mmios\.net/ url script-request-header https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/miaomiaoios-debug.js
   [mitm]
   hostname = www.mmios.net
*/
$done({});
