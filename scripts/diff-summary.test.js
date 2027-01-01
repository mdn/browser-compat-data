/* This file is a part of @mdn/browser-compat-data
 * See LICENSE file for more information. */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { findPartialTags, formatPartialTags } from './diff-summary.js';

/**
 * Builds a feature with Safari support and web-features tags.
 * @param {string} safari The Safari `version_added`
 * @param {string[]} [tags] The web-features IDs
 * @returns {*} The feature
 */
const feature = (safari, tags = []) => ({
  __compat: {
    support: { safari: { version_added: safari } },
    tags: tags.map((tag) => `web-features:${tag}`),
  },
});

describe('findPartialTags', () => {
  const all = {
    api: {
      A: feature('preview', ['foo']),
      B: feature('preview', ['foo']),
      C: feature('preview', ['foo']),
      D: feature('preview', ['bar']),
      E: feature('preview', ['bar']),
    },
  };

  /**
   * @typedef {object} Case
   * @property {string} name Case name
   * @property {*[]} base Changed files before
   * @property {*[]} head Changed files after
   * @property {object} [options] Extra options
   * @property {*[]} expected Expected result
   */

  /** @type {Case[]} */
  const cases = [
    {
      name: 'reports unchanged keys of a mostly changed entry',
      base: [{ api: { A: all.api.A, B: all.api.B } }],
      head: [{ api: { A: feature('27', ['foo']), B: feature('27', ['foo']) } }],
      expected: [
        { tag: 'foo', changed: ['api.A', 'api.B'], unchanged: ['api.C'] },
      ],
    },
    {
      name: 'ignores entries that are fully changed',
      base: [{ api: { D: all.api.D, E: all.api.E } }],
      head: [{ api: { D: feature('27', ['bar']), E: feature('27', ['bar']) } }],
      expected: [],
    },
    {
      name: 'ignores entries below the ratio',
      base: [{ api: { A: all.api.A } }],
      head: [{ api: { A: feature('27', ['foo']) } }],
      expected: [],
    },
    {
      name: 'honors a lower ratio',
      base: [{ api: { A: all.api.A } }],
      head: [{ api: { A: feature('27', ['foo']) } }],
      options: { minRatio: 0.3 },
      expected: [
        {
          tag: 'foo',
          changed: ['api.A'],
          unchanged: ['api.B', 'api.C'],
        },
      ],
    },
    {
      name: 'ignores added keys',
      base: [{}],
      head: [{ api: { F: feature('27', ['bar']), G: feature('27', ['bar']) } }],
      expected: [],
    },
    {
      name: 'does not count added keys as members',
      base: [{ api: { A: all.api.A, B: all.api.B } }],
      head: [
        {
          api: {
            A: feature('27', ['foo']),
            B: feature('27', ['foo']),
            F: feature('27', ['foo']),
          },
        },
      ],
      expected: [
        { tag: 'foo', changed: ['api.A', 'api.B'], unchanged: ['api.C'] },
      ],
    },
    {
      name: 'merges keys of several changed files',
      base: [{ api: { A: all.api.A } }, { api: { B: all.api.B } }],
      head: [
        { api: { A: feature('27', ['foo']) } },
        { api: { B: feature('27', ['foo']) } },
      ],
      expected: [
        { tag: 'foo', changed: ['api.A', 'api.B'], unchanged: ['api.C'] },
      ],
    },
    {
      name: 'handles keys named like `Object.prototype` members',
      base: [{ api: { H: { toString: feature('preview', ['baz']) } } }],
      head: [{ api: { H: { toString: feature('27', ['baz']) } } }],
      expected: [],
    },
    {
      name: 'does not count removed keys as members',
      base: [{ api: { A: all.api.A, B: all.api.B } }],
      head: [{ api: { A: feature('27', ['foo']) } }],
      expected: [{ tag: 'foo', changed: ['api.A'], unchanged: ['api.C'] }],
    },
  ];

  for (const { name, base, head, options, expected } of cases) {
    it(name, () => {
      assert.deepEqual(
        findPartialTags({ all, base, head, ...options }),
        expected,
      );
    });
  }
});

describe('findPartialTags with untrusted keys', () => {
  it('does not pollute `Object.prototype`', () => {
    const file = JSON.parse(
      '{"api":{"__proto__":{"polluted":{"__compat":{"support":{}}}}}}',
    );
    findPartialTags({ all: /** @type {*} */ ({}), base: [], head: [file] });
    assert.equal(/** @type {*} */ ({}).polluted, undefined);
  });
});

describe('formatPartialTags', () => {
  it('returns an empty string without partial entries', () => {
    assert.equal(formatPartialTags([]), '');
  });

  it('lists unchanged keys per entry', () => {
    const markdown = formatPartialTags([
      { tag: 'foo', changed: ['api.A', 'api.B'], unchanged: ['api.C'] },
    ]);
    assert.match(markdown, /^<b>Partially updated web-features<\/b> \(1\)$/m);
    assert.match(
      markdown,
      /^<details open><summary><a href=".*\/foo\/"><code>foo<\/code><\/a>: 2 of 3 keys changed, 1 not changed<\/summary>$/m,
    );
    assert.match(markdown, /^- `api\.C`$/m);
    assert.match(markdown, /<\/details>$/);
  });

  it('truncates long key lists', () => {
    const unchanged = Array.from({ length: 12 }, (_, i) => `api.K${i}`);
    const markdown = formatPartialTags([
      { tag: 'foo', changed: ['api.A'], unchanged },
    ]);
    assert.match(markdown, /api\.K9`/);
    assert.doesNotMatch(markdown, /api\.K10/);
    assert.match(markdown, /and 2 more keys omitted/);
  });

  it('collapses many entries', () => {
    const markdown = formatPartialTags(
      Array.from({ length: 6 }, (_, i) => ({
        tag: `foo${i}`,
        changed: ['api.A'],
        unchanged: ['api.B'],
      })),
    );
    assert.equal(markdown.match(/^<details><summary>/gm)?.length, 6);
    assert.doesNotMatch(markdown, /<details open>/);
  });

  it('truncates long entry lists', () => {
    const markdown = formatPartialTags(
      Array.from({ length: 32 }, (_, i) => ({
        tag: `foo${i}`,
        changed: ['api.A'],
        unchanged: ['api.B'],
      })),
    );
    assert.match(markdown, /\(32\)$/m);
    assert.equal(markdown.match(/^<details>/gm)?.length, 30);
    assert.match(markdown, /and 2 more entries omitted/);
  });

  it('neutralizes untrusted characters', () => {
    const markdown = formatPartialTags([
      { tag: 'a`"<i>', changed: ['api.A'], unchanged: ['api.B](x)'] },
    ]);
    assert.doesNotMatch(markdown, /<i>|"<|\]\(x\)/);
  });
});
