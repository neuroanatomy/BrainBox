'use strict';

// Scans reach the server's disk from POST /mri/json (a download) and from
// POST /mri/upload-from-url (the browser's copy). Both keep a reserve free, for
// the database and the backup: brainbox.pasteur.fr stopped when downloads and
// the backup filled its disk and MongoDB could not write (1 December 2026).
//
// The free space is the one fs.promises.statfs gives, which the tests replace.

const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const chai = require('chai');
const { assert } = chai;
const chaiHttp = require('chai-http');
chai.use(chaiHttp);
const sinon = require('sinon');
const U = require('../utils.js');
const publicFetch = require('../../controller/mri/public-fetch');

const GB = 1e9;
const RESERVE_GB = 5;
const BIG_BYTES = 40 * 1024 * 1024;
const brainFile = path.join(__dirname, '../../public/test_data/bert_brain.nii.gz');
const tmpDir = path.join(__dirname, '../../tmp');
const dataDir = (source) => path.join(__dirname, '../../public/data', crypto.createHash('md5').update(source)
  .digest('hex'));
// a public-looking name, which the tests give the address of the stub server
const HOST = 'scans.example.org';

const listFiles = (dir) => fs.promises.readdir(dir).catch(() => []);

/**
 * Ask the server for the MRI of a URL until its download has ended
 * @param {string} source The MRI's URL
 * @returns {Promise<object>} The server's last answer
 */
const download = async (source) => {
  // loading the test brain has taken several seconds on a busy computer
  const deadline = Date.now() + 20000;
  for (;;) {
    // eslint-disable-next-line no-await-in-loop
    const res = await chai.request(U.serverURL).post('/mri/json')
      .send({ url: source, token: U.testToken + U.userFoo.nickname });
    if (!res.body || res.body.success !== 'downloading' || Date.now() > deadline) {
      return res;
    }
    // eslint-disable-next-line no-await-in-loop
    await U.delay(100);
  }
};

describe('Scans are not written to a nearly full disk', function () {
  // eslint-disable-next-line no-invalid-this
  this.timeout(U.mediumTimeout);

  let port, previousReserve, stub;
  const sources = [];
  const stubRequests = [];

  const at = (pathname) => {
    const source = `http://${HOST}:${port}${pathname}`;
    sources.push(source);

    return source;
  };

  // each reading of the free space takes the next value; the last one stays
  const freeSpace = (...values) => {
    let reading = 0;

    return sinon.stub(fs.promises, 'statfs').callsFake(() => {
      const free = values[Math.min(reading, values.length - 1)];
      reading += 1;

      return Promise.resolve({ bsize: 1, bavail: free, blocks: 150 * GB, bfree: free });
    });
  };

  const assertRefused = async (res, source) => {
    assert.equal(res.status, 403, JSON.stringify(res.body));
    assert.strictEqual(res.body.success, false);
    assert.include(res.body.error, 'disk space');
    assert.notProperty(res.body, 'clientDownloadRequired', 'the browser must not be asked to send the file instead');
    assert.deepEqual(await listFiles(dataDir(source)), []);
  };

  before(async function () {
    previousReserve = process.env.MIN_FREE_DISK_GB;
    process.env.MIN_FREE_DISK_GB = String(RESERVE_GB);
    stub = http.createServer((req, res) => {
      stubRequests.push(req.url);
      if (req.url.startsWith('/big-unknown-length')) {
        // no Content-Length
        res.write(Buffer.alloc(BIG_BYTES / 2));
        res.end(Buffer.alloc(BIG_BYTES / 2));

        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': fs.statSync(brainFile).size }); // eslint-disable-line no-sync
      fs.createReadStream(brainFile).pipe(res);
    });
    await new Promise((resolve) => { stub.listen(0, '127.0.0.1', resolve); });
    ({ port } = stub.address());
  });

  after(async function () {
    if (typeof previousReserve === 'undefined') {
      delete process.env.MIN_FREE_DISK_GB;
    } else {
      process.env.MIN_FREE_DISK_GB = previousReserve;
    }
    stub.close();
    for (const source of sources) {
      // eslint-disable-next-line no-await-in-loop
      await U.removeMRI({ dirPath: dataDir(source), srcURL: source });
    }
  });

  beforeEach(function () {
    stubRequests.length = 0;
    sinon.stub(publicFetch, 'lookup').resolves([{ address: '127.0.0.1', family: 4 }]);
    U.allowTestServer();
  });

  afterEach(function () {
    sinon.restore();
  });

  describe('POST /mri/json', function () {
    it('downloads when there is room', async function () {
      freeSpace(100 * GB);
      const res = await download(at('/room.nii.gz'));
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.strictEqual(res.body.success, true);
    });

    it('refuses when the free space is under the reserve', async function () {
      freeSpace((RESERVE_GB - 1) * GB);
      const source = at('/under-reserve.nii.gz');
      await assertRefused(await download(source), source);
    });

    it('refuses a file whose announced size would go into the reserve', async function () {
      freeSpace((RESERVE_GB * GB) + 1000);
      const source = at('/would-not-fit.nii.gz');
      await assertRefused(await download(source), source);
    });

    it('stops a download of unknown size when the free space runs short, and leaves no part', async function () {
      // room when it starts, none left soon after
      freeSpace(100 * GB, (RESERVE_GB - 1) * GB);
      const source = at('/big-unknown-length.nii.gz');
      await assertRefused(await download(source), source);
    });
  });

  describe('POST /mri/upload-from-url', function () {
    it('refuses the file before any of it is written', async function () {
      freeSpace((RESERVE_GB - 1) * GB);
      const source = at('/uploaded.nii.gz');
      const temporary = await listFiles(tmpDir);
      const res = await chai.request(U.serverURL).post('/mri/upload-from-url')
        .field('url', source)
        .attach('mriFile', brainFile, 'uploaded.nii.gz');

      assert.equal(res.status, 507, JSON.stringify(res.body));
      assert.include(res.body.error, 'disk space');
      assert.deepEqual(await listFiles(dataDir(source)), []);
      assert.deepEqual(await listFiles(tmpDir), temporary);
    });
  });
});
