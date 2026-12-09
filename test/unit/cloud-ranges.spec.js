'use strict';

const { assert } = require('chai');
const { isCloudAddress, prefixCount } = require('../../controller/network/cloud-ranges');

describe('cloud-ranges: Google Cloud addresses', function () {
  it('knows the ranges', function () {
    assert.isAbove(prefixCount, 500);
  });

  for (const ip of ['34.122.173.216', '34.31.203.120', '23.251.146.115', '34.45.55.180', '::ffff:34.44.196.215']) {
    it(`recognises ${ip}, an address that crawled the server`, function () {
      assert.isTrue(isCloudAddress(ip));
    });
  }

  for (const ip of ['78.196.95.172', '157.99.69.68', '127.0.0.1', '::1', '::ffff:78.196.95.172', '10.36.19.5']) {
    it(`does not recognise ${ip}`, function () {
      assert.isFalse(isCloudAddress(ip));
    });
  }

  it('is not fooled by what is not an address', function () {
    assert.isFalse(isCloudAddress());
    for (const value of [null, '', 'localhost', '34.122.173', 42, {}]) {
      assert.isFalse(isCloudAddress(value), String(value));
    }
  });
});
