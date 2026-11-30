/* eslint-disable no-sync */
// The MRI controller reads a scan to get its dimensions, and must not keep it:
// nothing unloads what the web requests load, so kept scans filled the
// server's memory (brainbox.pasteur.fr stopped answering, November 2026).
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { assert } = require('chai');
const amri = require('../../controller/atlasmakerServer/atlasmaker-mri');
const MriController = require('../../controller/mri/mri.controller');

const dirname = path.resolve(__dirname, '../..');
const source = 'https://example.org/memory-test-scan.nii.gz';
const hash = crypto.createHash('md5').update(source)
  .digest('hex');
const dir = path.join(dirname, 'public/data', hash);
const filename = 'memory-test-scan.nii.gz';

const writeScan = async (dim) => {
  const scan = await amri.createNifti({
    dim,
    pixdim: [1, 1, 1],
    dir: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
    ori: [0, 0, 0]
  });
  fs.writeFileSync(path.join(dir, filename), zlib.gzipSync(Buffer.concat([scan.hdr, Buffer.alloc(352 - scan.hdr.length), scan.data])));
};

describe('MRI controller: scans are not kept in memory', function () {
  const nativeDb = {
    collection: () => ({
      findOne: () => Promise.resolve({ source, filename }),
      updateOne: () => Promise.resolve()
    })
  };
  let controller;

  before(function () {
    fs.mkdirSync(dir, { recursive: true });
    controller = new MriController();
  });

  after(function () {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const reset = async () => {
    let sent;
    await controller.reset({ query: { url: source }, nativeDb, dirname }, { send: (body) => { sent = body; } });

    return sent;
  };

  it('reads the file again at each request', async function () {
    await writeScan([4, 5, 6]);
    assert.deepEqual((await reset()).dim, [4, 5, 6]);

    await writeScan([7, 8, 9]);
    assert.deepEqual((await reset()).dim, [7, 8, 9]);
  });
});
