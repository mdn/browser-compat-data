/* This file is a part of @mdn/browser-compat-data
 * See LICENSE file for more information. */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';

import { spawnSync } from 'cross-spawn';

import { filterPullsInBase } from './utils.js';

/**
 * Run git in a test repository
 * @param {string} cwd The repository directory
 * @param {string[]} args The git arguments
 * @param {string} [date] The commit date (ISO 8601)
 * @returns {string} The trimmed stdout
 */
const git = (cwd, args, date) => {
  // Drop inherited `GIT_DIR` and friends, which would override `cwd`
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')),
  );
  if (date) {
    env.GIT_COMMITTER_DATE = date;
    env.GIT_AUTHOR_DATE = date;
  }

  const result = spawnSync(
    'git',
    [
      '-c',
      'user.name=test',
      '-c',
      'user.email=test@example.com',
      '-c',
      'commit.gpgsign=false',
      '-c',
      'core.hooksPath=/dev/null',
      ...args,
    ],
    { cwd, env, encoding: 'utf8' },
  );
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
};

describe('filterPullsInBase', () => {
  /** @type {string} */
  let tmp;
  /** @type {string} */
  let repo;
  /** @type {string} */
  let shallow;
  /** @type {Record<string, string>} */
  const sha = { missing: 'f'.repeat(40) };

  before(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bcd-release-'));
    repo = path.join(tmp, 'repo');
    fs.mkdirSync(repo);
    git(repo, ['init', '-q']);
    for (const [name, date] of [
      ['a', '2026-01-01T00:00:00Z'],
      ['b', '2026-01-02T00:00:00Z'],
      ['c', '2026-01-03T00:00:00Z'],
    ]) {
      git(repo, ['commit', '-q', '--allow-empty', '-m', name], date);
      sha[name] = git(repo, ['rev-parse', 'HEAD']);
    }
    // `origin/main` is at `b`, so `c` was merged after the fetch
    git(repo, ['update-ref', 'refs/remotes/origin/main', sha.b]);

    shallow = path.join(tmp, 'shallow');
    git(tmp, [
      'clone',
      '-q',
      '--depth',
      '1',
      pathToFileURL(repo).href,
      shallow,
    ]);
  });

  after(() => {
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  const cases = [
    {
      name: 'keeps an ancestor of the base',
      commit: 'a',
      mergedAt: '2026-01-01T00:00:00Z',
      kept: true,
    },
    {
      name: 'keeps the base commit itself',
      commit: 'b',
      mergedAt: '2026-01-02T00:00:00Z',
      kept: true,
    },
    {
      name: 'defers a commit merged after the base',
      commit: 'c',
      mergedAt: '2026-01-03T00:00:00Z',
      kept: false,
    },
    {
      name: 'defers a missing commit of a PR merged after the base',
      commit: 'missing',
      mergedAt: '2026-01-03T00:00:00Z',
      kept: false,
    },
  ];

  for (const { name, commit, mergedAt, kept } of cases) {
    it(name, () => {
      const pull = { number: 1, mergedAt, mergeCommit: { oid: sha[commit] } };
      const result = filterPullsInBase([pull], { cwd: repo, quiet: true });
      assert.deepEqual(result, kept ? [pull] : []);
    });
  }

  const errorCases = [
    {
      name: 'throws on a null merge commit',
      pull: { number: 7, mergeCommit: null },
      message: /#7 .*no merge commit/,
    },
    {
      name: 'throws on a missing merge commit',
      pull: { number: 8 },
      message: /#8 .*no merge commit/,
    },
    {
      name: 'throws on a missing commit of a PR merged before the base',
      pull: {
        number: 9,
        mergedAt: '2026-01-01T00:00:00Z',
        mergeCommit: { oid: 'missing' },
      },
      message: /merge commit .* of #9 is not in origin\/main/,
    },
    {
      name: 'throws on a commit after the base without a merge date',
      pull: { number: 10, mergeCommit: { oid: 'c' } },
      message: /merge commit .* of #10 is not in origin\/main/,
    },
    {
      name: 'throws on an invalid base ref',
      pull: { number: 11, mergeCommit: { oid: 'a' } },
      options: { base: 'refs/remotes/origin/nope' },
      message: /git merge-base failed for #11/,
    },
    {
      name: 'throws on an invalid base ref for a missing commit',
      pull: {
        number: 13,
        mergedAt: '2026-01-03T00:00:00Z',
        mergeCommit: { oid: 'missing' },
      },
      options: { base: 'refs/remotes/origin/nope' },
      message: /git log failed for refs\/remotes\/origin\/nope/,
    },
  ];

  for (const { name, pull, options, message } of errorCases) {
    it(name, () => {
      const oid = pull.mergeCommit?.oid;
      const resolved = oid ? { ...pull, mergeCommit: { oid: sha[oid] } } : pull;
      assert.throws(
        () =>
          filterPullsInBase([resolved], { cwd: repo, quiet: true, ...options }),
        message,
      );
    });
  }

  it('throws outside a git repository', () => {
    assert.throws(
      () =>
        filterPullsInBase([{ number: 1, mergeCommit: { oid: sha.a } }], {
          cwd: tmp,
          quiet: true,
        }),
      /git rev-parse failed/,
    );
  });

  it('throws in a shallow clone', () => {
    assert.throws(
      () =>
        filterPullsInBase([{ number: 1, mergeCommit: { oid: sha.a } }], {
          cwd: shallow,
          quiet: true,
        }),
      /full clone/,
    );
  });
});
