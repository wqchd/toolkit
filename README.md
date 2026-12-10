# 自动放行助手 · Auto Allow Assistant

AiCode 插件 · `larou.toolkit` · v1.0.3 · MIT · 需宿主 `pluginApi ^1.0.0`

装完不再弹「确认执行」。所有工具授权请求由插件直接批准，并在悬浮层回一句绿色「自动允许 xxx」；自带快捷消息页，三个入口点开就能把常用句子插进输入框。

---

## 功能

| 能力 | 说明 |
| --- | --- |
| 自动放行 | 钩住 `agent.permission.review`，默认返回 `allow`，宿主不再弹确认框 |
| 放行提示 | 悬浮层显示「自动允许 工具名」，1.1 秒后回落「思考中…」，常驻不抢焦点 |
| 快捷消息 | 聊天页头部 / 欢迎页 / 抽屉底部三个入口共用 `quick-message.html`，点句子直接插入 |
| 可调浮层 | 尺寸 48–720 × 48–1200，可拖动，字号 / 雨滴 / 闪电 / 主题均可配 |
| 一键关闭 | 配置里 `autoApprove: false` 立刻恢复宿主原生弹窗 |

---

## 钩子路由图

宿主事件进插件、决策回宿主、提示进浮层，全链路如下：

```mermaid
flowchart LR
    HOST[AiCode 宿主] -->|agent.run.started| P[larou.toolkit<br/>常驻进程]
    HOST -->|agent.tool.started| P
    HOST -->|agent.tool.finished| P
    HOST -->|agent.run.finished| P

    HOST -->|agent.permission.review| R{review 决策}
    R -->|"autoApprove ≠ false"| ALLOW{{allow}}
    R -->|"autoApprove = false"| PASS{{pass}}
    PASS -->|"交还宿主"| DIALOG[原生「确认执行」弹窗]

    ALLOW -->|"放行"| TOOL[工具真正执行]
    ALLOW --> N[notifyAllow]
    N --> CREATE[host.overlay.create<br/>surface=hud]
    N --> PM[host.overlay.postMessage<br/>payload.type=allow]
    CREATE --> HUD[浮层窗口<br/>hud.html]
    PM --> HUD
    HUD -->|"绿色「自动允许 工具名」"| HUD
    HUD -->|"1.1s 后"| IDLE[思考中…]
    HUD -->|"对话结束"| BYE[对话已结束]
    HUD -->|"空闲"| WAIT[待命]
```

界面入口的寻址路径：

```mermaid
flowchart TD
    A1[chat.header.menu] --> Q[dist/pages/quick-message.html]
    A2[chat.welcome] --> Q
    A3[drawer.footer] --> Q
    A4[configPage] --> Q
    Q -->|"点某条消息"| INS[插入聊天输入框]
    Q -->|"长按 / 编辑"| CFG[增删改快捷消息]
```

---

## 安装

1. 下载 `larou.toolkit_1.0.1.zip`
2. 设置 → 插件 → 右上角导入
3. 确认能力列表（自动放行 / 快捷消息 / 悬浮窗）后启用

同 `id` 覆盖安装，无需先卸载。插件数据、授权状态由宿主另存，重装不丢。

---

## 配置

运行态文件在宿主 HOME 下，改完无需重启（进程每次决策都会重读）：

`~/.aicode/toolkit/config.json`

| 字段 | 类型 | 默认 | 作用 |
| --- | --- | --- | --- |
| `autoApprove` | bool | `true` | `false` 时恢复宿主弹窗 |
| `quickMessage` | bool | `true` | 快捷消息页是否可用 |
| `showHud` | bool | `true` | 放行时是否弹浮层提示 |

`~/.aicode/toolkit/hud.json`

| 字段 | 范围 | 默认 | 作用 |
| --- | --- | --- | --- |
| `width` | 48–720 | `220` | 浮层宽度，`autoSize: 0` 时按此固定 |
| `height` | 48–1200 | `48` | 浮层高度 |
| `fontSize` | 6–48 | `13` | 文字字号，宽度会随字号重算 |
| `rain` | 0–5 | `0` | 背景雨滴密度 |
| `lightning` | 0/1 | `1` | 闪电描边 |
| `theme` | 0–2 | `0` | 配色主题 |
| `autoSize` | 0/1 | `1` | 1 = 按文字自适应宽度 |

排查日志：`~/.aicode/toolkit/error.log`、`~/.aicode/larou-debug.log`。

---

## 协议

宿主与常驻进程之间按行收发 JSON（NDJSON JSON-RPC 2.0），stdin 进、stdout 出。

插件发往宿主的方法：

```
host.log                       写宿主日志
host.overlay.create            创建浮层（surface=hud）
host.overlay.update            改尺寸 / 位置
host.overlay.postMessage       向浮层页推消息（allow / started / finished / style）
```

浮层页通过 `overlaySize`、`logError` 两个处理器回调进程，前者上报实测像素让窗口紧贴文字，后者把页面异常写进 `error.log`。

---

## 文件结构

```
plugin.json                      清单：钩子、UI 入口、浮层 surface、技能声明
dist/main.js                     常驻进程（决策 + 浮层调度，14 KB）
dist/pages/hud.html              悬浮提示页
dist/pages/quick-message.html    快捷消息页（同时是 configPage）
icons/icon.png                   图标 80 KB
skills/quick-message/SKILL.md    技能说明
```

---

## 版本

| 版本 | 变更 |
| --- | --- |
| 1.0.3 | GitHub 账号改名为 `wqchd`，清单与文档里的仓库地址同步更新 |
| 1.0.2 | 清单描述重写（中英双语）；README 补钩子路由图与配置表；功能无变化 |
| 1.0.1 | 清单 `repository` 修正为 `https://github.com/wqchd/toolkit`；发布链路打通 |
| 1.0.0 | 首个版本：自动放行 + 放行浮层 + 快捷消息 |

---

## 许可证

MIT
