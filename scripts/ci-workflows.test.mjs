// Exercise issue reconciliation and bot branch updates without a network or GitHub credentials.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const scripts = import.meta.dirname;
// These helpers are used only by the Ubuntu issue/update jobs, including in Cross-OS.
const linuxJob = { skip: process.platform !== 'linux' };
function fixture() {
  const dir = mkdtempSync('/tmp/herdr-ci-');
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  const log = join(dir, 'gh.log');
  writeFileSync(log, '');
  writeFileSync(join(bin, 'gh'), `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(process.env.CALL_LOG, JSON.stringify(args) + '\\n');
if (args[1] === 'list') process.stdout.write(process.env.NUMBER || '');
if (args[1] === 'view') process.stdout.write(process.env.DRAFT || 'true');
`, { mode: 0o755 });
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, CALL_LOG: log,
    // The fixtures never need credentials inherited from the developer's session.
    GH_TOKEN: '', GITHUB_TOKEN: '', GIT_CONFIG_COUNT: '0' };
  return { dir, env, calls: () => readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse),
    clear: () => writeFileSync(log, '') };
}
function run(file, args, cwd, env) {
  return execFileSync(file, args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

test('recurring issues create, comment, close and leave a healthy run alone', linuxJob, () => {
  const f = fixture();
  const issue = (result, number = '') => {
    f.clear();
    run('bash', [join(scripts, 'ci-issue.sh'), 'Herdr update', result, 'Run URL'], f.dir, { ...f.env, NUMBER: number });
    return f.calls().map(args => args.slice(0, 2).join(' '));
  };
  assert.deepEqual(issue('failure'), ['issue list', 'issue create']);
  assert.deepEqual(issue('cancelled', '7'), ['issue list', 'issue comment']);
  assert.deepEqual(issue('success', '7'), ['issue list', 'issue close']);
  assert.deepEqual(issue('success'), ['issue list']);
});

test('bot updates preserve history, avoid duplicate commits and keep PRs draft', linuxJob, () => {
  const f = fixture();
  const origin = join(f.dir, 'origin.git');
  const repo = join(f.dir, 'repo');
  const git = (...args) => run('git', args, repo, f.env);
  run('git', ['init', '--bare', '--initial-branch=master', origin], f.dir, f.env);
  run('git', ['clone', origin, repo], f.dir, f.env);
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.invalid');
  for (const dir of ['base', 'mods', 'layouts']) {
    mkdirSync(join(repo, dir));
    writeFileSync(join(repo, dir, 'fixture'), 'base\n');
  }
  writeFileSync(join(repo, 'README.md'), 'fixture\n');
  writeFileSync(join(repo, '.herdr-version'), 'app 1.0\ncore 1.0\n');
  git('add', '.');
  git('commit', '-m', 'Initial fixture');
  git('push', 'origin', 'master');
  const publish = (core, number = '', draft = 'true') => {
    writeFileSync(join(repo, '.herdr-version'), `app 1.0\ncore ${core}\n`);
    f.clear();
    run('bash', [resolve(scripts, 'herdr-update-pr.sh')], repo, {
      ...f.env, APP_VERSION: '1.0', CORE_VERSION: core, RUN_URL: 'https://example.invalid/run',
      NUMBER: number, DRAFT: draft,
    });
  };
  publish('1.1');
  const first = git('ls-remote', origin, 'refs/heads/bot/herdr-update').split(/\s/)[0];
  assert.ok(f.calls().some(args => args[0] === 'pr' && args[1] === 'create' && args.includes('--draft')));
  publish('1.1', '9');
  assert.equal(git('ls-remote', origin, 'refs/heads/bot/herdr-update').split(/\s/)[0], first);
  assert.ok(f.calls().some(args => args[1] === 'edit'));
  assert.ok(!f.calls().some(args => args[1] === 'ready'));
  publish('1.2', '9', 'false');
  git('fetch', 'origin', 'bot/herdr-update');
  const second = git('rev-parse', 'FETCH_HEAD');
  assert.equal(git('rev-parse', `${second}^`), first);
  assert.equal(git('show', `${second}:.herdr-version`), 'app 1.0\ncore 1.2');
  assert.ok(f.calls().some(args => args[1] === 'ready' && args.includes('--undo')));
  // A compatibility check of an old master must never publish over a newer master.
  git('reset', '--hard', 'origin/master');
  writeFileSync(join(repo, 'README.md'), 'new master\n');
  git('add', 'README.md');
  git('commit', '-m', 'Advance master');
  git('push', 'origin', 'master');
  git('checkout', '--detach', 'HEAD^');
  assert.throws(() => publish('1.3', '9'), /master changed since the compatibility check/);
  git('checkout', 'master');
  publish('1.4', '9');
  git('fetch', 'origin', 'bot/herdr-update');
  assert.equal(git('merge-base', 'FETCH_HEAD', 'origin/master'), git('rev-parse', 'origin/master'));
  assert.equal(git('rev-parse', 'FETCH_HEAD^'), second);
});
