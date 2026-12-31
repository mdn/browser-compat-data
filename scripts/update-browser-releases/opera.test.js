/* This file is a part of @mdn/browser-compat-data
 * See LICENSE file for more information. */

/** @import {TestContext} from 'node:test' */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';

import { updateOperaReleases } from './opera.js';

describe('Opera for Android releases', () => {
  const options = {
    browserName: 'Opera for Android',
    bcdBrowserName: 'opera_android',
    releaseFeedURL: 'https://forums.opera.com/api/category/20',
    maxFeedPages: 2,
    releaseFilterCreator: ['abitkulova'],
    titleVersionPattern: /^Opera for Android (\d+)$/,
    descriptionEngineVersionPattern: /Chromium (\d+)/,
  };
  const topic = {
    tid: 88625,
    slug: '88625/opera-for-android-98',
    title: 'Opera for Android 98',
    user: { username: 'abitkulova' },
    timestampISO: '2026-05-05T05:27:50.165Z',
    lastposttimeISO: '2026-05-11T12:00:00.000Z',
    teaser: { user: { username: 'someone-else' } },
  };

  /**
   * Creates an Android data file with version 97 marked current.
   * @param {TestContext} t The test context.
   * @returns {Promise<string>} The data file path.
   */
  const setup = async (t) => {
    const dir = await mkdtemp('opera-');
    t.after(() => rm(dir, { recursive: true }));
    const bcdFile = `${dir}/opera_android.json`;
    const releases = { 97: { status: 'current', release_date: '2026-04-16' } };
    await writeFile(
      bcdFile,
      JSON.stringify({ browsers: { opera_android: { releases } } }),
    );
    return bcdFile;
  };

  it('uses the original announcement after a reply', async (t) => {
    const bcdFile = await setup(t);
    t.mock.method(globalThis, 'fetch', async (url) => {
      if (url === options.releaseFeedURL) {
        return Response.json({
          topics: [
            { ...topic, title: 'Opera for Android 97', slug: '88625/old' },
            {
              ...topic,
              title: 'Opera for Android 99',
              deleted: true,
              slug: '88625/deleted',
            },
            {
              ...topic,
              user: { username: 'someone-else' },
              title: 'Opera for Android 100',
              slug: '88625/unofficial',
            },
          ],
          pagination: { next: { active: true } },
        });
      }
      if (url === options.releaseFeedURL + '?page=2') {
        return Response.json({ topics: [topic] });
      }
      assert.equal(
        url,
        'https://forums.opera.com/api/topic/88625/opera-for-android-98',
      );
      return Response.json({
        mainPid: 402494,
        posts: [
          { pid: 402785, content: 'Chromium 146' },
          { pid: 402494, content: '<li>Chromium 147</li>' },
        ],
      });
    });

    const log = await updateOperaReleases({ ...options, bcdFile });
    assert.doesNotMatch(log, /CAUTION/);
    const data = JSON.parse(await readFile(bcdFile, 'utf-8'));
    assert.equal(data.browsers.opera_android.releases[97].status, 'retired');
    assert.deepEqual(data.browsers.opera_android.releases[98], {
      release_date: '2026-05-05',
      release_notes:
        'https://forums.opera.com/topic/88625/opera-for-android-98',
      status: 'current',
      engine: 'Blink',
      engine_version: '147',
    });
  });

  for (const { name, announcement, mainPid, warning } of [
    {
      name: 'keeps the current version when a release is missing',
      announcement: { ...topic, title: 'Opera for Android 99' },
      mainPid: 402785,
      warning: /Missing a release/,
    },
    {
      name: 'ignores replies when the original post is missing',
      announcement: topic,
      mainPid: 402494,
      warning: /No engine version found/,
    },
  ]) {
    it(name, async (t) => {
      const bcdFile = await setup(t);
      t.mock.method(globalThis, 'fetch', async (url) =>
        Response.json(
          url === options.releaseFeedURL
            ? { topics: [announcement] }
            : { mainPid, posts: [{ pid: 402785, content: 'Chromium 146' }] },
        ),
      );

      const log = await updateOperaReleases({ ...options, bcdFile });
      assert.match(log, warning);
      const data = JSON.parse(await readFile(bcdFile, 'utf-8'));
      const releases = data.browsers.opera_android.releases;
      assert.deepEqual(Object.keys(releases), ['97']);
      assert.equal(releases[97].status, 'current');
    });
  }
});
