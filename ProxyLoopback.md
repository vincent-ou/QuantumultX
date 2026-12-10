# 代理回环（Proxy Loopback）10.7.0.1

用途：让代理客户端自己提供 10.7.0.1 本地回环，替代 LocalDevVPN。SideStore / SideKite 续签走本地回环连接设备，代理常开时也能续签，不用在代理 VPN 和续签 VPN 之间切换。SideKite 一侧需配合：关掉 Use Local VPN、Device IP 填 10.7.0.1，保存后彻底退出重开。

## 一、图形界面直接开启（最简单，免改配置）

### 1. Shadowrocket（小火箭）
- 路径：设置 › 其它 › 开启「包含路由 10.7.0.1/32」
- 英文路径：Settings › Other › Include Route 10.7.0.1/32
- 看不到此项请先更新小火箭至最新版，无需导入任何模块，开启后断开重连即可。

### 2. Egern
- 路径：设置 › 虚拟接口 › 回流地址 → 添加 10.7.0.1，保存后断开重连即可。
- 如习惯直接改 YAML 配置，对应顶层字段为 `vif_hairpin_addresses: [10.7.0.1]`（若开启 IPv6 异常可关闭 ipv6）。

### 3. Karing（1.2.4.862+）
- 路径：设置 › TUN › 回环地址（Loopback Address）→ 填入 10.7.0.1，保存后断开重连即可。

## 二、插件 / 模块导入（Loon / Surge）

### 4. Loon（3.5.3 / Build 1007+）
- Loon 的 [IP Rewrite] 需通过插件生效。打开 配置 › 插件 › + 直接导入社区插件：
  https://raw.githubusercontent.com/ios151/Rewrite/refs/heads/main/dev-loopback/modules/dev-loopback.lpx
- 或自建本地 .lpx 插件启用后重连：

```
#!name=本机开发服务回环
#!loon_version=3.5.3(1007)

[General]
ipv6-vif = off
include-tun = 10.7.0.1/32

[IP Rewrite]
10.7.0.1 = reflect
```

### 5. Surge（iOS 5.23.0+，需开启增强模式 / VIF）
- 旧版 5.22.x 不支持 reflect。将以下内容合并到当前配置，或新建本地 .sgmodule 模块启用后重连（注意勿创建重复区段）：

```
[General]
ipv6-vif = disabled
tun-included-routes = %INSERT% 10.7.0.1/32

[IP Rewrite]
10.7.0.1 = reflect
```

## 三、配置文件 / 覆写添加（几行搞定）

### 6. Quantumult X（圈 X）
- 路径：右下角风车图标 › 配置文件 › 编辑，在 [general] 下添加一行并保存重连：

```
reflected_routes = 10.7.0.1/32
```

### 7. Stash / Clash Mi（mihomo 内核客户端）
- Stash：设置 › 覆写 新建覆写；Clash Mi：核心设置 › 覆写 添加覆写，启用后重连：

```yaml
tun:
  loopback-address:
    - 10.7.0.1
```

### 8. sing-box（1.12.0+）
- 在现有 tun 入站中加入 `"loopback_address": ["10.7.0.1"]`（TUN address 建议仅保留 IPv4），重载并重连。
