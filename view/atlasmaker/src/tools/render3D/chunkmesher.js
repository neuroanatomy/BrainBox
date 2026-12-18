// The surface of a volume, one mesh per label, in chunks, so that an edit only
// remeshes the chunks it touches (render3D updates its meshes as the user draws).
// Each label value is meshed as a binary mask, by surfaceNetsChunk, whose faces
// and normals are those of the whole surface of that label: the chunks of a
// label, put together, are the mesh of the label.
//
// CommonJS so that mocha can require it.

const { surfaceNetsChunk } = require('./surfacenets.js');

const CHUNK_SIZE = 32;

/**
 * @param {TypedArray} data The volume, x fastest; each value other than 0 is a label
 * @param {number[]} dim Its dimensions
 * @param {number[]} pixdim Voxel size along each axis
 * @param {number} [size] Chunk size, in cells (at least 4)
 * @returns {object} The mesher: meshAll(), edit(indices, values), setData(data), meshKeys(keys)
 */
const createChunkMesher = (data, dim, pixdim, size = CHUNK_SIZE) => {
  let volume = data;
  const counts = dim.map((d) => Math.max(Math.ceil((d - 1) / size), 1));
  const keyOf = (c) => c.join(',');
  // the labels each chunk has a surface of, to tell when one is gone
  const labelsOf = new Map();

  // the labels that can have faces in a chunk: those of the voxels it reads
  const labelsIn = (c) => {
    const lo = c.map((v) => Math.max(v * size - 2, 0));
    const hi = c.map((v, a) => Math.min(v * size + size + 1, dim[a] - 1));
    const labels = new Set();
    const [x0, y0, z0] = lo;
    const [x1, y1, z1] = hi;
    for (let z = z0; z <= z1; ++z) {
      for (let y = y0; y <= y1; ++y) {
        const row = dim[0] * (y + dim[1] * z);
        for (let x = x0; x <= x1; ++x) {
          const value = volume[row + x];
          if (value !== 0 && !Number.isNaN(value)) { labels.add(value); }
        }
      }
    }

    return labels;
  };

  // the meshes of the labels in a chunk; with `gone`, also an empty one for each label that had a surface here
  const meshChunk = (c, gone) => {
    const ck = keyOf(c);
    const out = [];
    const now = new Set();
    labelsIn(c).forEach((label) => {
      const mesh = surfaceNetsChunk(volume, dim, pixdim, 1, c, size, label);
      if (mesh.indices.length > 0) {
        now.add(label);
        out.push({ key: `${label}|${ck}`, label, ...mesh });
      }
    });
    if (gone) {
      (labelsOf.get(ck) || []).forEach((label) => {
        if (!now.has(label)) {
          out.push({ key: `${label}|${ck}`, label, positions: new Float32Array(0), indices: new Uint32Array(0), normals: new Float32Array(0), cells: new Int32Array(0) });
        }
      });
    }
    labelsOf.set(ck, now);

    return out;
  };

  const meshKeys = (keys) => [...keys].flatMap((key) => meshChunk(key.split(',').map(Number), true));

  const addDirtyChunks = (index, keys) => {
    const p = [index % dim[0], Math.floor(index / dim[0]) % dim[1], Math.floor(index / (dim[0] * dim[1]))];
    // a chunk of cells lo..lo+size-1 reads the voxels lo-2..lo+size+1
    const from = p.map((v) => Math.max(Math.floor((v - 2) / size), 0));
    const to = p.map((v, a) => Math.min(Math.floor((v + 2) / size), counts[a] - 1));
    const [i0, j0, k0] = from;
    const [i1, j1, k1] = to;
    for (let k = k0; k <= k1; ++k) {
      for (let j = j0; j <= j1; ++j) {
        for (let i = i0; i <= i1; ++i) { keys.add(keyOf([i, j, k])); }
      }
    }
  };

  return {
    counts,
    size,

    /**
     * @returns {object[]} The meshes of the labels in each chunk, those that have a surface: {key, label, positions, indices, normals, cells}
     */
    meshAll: () => {
      const meshes = [];
      labelsOf.clear();
      for (let k = 0; k < counts[2]; ++k) {
        for (let j = 0; j < counts[1]; ++j) {
          for (let i = 0; i < counts[0]; ++i) { meshes.push(...meshChunk([i, j, k], false)); }
        }
      }

      return meshes;
    },

    /**
     * Change voxels
     * @param {ArrayLike<number>} indices The voxel indices
     * @param {ArrayLike<number>} values Their new values
     * @returns {Set<string>} The keys of the chunks to mesh again
     */
    edit: (indices, values) => {
      const keys = new Set();
      for (let i = 0; i < indices.length; ++i) {
        if (volume[indices[i]] !== values[i]) {
          volume[indices[i]] = values[i];
          addDirtyChunks(indices[i], keys);
        }
      }

      return keys;
    },

    /**
     * @param {TypedArray} newData A whole new volume, of the same dimensions
     * @returns {void}
     */
    setData: (newData) => { volume = newData; },

    meshKeys
  };
};

module.exports = { createChunkMesher, CHUNK_SIZE };
