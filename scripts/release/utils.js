/* This file is a part of @mdn/browser-compat-data
 * See LICENSE file for more information. */

import { styleText } from 'node:util';

import { spawnSync } from 'cross-spawn';

import { spawn } from '../../utils/index.js';

/**
 * Check for GitHub CLI and exit the program if it's not existent
 * @returns {void}
 */
export const requireGitHubCLI = () => {
  try {
    spawn('gh', ['auth', 'status'], { stdio: 'ignore' });
  } catch (err) {
    console.trace(err);
    console.error('Error: gh failed.');
    console.error('The GitHub CLI is required.');
    console.error('See https://cli.github.com/ for installation instructions.');
    process.exit(1);
  }
};

/**
 * Check for repository write permissions
 * @returns {void}
 */
export const requireWriteAccess = () => {
  const username = spawn('gh', ['api', 'user', '-q', '.login']);
  const authStats = githubAPI(`/collaborators/${username}/permission`);

  if (authStats.permission === 'read') {
    console.error(
      'Error: you must have write access to mdn/browser-compat-data to use this script.',
    );
    process.exit(1);
  }
};

/**
 * Run a query on the GitHub API using the GitHub CLI
 * @param {string} endpoint The API endpoint to query
 * @returns {*} The response from the API
 */
export const githubAPI = (endpoint) =>
  JSON.parse(spawn('gh', ['api', `/repos/mdn/browser-compat-data${endpoint}`]));

/**
 * Query pull requests
 * @param {*} queryArgs The CLI arguments for the query
 * @returns {*} The response from the API
 */
export const queryPRs = (queryArgs) => {
  const searchDetails = {
    limit: 1000, // As many PRs as GitHub will allow
    base: 'main',
    json: 'number',
    ...queryArgs,
  };
  const args = Object.entries(searchDetails).flatMap(([key, value]) => [
    `--${key}`,
    `${value}`,
  ]);

  return JSON.parse(spawn('gh', ['pr', 'list', ...args]));
};

/**
 * Ensures main is fetched.
 * @returns {void}
 */
export const fetchMain = () => {
  spawn('git', ['fetch', 'origin', 'main']);
};

/**
 * Run a git command and return its exit status, throwing only if it could not run
 * @param {string[]} args The git arguments
 * @param {string} [cwd] The directory to run in
 * @returns {{ status: number | null; stdout: string; stderr: string }} The result
 */
const git = (args, cwd) => {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (result.error) {
    throw result.error;
  }
  return {
    status: result.status,
    stdout: result.stdout?.trim() || '',
    stderr: result.stderr?.trim() || '',
  };
};

/**
 * @typedef {object} MergedPull
 * @property {number} number The pull request number
 * @property {string} [url] The pull request URL
 * @property {string} [mergedAt] When the pull request was merged (ISO 8601)
 * @property {{ oid: string } | null} [mergeCommit] The merge commit as reported by GitHub
 */

/**
 * Keep only the pull requests whose merge commit is in `base`. A PR merged after
 * `base` was fetched is not part of the release and is picked up by the next run.
 * @template {MergedPull} T
 * @param {T[]} pulls The pull requests, with `mergeCommit` and `mergedAt` queried from GitHub
 * @param {object} [options] The options
 * @param {string} [options.base] The ref the release is built from
 * @param {string} [options.cwd] The repository directory
 * @param {boolean} [options.quiet] Do not log deferred pull requests
 * @returns {(T & { mergeCommit: { oid: string } })[]} The pull requests contained in `base`
 */
export const filterPullsInBase = (
  pulls,
  { base = 'origin/main', cwd, quiet = false } = {},
) => {
  const shallow = git(['rev-parse', '--is-shallow-repository'], cwd);
  if (shallow.status !== 0) {
    throw new Error(`git rev-parse failed: ${shallow.stderr}`);
  }
  if (shallow.stdout === 'true') {
    throw new Error('The release script requires a full clone (not shallow).');
  }

  /** @type {number | undefined} */
  let baseTime;

  return /** @type {(T & { mergeCommit: { oid: string } })[]} */ (
    pulls.filter((pull) => {
      const sha = pull.mergeCommit?.oid;
      if (!sha) {
        throw new Error(
          `#${pull.number} (${pull.url ?? 'no URL'}) has no merge commit.`,
        );
      }

      let inBase = false;
      if (git(['cat-file', '-e', `${sha}^{commit}`], cwd).status === 0) {
        const { status, stderr } = git(
          ['merge-base', '--is-ancestor', sha, base],
          cwd,
        );
        if (status !== 0 && status !== 1) {
          throw new Error(
            `git merge-base failed for #${pull.number} (status ${status}): ${stderr}`,
          );
        }
        inBase = status === 0;
      }
      if (inBase) {
        return true;
      }

      // Only a PR merged after `base` was fetched may be deferred
      if (baseTime === undefined) {
        const log = git(['log', '-1', '--format=%cI', base], cwd);
        if (log.status !== 0) {
          throw new Error(`git log failed for ${base}: ${log.stderr}`);
        }
        baseTime = Date.parse(log.stdout);
      }
      const mergedTime = Date.parse(pull.mergedAt ?? '');
      if (!(mergedTime > baseTime)) {
        throw new Error(
          `The merge commit ${sha} of #${pull.number} is not in ${base}, but the PR was not merged after it.`,
        );
      }

      if (!quiet) {
        console.log(
          styleText(
            'yellow',
            `#${pull.number} merged after ${base} was fetched, deferring to the next release PR run`,
          ),
        );
      }
      return false;
    })
  );
};

/**
 * Get the latest Git tag (excluding `next`)
 * @returns {string} The latest Git tag
 */
export const getLatestTag = () =>
  spawn('git', ['describe', '--abbrev=0', '--tags', '--exclude=next']);

/**
 * Get the date of a specified ref
 * @param {string} ref The ref to check
 * @param {boolean} [querySafe] Format the string for HTML
 * @returns {string} The ref date
 */
export const getRefDate = (ref, querySafe = false) => {
  const rawDateString = spawn('git', ['log', '-1', '--format=%aI', ref]);

  if (querySafe) {
    return rawDateString.replaceAll('+', '%2B');
  }
  return rawDateString;
};

/**
 * Wait for a key press
 * @returns {Promise<boolean>} Once the key is pressed, return
 */
export const keypress = async () => {
  process.stdin.setRawMode(true);
  return new Promise((resolve) =>
    process.stdin.once('data', () => {
      process.stdin.setRawMode(false);
      resolve(true);
    }),
  );
};
