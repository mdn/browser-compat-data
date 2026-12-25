/* This file is a part of @mdn/browser-compat-data
 * See LICENSE file for more information. */

/** @import {InternalIdentifier} from '../../types/index.js' */
/** @import {Linter, LinterData} from '../types.js' */
/** @import {Logger} from '../utils.js' */

import { globSync } from 'node:fs';

import { dataFoldersMinusBrowsers } from '../../scripts/lib/data-folders.js';
import normalizePath from '../../utils/normalize-path.js';

/**
 * Test the filename based on the identifier
 * @param {InternalIdentifier} data The identifier
 * @param {string[]} pathParts Parts of the path
 * @param {string} currentPath The current path traversed
 * @returns {string | false} A string with the error message if the lint failed, or false if it passed
 */
const testFilename = (data, pathParts, currentPath) => {
  const feature = pathParts[0];
  if (Object.keys(data).length > 1 || !(feature in data)) {
    return `Expected only "${currentPath}${feature}" but found "${currentPath}${Object.keys(
      data,
    ).join(`, ${currentPath}`)}"`;
  }

  if (pathParts.length > 1) {
    return testFilename(
      data[feature],
      pathParts.splice(1),
      currentPath + feature + '.',
    );
  }

  return false;
};

/**
 * Map a data file to its identifier path.
 * @param {string} filepath The file path
 * @returns {string} The slash-separated identifier
 */
const featurePath = (filepath) =>
  filepath
    .replace('.json', '')
    .replace('api/_globals', 'api')
    .replace('api/Console', 'api/console')
    .replace('html/elements/input/', 'html/elements/input/type_')
    .replace('javascript/builtins/globals', 'javascript/builtins');

// Include files outside the lint selection, even when only the parent is linted.
const patterns = dataFoldersMinusBrowsers.map((dir) => `${dir}/**/*.json`);
/** @type {Map<string, string>} */
const files = new Map();
for (const path of globSync(patterns, {
  cwd: new URL('../../', import.meta.url),
})) {
  const file = normalizePath(path);
  files.set(featurePath(file), file);
}

/** @type {Map<string, {file: string, keys: string[]}[]>} */
const childFiles = new Map();
for (const [path, file] of files) {
  const keys = path.split('/');
  for (let depth = keys.length - 1; depth > 0; depth--) {
    const parent = files.get(keys.slice(0, depth).join('/'));
    if (parent) {
      const children = childFiles.get(parent) ?? [];
      children.push({ file, keys });
      childFiles.set(parent, children);
      break;
    }
  }
}

/**
 * Process the data to make sure it defines the features appropriate to the file's name
 * @param {InternalIdentifier} data The raw contents of the file to test
 * @param {string} filepath The file path
 * @param {Logger} logger The logger to output errors to
 * @returns {void}
 */
const processData = (data, filepath, logger) => {
  const failed = testFilename(data, featurePath(filepath).split('/'), '');
  if (failed) {
    logger.error(failed);
    return;
  }

  for (const { file, keys } of childFiles.get(filepath) ?? []) {
    const child = keys.reduce(
      (node, key) => (node && Object.hasOwn(node, key) ? node[key] : undefined),
      /** @type {InternalIdentifier | undefined} */ (data),
    );
    if (child) {
      logger.error(
        `${JSON.stringify(keys.join('.'))} has its own file at ${JSON.stringify(file)}`,
      );
    }
  }
};

/** @type {Linter} */
export default {
  name: 'Filename',
  description:
    'Tests the filename to make sure it includes the intended feature',
  scope: 'file',
  /**
   * Test the data
   * @param {Logger} logger The logger to output errors to
   * @param {LinterData} root The data to test
   */
  check: (logger, { data, path: { full } }) => {
    processData(/** @type {InternalIdentifier} */ (data), full, logger);
  },
};
