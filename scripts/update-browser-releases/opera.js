/* This file is a part of @mdn/browser-compat-data
 * See LICENSE file for more information. */

/** @import {RSSItem} from './utils.js' */

/**
 * @typedef {object} Release
 * @property {string} version The version number of the release
 * @property {string} date The release date
 * @property {string} releaseNote The URL of the release notes
 * @property {'current'} channel The release channel
 * @property {'Blink'} engine The name of the engine
 * @property {string} engineVersion The version of the engine
 */

/**
 * @typedef {object} OperaOptions
 * @property {string} browserName Display name of the browser.
 * @property {string} bcdBrowserName Browser key in BCD.
 * @property {string} bcdFile Path to the browser data file.
 * @property {string} releaseFeedURL Blog feed or forum category URL.
 * @property {number} [maxFeedPages] Maximum number of pages to fetch.
 * @property {string[]} [releaseFilterCreator] Authors of Android announcements.
 * @property {RegExp} titleVersionPattern Extracts the release version from a title.
 * @property {RegExp} descriptionEngineVersionPattern Extracts the Chromium version.
 */

import fs from 'node:fs/promises';

import stringify from '../lib/stringify-and-order-properties.js';

import {
  createOrUpdateBrowserEntry,
  getRSSItems,
  gfmNoteblock,
  updateBrowserEntry,
} from './utils.js';

/**
 * Yields RSS items across pages until there are no more items or the page limit is reached.
 * @param {string} baseURL the base URL of the RSS feed.
 * @param {number} maxPages the maximum number of pages to fetch.
 * @yields {RSSItem} the RSS items.
 */
async function* feedItems(baseURL, maxPages = 1) {
  for (let page = 1; page <= maxPages; page++) {
    const url = page === 1 ? baseURL : `${baseURL}?paged=${page}`;
    const items = await getRSSItems(url);
    if (!items.length) {
      break;
    }
    yield* items;
  }
}

/**
 * Extracts the engine version from the item.
 * @param {RSSItem} item the RSS item.
 * @param {RegExp} engineVersionPattern the pattern to match the description or content.
 * @returns {Promise<string>} the engine version, found
 * @throws {Error} if the blog post cannot be fetched
 */
const findEngineVersion = async (item, engineVersionPattern) => {
  const descriptionMatch = item.description.match(engineVersionPattern);

  if (descriptionMatch) {
    return descriptionMatch[1];
  }

  const res = await fetch(item.link);

  if (!res.ok) {
    throw Error(`Failed to fetch: ${item.link}`);
  }

  const html = await res.text();
  const text = html.replaceAll(/<[^>]*>/g, '');

  const contentMatch = text.match(engineVersionPattern);

  if (contentMatch) {
    return contentMatch[1];
  }

  return '';
};

/**
 * Finds desktop releases in the Opera blog feed.
 * @param {OperaOptions} options The Opera for Desktop options.
 * @param {string} currentVersion The current BCD version.
 * @returns {Promise<Release[]>} New releases from oldest to newest.
 */
const getDesktopReleases = async (options, currentVersion) => {
  const releases = /** @type {Release[]} */ ([]);
  for await (const item of feedItems(
    options.releaseFeedURL,
    options.maxFeedPages,
  )) {
    const version = item.title.match(options.titleVersionPattern)?.[1];
    if (!version) {
      continue;
    }
    if (currentVersion && Number(version) <= Number(currentVersion)) {
      break;
    }
    releases.push({
      version,
      date: new Date(item.pubDate).toISOString().split('T')[0],
      releaseNote: item.link,
      channel: 'current',
      engine: 'Blink',
      engineVersion: await findEngineVersion(
        item,
        options.descriptionEngineVersionPattern,
      ),
    });
  }
  return releases.reverse();
};

/**
 * Fetches a category or topic from the Opera forum.
 * @param {string} url The NodeBB API URL.
 * @returns {Promise<Response>} The forum response.
 */
const fetchForumData = async (url) => {
  const response = await fetch(url, {
    headers: {
      'User-Agent':
        'MDN-Browser-Release-Update-Bot/1.0 (+https://developer.mozilla.org/)',
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) {
    throw new Error(`Opera forum request failed: HTTP ${response.status}`);
  }
  return response;
};

/**
 * Finds Android announcements by the original author, even after replies.
 * @param {OperaOptions} options The Opera for Android options.
 * @param {string} currentVersion The current BCD version.
 * @param {string} currentDate The current release date.
 * @returns {Promise<Release[]>} New releases from oldest to newest.
 */
const getAndroidReleases = async (options, currentVersion, currentDate) => {
  const { releaseFeedURL, maxFeedPages = 1, releaseFilterCreator } = options;
  const { origin } = new URL(releaseFeedURL);
  const topics = new Map();

  for (let page = 1; page <= maxFeedPages; page++) {
    const url = page === 1 ? releaseFeedURL : `${releaseFeedURL}?page=${page}`;
    const response = await fetchForumData(url);
    const category = await response.json();
    if (!Array.isArray(category?.topics)) {
      throw new Error('Missing topics in Opera forum category');
    }
    for (const topic of category.topics) {
      if (
        topic?.deleted ||
        !releaseFilterCreator?.includes(topic?.user?.username) ||
        typeof topic.title !== 'string' ||
        typeof topic.timestampISO !== 'string'
      ) {
        continue;
      }
      const version = Number(
        topic.title.match(options.titleVersionPattern)?.[1],
      );
      const date = new Date(topic.timestampISO);
      if (
        !Number.isSafeInteger(version) ||
        !Number.isSafeInteger(topic.tid) ||
        topic.tid <= 0 ||
        version <= Number(currentVersion) ||
        typeof topic.slug !== 'string' ||
        !/^\d+\/[a-z0-9-]+$/.test(topic.slug) ||
        !topic.slug.startsWith(`${topic.tid}/`) ||
        Number.isNaN(date.getTime()) ||
        !topic.timestampISO.startsWith(date.toISOString().slice(0, 11))
      ) {
        continue;
      }
      topics.set(version, {
        slug: topic.slug,
        date: date.toISOString().slice(0, 10),
      });
    }

    // Topics are ordered by last activity, so an older release can come first.
    const lastActivity = category.topics.at(-1)?.lastposttimeISO;
    if (
      !category.pagination?.next?.active ||
      (typeof lastActivity === 'string' && lastActivity < currentDate)
    ) {
      break;
    }
  }

  const releases = /** @type {Release[]} */ ([]);
  for (const version of [...topics.keys()].sort((a, b) => a - b)) {
    const { slug, date } = topics.get(version);
    const response = await fetchForumData(`${origin}/api/topic/${slug}`);
    const thread = await response.json();
    const post =
      Array.isArray(thread?.posts) && Number.isSafeInteger(thread.mainPid)
        ? thread.posts.find((item) => item?.pid === thread.mainPid)
        : undefined;
    const content =
      !post?.deleted && typeof post?.content === 'string' ? post.content : '';
    releases.push({
      version: String(version),
      date,
      releaseNote: `${origin}/topic/${slug}`,
      channel: 'current',
      engine: 'Blink',
      engineVersion:
        content.match(options.descriptionEngineVersionPattern)?.[1] ?? '',
    });
  }
  return releases;
};

/**
 * Updates the JSON files listing the Opera browser releases.
 * @param {OperaOptions} options The list of options for this type of Opera.
 * @returns {Promise<string>} The log of what has been generated (empty if nothing)
 */
export const updateOperaReleases = async (options) => {
  const browser = options.bcdBrowserName;

  const isDesktop = browser === 'opera';
  const postType = isDesktop ? 'blog post' : 'forum post';

  let result = '';

  const file = await fs.readFile(`${options.bcdFile}`, 'utf-8');
  const data = JSON.parse(file.toString());
  const tracked = data.browsers[browser].releases;

  const currentBCDVersion =
    Object.keys(tracked).find(
      (version) => tracked[version].status === 'current',
    ) ?? '';

  const releases = isDesktop
    ? await getDesktopReleases(options, currentBCDVersion)
    : await getAndroidReleases(
        options,
        currentBCDVersion,
        tracked[currentBCDVersion]?.release_date ?? '',
      );

  if (!releases.length) {
    return gfmNoteblock(
      'NOTE',
      `**${options.browserName}**: No new release announcements found in [this ${isDesktop ? 'RSS feed' : 'forum category'}](<${options.releaseFeedURL}>).`,
    );
  }

  for (const release of releases) {
    const hasGap =
      !isDesktop && tracked[Number(release.version) - 1]?.status !== 'current';
    if (result && (hasGap || !release.engineVersion)) {
      result += '\n\n';
    }
    if (hasGap) {
      result += gfmNoteblock(
        'CAUTION',
        `**${options.browserName}**: Missing a release before version ${release.version}.`,
      );
      break;
    }
    if (!release.engineVersion) {
      const existingEngineVersion = tracked[release.version]?.engine_version;
      if (!existingEngineVersion) {
        result += gfmNoteblock(
          'CAUTION',
          `**${options.browserName}**: No engine version found in [this ${postType}](<${release.releaseNote}>).`,
        );
        continue;
      }
      result += gfmNoteblock(
        'WARNING',
        `**${options.browserName}**: No engine version found in [this ${postType}](<${release.releaseNote}>). Using existing engine version instead.`,
      );
      release.engineVersion = existingEngineVersion;
    }

    result += createOrUpdateBrowserEntry(
      data,
      browser,
      release.version,
      release.channel,
      release.engine,
      release.engineVersion,
      release.date,
      release.releaseNote,
    );

    // Set previous release to "retired".
    result += updateBrowserEntry(
      data,
      browser,
      String(Number(release.version) - 1),
      undefined,
      'retired',
      undefined,
      undefined,
    );
  }

  if (isDesktop) {
    const latestVersion = releases[releases.length - 1].version;
    const latestEngineVersion = tracked[latestVersion]?.engine_version;

    if (latestEngineVersion) {
      // 1. Set next release to "beta".
      result += createOrUpdateBrowserEntry(
        data,
        browser,
        String(Number(latestVersion) + 1),
        'beta',
        'Blink',
        String(Number(latestEngineVersion) + 1),
      );

      // 2. Add another release as "nightly".
      result += createOrUpdateBrowserEntry(
        data,
        browser,
        String(Number(latestVersion) + 2),
        'nightly',
        'Blink',
        String(Number(latestEngineVersion) + 2),
      );
    }
  }

  await fs.writeFile(`./${options.bcdFile}`, stringify(data) + '\n');

  // Returns the log
  if (result) {
    result = `### Updates for ${options.browserName}\n${result}`;
  }

  return result;
};
