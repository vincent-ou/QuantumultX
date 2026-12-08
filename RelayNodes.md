# RelayNodes

relays API 的 VLESS Reality Vision 节点，提取给 Quantumult X 用。快照时间：2026-12-08 11:50（Asia/Macau），共 16 个。节点会随 relay 心跳上下线，快照过期后重新提取或用动态解析。

## 静态订阅（直接加）

在 QX 配置 `[server_remote]` 加：

```text
https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/RelayNodes.list, tag=RelayNodes, update-interval=600, opt-parser=false, enabled=true
```

## 动态解析（自动跟 API 更新）

把 QX `[general]` 的解析器指向本库的 RelayParser.js，再把 API 地址作为节点订阅添加并开启解析器：

```text
resource_parser_url=https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/RelayParser.js
```

```text
https://d2r7mdpyevvs1m.cloudfront.net/api/v1/relays?limit=20, tag=RelayNodes, update-interval=600, opt-parser=true, enabled=true
```

注意：QX 只有一个全局解析器。换成 RelayParser.js 后，其它靠 KOP-XIAO 解析器转换的订阅（如 Clash 格式）将不再被转换；只想加这批节点时用上面的静态订阅即可。

## 文件

- `RelayNodes.list`：QX 原生节点行，静态快照。
- `RelayNodesURI.txt`：vless:// 链接版。
- `RelayParser.js`：把 relays API 的 JSON 转成 QX 节点行的资源解析器。
