/* This file is a part of @mdn/browser-compat-data
 * See LICENSE file for more information. */

/** @import {InternalCompatData} from '../types/index.js' */

import esMain from 'es-main';
import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';

import { walk } from '../utils/index.js';

import dataFolders from './lib/data-folders.js';
import {
  fetchAndResolve,
  getFileContent,
  getGitDiffStatuses,
  getMergeBase,
} from './lib/git.js';

const TAG_PREFIX = 'web-features:';

const MAX_LISTED_KEYS = 10;

const MAX_EXPANDED_TAGS = 5;

// Keeps the review companion comment below GitHub's comment size limit.
const MAX_LISTED_TAGS = 30;

/**
 * Neutralizes characters that could inject Markdown or HTML, as the input is untrusted.
 * @param {string} text The text
 * @returns {string} The text with unexpected characters replaced
 */
const sanitize = (text) => text.replace(/[^\w.:@$-]/g, '?');

/**
 * @typedef {object} PartialTag
 * @property {string} tag The web-features ID
 * @property {string[]} changed Keys changed by the PR
 * @property {string[]} unchanged Keys with the tag that the PR did not change
 */

/**
 * Collects, per key, the support data and the web-features IDs.
 * @param {InternalCompatData[]} files The data to walk, one item per file
 * @returns {Map<string, {support: string, tags: string[]}>} Entries by key
 */
const collect = (files) => {
  /** @type {Map<string, {support: string, tags: string[]}>} */
  const entries = new Map();
  for (const data of files) {
    for (const { path, compat } of walk(undefined, data)) {
      entries.set(path, {
        support: JSON.stringify(compat.support),
        tags: (compat.tags ?? [])
          .filter((tag) => tag.startsWith(TAG_PREFIX))
          .map((tag) => tag.slice(TAG_PREFIX.length)),
      });
    }
  }
  return entries;
};

/**
 * Finds web-features entries that the change touches only partially.
 * @param {object} input Input
 * @param {InternalCompatData} input.all Data containing all keys, unchanged ones included
 * @param {InternalCompatData[]} input.base Data of each changed file, before the change
 * @param {InternalCompatData[]} input.head Data of each changed file, after the change
 * @param {number} [input.minRatio] Minimum share of changed keys for a web-features entry to be reported
 * @returns {PartialTag[]} Partially changed web-features entries, most changed first
 */
const findPartialTags = ({ all, base, head, minRatio = 0.5 }) => {
  const allEntries = collect([all]);
  const baseEntries = collect(base);
  const headEntries = collect(head);

  /** @type {Set<string>} */
  const changedKeys = new Set();
  for (const [key, { support }] of headEntries) {
    const baseSupport = baseEntries.get(key)?.support;
    if (baseSupport !== undefined && baseSupport !== support) {
      changedKeys.add(key);
    }
  }

  /** @type {Map<string, Set<string>>} */
  const members = new Map();
  /**
   * Adds a key to the members of a web-features entry.
   * @param {string} tag The web-features ID
   * @param {string} key The BCD key
   * @returns {void}
   */
  const addMember = (tag, key) => {
    members.set(tag, (members.get(tag) ?? new Set()).add(key));
  };
  for (const [key, { tags }] of allEntries) {
    // Keys of changed files are taken from `head`, they may be tagged or untagged by the change.
    if (!baseEntries.has(key) && !headEntries.has(key)) {
      tags.forEach((tag) => addMember(tag, key));
    }
  }
  // Added keys are left out: they don't suggest that existing keys are outdated.
  for (const [key, { tags }] of headEntries) {
    if (baseEntries.has(key)) {
      tags.forEach((tag) => addMember(tag, key));
    }
  }

  /** @type {Set<string>} */
  const touchedTags = new Set();
  for (const key of changedKeys) {
    for (const entries of [baseEntries, headEntries]) {
      entries.get(key)?.tags.forEach((tag) => touchedTags.add(tag));
    }
  }

  /** @type {PartialTag[]} */
  const result = [];
  for (const tag of touchedTags) {
    const keys = [...(members.get(tag) ?? [])].sort();
    const changed = keys.filter((key) => changedKeys.has(key));
    const unchanged = keys.filter((key) => !changedKeys.has(key));
    if (
      changed.length > 0 &&
      unchanged.length > 0 &&
      changed.length / keys.length >= minRatio
    ) {
      result.push({ tag, changed, unchanged });
    }
  }

  return result.sort(
    (a, b) =>
      b.changed.length / (b.changed.length + b.unchanged.length) -
        a.changed.length / (a.changed.length + a.unchanged.length) ||
      a.tag.localeCompare(b.tag),
  );
};

/**
 * Formats partially changed web-features entries as Markdown.
 * @param {PartialTag[]} partialTags The entries to format
 * @returns {string} Markdown, or an empty string if there is nothing to report
 */
const formatPartialTags = (partialTags) => {
  if (partialTags.length === 0) {
    return '';
  }

  // Few entries are shown expanded.
  const open = partialTags.length <= MAX_EXPANDED_TAGS ? ' open' : '';

  const lines = [
    `<b>Partially updated web-features</b> (${partialTags.length})`,
    '',
    '*These web-features entries have keys that this PR does not change. Check if they need an update, too.*',
  ];
  for (const { tag, changed, unchanged } of partialTags.slice(
    0,
    MAX_LISTED_TAGS,
  )) {
    const total = changed.length + unchanged.length;
    const id = sanitize(tag);
    lines.push(
      '',
      `<details${open}><summary><a href="https://web-platform-dx.github.io/web-features-explorer/features/${id}/"><code>${id}</code></a>: ${changed.length} of ${total} keys changed, ${unchanged.length} not changed</summary>`,
      '',
      ...unchanged
        .slice(0, MAX_LISTED_KEYS)
        .map((key) => `- \`${sanitize(key)}\``),
    );
    if (unchanged.length > MAX_LISTED_KEYS) {
      lines.push(
        `- *and ${unchanged.length - MAX_LISTED_KEYS} more keys omitted*`,
      );
    }
    lines.push('', '</details>');
  }
  if (partialTags.length > MAX_LISTED_TAGS) {
    lines.push(
      '',
      `*and ${partialTags.length - MAX_LISTED_TAGS} more entries omitted*`,
    );
  }

  return lines.join('\n');
};

/**
 * Reads the data of changed files.
 * @param {string} base Base ref
 * @param {string} head Head ref
 * @returns {{base: InternalCompatData[], head: InternalCompatData[]}} Data of each changed file, before and after the change
 */
const readChangedData = (base, head) => {
  /** @type {InternalCompatData[]} */
  const baseData = [];
  /** @type {InternalCompatData[]} */
  const headData = [];

  for (const status of getGitDiffStatuses(base, head)) {
    if (
      !status.headPath.endsWith('.json') ||
      !dataFolders.some((folder) => status.headPath.startsWith(`${folder}/`))
    ) {
      continue;
    }
    if (status.value !== 'A') {
      baseData.push(JSON.parse(getFileContent(base, status.basePath)));
    }
    if (status.value !== 'D') {
      headData.push(JSON.parse(getFileContent(head, status.headPath)));
    }
  }

  return { base: baseData, head: headData };
};

if (esMain(import.meta)) {
  const argv = yargs(hideBin(process.argv))
    .command(
      '$0 [base] [head]',
      'Print a Markdown summary of a change, for the review companion comment',
    )
    .positional('base', {
      describe: 'The base ref, or a pull request number',
      type: 'string',
      default: 'origin/main',
    })
    .positional('head', {
      describe: 'The head ref',
      type: 'string',
      default: 'HEAD',
    })
    .option('min-ratio', {
      describe: 'Minimum share of changed keys for an entry to be reported',
      type: 'number',
      default: 0.5,
    })
    .parseSync();

  let { base, head } = argv;
  if (/^\d+$/.test(base)) {
    head = `pull/${base}/merge`;
    base = 'origin/main';
  }

  const headHash = fetchAndResolve(head);
  const baseHash = getMergeBase(fetchAndResolve(base), headHash);
  const changed = readChangedData(baseHash, headHash);
  // Imported late: the checked out files provide the keys the change leaves alone.
  const { default: all } = await import('../index.js');

  const sections = [
    formatPartialTags(
      findPartialTags({
        all,
        ...changed,
        minRatio: argv['min-ratio'],
      }),
    ),
  ];

  console.log(sections.filter(Boolean).join('\n\n'));
}

export { findPartialTags, formatPartialTags };
