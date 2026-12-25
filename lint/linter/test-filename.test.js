/* This file is a part of @mdn/browser-compat-data
 * See LICENSE file for more information. */

/** @import {InternalIdentifier} from '../../types/index.js' */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { Logger } from '../utils.js';

import test from './test-filename.js';

describe('test-filename', () => {
  /** @type {Logger} */
  let logger;
  /** @type {InternalIdentifier} */
  let data;
  beforeEach(() => {
    logger = new Logger('test', 'test');
    data = { api: { Interface: { feature: {} } } };
  });

  it('should not log an error for valid data and filepath', async () => {
    const filepath = 'api/Interface/feature.json';
    await test.check(logger, {
      data,
      path: { full: filepath, category: 'api' },
    });
    assert.equal(logger.messages.length, 0);
  });

  it('should replace ".json" in filepath', async () => {
    const filepath = 'api/Interface/feature.json';
    await test.check(logger, {
      data,
      path: { full: filepath, category: 'api' },
    });
    assert.equal(logger.messages.length, 0);
  });

  it('should replace "api/_globals" in filepath', async () => {
    const filepath = 'api/_globals/feature.json';
    data = { api: { feature: {} } };
    await test.check(logger, {
      data,
      path: { full: filepath, category: 'api' },
    });
    assert.equal(logger.messages.length, 0);
  });

  it('should replace "api/Console" in filepath', async () => {
    const filepath = 'api/Console/feature.json';
    data = { api: { console: { feature: {} } } };
    await test.check(logger, {
      data,
      path: { full: filepath, category: 'api' },
    });
    assert.equal(logger.messages.length, 0);
  });

  it('should replace "html/elements/input/" in filepath', async () => {
    const filepath = 'html/elements/input/feature.json';
    data = { html: { elements: { input: { type_feature: {} } } } };
    await test.check(logger, {
      data,
      path: { full: filepath, category: 'html' },
    });
    assert.equal(logger.messages.length, 0);
  });

  it('should replace "javascript/builtins/globals" in filepath', async () => {
    const filepath = 'javascript/builtins/globals/feature.json';
    data = { javascript: { builtins: { feature: {} } } };
    await test.check(logger, {
      data,
      path: { full: filepath, category: 'javascript' },
    });
    assert.equal(logger.messages.length, 0);
  });

  it('should log an error if testFilename fails', async () => {
    const filepath = 'api/Interface/feature.json';
    data = { api: { Interface: { feature: {}, other: {} } } };
    await test.check(logger, {
      data,
      path: { full: filepath, category: 'api' },
    });
    assert.equal(logger.messages.length, 1);
  });

  /** @type {{file: string, data: InternalIdentifier, expected: string}[]} */
  const splits = [
    {
      file: 'webassembly/api.json',
      data: { webassembly: { api: { Memory: { toFixedLengthBuffer: {} } } } },
      expected: 'webassembly/api/Memory.json',
    },
    {
      file: 'html/elements/input.json',
      data: { html: { elements: { input: { type_text: { extra: {} } } } } },
      expected: 'html/elements/input/text.json',
    },
    {
      file: 'html/elements/meta.json',
      data: {
        html: {
          elements: { meta: { name: { viewport: { width: { extra: {} } } } } },
        },
      },
      expected: 'html/elements/meta/name/viewport/width.json',
    },
    {
      file: 'javascript/builtins/globals.json',
      data: { javascript: { builtins: { Intl: { Locale: { extra: {} } } } } },
      expected: 'javascript/builtins/Intl.json',
    },
  ];

  for (const { file, data, expected } of splits) {
    it(`should report the nearest dedicated file ${expected} when linting ${file}`, async () => {
      await test.check(logger, {
        data,
        path: { full: file, category: file.split('/')[0] },
      });
      assert.equal(logger.messages.length, 1);
      assert.equal(logger.messages[0].level, 'error');
      assert.ok(logger.messages[0].message.includes(expected));
    });
  }

  it('should allow subfeatures in their own files', async () => {
    await test.check(logger, {
      data: { webassembly: { api: { Memory: { toFixedLengthBuffer: {} } } } },
      path: {
        full: 'webassembly/api/Memory/toFixedLengthBuffer.json',
        category: 'webassembly',
      },
    });
    assert.equal(logger.messages.length, 0);
  });

  it('should allow siblings of a missing branch', async () => {
    await test.check(logger, {
      data: { html: { elements: { meta: { charset: {} } } } },
      path: { full: 'html/elements/meta.json', category: 'html' },
    });
    assert.equal(logger.messages.length, 0);
  });

  it('should report the filename mismatch first', async () => {
    await test.check(logger, {
      data: { webassembly: { api: { Memory: { grow: {} } }, other: {} } },
      path: { full: 'webassembly/api.json', category: 'webassembly' },
    });
    assert.equal(logger.messages.length, 1);
    assert.ok(logger.messages[0].message.includes('Expected only'));
  });
});
