"""TXT 大纲文本 → 脑图节点树。

支持的输入格式（容错，三者可混用）：

1. 缩进大纲（推荐）
```
架构师
  架构指标
    SLA服务等级协议
      可用性
      准确性
```
缩进可用 2 个空格、4 个空格或 Tab（Tab 按 4 空格计）。

2. Markdown 列表
```
- 架构师
  - 架构指标
    - SLA服务等级协议
```

3. Markdown 标题
```
# 架构师
## 架构指标
### SLA服务等级协议
```

其它规则：
- 空行、以 `#` 开头的注释行（非标题层级）会被忽略；
- 所有行都没有缩进（平铺列表）时，第一行作为根节点，其余作为其子节点；
- 单行文本导入时，生成一张只有一个根节点的地图；
- 节点名去首尾空白，超过 30 字截断（与 maps.title 等字段长度一致）。
"""

from __future__ import annotations

from app.api.v1.mindmap.schemas.maps import TreeNodeIn

MAX_NAME = 30
_TAB_WIDTH = 4
_BULLETS = ("- ", "* ", "+ ", "• ", "· ")


def _normalize_line(raw: str) -> tuple[int, str] | None:
    """返回 (缩进列数, 文本)；注释/空行返回 None。"""
    if not raw.strip():
        return None
    expanded = raw.replace("\t", " " * _TAB_WIDTH)
    stripped = expanded.lstrip(" ")
    indent = len(expanded) - len(stripped)

    # Markdown 标题：'#' 的数量作为层级，缩进额外叠加
    if stripped.startswith("#"):
        level = len(stripped) - len(stripped.lstrip("#"))
        text = stripped[level:].strip()
        if not text:
            return None
        return (level - 1) * 2 + indent, text

    # Markdown 列表符号
    for bullet in _BULLETS:
        if stripped.startswith(bullet):
            stripped = stripped[len(bullet):]
            break

    text = stripped.strip()
    if not text or text.startswith("//"):  # 支持 // 注释行
        return None
    return indent, text[:MAX_NAME]


def parse_outline(text: str) -> list[TreeNodeIn]:
    """把大纲文本解析成 TreeNodeIn 列表（顶层节点可能多个）。

    实现为“缩进栈”算法：后一行缩进更深 → 作为上一节点的子节点，
    否则回退到缩进不大于它的最近节点作为父级。
    """
    lines: list[tuple[int, str]] = []
    for raw in (text or "").splitlines():
        parsed = _normalize_line(raw)
        if parsed is not None:
            lines.append(parsed)

    if not lines:
        return []

    # 平铺列表（没有任何缩进）的容错：首行作根，其余作子节点
    if len({indent for indent, _ in lines}) == 1 and len(lines) > 1:
        root = TreeNodeIn(name=lines[0][1])
        root.children = [TreeNodeIn(name=n) for _, n in lines[1:]]
        return [root]

    roots: list[TreeNodeIn] = []
    # 栈中保存 (缩进, 节点)
    stack: list[tuple[int, TreeNodeIn]] = []
    for indent, name in lines:
        node = TreeNodeIn(name=name)
        while stack and indent <= stack[-1][0]:
            stack.pop()
        if stack:
            stack[-1][1].children.append(node)
        else:
            roots.append(node)
        stack.append((indent, node))
    return roots
