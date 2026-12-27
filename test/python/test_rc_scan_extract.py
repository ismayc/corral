"""scripts/rc-scan/extract.py: a fetched page as lines that compare well week to week."""
import importlib.util
import pathlib
import runpy
import sys

import pytest

SCRIPT = pathlib.Path(__file__).resolve().parents[2] / 'scripts' / 'rc-scan' / 'extract.py'
spec = importlib.util.spec_from_file_location('rc_extract', SCRIPT)
extract = importlib.util.module_from_spec(spec)
spec.loader.exec_module(extract)


def test_html_drops_scripts_styles_and_menus_and_starts_at_the_first_dated_entry():
    page = """<html><head><style>a{}</style><script>var x = "<b>no</b>";</script></head>
    <body><nav>Product &amp; more</nav><svg><text>icon</text></svg>
    <div>Dec 4, 2026</div><h2>Inference   hooks</h2><p>Check <b>files</b> &amp; more.</p>
    <div>November 30, 2026</div><noscript>Turn on JS</noscript></body></html>"""
    assert extract.html_lines(page) == ['Dec 4, 2026', 'Inference hooks', 'Check', 'files', '& more.', 'November 30, 2026']


def test_html_with_no_dated_entry_keeps_every_line():
    assert extract.html_lines('<p>One</p><p>Two</p>') == ['One', 'Two']


def test_main_writes_markdown_and_html_and_fails_on_an_empty_page(tmp_path):
    md = tmp_path / 'a.md'
    md.write_text('# Title  \n\nText \n')
    out = tmp_path / 'a.txt'
    assert extract.main('md', md, out) == 0
    assert out.read_text() == '# Title\n\nText\n'
    page = tmp_path / 'b.html'
    page.write_text('<p>Dec 1, 2026</p><p>New</p>')
    assert extract.main('html', page, out) == 0
    assert out.read_text() == 'Dec 1, 2026\nNew\n'
    page.write_text('<script>only</script>')
    assert extract.main('html', page, out) == 1
    md.write_text('  \n\n')
    assert extract.main('md', md, out) == 1


def test_command_line(tmp_path, monkeypatch):
    src = tmp_path / 'c.md'
    src.write_text('line\n')
    monkeypatch.setattr(sys, 'argv', ['extract.py', 'md', str(src), str(tmp_path / 'c.txt')])
    with pytest.raises(SystemExit) as done:
        runpy.run_path(str(SCRIPT), run_name='__main__')
    assert done.value.code == 0
    assert (tmp_path / 'c.txt').read_text() == 'line\n'
