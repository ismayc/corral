#!/usr/bin/env python3
"""Turn a fetched page into lines that compare well week to week.

Usage: extract.py <kind> <in> <out>, kind md or html. Markdown passes through
with trailing spaces removed. HTML loses its scripts, styles, and tags, keeps
one line per piece of text, and starts at the first dated entry ("Dec 4, 2026"),
so the site's menus do not show as changes. Standard library only: the Mac
mini runs it with /usr/bin/python3.
"""
import html
import re
import sys

DATE = re.compile(r'^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* \d{1,2}, \d{4}$')


def html_lines(text):
    text = re.sub(r'(?is)<(script|style|noscript|svg)\b[^>]*>.*?</\1>', ' ', text)
    text = html.unescape(re.sub(r'(?s)<[^>]+>', '\n', text))
    lines = [' '.join(line.split()) for line in text.splitlines()]
    lines = [line for line in lines if line]
    first = next((i for i, line in enumerate(lines) if DATE.match(line)), 0)
    return lines[first:]


def main(kind, src, dst):
    with open(src, encoding='utf-8', errors='replace') as f:
        text = f.read()
    lines = html_lines(text) if kind == 'html' else [line.rstrip() for line in text.splitlines()]
    with open(dst, 'w', encoding='utf-8') as f:
        f.write('\n'.join(lines) + '\n')
    return 0 if any(lines) else 1


if __name__ == '__main__':
    sys.exit(main(*sys.argv[1:4]))
