import assert from 'node:assert/strict';
import { runEncoderLocally } from './observe.mjs';

async function main() {
  // 1. Distinguish absent vs explicit undefined vs null
  const absentVsUndef = runEncoderLocally(() => ({
    presentUndef: undefined,
    presentNull: null,
  }));
  assert.deepEqual(absentVsUndef, {
    $outcome: 'return',
    value: {
      $t: 'obj',
      id: 'obj#1',
      tag: '[object Object]',
      entries: [
        ['presentUndef', { $t: 'undef' }],
        ['presentNull', { $t: 'null' }],
      ],
    },
  });
  // Verify absent key truly absent vs presentUndef present
  const onlyNull = runEncoderLocally(() => ({ presentNull: null }));
  assert.notDeepEqual(absentVsUndef.value.entries, onlyNull.value.entries);

  // 2. Distinguish array holes vs explicit undefined
  const sparse = runEncoderLocally(() => {
    const a = new Array(4);
    a[1] = undefined;
    a[3] = null;
    return a;
  });
  assert.deepEqual(sparse, {
    $outcome: 'return',
    value: {
      $t: 'array',
      id: 'obj#1',
      len: 4,
      items: [
        { $t: 'hole' },
        { $t: 'undef' },
        { $t: 'hole' },
        { $t: 'null' },
      ],
    },
  });

  // 3. Distinguish -0, +0, NaN, +Infinity, -Infinity, BigInt
  const nums = runEncoderLocally(() => [-0, 0, NaN, Infinity, -Infinity, 42, -9007199254740993n]);
  assert.deepEqual(nums, {
    $outcome: 'return',
    value: {
      $t: 'array',
      id: 'obj#1',
      len: 7,
      items: [
        { $t: 'num', special: '-0' },
        { $t: 'num', v: 0 },
        { $t: 'num', special: 'NaN' },
        { $t: 'num', special: '+Infinity' },
        { $t: 'num', special: '-Infinity' },
        { $t: 'num', v: 42 },
        { $t: 'bigint', v: '-9007199254740993' },
      ],
    },
  });

  // 4. Do NOT invoke arbitrary getters, toJSON, or custom .then getter!
  let getterHits = 0;
  let toJsonHits = 0;
  let thenHits = 0;
  const hostile = {};
  Object.defineProperty(hostile, 'trap', {
    enumerable: true,
    get() { getterHits++; return 'boom'; },
  });
  Object.defineProperty(hostile, 'toJSON', {
    enumerable: true,
    value: function toJSON() { toJsonHits++; return 'hijacked'; },
  });
  Object.defineProperty(hostile, 'then', {
    enumerable: true,
    get() { thenHits++; return () => {}; },
  });
  const hostileRes = runEncoderLocally(() => hostile);
  assert.equal(getterHits, 0, 'encoder must NEVER invoke arbitrary getters');
  assert.equal(toJsonHits, 0, 'encoder must NEVER invoke toJSON');
  assert.equal(thenHits, 0, 'encoder must NEVER invoke arbitrary then getter');
  assert.deepEqual(hostileRes, {
    $outcome: 'return',
    value: {
      $t: 'obj',
      id: 'obj#1',
      tag: '[object Object]',
      entries: [
        ['trap', { $t: 'accessor', get: true, set: false }],
        ['toJSON', { $t: 'fn', id: 'obj#2', name: 'toJSON' }],
        ['then', { $t: 'accessor', get: true, set: false }],
      ],
    },
  });

  // 5. Stable object identities & cycles & pre-registered labels
  const shared = { k: 1 };
  const cyclic = { self: null, shared1: shared, shared2: shared };
  cyclic.self = cyclic;
  const cycRes = runEncoderLocally(() => cyclic, [['SHARED', shared]]);
  assert.deepEqual(cycRes, {
    $outcome: 'return',
    value: {
      $t: 'obj',
      id: 'obj#1',
      tag: '[object Object]',
      entries: [
        ['self', { $t: 'cycle', id: 'obj#1' }],
        ['shared1', { $t: 'obj', id: 'SHARED', tag: '[object Object]', entries: [['k', { $t: 'num', v: 1 }]] }],
        ['shared2', { $t: 'obj', id: 'SHARED', tag: '[object Object]', entries: [['k', { $t: 'num', v: 1 }]] }],
      ],
    },
  });

  // 6. Thrown error & DOMException
  const thrown = runEncoderLocally(() => {
    throw new DOMException('not a child', 'NotFoundError');
  });
  assert.equal(thrown.$outcome, 'throw');
  assert.equal(thrown.error.$t, 'error');
  assert.equal(thrown.error.name, 'NotFoundError');
  assert.equal(thrown.error.isDOMException, true);
  assert.equal(thrown.error.code, 8);

  // 7. Resolved and rejected promises
  const resolved = await runEncoderLocally(async () => -0);
  assert.deepEqual(resolved, { $outcome: 'resolve', value: { $t: 'num', special: '-0' } });

  const rejected = await runEncoderLocally(async () => {
    throw new TypeError('bad arg');
  });
  assert.equal(rejected.$outcome, 'reject');
  assert.equal(rejected.error.$t, 'error');
  assert.equal(rejected.error.name, 'TypeError');
  assert.equal(rejected.error.message, 'bad arg');

  // 8. Property order preservation
  const ordered1 = runEncoderLocally(() => ({ b: 1, a: 2 }));
  const ordered2 = runEncoderLocally(() => ({ a: 2, b: 1 }));
  assert.notDeepEqual(ordered1.value.entries, ordered2.value.entries);

  console.log('observe.test.mjs: ALL 8 lossless observation assertions PASSED');
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
