import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDriveMeter, detectPlatform } from '../../public/assets/analytics.js';

test('platforms are told apart, an iPad from a Mac included', () => {
  const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15';
  for (const [userAgent, maxTouchPoints, expected] of [
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', 5, 'ios'],
    [mac, 5, 'ipados'],
    [mac, 0, 'macos'],
    ['Mozilla/5.0 (Linux; Android 10; K)', 5, 'android'],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 10, 'windows'],
    ['Mozilla/5.0 (X11; Linux x86_64)', 0, 'linux'],
    ['', 0, 'other'],
  ]) assert.equal(detectPlatform({ userAgent, maxTouchPoints }), expected);
});

test('a map counts as used once, after some driving, and again on the next map', () => {
  let used = 0;
  const meter = createDriveMeter(() => { used += 1; });
  meter.startMap('a');
  for (let i = 0; i < 100; i += 1) meter.step(0, 0.05);
  assert.equal(meter.takeSeconds(), 0, 'standing still is not driving');
  meter.step(-4, 1);
  assert.equal(used, 0);
  meter.step(4, 1.5);
  meter.step(4, 5);
  assert.equal(used, 1);
  assert.equal(meter.takeSeconds(), 7);
  meter.step(4, 0.5);
  assert.equal(meter.takeSeconds(), 1, 'the remainder is kept');
  meter.startMap('a');
  meter.step(4, 2);
  assert.equal(used, 1, 'the same map again is not a new use');
  meter.startMap('b');
  meter.step(4, 2);
  assert.equal(used, 2);
});
