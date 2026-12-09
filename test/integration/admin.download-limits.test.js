'use strict';

// The admins set how many new MRI downloads a client may start an hour
// (controller/mri/download-limit.js), in the admin page.

const chai = require('chai');
const { assert } = chai;
const chaiHttp = require('chai-http');
chai.use(chaiHttp);
const U = require('../utils.js');
const admins = require('../../controller/admin/admins');
const downloadLimit = require('../../controller/mri/download-limit');

const adminToken = U.testToken + 'foo';
const otherToken = U.testToken + 'bar';
const URL = '/admin/json/download-limits';

describe('TESTING /admin/json/download-limits', function () {
  let previousAdmins, previousEnvironment;
  const settings = () => U.getNativeDB().collection('settings');

  before(async function () {
    previousAdmins = admins.getAdmins();
    admins.setAdmins(['foo']);
    // the defaults are tested: the runner turns the limit off
    previousEnvironment = process.env.DOWNLOADS_PER_HOUR_ANONYMOUS;
    delete process.env.DOWNLOADS_PER_HOUR_ANONYMOUS;
    await U.insertTestTokenForUser('bar');
  });


  beforeEach(async function () {
    downloadLimit.reset();
    await settings().deleteOne({ _id: 'downloadLimits' });
  });

  after(async function () {
    admins.setAdmins(previousAdmins);
    process.env.DOWNLOADS_PER_HOUR_ANONYMOUS = previousEnvironment;
    downloadLimit.reset();
    await settings().deleteOne({ _id: 'downloadLimits' });
  });

  it('is for admins only', async function () {
    const get = await chai.request(U.serverURL).get(URL)
      .query({ token: otherToken });
    assert.equal(get.statusCode, 403);
    const post = await chai.request(U.serverURL).post(URL)
      .query({ token: otherToken })
      .send({ anonymous: 1000, user: 1000 });
    assert.equal(post.statusCode, 403);
    assert.deepEqual(downloadLimit.limits(), downloadLimit.DEFAULTS);
  });

  it('gives the limits in force', async function () {
    const res = await chai.request(U.serverURL).get(URL)
      .query({ token: adminToken });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, { success: true, limits: { anonymous: 20, user: 200, cloud: 2 } });
  });

  it('sets them, in force at once and kept in the database', async function () {
    const res = await chai.request(U.serverURL).post(URL)
      .query({ token: adminToken })
      .send({ anonymous: 5, user: 50, cloud: 1 });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.limits, { anonymous: 5, user: 50, cloud: 1 });
    assert.deepEqual(downloadLimit.limits(), { anonymous: 5, user: 50, cloud: 1 });

    const doc = await settings().findOne({ _id: 'downloadLimits' });
    assert.include(doc, { anonymous: 5, user: 50, cloud: 1, modifiedBy: 'foo' });

    // as after a restart
    downloadLimit.reset();
    assert.deepEqual(downloadLimit.limits(), { anonymous: 20, user: 200, cloud: 2 });
    await downloadLimit.load(U.getNativeDB());
    assert.deepEqual(downloadLimit.limits(), { anonymous: 5, user: 50, cloud: 1 });
  });

  it('accepts 0, for no limit', async function () {
    const res = await chai.request(U.serverURL).post(URL)
      .query({ token: adminToken })
      .send({ anonymous: 0, user: 0, cloud: 0 });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(downloadLimit.limits(), { anonymous: 0, user: 0, cloud: 0 });
  });

  it('keeps the limit of the cloud tier when a client leaves it out', async function () {
    await chai.request(U.serverURL).post(URL)
      .query({ token: adminToken })
      .send({ anonymous: 5, user: 50, cloud: 1 });
    const res = await chai.request(U.serverURL).post(URL)
      .query({ token: adminToken })
      .send({ anonymous: 6, user: 60 });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.limits, { anonymous: 6, user: 60, cloud: 1 });
  });

  it('refuses a cloud limit that is not a whole number', async function () {
    const res = await chai.request(U.serverURL).post(URL)
      .query({ token: adminToken })
      .send({ anonymous: 5, user: 50, cloud: -1 });
    assert.equal(res.statusCode, 400);
    assert.deepEqual(downloadLimit.limits(), { anonymous: 20, user: 200, cloud: 2 });
  });

  for (const [name, body] of [
    ['a negative number', { anonymous: -1, user: 10 }],
    ['a fraction', { anonymous: 1.5, user: 10 }],
    ['text', { anonymous: 'many', user: 10 }],
    ['a missing value', { anonymous: 10 }]
  ]) {
    it(`refuses ${name}, and changes nothing`, async function () {
      const res = await chai.request(U.serverURL).post(URL)
        .query({ token: adminToken })
        .send(body);
      assert.equal(res.statusCode, 400, JSON.stringify(res.body));
      assert.deepEqual(downloadLimit.limits(), { anonymous: 20, user: 200, cloud: 2 });
      assert.isNull(await settings().findOne({ _id: 'downloadLimits' }));
    });
  }
});
