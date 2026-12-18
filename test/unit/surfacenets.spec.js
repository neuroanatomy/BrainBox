/* eslint-disable mocha/no-setup-in-describe, max-depth */
// render3D meshes the segmentation to help check it, so the mesh has to stay
// close to the voxels, and the typed-array rewrite of the meshing must give the
// very mesh the previous code gave (kept in fixtures/surfacenets-reference.js).

const { expect } = require('chai');
const surfaceNets = require('../../view/atlasmaker/src/tools/render3D/surfacenets.js');
const referenceFactory = require('./fixtures/surfacenets-reference.js');

const reference = (data, dim, pixdim, level) => {
  const sn = referenceFactory();
  const { vertices, faces } = sn.init({ data, dim, pixdim, level });

  return { positions: new Float32Array(vertices.flat()), indices: new Uint32Array(faces.flat()) };
};

// a deterministic pseudo-random sequence
const lcg = (seed) => () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;

  return seed / 4294967296;
};

const makeVolume = (dim, fill, Type = Uint8Array) => {
  const data = new Type(dim[0] * dim[1] * dim[2]);
  for (let z = 0; z < dim[2]; ++z) {
    for (let y = 0; y < dim[1]; ++y) {
      for (let x = 0; x < dim[0]; ++x) {
        data[x + dim[0] * (y + dim[1] * z)] = fill(x, y, z);
      }
    }
  }

  return data;
};

const rand = lcg(42);
const volumes = {
  'a single voxel': { dim: [5, 5, 5], fill: (x, y, z) => (x === 2 && y === 2 && z === 2 ? 1 : 0) },
  'a cube': { dim: [12, 10, 9], fill: (x, y, z) => (x >= 3 && x < 8 && y >= 2 && y < 7 && z >= 2 && z < 6 ? 1 : 0) },
  'a ball': { dim: [20, 20, 20], fill: (x, y, z) => ((x - 10) ** 2 + (y - 9) ** 2 + (z - 11) ** 2 < 49 ? 1 : 0) },
  'a random blob': { dim: [17, 13, 11], fill: () => (rand() < 0.4 ? 1 : 0) },
  'a mask touching the border': { dim: [8, 8, 8], fill: (x, y, z) => (x === 0 || y === 7 || z === 0 || x + y + z > 16 ? 1 : 0) },
  'a full volume': { dim: [6, 6, 6], fill: () => 1 },
  'an empty volume': { dim: [6, 6, 6], fill: () => 0 },
  'a single slice': { dim: [6, 6, 1], fill: () => 1 },
  'labels': { dim: [14, 14, 14], fill: (x, y) => (x < 4 ? 0 : 1 + ((x + y) % 3)) }
};
const pixdim = [1, 1.5, 0.5];

describe('render3D surface nets', function() {
  Object.entries(volumes).forEach(([name, { dim, fill }]) => {
    it(`gives the mesh of the previous code for ${name}`, function() {
      const data = makeVolume(dim, fill);
      const expected = reference(data, dim, pixdim, 1);
      const actual = surfaceNets(data, dim, pixdim, 1);
      expect(Array.from(actual.positions)).to.deep.equal(Array.from(expected.positions));
      expect(Array.from(actual.indices)).to.deep.equal(Array.from(expected.indices));
    });
  });

  it('gives the mesh of the previous code for a float volume with a fractional level', function() {
    const dim = [15, 14, 13];
    const data = makeVolume(dim, (x, y, z) => Math.sin(x / 3) + Math.cos(y / 4) + z / 13, Float32Array);
    const expected = reference(data, dim, [1, 1, 1], 1.2);
    const actual = surfaceNets(data, dim, [1, 1, 1], 1.2);
    expect(actual.positions.length).to.be.above(0);
    expect(Array.from(actual.positions)).to.deep.equal(Array.from(expected.positions));
    expect(Array.from(actual.indices)).to.deep.equal(Array.from(expected.indices));
  });

  it('returns empty arrays when nothing crosses the level', function() {
    const { positions, indices } = surfaceNets(makeVolume([4, 4, 4], () => 0), [4, 4, 4], [1, 1, 1], 1);
    expect(positions).to.have.lengthOf(0);
    expect(indices).to.have.lengthOf(0);
  });

  it('returns transferable buffers of exactly the size of the mesh', function() {
    const {dim} = volumes['a ball'];
    const { positions, indices } = surfaceNets(makeVolume(dim, volumes['a ball'].fill), dim, [1, 1, 1], 1);
    expect(positions.byteOffset).to.equal(0);
    expect(positions.buffer.byteLength).to.equal(positions.byteLength);
    expect(indices.buffer.byteLength).to.equal(indices.byteLength);
  });

  describe('stays close to the voxel mask', function() {
    // binary masks: with several labels the vertices are interpolated between label values, as before
    Object.entries(volumes).filter(([name]) => name !== 'labels')
      .forEach(([name, { dim, fill }]) => {
        it(`for ${name}: every vertex is within a voxel of a segmented voxel, every index is valid`, function() {
          const data = makeVolume(dim, fill);
          const { positions, indices } = surfaceNets(data, dim, [1, 1, 1], 1);
          const nv = positions.length / 3;
          indices.forEach((i) => expect(i).to.be.below(nv));
          const inside = (x, y, z) => x >= 0 && y >= 0 && z >= 0 && x < dim[0] && y < dim[1] && z < dim[2] && data[x + dim[0] * (y + dim[1] * z)] >= 1;
          for (let v = 0; v < nv; ++v) {
            const p = [positions[3 * v], positions[3 * v + 1], positions[3 * v + 2]];
            let best = Infinity;
            for (let dz = -1; dz <= 2; ++dz) {
              for (let dy = -1; dy <= 2; ++dy) {
                for (let dx = -1; dx <= 2; ++dx) {
                  const x = Math.floor(p[0]) + dx,
                    y = Math.floor(p[1]) + dy,
                    z = Math.floor(p[2]) + dz;
                  if (inside(x, y, z)) {
                    best = Math.min(best, Math.hypot(p[0] - x, p[1] - y, p[2] - z));
                  }
                }
              }
            }
            // the average of corners of one cell: never further than half its diagonal
            expect(best, `vertex ${v}`).to.be.at.most(Math.sqrt(3) / 2 + 1e-6);
          }
        });
      });

    it('a single voxel gives a mesh hugging it: all vertices within a voxel of its centre', function() {
      const { dim, fill } = volumes['a single voxel'];
      const { positions } = surfaceNets(makeVolume(dim, fill), dim, [1, 1, 1], 1);
      for (let v = 0; v < positions.length; v += 3) {
        expect(Math.hypot(positions[v] - 2, positions[v + 1] - 2, positions[v + 2] - 2)).to.be.at.most(Math.sqrt(3) / 2 + 1e-6);
      }
    });
  });
});
