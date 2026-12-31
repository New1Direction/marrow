// JSONL test inventory + outcome reporter for Playwright conformance suites.
// Journals every test ID in onBegin as `missing` so crashed workers or broken
// hooks never shrink the denominator.
//
// Adapted from context-dot-dev/blood-browser tests/suites/reporter.cjs:
// MIT License — Copyright (c) 2026 Context.dev and Blood Browser contributors.
const fs = require('node:fs');
const path = require('node:path');

function record(id, status, error = '', ms = 0) {
  const clean = String(error)
    .replace(/\x1b\[[0-9;]*m/g, '')
    .replace(/\/(?:Users|home)\/[^/\s"'`]+/g, '$HOME')
    .slice(0, 4000);
  fs.appendFileSync(process.env.JOURNAL, JSON.stringify({ id, status, error: clean, ms }) + '\n');
}

function testId(test) {
  const rel = path.relative('tests', test.location.file).split(path.sep).join('/');
  return rel + '::' + test.titlePath().slice(3).join(' › ');
}

module.exports = class MarrowPlaywrightReporter {
  onBegin(_config, suite) {
    for (const test of suite.allTests()) {
      record(testId(test), 'missing');
    }
  }

  onTestBegin(test) {
    record(testId(test), 'running');
  }

  onTestEnd(test, result) {
    const err = (result.errors || [])
      .map(e => e.message || e.value || String(e))
      .join('\n');
    record(testId(test), result.status, err, Math.round(result.duration || 0));
  }

  onError(error) {
    process.stderr.write(`[pw-reporter] ${error && (error.stack || error.message) || error}\n`);
  }
};
