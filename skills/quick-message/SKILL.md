---
name: quick-message
description: 当用户说「加一条快捷消息」「把这段存成快捷消息」「改一下快捷消息」「列出快捷消息」，或要整理常用提示词模板时使用；直接读写 ~/.aicode/quick-message/store.json
---

# 快捷消息维护

快捷消息数据在 `~/.aicode/quick-message/store.json`，AI 与插件共用这一份文件。用户在 UI 里改，文件跟着变；AI 改文件，UI 下次打开即生效。

## 数据结构

```json
{
  "version": 1,
  "items": [
    {
      "id": 1,
      "title": "标题（≤60 字）",
      "content": "插入输入框的正文，可多行",
      "pinned": false,
      "useCount": 0,
      "order": 1730000000000,
      "createdAt": 1730000000000
    }
  ]
}
```

字段规则：

- `id` 自增，取现有最大值 +1，不复用已删除的 id
- `title` 必填，最多 60 字
- `content` 必填，最多 65536 字
- `pinned` 为 true 时排在列表最前
- `order` 用毫秒时间戳，越小越靠前
- `useCount` 由插件自增，手工新增填 0

## 可用占位符

| 占位符 | 插入时替换为 |
|---|---|
| `{{clipboard}}` | 当前剪贴板文本 |
| `{{date}}` | `2026-11-29` |
| `{{time}}` | `11:05` |
| `{{workdir}}` | 当前工作区路径 |

未知占位符原样保留，不要擅自解释。

## 操作流程

1. 先读 `~/.aicode/quick-message/store.json`；不存在则创建目录并写入 `{"version":1,"items":[]}`
2. 改动前把原文件内容保留在内存，写入时整份覆盖（保持 `version` 字段）
3. 写入后统计条数，告知用户新增/修改了哪几条
4. 不要动 `useCount`，那是使用频次统计

## 注意

- 不要把这个文件写进工作区，路径固定在 `~/.aicode/quick-message/`
- 内容里如果有代码块，保持原始换行，不要压成一行；列表摘要会自动折叠
- 用户说「导出」时，把当前 items 原样输出为 JSON 代码块，供其保存