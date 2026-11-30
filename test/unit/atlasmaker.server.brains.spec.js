// The viewer server's loaded scans (me.Brains): one copy of each, also when
// several requests ask for it while it loads, and all the unused ones unloaded
const { assert } = require('chai');
const sinon = require('sinon');
const amri = require('../../controller/atlasmakerServer/atlasmaker-mri');
const AtlasmakerServer = require('../../controller/atlasmakerServer/atlasmakerServer');

describe('AtlasmakerServer: loaded scans', function () {
  let server;
  let loads;

  beforeEach(function () {
    server = new AtlasmakerServer({});
    // each load stays pending until the test settles it
    loads = [];
    sinon.stub(amri, 'loadMRI').callsFake((file) => new Promise((resolve, reject) => {
      loads.push({ file, resolve, reject });
    }));
  });

  afterEach(function () {
    sinon.restore();
  });

  const paths = () => server.Brains.map((brain) => brain.path);

  describe('getBrainAtPath', function () {
    it('loads a scan once for the requests made while it loads', async function () {
      const requests = [1, 2, 3, 4, 5].map(() => server.getBrainAtPath('/data/a/scan.nii.gz'));
      const scan = { dim: [1, 1, 1] };
      loads.forEach((load) => load.resolve(scan));
      const results = await Promise.all(requests);

      assert.equal(loads.length, 1);
      results.forEach((result) => assert.strictEqual(result, scan));
      assert.deepEqual(paths(), ['/data/a/scan.nii.gz']);
    });

    it('loads different scans separately', async function () {
      const requests = [server.getBrainAtPath('/data/a/scan.nii.gz'), server.getBrainAtPath('/data/b/scan.nii.gz')];
      loads.forEach((load) => load.resolve({ file: load.file }));
      const [a, b] = await Promise.all(requests);

      assert.equal(loads.length, 2);
      assert.notStrictEqual(a, b);
      assert.deepEqual(paths().sort(), ['/data/a/scan.nii.gz', '/data/b/scan.nii.gz']);
    });

    it('fails all the waiting requests, and tries again at the next one', async function () {
      const requests = [1, 2].map(() => server.getBrainAtPath('/data/a/scan.nii.gz'));
      loads.forEach((load) => load.reject(new Error('broken file')));
      const results = await Promise.allSettled(requests);

      assert.equal(loads.length, 1);
      assert.deepEqual(results.map((result) => result.status), ['rejected', 'rejected']);
      assert.deepEqual(paths(), []);

      const retry = server.getBrainAtPath('/data/a/scan.nii.gz');
      assert.equal(loads.length, 2);
      loads[1].resolve({});
      await retry;
      assert.deepEqual(paths(), ['/data/a/scan.nii.gz']);
    });

    it('loads a scan again after it was unloaded', async function () {
      const first = server.getBrainAtPath('/data/a/scan.nii.gz');
      loads[0].resolve({});
      await first;
      server.unloadMRI('/data/a/scan.nii.gz');

      const second = server.getBrainAtPath('/data/a/scan.nii.gz');
      assert.equal(loads.length, 2);
      loads[1].resolve({});
      await second;
    });
  });

  describe('unloadUnusedBrains', function () {
    const brain = (name) => ({ path: `/data/${name}/scan.nii.gz`, data: {} });
    const user = (name) => ({ uid: name, User: { dirname: `/data/${name}/`, mri: 'scan.nii.gz' } });

    it('unloads all the unused scans in one pass, also neighbouring ones', function () {
      server.Brains.push(brain('a'), brain('b'), brain('c'), brain('d'), brain('e'));
      server.unloadUnusedBrains();

      assert.deepEqual(paths(), []);
    });

    it('keeps the scans that have users', function () {
      server.Brains.push(brain('a'), brain('b'), brain('c'), brain('d'), brain('e'));
      server.US.push(user('b'), user('e'));
      server.unloadUnusedBrains();

      assert.deepEqual(paths(), ['/data/b/scan.nii.gz', '/data/e/scan.nii.gz']);
    });
  });
});
