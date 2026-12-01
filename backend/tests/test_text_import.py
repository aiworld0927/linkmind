"""TXT 大纲解析单元测试（C-18 导入通道的解析部分，无需数据库）。"""

from app.api.v1.mindmap.service.text_import import parse_outline

SAMPLE = """架构师
  架构指标
    SLA服务等级协议
      可用性
      准确性
      系统容量
      延迟
"""


def test_parse_indent_outline() -> None:
    roots = parse_outline(SAMPLE)
    assert len(roots) == 1
    root = roots[0]
    assert root.name == "架构师"
    branch = root.children[0]
    assert branch.name == "架构指标"
    sla = branch.children[0]
    assert sla.name == "SLA服务等级协议"
    assert [c.name for c in sla.children] == ["可用性", "准确性", "系统容量", "延迟"]


def test_parse_tabs_and_markdown_bullets() -> None:
    text = "- 根\n\t- 子1\n\t\t- 孙\n- 子2\n"
    roots = parse_outline(text)
    assert [r.name for r in roots] == ["根", "子2"]
    assert roots[0].children[0].name == "子1"
    assert roots[0].children[0].children[0].name == "孙"


def test_parse_markdown_headings() -> None:
    roots = parse_outline("# A\n## B\n### C\n## D\n")
    assert len(roots) == 1
    assert roots[0].name == "A"
    assert [c.name for c in roots[0].children] == ["B", "D"]
    assert roots[0].children[0].children[0].name == "C"


def test_parse_flat_list_fallback() -> None:
    roots = parse_outline("中心\n一\n二\n")
    assert len(roots) == 1
    assert roots[0].name == "中心"
    assert [c.name for c in roots[0].children] == ["一", "二"]


def test_parse_empty_and_comments() -> None:
    assert parse_outline("\n\n  \n// 注释\n") == []
