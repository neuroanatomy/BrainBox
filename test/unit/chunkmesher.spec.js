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
      const [chunk] = createChunkMesher(data.slice(), dim, pixdim, 1, 64).meshAll();
      expect(chunk.positions.length).to.equal(whole.positions.length);
      expect(byPosition(chunk.positions, chunk.indices).sort()).to.deep.equal(byPosition(whole.positions, whole.indices).sort());
    });

    [4, 8].forEach((size) => {
      it(`in chunks of ${size} gives the faces and the normals of one chunk (${name})`, function() {
        const one = createChunkMesher(data.slice(), dim, pixdim, 1, 64).meshAll();
        const many = createChunkMesher(data.slice(), dim, pixdim, 1, size).meshAll();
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
    const many = createChunkMesher(blob(2, 3), dim, pixdim, 1, 4).meshAll();
    const seen = new Map();
    many.forEach((c) => c.cells.forEach((cell, v) => {
      const p = Array.from(c.positions.subarray(3 * v, 3 * v + 3)).join(',');
      if (seen.has(cell)) { expect(seen.get(cell)).to.equal(p); }
      seen.set(cell, p);
    }));
  });

  it('is empty for an empty volume, a full one, and a volume of one voxel across', function() {
    expect(createChunkMesher(new Uint8Array(1000), [10, 10, 10], [1, 1, 1], 1, 4).meshAll()).to.have.lengthOf(0);
    expect(createChunkMesher(new Uint8Array(1000).fill(1), [10, 10, 10], [1, 1, 1], 1, 4).meshAll()).to.have.lengthOf(0);
    expect(createChunkMesher(new Uint8Array(100).fill(1), [10, 10, 1], [1, 1, 1], 1, 4).meshAll()).to.have.lengthOf(0);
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
        const mesher = createChunkMesher(blob(3, 2), dim, pixdim, 1, size);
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
      const mesher = createChunkMesher(data, dim, pixdim, 1, 4);
      expect(mesher.edit([5], [data[5]]).size).to.equal(0);
      for (let i = 0; i < data.length; i += 7) {
        expect(mesher.edit([i], [1 - data[i]]).size).to.be.within(1, 8);
        mesher.edit([i], [data[i]]);
      }
    });

    it('meshes again everything for a new volume', function() {
      const mesher = createChunkMesher(blob(3, 2), dim, pixdim, 1, 8);
      const other = blob(9, 2);
      mesher.setData(other.slice());
      const fresh = createChunkMesher(other.slice(), dim, pixdim, 1, 8).meshAll();
      expect(mesher.meshAll().map((c) => c.key)).to.deep.equal(fresh.map((c) => c.key));
    });
  });
});
