const test = require('node:test');
const assert = require('node:assert/strict');
const { createThrottle } = require('../src/util/throttle');

test('a throttle coalesces calls into one trailing run', async () => {
  const seen = [];
  const throttle = createThrottle((value) => seen.push(value), 20);
  throttle.run('a');
  throttle.run('b');
  throttle.run('c');
  assert.deepEqual(seen, []);
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.deepEqual(seen, ['c']);
});

test('a throttle runs again after the window closes', async () => {
  const seen = [];
  const throttle = createThrottle((value) => seen.push(value), 10);
  throttle.run('a');
  await new Promise((resolve) => setTimeout(resolve, 20));
  throttle.run('b');
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(seen, ['a', 'b']);
});

test('cancel drops a pending run', async () => {
  const seen = [];
  const throttle = createThrottle((value) => seen.push(value), 10);
  throttle.run('a');
  throttle.cancel();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(seen, []);
});
