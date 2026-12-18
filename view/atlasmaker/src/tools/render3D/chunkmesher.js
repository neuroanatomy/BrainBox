// The surface of a volume, in chunks, so that an edit only remeshes the chunks it
// touches (render3D updates its mesh as the user draws). The chunks are meshed by
// surfaceNetsChunk, whose faces and normals are those of the whole surface: the
// chunks of a volume, put together, are the mesh of the volume.
//
// CommonJS so that mocha can require it.

const { surfaceNetsChunk } = require('./surfacenets.js');

const CHUNK_SIZE = 32;

/**
 * @param {TypedArray} data The volume, x fastest
 * @param {number[]} dim Its dimensions
 * @param {number[]} pixdim Voxel size along each axis
 * @param {number} level The surface level
 * @param {number} [size] Chunk size, in cells (at least 4)
 * @returns {object} The mesher: meshAll(), edit(indices, values), setData(data), meshKeys(keys)
 */
const createChunkMesher = (data, dim, pixdim, level, size = CHUNK_SIZE) => {
  let volume = data;
  const counts = dim.map((d) => Math.max(Math.ceil((d - 1) / size), 1));
  const keyOf = (c) => c.join(',');

  const meshChunk = (c) => ({ key: keyOf(c), ...surfaceNetsChunk(volume, dim, pixdim, level, c, size) });

  const meshKeys = (keys) => [...keys].map((key) => meshChunk(key.split(',').map(Number)));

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
     * @returns {object[]} The chunks that have a surface: {key, positions, indices, normals, cells}
     */
    meshAll: () => {
      const chunks = [];
      for (let k = 0; k < counts[2]; ++k) {
        for (let j = 0; j < counts[1]; ++j) {
          for (let i = 0; i < counts[0]; ++i) {
            const chunk = meshChunk([i, j, k]);
            if (chunk.indices.length > 0) { chunks.push(chunk); }
          }
        }
      }

      return chunks;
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
