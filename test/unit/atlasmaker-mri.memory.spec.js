/* eslint-disable no-sync */
// A loaded scan kept its header as a slice of the decompressed file, so for
// every datatype that is converted (a 7T float scan is 315 MB) the whole raw
// file stayed in memory next to the converted data: brainbox.pasteur.fr went
// above its memory limit and was restarted every 30 s (9 December 2026).
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { assert } = require('chai');
const amri = require('../../controller/atlasmakerServer/atlasmaker-mri');

describe('loadMRI: the header does not keep the decompressed file', function () {
  let dir;

  before(function () {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'amri-memory-'));
  });

  after(function () {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('copies the header of a float scan', async function () {
    const dim = [64, 64, 64];
    const scan = await amri.createNifti({
      dim,
      pixdim: [1, 1, 1],
      dir: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
      ori: [0, 0, 0]
    });
    scan.hdr.writeUInt16LE(16, 70); // datatype 16: float32
    const raw = Buffer.concat([scan.hdr, Buffer.alloc(352 - scan.hdr.length), Buffer.alloc(dim[0] * dim[1] * dim[2] * 4)]);
    const file = path.join(dir, 'float.nii.gz');
    fs.writeFileSync(file, zlib.gzipSync(raw));

    const mri = await amri.loadMRI(file);

    assert.instanceOf(mri.data, Float32Array);
    assert.equal(mri.hdr.length, 352);
    assert.isBelow(mri.hdr.buffer.byteLength, raw.length / 10, 'the header is a view of the whole decompressed file');
  });
});
