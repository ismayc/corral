"""scripts/rc-scan: causes, retries, and the last try, with a faked curl and claude (no network, no email)."""
import datetime
import importlib.util
import json
import os
import pathlib
import runpy
import shutil
import subprocess
import sys

import pytest

SCAN = pathlib.Path(__file__).resolve().parents[2] / 'scripts' / 'rc-scan'
SCRIPT = SCAN / 'fetchcheck.py'
spec = importlib.util.spec_from_file_location('rc_fetchcheck', SCRIPT)
fetchcheck = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fetchcheck)

PAGES = ('alpha', 'beta', 'gamma')

# Stands in for curl. A page fetch has -w; the internet probe does not.
FAKE_CURL = '''#!/usr/bin/python3
import json, os, sys
plan = json.load(open(os.environ['FAKE_PLAN']))
args, url = sys.argv[1:], sys.argv[-1]
if '-w' not in args:
    sys.exit(0 if plan['internet'] else 7)
page = plan['pages'][url.rsplit('/', 1)[1]]
open(args[args.index('-o') + 1], 'w').write(page.get('body', ''))
sys.stdout.write(str(page.get('code', 200)).zfill(3))
sys.exit(page.get('rc', 0))
'''

# Stands in for claude: keeps the prompt and prints the status it is told to.
FAKE_CLAUDE = '''#!/bin/zsh
print -r -- "$2" >> "$HOME/prompts.txt"
print -r -- "STATUS: ${FAKE_STATUS:-OK}"
'''


@pytest.mark.parametrize('rc, code, net_ok, expected', [
    (0, 200, True, 'page loaded but extract found no text'),
    (0, 503, True, 'HTTP 503: the remote server is failing'),
    (0, 401, True, 'HTTP 401: the server refused the request'),
    (0, 403, True, 'HTTP 403: the server refused the request'),
    (0, 429, True, 'HTTP 429: the server refused the request'),
    (0, 404, True, 'HTTP 404: unexpected answer'),
    (0, 204, True, 'HTTP 204: unexpected answer'),
    (6, 0, True, 'curl exit 6: DNS lookup failed (internet works)'),
    (7, 0, True, 'curl exit 7: the connection was refused or could not be made (internet works)'),
    (28, 200, True, 'curl exit 28: the server did not answer in time (internet works)'),
    (35, 0, True, 'curl exit 35: the transfer failed (internet works)'),
    (6, 0, False, "curl exit 6: this machine's internet is down (Google and Cloudflare did not answer either)"),
])
def test_cause(rc, code, net_ok, expected):
    assert fetchcheck.cause(rc, code, net_ok) == expected


@pytest.mark.parametrize('codes, expected, tried', [([0], True, 1), ([7, 0], True, 2), ([7, 28], False, 2)])
def test_internet_ok_needs_one_probe_to_answer(monkeypatch, codes, expected, tried):
    calls = []

    def run(args):
        calls.append(args)
        return subprocess.CompletedProcess(args, codes[len(calls) - 1])

    monkeypatch.delenv('RC_CURL', raising=False)
    monkeypatch.setattr(fetchcheck.subprocess, 'run', run)
    assert fetchcheck.internet_ok() is expected
    assert [c[-1] for c in calls] == list(fetchcheck.INTERNET_CHECKS[:tried])
    assert calls[0][0] == '/usr/bin/curl'


def failures(work, names):
    (work / 'failures.tsv').write_text(''.join(f'{n}\thttps://x.test/{n}\t0\t500\n' for n in names))


def test_main_with_no_failure_reports_and_removes_old_errors(tmp_path):
    failures(tmp_path, [])
    (tmp_path / 'errors.txt').write_text('old\n')
    assert fetchcheck.main(tmp_path, '0', '3') == 0
    assert not (tmp_path / 'errors.txt').exists()


@pytest.mark.parametrize('names, final, verdict', [(['a'], '0', 3), (['a', 'b'], '0', 3),
                                                  (['a'], '1', 0), (['a', 'b'], '1', 4)])
def test_main_verdict(tmp_path, monkeypatch, capsys, names, final, verdict):
    monkeypatch.setattr(fetchcheck, 'internet_ok', lambda: True)
    failures(tmp_path, names)
    assert fetchcheck.main(tmp_path, final, '2') == verdict
    line = 'a https://x.test/a: HTTP 500: the remote server is failing'
    assert line in (tmp_path / 'errors.txt').read_text()
    assert line in capsys.readouterr().out
    assert (tmp_path / 'email.html').exists() is (verdict == 4)


def test_alert_names_each_page_and_cause_and_escapes_them():
    text = fetchcheck.alert_html([('a<', 'https://x.test/?a&b', 'why > that')])
    assert 'All 1 watched pages failed' in text
    assert '<li><a href="https://x.test/?a&amp;b">a&lt;</a>: why &gt; that</li>' in text


def test_command_line(tmp_path, monkeypatch):
    failures(tmp_path, [])
    monkeypatch.setattr(sys, 'argv', ['fetchcheck.py', str(tmp_path), '0', '3'])
    with pytest.raises(SystemExit) as done:
        runpy.run_path(str(SCRIPT), run_name='__main__')
    assert done.value.code == 0


class Job:
    """run.sh in a scratch HOME, with a saved copy of each page from last week."""

    def __init__(self, home):
        self.home = home
        scan = home / 'repos' / 'corral' / 'scripts' / 'rc-scan'
        scan.mkdir(parents=True)
        for name in ('run.sh', 'extract.py', 'fetchcheck.py', 'prompt.md'):
            shutil.copy(SCAN / name, scan / name)
        (scan / 'sources.txt').write_text(''.join(f'{p} md https://x.test/{p}\n' for p in PAGES))
        (home / '.gitconfig').write_text('[user]\n\temail = someone@example.com\n')
        for path, text in ((home / '.local' / 'bin' / 'claude', FAKE_CLAUDE), (home / 'curl', FAKE_CURL)):
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text)
            path.chmod(0o755)
        self.state = home / '.local' / 'share' / 'rc-scan'
        self.state.mkdir(parents=True)
        for p in PAGES:
            (self.state / f'{p}.txt').write_text('old\n')
        logs = home / 'Library' / 'Logs' / 'rc-scan'
        stamp = datetime.date.today().isoformat()
        self.work, self.log = logs / f'work-{stamp}', logs / f'run-{stamp}.log'
        self.sent = self.state / f'sent-{stamp}.ok'

    def run(self, hour, internet=True, status='OK', **pages):
        plan = {'internet': internet, 'pages': {p: pages.get(p, {'body': f'new {p}\n'}) for p in PAGES}}
        (self.home / 'plan.json').write_text(json.dumps(plan))
        env = {'HOME': str(self.home), 'PATH': os.environ['PATH'], 'RC_CURL': str(self.home / 'curl'),
               'RC_HOUR': hour, 'RC_PAUSE': '0', 'FAKE_PLAN': str(self.home / 'plan.json'),
               'FAKE_STATUS': status}
        return subprocess.run(['/bin/zsh', str(self.home / 'repos/corral/scripts/rc-scan/run.sh')],
                              env=env, capture_output=True, text=True, timeout=60)

    def saved(self):
        return {p: (self.state / f'{p}.txt').read_text() for p in PAGES}

    def prompts(self):
        path = self.home / 'prompts.txt'
        return path.read_text() if path.exists() else ''


@pytest.fixture
def job(tmp_path):
    return Job(tmp_path)


OLD = {p: 'old\n' for p in PAGES}
NEW = {p: f'new {p}\n' for p in PAGES}
DOWN = {p: {'code': 0, 'rc': 6} for p in PAGES}


@pytest.mark.parametrize('failed, why', [
    ({'beta': {'code': 503}}, 'HTTP 503: the remote server is failing'),
    ({'beta': {'body': ''}}, 'page loaded but extract found no text'),
    ({'beta': {'body': 'half', 'rc': 28}}, 'curl exit 28: the server did not answer in time'),
    (DOWN, 'curl exit 6: DNS lookup failed'),
])
def test_an_early_try_with_a_failure_sends_nothing_and_saves_nothing(job, failed, why):
    done = job.run('07', **failed)
    assert done.returncode == 0, done.stderr
    assert why in job.log.read_text()
    assert 'next try in an hour' in job.log.read_text()
    assert job.prompts() == ''
    assert job.saved() == OLD
    assert not job.sent.exists()


def test_the_last_try_sends_a_partial_report_and_keeps_the_copy_of_a_failed_page(job):
    done = job.run('12', beta={'body': ''})
    assert done.returncode == 0, done.stderr
    assert 'beta https://x.test/beta: page loaded but extract found no text' in (job.work / 'errors.txt').read_text()
    assert '# Weekly Remote Control scan' in job.prompts()
    assert 'no scan this week' not in job.prompts()
    assert job.saved() == {**NEW, 'beta': 'old\n'}
    assert job.sent.exists()


def test_the_last_try_with_every_page_failed_sends_a_short_alert_with_the_cause(job):
    done = job.run('12', internet=False, **DOWN)
    assert done.returncode == 0, done.stderr
    assert "this machine's internet is down" in (job.work / 'email.html').read_text()
    assert 'no scan this week' in job.prompts()
    assert '# Weekly Remote Control scan' not in job.prompts()
    assert job.saved() == OLD
    assert job.sent.exists()


def test_all_ok_sends_the_report_once(job):
    done = job.run('07')
    assert done.returncode == 0, done.stderr
    assert not (job.work / 'errors.txt').exists()
    assert job.saved() == NEW
    assert job.run('08').returncode == 0
    assert job.prompts().count('# Weekly Remote Control scan') == 1
    assert 'already sent' in job.log.read_text()


def test_a_later_try_drops_the_files_of_an_earlier_one(job):
    job.run('07', beta={'code': 500})
    assert (job.work / 'changes' / 'alpha.diff').exists()
    done = job.run('12', alpha={'code': 500})
    assert done.returncode == 0, done.stderr
    assert not (job.work / 'changes' / 'alpha.diff').exists()
    assert (job.work / 'errors.txt').read_text().startswith('alpha ')
    assert job.saved() == {**NEW, 'alpha': 'old\n'}


def test_a_failed_send_saves_nothing_and_leaves_the_next_try_open(job):
    assert job.run('07', status='NOSEND').returncode == 1
    assert job.saved() == OLD
    assert not job.sent.exists()


def test_a_broken_check_fails_the_run(job):
    (job.home / 'repos/corral/scripts/rc-scan/fetchcheck.py').write_text('raise SystemExit(1)\n')
    assert job.run('07').returncode == 1
    assert job.prompts() == ''
    assert job.saved() == OLD
