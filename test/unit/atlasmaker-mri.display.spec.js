'use strict';

// A scan that is only drawn is kept as 8 bits: a 7T float brain took 315 MB
// (630 with the file it was read from), the 9 December 2026 restart loop of
// brainbox.pasteur.fr. The slices drawn must stay the same.

/* eslint-disable no-sync */
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { assert } = require('chai');
const amri = require('../../controller/atlasmakerServer/atlasmaker-mri');
const AtlasmakerServer = require('../../controller/atlasmakerServer/atlasmakerServer');

const DIM = [13, 11, 7];
const N = DIM[0] * DIM[1] * DIM[2];
const TYPES = {
  4: [Int16Array, 'writeInt16LE', (i) => ((i * 37) % 2000) - 700],
  16: [Float32Array, 'writeFloatLE', (i) => Math.sin(i / 7) * 123.456 + 40],
  64: [Float64Array, 'writeDoubleLE', (i) => Math.cos(i / 5) * 1e5],
  512: [Uint16Array, 'writeUInt16LE', (i) => (i * 91) % 4000]
};
const CASES = [[4, 352], [4, 354], [16, 352], [16, 354], [64, 352], [64, 354], [512, 352], [512, 354]];
const TEMPLATE = { dim: DIM, pixdim: [1, 1, 1], dir: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], ori: [0, 0, 0] };

describe('loadMRI: a scan only drawn is kept as 8 bits', function () {
  let dir;
  let server;

  before(function () {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'amri-display-'));
    server = new AtlasmakerServer({});
  });

  after(function () {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const writeFile = (name, hdr, offset, body) => {
    const file = path.join(dir, name);
    fs.writeFileSync(file, zlib.gzipSync(Buffer.concat([hdr, Buffer.alloc(offset - hdr.length), body])));

    return file;
  };

  const write = async (name, datatype, offset = 352) => {
    const [TypedArr, writer, valueAt] = TYPES[datatype];
    const scan = await amri.createNifti(TEMPLATE);
    scan.hdr.writeUInt16LE(datatype, 70);
    scan.hdr.writeFloatLE(offset, 108);
    const body = Buffer.alloc(N * TypedArr.BYTES_PER_ELEMENT);
    for (let i = 0; i < N; i += 1) { body[writer](valueAt(i), i * TypedArr.BYTES_PER_ELEMENT); }

    return writeFile(name, scan.hdr, offset, body);
  };

  const assertSameSlices = async (datatype, offset) => {
    const file = await write(`d${datatype}-${offset}.nii.gz`, datatype, offset);
    const full = await amri.loadMRI(file);
    const small = await amri.loadMRI(file, { forDisplay: true });

    assert.instanceOf(small.data, Uint8Array);
    assert.equal(small.data.length, N);
    assert.deepEqual([small.min, small.max], [0, 255]);
    assert.equal(small.dataMin, full.min);
    assert.equal(small.dataMax, full.max);
    for (const [view, slices] of [['sag', DIM[0]], ['cor', DIM[1]], ['axi', DIM[2]]]) {
      for (let slice = 0; slice < slices; slice += 1) {
        assert.deepEqual(server.drawSlice(small, view, slice).data, server.drawSlice(full, view, slice).data, `${view} ${slice}`);
      }
    }
  };

  for (const [datatype, offset] of CASES) {
    it(`draws the same slices as the full data: datatype ${datatype}, data at ${offset}${offset % 4 ? ' (misaligned)' : ''}`, function () {
      return assertSameSlices(datatype, offset);
    });
  }

  it('does not hold the decompressed file', async function () {
    const file = await write('big.nii.gz', 16);
    const small = await amri.loadMRI(file, { forDisplay: true });
    assert.equal(small.data.buffer.byteLength, N, 'the voxels are an array of their own');
  });

  it('keeps 8-bit scans as they are', async function () {
    const scan = await amri.createNifti(TEMPLATE);
    for (let i = 0; i < N; i += 1) { scan.data[i] = (i * 3) % 200 + 20; }
    const small = await amri.loadMRI(writeFile('uchar.nii.gz', scan.hdr, 352, scan.data), { forDisplay: true });

    assert.equal(small.min, 20);
    assert.equal(small.max, 219);
    assert.equal(small.data[5], scan.data[5]);
  });

  it('loads a scan with a single value without failing', async function () {
    const scan = await amri.createNifti(TEMPLATE);
    scan.hdr.writeUInt16LE(16, 70);
    const body = Buffer.alloc(N * 4);
    for (let i = 0; i < N; i += 1) { body.writeFloatLE(5, i * 4); }
    const file = writeFile('flat.nii.gz', scan.hdr, 352, body);
    const full = await amri.loadMRI(file);
    const small = await amri.loadMRI(file, { forDisplay: true });

    assert.deepEqual(server.drawSlice(small, 'axi', 2).data, server.drawSlice(full, 'axi', 2).data);
  });

  describe('decompression into one buffer', function () {
    const raw = async () => {
      const scan = await amri.createNifti(TEMPLATE);
      scan.hdr.writeUInt16LE(16, 70);
      const body = Buffer.alloc(N * 4);
      for (let i = 0; i < N; i += 1) { body.writeFloatLE(i % 50, i * 4); }

      return Buffer.concat([scan.hdr, Buffer.alloc(352 - scan.hdr.length), body]);
    };
    const expectSame = async (file) => {
      const small = await amri.loadMRI(file, { forDisplay: true });
      assert.equal(small.dataMax, 49);
      assert.equal(small.data[49], 255);
      assert.equal(small.data[0], 0);
    };

    it('reads a file made of several gzip members', async function () {
      const data = await raw();
      const file = path.join(dir, 'members.nii.gz');
      fs.writeFileSync(file, Buffer.concat([zlib.gzipSync(data.subarray(0, 1000)), zlib.gzipSync(data.subarray(1000))]));
      await expectSame(file);
    });

    it('refuses a file whose announced size is wrong, as zlib does', async function () {
      const gz = zlib.gzipSync(await raw());
      gz.writeUInt32LE(5000, gz.length - 4);
      const file = path.join(dir, 'liar.nii.gz');
      fs.writeFileSync(file, gz);
      let failed = false;
      await amri.loadMRI(file, { forDisplay: true }).catch(() => { failed = true; });
      assert.isTrue(failed);
    });

    it('refuses a truncated file', async function () {
      const gz = zlib.gzipSync(await raw());
      const file = path.join(dir, 'cut.nii.gz');
      fs.writeFileSync(file, gz.subarray(0, gz.length - 200));
      let failed = false;
      await amri.loadMRI(file, { forDisplay: true }).catch(() => { failed = true; });
      assert.isTrue(failed);
    });
  });
});
