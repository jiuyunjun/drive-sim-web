import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRewind } from '../../public/assets/rewind.js';

test('going back takes three seconds of driving, and more each time', () => {
  const rewind = createRewind();
  assert.equal(rewind.back(), null);
  let x = 0;
  const run = (seconds, isMoving = true) => {
    for (let i = 0; i < Math.round(seconds * 60); i += 1) {
      if (isMoving) x += 1 / 60;
      rewind.record(1 / 60, isMoving, () => x);
    }
  };
  run(10);
  run(20, false); // standing still does not count
  const near = (value, expected) => assert.ok(Math.abs(value - expected) < 0.25, `${value} is about ${expected}`);
  x = rewind.back();
  near(x, 7);
  x = rewind.back();
  near(x, 4);
  run(1);
  x = rewind.back();
  near(x, 2);
  near(rewind.back(), 0);
  near(rewind.back(), 0);
  rewind.clear();
  assert.equal(rewind.back(), null);
});

test('only the last stretch is kept', () => {
  const rewind = createRewind({ keep: 6 });
  let n = 0;
  for (let i = 0; i < 600; i += 1) rewind.record(0.1, true, () => (n += 1));
  let oldest;
  for (let i = 0; i < 10; i += 1) oldest = rewind.back();
  assert.ok(n - oldest <= 62);
});
