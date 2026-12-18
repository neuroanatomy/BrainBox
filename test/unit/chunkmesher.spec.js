/* eslint-disable mocha/no-setup-in-describe, max-lines-per-function, max-statements, max-depth */
// render3D keeps its mesh up to date while the user draws by meshing again only the
// chunks an edit touches. The chunks put together must be the mesh of the volume,
// and the chunks left alone by an edit must be those a fresh mesh would give.

const { expect } = require('chai');
const surfaceNets = require('../../view/atlasmaker/src/tools/render3D/surfacenets.js');
const { createChunkMesher } = require('../../view/atlasmaker/src/tools/render3D/chunkmesher.js');

const lcg = (seed) => () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;

  return seed / 4294967296;
};

const dim = [21, 18, 24];
const pixdim = [1, 1.5, 0.5];
const blob = (seed, density) => {
  const rand = lcg(seed);
  const data = new Uint8Array(dim[0] * dim[1] * dim[2]);
  // smooth-ish blobs: random seeds grown a little
  for (let n = 0; n < 40; n += 1) {
    const cx = Math.floor(rand() * dim[0]),
      cy = Math.floor(rand() * dim[1]),
      cz = Math.floor(rand() * dim[2]);
    const r = 1 + Math.floor(rand() * density);
    for (let z = -r; z <= r; z += 1) {
      for (let y = -r; y <= r; y += 1) {
        for (let x = -r; x <= r; x += 1) {
          const X = cx + x,
            Y = cy + y,
            Z = cz + z;
          if (X >= 0 && Y >= 0 && Z >= 0 && X < dim[0] && Y < dim[1] && Z < dim[2]) { data[X + dim[0] * (Y + dim[1] * Z)] = 1; }
        }
      }
    }
  }

  return data;
};

// a triangle, by what identifies its vertices, from its first-by-id vertex on
const byCell = (chunk) => {
  const out = [];
  for (let i = 0; i < chunk.indices.length; i += 3) {
    const t = [0, 1, 2].map((k) => chunk.cells[chunk.indices[i + k]]);
    const first = t.indexOf(Math.min(...t));
    out.push([t[first], t[(first + 1) % 3], t[(first + 2) % 3]].join('>'));
  }

  return out;
};
const byPosition = (positions, indices) => {
  const out = [];
  const p = (v) => [positions[3 * v], positions[3 * v + 1], positions[3 * v + 2]].join(',');
  for (let i = 0; i < indices.length; i += 3) {
    const t = [0, 1, 2].map((k) => p(indices[i + k]));
    const first = t.indexOf([...t].sort()[0]);
    out.push([t[first], t[(first + 1) % 3], t[(first + 2) % 3]].join('>'));
  }

  return out;
};
const normalsByCell = (chunks) => {
  const out = new Map();
  chunks.forEach((c) => c.cells.forEach((cell, v) => out.set(cell, [c.normals[3 * v], c.normals[3 * v + 1], c.normals[3 * v + 2]])));

  return out;
};

describe('chunked surface nets', function() {
  [['sparse', blob(1, 1)], ['dense', blob(2, 3)]].forEach(([name, data]) => {
    it(`with one chunk gives the surface of surfaceNets (${name})`, function() {
      const whole = surfaceNets(data, dim, pixdim, 1);
      const [chunk] = createChunkMesher(data.slice(), dim, pixdim, 64).meshAll();
      expect(chunk.positions.length).to.equal(whole.positions.length);
      expect(byPosition(chunk.positions, chunk.indices).sort()).to.deep.equal(byPosition(whole.positions, whole.indices).sort());
    });

    [4, 8].forEach((size) => {
      it(`in chunks of ${size} gives the faces and the normals of one chunk (${name})`, function() {
        const one = createChunkMesher(data.slice(), dim, pixdim, 64).meshAll();
        const many = createChunkMesher(data.slice(), dim, pixdim, size).meshAll();
        expect(many.length).to.be.above(1);
        // every face in exactly one chunk
        const faces = many.flatMap(byCell).sort();
        expect(faces).to.deep.equal(byCell(one[0]).sort());
        // the normals are those of the whole surface, at the borders of the chunks too
        const reference = normalsByCell(one);
        normalsByCell(many).forEach((normal, cell) => {
          reference.get(cell).forEach((value, k) => expect(normal[k]).to.be.closeTo(value, 1e-4));
        });
      });
    });
  });

  it('has the same vertices at the borders of two chunks', function() {
    const many = createChunkMesher(blob(2, 3), dim, pixdim, 4).meshAll();
    const seen = new Map();
    many.forEach((c) => c.cells.forEach((cell, v) => {
      const p = Array.from(c.positions.subarray(3 * v, 3 * v + 3)).join(',');
      if (seen.has(cell)) { expect(seen.get(cell)).to.equal(p); }
      seen.set(cell, p);
    }));
  });

  it('is empty for an empty volume, a full one, and a volume of one voxel across', function() {
    expect(createChunkMesher(new Uint8Array(1000), [10, 10, 10], [1, 1, 1], 4).meshAll()).to.have.lengthOf(0);
    expect(createChunkMesher(new Uint8Array(1000).fill(1), [10, 10, 10], [1, 1, 1], 4).meshAll()).to.have.lengthOf(0);
    expect(createChunkMesher(new Uint8Array(100).fill(1), [10, 10, 1], [1, 1, 1], 4).meshAll()).to.have.lengthOf(0);
  });

  describe('with several labels', function() {
    // blobs of labels 1 to 3, each voxel of a blob given its label
    const labelled = (seed) => {
      const rand = lcg(seed);
      const data = new Uint8Array(dim[0] * dim[1] * dim[2]);
      [blob(seed, 2), blob(seed + 1, 2), blob(seed + 2, 1)].forEach((mask, n) => {
        mask.forEach((v, i) => { if (v && rand() < 0.9) { data[i] = n + 1; } });
      });

      return data;
    };
    const ofLabel = (meshes, label) => meshes.filter((m) => m.label === label);

    it('has one mesh per label and chunk, named by both', function() {
      const meshes = createChunkMesher(labelled(5), dim, pixdim, 8).meshAll();
      expect(new Set(meshes.map((m) => m.label))).to.deep.equal(new Set([1, 2, 3]));
      meshes.forEach((m) => expect(m.key).to.match(new RegExp(`^${m.label}\\|\\d+,\\d+,\\d+$`)));
      expect(new Set(meshes.map((m) => m.key)).size).to.equal(meshes.length);
    });

    [4, 8].forEach((size) => {
      it(`gives each label the surface of its own mask, faces and normals (chunks of ${size})`, function() {
        const data = labelled(5);
        const meshes = createChunkMesher(data.slice(), dim, pixdim, size).meshAll();
        [1, 2, 3].forEach((label) => {
          const mask = data.map((v) => (v === label ? 1 : 0));
          const [alone] = createChunkMesher(mask, dim, pixdim, 64).meshAll();
          const mine = ofLabel(meshes, label);
          expect(mine.flatMap(byCell).sort()).to.deep.equal(byCell(alone).sort());
          const reference = normalsByCell([alone]);
          normalsByCell(mine).forEach((normal, cell) => {
            reference.get(cell).forEach((value, k) => expect(normal[k]).to.be.closeTo(value, 1e-4));
          });
        });
      });
    });

    it('does not mesh label 0', function() {
      const meshes = createChunkMesher(labelled(5), dim, pixdim, 8).meshAll();
      expect(meshes.some((m) => m.label === 0)).to.equal(false);
    });
  });

  describe('editing', function() {
    // edits, then the chunks they dirtied meshed again, against a fresh mesh of everything
    const remeshed = (mesher, current, keys) => {
      mesher.meshKeys(keys).forEach((c) => {
        if (c.indices.length > 0) { current.set(c.key, c); } else { current.delete(c.key); }
      });
    };
    const same = (current, mesher) => {
      const fresh = new Map(mesher.meshAll().map((c) => [c.key, c]));
      expect([...current.keys()].sort()).to.deep.equal([...fresh.keys()].sort());
      fresh.forEach((c, key) => {
        const got = current.get(key);
        expect(Array.from(got.positions), key).to.deep.equal(Array.from(c.positions));
        expect(Array.from(got.indices), key).to.deep.equal(Array.from(c.indices));
        expect(Array.from(got.normals), key).to.deep.equal(Array.from(c.normals));
      });
    };

    [4, 8].forEach((size) => {
      it(`only the chunks an edit marks need meshing again (chunks of ${size})`, function() {
        const mesher = createChunkMesher(blob(3, 2), dim, pixdim, size);
        const current = new Map(mesher.meshAll().map((c) => [c.key, c]));
        const rand = lcg(7);
        for (let round = 0; round < 40; round += 1) {
          const n = 1 + Math.floor(rand() * 12);
          // some edits in a stroke, some at the borders of the volume and of the chunks
          const indices = [];
          const values = [];
          for (let i = 0; i < n; i += 1) {
            const edge = rand() < 0.3;
            const pick = (d) => (edge ? [0, d - 1, size - 1, size, 2 * size - 1][Math.floor(rand() * 5)] % d : Math.floor(rand() * d));
            indices.push(pick(dim[0]) + dim[0] * (pick(dim[1]) + dim[1] * pick(dim[2])));
            values.push(rand() < 0.5 ? 1 : 0);
          }
          const keys = mesher.edit(indices, values);
          remeshed(mesher, current, keys);
          same(current, mesher);
        }
      });
    });

    it('marks no chunk for an edit that changes nothing, and at most 8 for a voxel', function() {
      const data = blob(3, 2);
      const mesher = createChunkMesher(data, dim, pixdim, 4);
      expect(mesher.edit([5], [data[5]]).size).to.equal(0);
      for (let i = 0; i < data.length; i += 7) {
        expect(mesher.edit([i], [1 - data[i]]).size).to.be.within(1, 8);
        mesher.edit([i], [data[i]]);
      }
    });

    it('follows edits that change a voxel from one label to another, add a label and remove one', function() {
      const data = new Uint8Array(dim[0] * dim[1] * dim[2]);
      const set = (x, y, z, v) => ({ i: x + dim[0] * (y + dim[1] * z), v });
      for (let z = 4; z < 9; z += 1) {
        for (let y = 4; y < 9; y += 1) {
          for (let x = 4; x < 9; x += 1) { data[x + dim[0] * (y + dim[1] * z)] = x < 6 ? 1 : 2; }
        }
      }
      const mesher = createChunkMesher(data, dim, pixdim, 4);
      const current = new Map(mesher.meshAll().map((c) => [c.key, c]));
      const apply = (voxels) => {
        const keys = mesher.edit(voxels.map((e) => e.i), voxels.map((e) => e.v));
        remeshed(mesher, current, keys);
        same(current, mesher);
      };
      // label 1 voxels take label 2
      apply([set(4, 4, 4, 2), set(5, 4, 4, 2), set(4, 5, 4, 2)]);
      // a new label, far away
      apply([set(15, 12, 18, 7), set(16, 12, 18, 7)]);
      expect([...current.values()].some((c) => c.label === 7)).to.equal(true);
      // and gone again
      apply([set(15, 12, 18, 0), set(16, 12, 18, 0)]);
      expect([...current.values()].some((c) => c.label === 7)).to.equal(false);
      // label 1 erased altogether
      const ones = [];
      data.forEach((v, i) => { if (v === 1) { ones.push({ i, v: 0 }); } });
      apply(ones);
      expect([...current.values()].some((c) => c.label === 1)).to.equal(false);
    });

    it('follows random edits among several labels', function() {
      const rand = lcg(11);
      const mesher = createChunkMesher(new Uint8Array(dim[0] * dim[1] * dim[2]).map((_, i) => (i % 97 < 20 ? 1 + (i % 3) : 0)), dim, pixdim, 8);
      const current = new Map(mesher.meshAll().map((c) => [c.key, c]));
      for (let round = 0; round < 30; round += 1) {
        const indices = [];
        const values = [];
        for (let i = 0; i < 1 + Math.floor(rand() * 10); i += 1) {
          indices.push(Math.floor(rand() * dim[0] * dim[1] * dim[2]));
          values.push(Math.floor(rand() * 4));
        }
        remeshed(mesher, current, mesher.edit(indices, values));
        same(current, mesher);
      }
    });

    it('meshes again everything for a new volume', function() {
      const mesher = createChunkMesher(blob(3, 2), dim, pixdim, 8);
      const other = blob(9, 2);
      mesher.setData(other.slice());
      const fresh = createChunkMesher(other.slice(), dim, pixdim, 8).meshAll();
      expect(mesher.meshAll().map((c) => c.key)).to.deep.equal(fresh.map((c) => c.key));
    });
  });
});
