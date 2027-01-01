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
    maxFeedPages: 3,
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

  it('processes announcements in version order despite replies', async (t) => {
    const bcdFile = await setup(t);
    const newer = {
      ...topic,
      tid: 88883,
      title: 'Opera for Android 99',
      slug: '88883/opera-for-android-99',
      timestampISO: '2026-06-10T12:00:00.000Z',
      lastposttimeISO: '2026-06-11T12:00:00.000Z',
    };
    t.mock.method(globalThis, 'fetch', async (url) => {
      if (url === options.releaseFeedURL) {
        return Response.json({
          topics: [newer],
          pagination: { next: { active: true } },
        });
      }
      if (url === options.releaseFeedURL + '?page=2') {
        return Response.json({
          topics: [topic, { lastposttimeISO: '2026-04-01T00:00:00.000Z' }],
          pagination: { next: { active: true } },
        });
      }
      if (url === 'https://forums.opera.com/api/topic/' + newer.slug) {
        return Response.json({
          mainPid: 1,
          posts: [{ pid: 1, content: 'Chromium 148' }],
        });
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
    const releases = data.browsers.opera_android.releases;
    assert.equal(releases[97].status, 'retired');
    assert.deepEqual(releases[98], {
      release_date: '2026-05-05',
      release_notes:
        'https://forums.opera.com/topic/88625/opera-for-android-98',
      status: 'retired',
      engine: 'Blink',
      engine_version: '147',
    });
    assert.equal(releases[99].status, 'current');
  });

  it('skips old, unofficial and malformed topics without fetching them', async (t) => {
    const bcdFile = await setup(t);
    t.mock.method(globalThis, 'fetch', async (url) => {
      assert.equal(url, options.releaseFeedURL);
      return Response.json({
        topics: [
          { ...topic, title: 'Opera for Android 97' },
          { ...topic, title: 'An unrelated post' },
          { ...topic, deleted: true },
          { ...topic, user: { username: 'someone-else' } },
          { ...topic, slug: '88625/../other' },
          { ...topic, slug: '123/other' },
          { ...topic, tid: 0, slug: '0/other' },
          { ...topic, tid: '88625' },
          { ...topic, slug: [topic.slug] },
          { ...topic, timestampISO: [topic.timestampISO] },
          { ...topic, timestampISO: 'invalid' },
          { ...topic, timestampISO: '2026-02-30T12:00:00.000Z' },
          { ...topic, title: null },
          null,
        ],
      });
    });

    const log = await updateOperaReleases({ ...options, bcdFile });
    assert.match(log, /No new release announcements/);
  });

  it('rejects a failed request or malformed category', async (t) => {
    const config = { ...options, bcdFile: await setup(t) };
    const request = t.mock.method(globalThis, 'fetch', async () =>
      Response.json({}, { status: 503 }),
    );
    await assert.rejects(updateOperaReleases(config), /HTTP 503/);

    request.mock.mockImplementation(async () => Response.json({ topics: {} }));
    await assert.rejects(updateOperaReleases(config), /Missing topics/);
  });

  it('ignores malformed or deleted original posts', async (t) => {
    const bcdFile = await setup(t);
    const post = { pid: 1, content: 'Chromium 147' };
    for (const thread of [
      { mainPid: 1, posts: {} },
      { posts: [{ content: post.content }] },
      { mainPid: 1, posts: [{ ...post, deleted: true }] },
      { mainPid: 1, posts: [{ ...post, content: [post.content] }] },
    ]) {
      const request = t.mock.method(globalThis, 'fetch', async (url) =>
        Response.json(
          url === options.releaseFeedURL ? { topics: [topic] } : thread,
        ),
      );
      const log = await updateOperaReleases({ ...options, bcdFile });
      assert.match(log, /No engine version found/);
      request.mock.restore();
    }
  });

  for (const { name, mainPid, current } of [
    { name: 'stops at a missing release', mainPid: 402785, current: 98 },
    {
      name: 'ignores replies when the original post is missing',
      mainPid: 402494,
      current: 97,
    },
  ]) {
    it(name, async (t) => {
      const bcdFile = await setup(t);
      const later = {
        ...topic,
        tid: 88999,
        title: 'Opera for Android 100',
        slug: '88999/opera-for-android-100',
      };
      t.mock.method(globalThis, 'fetch', async (url) =>
        Response.json(
          url === options.releaseFeedURL
            ? { topics: [topic, later] }
            : { mainPid, posts: [{ pid: 402785, content: 'Chromium 147' }] },
        ),
      );

      const log = await updateOperaReleases({ ...options, bcdFile });
      assert.match(log, /\n\n> \[!CAUTION\]\n> .*Missing a release/);
      const data = JSON.parse(await readFile(bcdFile, 'utf-8'));
      const releases = data.browsers.opera_android.releases;
      assert.equal(releases[current].status, 'current');
      assert.equal(releases[100], undefined);
      if (current === 97) {
        assert.match(log, /No engine version found/);
        assert.equal(releases[98], undefined);
      }
    });
  }
});
