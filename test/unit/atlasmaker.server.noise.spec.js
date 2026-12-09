'use strict';

/* eslint-disable no-sync */
// Anonymous crawlers on Google Cloud addresses are given noise instead of data
// (docs/cloud-crawler-treatment.md); nobody else is.

const zlib = require('zlib');
const { assert } = require('chai');
const jpeg = require('jpeg-js');
const AtlasmakerServer = require('../../controller/atlasmakerServer/atlasmakerServer');
const { noiseSlice, noiseGzip } = require('../../controller/atlasmakerServer/noise');

describe('AtlasmakerServer: noise for the crawlers on Google Cloud', function () {
  let server;
  let sent;

  const socket = () => ({ readyState: 1, send: (data) => { sent.push(data); } });
  const connect = (props) => {
    const ws = socket();
    server.US.push({ uid: `u${server.US.length + 1}`, socket: ws, ...props });

    return ws;
  };
  // a brain whose slices are a gradient
  const brain = () => {
    const sdim = [16, 12, 8];
    const data = new Uint8Array(16 * 12 * 8).map((_, i) => i % 256);
    const s2v = { sdim, x: 0, y: 1, z: 2, X: 0, Y: 0, Z: 0, dx: 1, dy: 1, dz: 1 };

    return { s2v, dim: sdim, data, min: 0, max: 255 };
  };

  beforeEach(function () {
    server = new AtlasmakerServer({});
    sent = [];
  });

  describe('_isNoiseClient', function () {
    it('is true for an anonymous visitor on a cloud address', function () {
      assert.isTrue(server._isNoiseClient(connect({ cloud: true, sessionName: 'Anonymous' })));
      assert.isTrue(server._isNoiseClient(connect({ cloud: true })), 'a session not known yet, without a cookie');
    });

    it('is false for a logged-in user on a cloud address', function () {
      assert.isFalse(server._isNoiseClient(connect({ cloud: true, sessionName: 'alice' })));
      assert.isFalse(server._isNoiseClient(connect({ cloud: true, cookie: 'session=1' })), 'a session not known yet, with a cookie');
    });

    it('is false for everybody else', function () {
      assert.isFalse(server._isNoiseClient(connect({ cloud: false, sessionName: 'Anonymous' })));
      assert.isFalse(server._isNoiseClient({}), 'an unknown socket');
    });
  });

  describe('slices', function () {
    it('are drawn from the brain for a normal user', function () {
      const ws = connect({ cloud: false, sessionName: 'Anonymous' });
      server.sendSliceToUser(brain(), 'axi', 3, ws);
      const real = server.drawSlice(brain(), 'axi', 3).data;
      assert.equal(sent.length, 1);
      assert.deepEqual(sent[0].subarray(0, sent[0].length - server.jpgTag.length), real);
    });

    it('are noise, of the size of the real ones, for a crawler', function () {
      for (const [view, width, height] of [['sag', 12, 8], ['cor', 16, 8], ['axi', 16, 12]]) {
        const ws = connect({ cloud: true, sessionName: 'Anonymous' });
        server.sendSliceToUser(brain(), view, 3, ws);
        const message = sent.pop();
        const image = jpeg.decode(message.subarray(0, message.length - server.jpgTag.length));
        assert.deepEqual([image.width, image.height], [width, height], view);
        assert.notDeepEqual(message.subarray(0, message.length - server.jpgTag.length), server.drawSlice(brain(), view, 3).data);
      }
    });

    it('are noise, not the same picture each time', function () {
      const seen = new Set();
      for (let i = 0; i < 40; i += 1) { seen.add(noiseSlice(16, 12).toString('hex')); }
      assert.isAbove(seen.size, 1);
    });
  });

  describe('atlases', function () {
    const atlas = () => ({ data: Buffer.alloc(3 * 1024 * 1024, 7), vectorial: [{ some: 'annotation' }] });
    const waitForMessages = async (count) => {
      for (let i = 0; i < 200 && sent.length < count; i += 1) {
        // eslint-disable-next-line no-await-in-loop
        await new Promise((resolve) => { setTimeout(resolve, 10); });
      }
    };

    it('are noise of the same length, and no annotations, for a crawler', async function () {
      const ws = connect({ cloud: true, sessionName: 'Anonymous' });
      server.sendAtlasToUser(atlas(), ws, true);
      await waitForMessages(2);
      assert.equal(sent.length, 2);
      const voxels = sent.find((message) => Buffer.isBuffer(message));
      const vectorial = JSON.parse(sent.find((message) => typeof message === 'string'));
      assert.deepEqual(vectorial, { type: 'vectorial', data: [] });
      const raw = zlib.gunzipSync(voxels.subarray(0, voxels.length - server.niiTag.length));
      assert.equal(raw.length, 3 * 1024 * 1024);
      assert.isAbove(new Set(raw.subarray(0, 4096)).size, 100, 'random bytes');
    });

    it('are the real ones for a normal user', async function () {
      const ws = connect({ cloud: false, sessionName: 'Anonymous' });
      server.sendAtlasToUser(atlas(), ws, true);
      await waitForMessages(2);
      const voxels = sent.find((message) => Buffer.isBuffer(message));
      const raw = zlib.gunzipSync(voxels.subarray(0, voxels.length - server.niiTag.length));
      assert.isTrue(raw.every((byte) => byte === 7));
      assert.include(sent.find((message) => typeof message === 'string'), 'annotation');
    });

    it('noise is small once gzipped, whatever the size of the atlas', async function () {
      const noise = await noiseGzip(64 * 1024 * 1024);
      assert.isBelow(noise.length, 1024 * 1024);
      assert.equal(zlib.gunzipSync(noise).length, 64 * 1024 * 1024);
    });
  });
});
