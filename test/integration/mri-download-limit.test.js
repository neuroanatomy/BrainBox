'use strict';

// A client may start only a few downloads an hour (20 if anonymous): on
// 30 November 2026 single addresses downloaded 600 scans each and filled the
// server's disk. Requests that start no download are not counted.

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
const downloadLimit = require('../../controller/mri/download-limit');

const brainFile = path.join(__dirname, '../../public/test_data/bert_brain.nii.gz');
const dataDir = (source) => path.join(__dirname, '../../public/data', crypto.createHash('md5').update(source)
  .digest('hex'));
const HOST = 'scans.example.org';
const LIMIT = 2;

const listFiles = (dir) => fs.promises.readdir(dir).catch(() => []);

// a server of the test brain, which notes what it is asked for
const startStub = async (requests) => {
  const server = http.createServer((req, res) => {
    requests.push(req.url);
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': fs.statSync(brainFile).size }); // eslint-disable-line no-sync
    fs.createReadStream(brainFile).pipe(res);
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });

  return server;
};

// eslint-disable-next-line max-statements
describe('New downloads are limited per client', function () {
  // eslint-disable-next-line no-invalid-this
  this.timeout(U.mediumTimeout);

  let port, stub;
  const saved = {};
  const sources = [];
  const stubRequests = [];

  const at = (name) => {
    const source = `http://${HOST}:${port}/${name}.nii.gz`;
    sources.push(source);

    return source;
  };

  // one request; the connection is from 127.0.0.1, which the server trusts to
  // say the client's address in X-Forwarded-For
  const post = (source, { address, user } = {}) => {
    // the server reads the token from the query (not from the body)
    const request = chai.request(U.serverURL).post('/mri/json')
      .query(user ? { token: U.testToken + user } : {})
      .set('X-Forwarded-For', address);

    return request.send({ url: source });
  };

  const finished = async (source, options) => {
    const deadline = Date.now() + 20000;
    for (;;) {
      // eslint-disable-next-line no-await-in-loop
      const res = await post(source, options);
      if (res.body.success !== 'downloading' || Date.now() > deadline) { return res; }
      // eslint-disable-next-line no-await-in-loop
      await U.delay(100);
    }
  };

  before(async function () {
    for (const name of ['DOWNLOADS_PER_HOUR_ANONYMOUS', 'DOWNLOADS_PER_HOUR_USER']) { saved[name] = process.env[name]; }
    process.env.DOWNLOADS_PER_HOUR_ANONYMOUS = String(LIMIT);
    delete process.env.DOWNLOADS_PER_HOUR_USER;
    stub = await startStub(stubRequests);
    ({ port } = stub.address());
  });

  after(async function () {
    for (const [name, value] of Object.entries(saved)) {
      if (typeof value === 'undefined') { delete process.env[name]; } else { process.env[name] = value; }
    }
    stub.close();
    for (const source of sources) {
      // eslint-disable-next-line no-await-in-loop
      await U.removeMRI({ dirPath: dataDir(source), srcURL: source });
    }
  });

  beforeEach(function () {
    stubRequests.length = 0;
    downloadLimit.reset();
    sinon.stub(publicFetch, 'lookup').resolves([{ address: '127.0.0.1', family: 4 }]);
    U.allowTestServer();
  });

  afterEach(function () {
    sinon.restore();
  });

  it('refuses an anonymous address past its limit, with 429 and Retry-After, and downloads nothing', async function () {
    const address = '203.0.113.10';
    for (let i = 0; i < LIMIT; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      const res = await finished(at(`anon-${i}`), { address });
      assert.strictEqual(res.body.success, true, JSON.stringify(res.body));
    }
    const source = at('anon-over');
    const res = await post(source, { address });

    assert.equal(res.status, 429, JSON.stringify(res.body));
    assert.strictEqual(res.body.success, false);
    assert.include(res.body.error, 'Too many downloads');
    assert.isAbove(Number(res.headers['retry-after']), 0);
    assert.deepEqual(await listFiles(dataDir(source)), []);
    assert.notInclude(stubRequests, '/anon-over.nii.gz');
  });

  it('counts another address on its own', async function () {
    for (let i = 0; i < LIMIT; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await finished(at(`first-${i}`), { address: '203.0.113.11' });
    }
    const res = await finished(at('second'), { address: '203.0.113.12' });

    assert.strictEqual(res.body.success, true, JSON.stringify(res.body));
  });

  it('does not count status requests of a download, nor a scan already on the server', async function () {
    const address = '203.0.113.13';
    const source = at('counted-once');
    const first = await finished(source, { address });
    assert.strictEqual(first.body.success, true, JSON.stringify(first.body));
    for (let i = 0; i < 2 * LIMIT; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      const again = await post(source, { address });
      assert.equal(again.status, 200, JSON.stringify(again.body));
    }
    const other = await finished(at('after-repeats'), { address });

    assert.strictEqual(other.body.success, true, JSON.stringify(other.body));
  });

  it('gives a logged-in user a larger limit', async function () {
    const address = '203.0.113.14';
    for (let i = 0; i < LIMIT + 1; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      const res = await finished(at(`user-${i}`), { address, user: U.userFoo.nickname });
      assert.strictEqual(res.body.success, true, JSON.stringify(res.body));
    }
  });
});
