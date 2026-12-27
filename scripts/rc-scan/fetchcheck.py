#!/usr/bin/env python3
"""Say why a page failed, and what this try of the scan should do about it.

Usage: fetchcheck.py <work dir> <final 0|1> <number of pages>

Reads <work>/failures.tsv (name, URL, curl exit code, HTTP code, tab
separated) and writes <work>/errors.txt with a cause for each page. Exit 0:
write the report. Exit 3: not the last try, send nothing and try again. Exit
4: every page failed on the last try, and email.html holds a short alert.
Standard library only: the Mac mini runs it with /usr/bin/python3.
"""
import html
import os
import pathlib
import subprocess
import sys

RETRY, ALERT = 3, 4

# Two large sites that are up almost always. If neither answers, the problem is
# this machine's internet link, not the watched pages.
INTERNET_CHECKS = ('https://www.google.com/generate_204',
                   'https://www.cloudflare.com/cdn-cgi/trace')

CURL_CAUSES = {6: 'DNS lookup failed',
               7: 'the connection was refused or could not be made',
               28: 'the server did not answer in time'}


def internet_ok():
    curl = os.environ.get('RC_CURL') or '/usr/bin/curl'
    return any(subprocess.run([curl, '-sf', '--max-time', '15', '-o', os.devnull, url]).returncode == 0
               for url in INTERNET_CHECKS)


def cause(rc, code, net_ok):
    """Why a page failed, from curl's exit code, the HTTP code, and the internet check."""
    if rc == 0 and code == 200:
        return 'page loaded but extract found no text'
    if code >= 500:
        return f'HTTP {code}: the remote server is failing'
    if code in (401, 403, 429):
        return f'HTTP {code}: the server refused the request'
    if rc == 0 or code >= 400:
        return f'HTTP {code}: unexpected answer'
    if not net_ok:
        return f"curl exit {rc}: this machine's internet is down (Google and Cloudflare did not answer either)"
    return f"curl exit {rc}: {CURL_CAUSES.get(rc, 'the transfer failed')} (internet works)"


def alert_html(failed):
    """The email for a last try on which no page could be read."""
    items = ''.join(f'<li><a href="{html.escape(url)}">{html.escape(name, quote=False)}</a>: {html.escape(why, quote=False)}</li>'
                    for name, url, why in failed)
    return (f'<h3>No Remote Control scan this week</h3>\n'
            f'<p>All {len(failed)} watched pages failed on the last try (Mondays, hourly from 7:15 '
            f'to 12:15). No page copies were saved, so the next scan still compares against the last '
            f'report sent.</p>\n<ul>{items}</ul>\n')


def main(work, final, total):
    work = pathlib.Path(work)
    rows = [line.split('\t') for line in (work / 'failures.tsv').read_text().splitlines()]
    errors = work / 'errors.txt'
    if not rows:
        errors.unlink(missing_ok=True)
        return 0
    net_ok = internet_ok()
    failed = [(name, url, cause(int(rc), int(code), net_ok)) for name, url, rc, code in rows]
    text = ''.join(f'{name} {url}: {why}\n' for name, url, why in failed)
    errors.write_text(text)
    print(text, end='')
    if final != '1':
        return RETRY
    if len(failed) == int(total):
        (work / 'email.html').write_text(alert_html(failed))
        return ALERT
    return 0


if __name__ == '__main__':
    sys.exit(main(*sys.argv[1:4]))
