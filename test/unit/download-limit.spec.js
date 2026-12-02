'use strict';

// New downloads of scans are limited per client, so that one address cannot
// fill the server's disk and memory: 10 addresses downloaded about 2300 scans
// on 30 November 2026 (docs/disk-full-outage-report-2026-12-01.md).

const { assert } = require('chai');
const downloadLimit = require('../../controller/mri/download-limit');

const HOUR = 3600 * 1000;

describe('download-limit', function () {
  let previous;

  beforeEach(function () {
    previous = { anonymous: process.env.DOWNLOADS_PER_HOUR_ANONYMOUS, user: process.env.DOWNLOADS_PER_HOUR_USER };
    delete process.env.DOWNLOADS_PER_HOUR_ANONYMOUS;
    delete process.env.DOWNLOADS_PER_HOUR_USER;
    downloadLimit.reset();
  });

  afterEach(function () {
    for (const [name, value] of [['DOWNLOADS_PER_HOUR_ANONYMOUS', previous.anonymous], ['DOWNLOADS_PER_HOUR_USER', previous.user]]) {
      if (typeof value === 'undefined') {
        delete process.env[name];
      } else {
        process.env[name] = value;
      }
    }
  });

  const req = (ip, user) => ({ ip, user: user ? { username: user } : null, isAuthenticated: () => Boolean(user) });

  it('allows an anonymous address 20 downloads an hour, and refuses the 21st', function () {
    for (let i = 0; i < 20; i += 1) {
      assert.strictEqual(downloadLimit.take(req('1.1.1.1'), 1000 + i), 0, `download ${i + 1}`);
    }
    const wait = downloadLimit.take(req('1.1.1.1'), 2000);
    assert.isAbove(wait, 0);
    assert.isAtMost(wait, 3600, 'seconds');
  });

  it('counts each address on its own', function () {
    process.env.DOWNLOADS_PER_HOUR_ANONYMOUS = '1';
    assert.strictEqual(downloadLimit.take(req('1.1.1.1'), 0), 0);
    assert.isAbove(downloadLimit.take(req('1.1.1.1'), 1), 0);
    assert.strictEqual(downloadLimit.take(req('2.2.2.2'), 2), 0);
  });

  it('allows again an hour after the download that is oldest in the window', function () {
    process.env.DOWNLOADS_PER_HOUR_ANONYMOUS = '2';
    downloadLimit.take(req('1.1.1.1'), 0);
    downloadLimit.take(req('1.1.1.1'), 10 * 60 * 1000);
    assert.strictEqual(downloadLimit.take(req('1.1.1.1'), 20 * 60 * 1000), 40 * 60);
    assert.strictEqual(downloadLimit.take(req('1.1.1.1'), HOUR + 1), 0);
  });

  it('a refused request is not counted', function () {
    process.env.DOWNLOADS_PER_HOUR_ANONYMOUS = '1';
    downloadLimit.take(req('1.1.1.1'), 0);
    for (let i = 1; i < 50; i += 1) {
      downloadLimit.take(req('1.1.1.1'), i * 1000);
    }
    assert.strictEqual(downloadLimit.take(req('1.1.1.1'), HOUR + 1), 0);
  });

  it('gives a logged-in user 200 an hour, by name and not by address', function () {
    for (let i = 0; i < 200; i += 1) {
      assert.strictEqual(downloadLimit.take(req('1.1.1.1', 'alice'), i), 0, `download ${i + 1}`);
    }
    assert.isAbove(downloadLimit.take(req('1.1.1.1', 'alice'), 300), 0);
    assert.strictEqual(downloadLimit.take(req('1.1.1.1', 'bob'), 301), 0);
    assert.strictEqual(downloadLimit.take(req('1.1.1.1'), 302), 0, 'anonymous at the same address has its own count');
  });

  it('has no limit when set to 0', function () {
    process.env.DOWNLOADS_PER_HOUR_ANONYMOUS = '0';
    for (let i = 0; i < 100; i += 1) {
      assert.strictEqual(downloadLimit.take(req('1.1.1.1'), i), 0);
    }
  });

  it('forgets addresses that have not downloaded for an hour', function () {
    downloadLimit.take(req('1.1.1.1'), 0);
    assert.strictEqual(downloadLimit.size(), 1);
    downloadLimit.sweep(HOUR + 1);
    assert.strictEqual(downloadLimit.size(), 0);
  });
});
