// Exercise the Ubuntu CI helpers without network access or GitHub credentials.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const linuxJob = { skip: process.platform !== 'linux' };
function fixture(t) {
  const dir = mkdtempSync('/tmp/herdr-ci-');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'bin'));
  const log = join(dir, 'gh.log');
  writeFileSync(log, '');
  writeFileSync(join(dir, 'bin/gh'), `#!/usr/bin/env node
const fs = require('node:fs'), args = process.argv.slice(2);
fs.appendFileSync(process.env.CALL_LOG, JSON.stringify(args) + '\\n');
if (args[0] === 'api') process.stdout.write(process.env.ISSUES || '[]');
if (args[1] === 'view') process.stdout.write(process.env.BODY || '');
if (args[1] === 'list') process.stdout.write(args.includes('closed') ? process.env.CLOSED_SHA || '' : process.env.NUMBER || '');
`, { mode: 0o755 });
  const env = { ...process.env, PATH: `${dir}/bin:${process.env.PATH}`, CALL_LOG: log,
    GH_TOKEN: '', GITHUB_TOKEN: '', GIT_CONFIG_COUNT: '0', GITHUB_OUTPUT: join(dir, 'outputs') };
  const run = (file, args, cwd = dir, extra = {}) => execFileSync(file, args,
    { cwd, env: { ...env, ...extra }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  return { dir, run, clear: () => writeFileSync(log, ''),
    calls: () => readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) };
}

test('CI issues are bot-owned; availability opens once and recovery closes', linuxJob, t => {
  const f = fixture(t);
  const issue = (result, login = '') => {
    f.clear();
    f.run('bash', [join(import.meta.dirname, 'ci-issue.sh'), 'Herdr update', result, 'Run URL'], f.dir,
      { ISSUES: JSON.stringify([{ number: 7, title: 'Herdr update', user: { login } }]) });
    return f.calls().slice(1).map(args => args.slice(0, 2).join(' '));
  };
  assert.deepEqual(issue('failure', 'maintainer'), ['issue create']);
  assert.deepEqual(issue('failure', 'github-actions[bot]'), ['issue comment']);
  assert.deepEqual(issue('available'), ['issue create']);
  assert.deepEqual(issue('available', 'github-actions[bot]'), []);
  assert.deepEqual(issue('success', 'github-actions[bot]'), ['issue close']);
  assert.deepEqual(issue('success', 'maintainer'), []);
});

test('release PRs preserve matching pins and human edits, and honor declined versions', linuxJob, t => {
  const f = fixture(t), origin = join(f.dir, 'origin.git'), repo = join(f.dir, 'repo');
  f.run('git', ['init', '--bare', '--initial-branch=master', origin]);
  f.run('git', ['clone', origin, repo]);
  const git = (...args) => f.run('git', args, repo);
  git('config', 'user.name', 'Test'); git('config', 'user.email', 'test@example.invalid');
  for (const dir of ['base', 'mods', 'layouts']) {
    mkdirSync(join(repo, dir)); writeFileSync(join(repo, dir, 'fixture'), 'base\n');
  }
  writeFileSync(join(repo, 'README.md'), 'fixture\n');
  writeFileSync(join(repo, '.herdr-version'), 'app 1.0\ncore 1.0\n');
  git('add', '.'); git('commit', '-m', 'Initial fixture'); git('push', 'origin', 'master');
  const tip = () => git('ls-remote', origin, 'refs/heads/bot/herdr-update').split(/\s/)[0];
  const publish = (core, extra = {}, source = 'origin/master') => {
    git('checkout', '--force', '-B', 'candidate', source);
    const app = extra.APP_VERSION || '1.0';
    writeFileSync(join(repo, '.herdr-version'), `app ${app}\ncore ${core}\n`); f.clear();
    return f.run('bash', [join(import.meta.dirname, 'herdr-update-pr.sh')], repo,
      { APP_VERSION: app, CORE_VERSION: core, RUN_URL: 'https://example.invalid/run', ...extra });
  };
  publish('1.1');
  assert.ok(f.calls().some(args => args[1] === 'create' && args.includes('--draft')));
  git('fetch', 'origin', 'bot/herdr-update'); git('checkout', '--detach', 'FETCH_HEAD');
  writeFileSync(join(repo, 'README.md'), 'maintainer follow-up\n');
  git('commit', '-am', 'Follow up'); git('push', 'origin', 'HEAD:bot/herdr-update');
  const human = tip(); publish('1.1', { NUMBER: '9' });
  assert.equal(tip(), human);
  assert.ok(!f.calls().some(args => ['create', 'edit', 'ready'].includes(args[1])));
  // Recover after a successful push whose PR creation failed in a previous run.
  publish('1.1');
  assert.equal(tip(), human);
  assert.ok(f.calls().some(args => args[1] === 'create' && args.includes('--draft')));
  publish('1.1', { CLOSED_SHA: human });
  assert.equal(tip(), human);
  assert.ok(!f.calls().some(args => args[1] === 'create'));
  const body = 'Daily compatibility checks passed with app 1.0 and core 1.1: old run\n\nMaintainer notes';
  publish('1.2', { NUMBER: '9', APP_VERSION: '1.1', BODY: body });
  git('fetch', 'origin', 'bot/herdr-update');
  assert.equal(git('rev-parse', 'FETCH_HEAD^'), git('rev-parse', 'origin/master'));
  const edit = f.calls().find(args => args[1] === 'edit');
  assert.equal(edit[edit.indexOf('--title') + 1], 'Move to Herdr 1.1');
  assert.equal(edit[edit.indexOf('--body') + 1], body.replace('app 1.0 and core 1.1: old run',
    'app 1.1 and core 1.2: https://example.invalid/run'));
  assert.ok(!f.calls().some(args => ['create', 'ready'].includes(args[1])));
  const updated = tip(); publish('1.1', { CLOSED_SHA: human });
  assert.equal(tip(), updated);
  assert.ok(!f.calls().some(args => args[1] === 'create'));
  git('checkout', '--force', '-B', 'advance', 'origin/master');
  writeFileSync(join(repo, 'README.md'), 'new master\n');
  git('commit', '-am', 'Advance master'); git('push', 'origin', 'HEAD:master');
  assert.match(publish('1.3', {}, 'origin/master^'), /::notice::master changed/);
  assert.match(readFileSync(join(f.dir, 'outputs'), 'utf8'), /skipped=true/);
  assert.deepEqual(f.calls(), []);
});
