/* eslint-disable max-depth, complexity, max-statements, max-lines-per-function, no-continue, no-plusplus, no-nested-ternary, sort-vars, prefer-destructuring */

// Surface Nets meshing of a segmentation, for the render3D tool.
//
// The mesh is meant to stay close to the voxels (it helps with the
// segmentation), so there is no smoothing: with a binary mask the vertices sit
// on the voxel centres, as they always did. This version produces the same
// vertices and faces as the previous one (test/unit/fixtures/surfacenets-reference.js),
// but writes them straight into typed arrays that can be transferred from the
// worker, and only visits the cells that can hold a surface.
//
// CommonJS so that mocha can require it.

// The 12 edges of a cube, as pairs of corner indices, and for each of the 256
// corner masks the edges crossed by the surface.
const cubeEdges = new Int32Array(24);
const edgeTable = new Int32Array(256);
(() => {
  let k = 0;
  for (let i = 0; i < 8; ++i) {
    for (let j = 1; j <= 4; j <<= 1) {
      const p = i ^ j;
      if (i <= p) {
        cubeEdges[k++] = i;
        cubeEdges[k++] = p;
      }
    }
  }
  for (let i = 0; i < 256; ++i) {
    let em = 0;
    for (let j = 0; j < 24; j += 2) {
      const a = Boolean(i & (1 << cubeEdges[j]));
      const b = Boolean(i & (1 << cubeEdges[j + 1]));
      em |= a !== b ? (1 << (j >> 1)) : 0;
    }
    edgeTable[i] = em;
  }
})();

/**
 * Bounding box of the voxels at or above the level. A cell the surface crosses
 * holds both kinds of voxel, so it holds one of these.
 * @param {TypedArray} data The volume
 * @param {number[]} dims Its dimensions
 * @param {number} level The surface level
 * @returns {Int32Array|null} [x0, x1, y0, y1, z0, z1] (inclusive) or null if empty
 */
const boundsAtOrAbove = (data, dims, level) => {
  const [d0, d1, d2] = dims;
  let x0 = d0,
    x1 = -1,
    y0 = d1,
    y1 = -1,
    z0 = d2,
    z1 = -1;
  let idx = 0;
  for (let z = 0; z < d2; ++z) {
    for (let y = 0; y < d1; ++y) {
      let first = -1,
        last = -1;
      for (let x = 0; x < d0; ++x, ++idx) {
        if (data[idx] - level >= 0) {
          if (first < 0) { first = x; }
          last = x;
        }
      }
      if (first >= 0) {
        if (first < x0) { x0 = first; }
        if (last > x1) { x1 = last; }
        if (y < y0) { y0 = y; }
        if (y > y1) { y1 = y; }
        if (z < z0) { z0 = z; }
        if (z > z1) { z1 = z; }
      }
    }
  }

  return x1 < 0 ? null : new Int32Array([x0, x1, y0, y1, z0, z1]);
};

const grow = (array, Type, used, needed) => {
  let size = array.length;
  while (size < used + needed) { size *= 2; }
  const bigger = new Type(size);
  bigger.set(array.subarray(0, used));

  return bigger;
};

/**
 * Mesh the surface at `level` of a volume.
 * @param {TypedArray} data The volume, x fastest
 * @param {number[]} dims Its dimensions
 * @param {number[]} pixdims Voxel size along each axis
 * @param {number} level The surface level
 * @returns {{positions: Float32Array, indices: Uint32Array}} xyz triplets, and triangles as index triplets
 */
const surfaceNets = (data, dims, pixdims, level) => {
  const d0 = dims[0],
    d1 = dims[1],
    d2 = dims[2];
  const stride1 = d0 + 1;
  const slice = (d0 + 1) * (d1 + 1);
  const R = new Int32Array([1, stride1, slice]);
  const buffer = new Int32Array(slice * 2); // vertex number of the cells of two consecutive slices
  const grid = new Float32Array(8);
  const x = new Int32Array(3);
  const offsets = new Int32Array([0, 1, d0, d0 + 1, d0 * d1, d0 * d1 + 1, d0 * d1 + d0, d0 * d1 + d0 + 1]);

  let positions = new Float32Array(3 * 4096);
  let indices = new Uint32Array(3 * 8192);
  let nv = 0; // vertices
  let ni = 0; // indices

  const bounds = d0 > 1 && d1 > 1 && d2 > 1 ? boundsAtOrAbove(data, dims, level) : null;
  if (bounds) {
    // cells are indexed by their lowest corner: the ones holding a voxel of the box are those from min-1 to max
    const lo0 = Math.max(bounds[0] - 1, 0),
      hi0 = Math.min(bounds[1], d0 - 2);
    const lo1 = Math.max(bounds[2] - 1, 0),
      hi1 = Math.min(bounds[3], d1 - 2);
    const lo2 = Math.max(bounds[4] - 1, 0),
      hi2 = Math.min(bounds[5], d2 - 2);

    for (x[2] = lo2; x[2] <= hi2; ++x[2]) {
      const bufNo = (x[2] & 1) ^ 1;
      R[2] = (x[2] & 1) ? -slice : slice;
      for (x[1] = lo1; x[1] <= hi1; ++x[1]) {
        const rowBase = x[2] * d0 * d1 + x[1] * d0;
        const mRow = 1 + stride1 * (1 + x[1]) + bufNo * slice;
        for (x[0] = lo0; x[0] <= hi0; ++x[0]) {
          const n = rowBase + x[0];
          const m = mRow + x[0];
          let mask = 0;
          for (let g = 0; g < 8; ++g) {
            const p = data[n + offsets[g]] - level;
            grid[g] = p;
            if (p < 0) { mask |= 1 << g; }
          }
          if (mask === 0 || mask === 0xff) {
            continue;
          }
          const edgeMask = edgeTable[mask];
          let vx = 0.0,
            vy = 0.0,
            vz = 0.0;
          let eCount = 0;
          for (let i = 0; i < 12; ++i) {
            if (!(edgeMask & (1 << i))) {
              continue;
            }
            eCount += 1;
            const e0 = cubeEdges[i << 1];
            const e1 = cubeEdges[(i << 1) + 1];
            const g0 = grid[e0];
            const g1 = grid[e1];
            let t = g0 - g1;
            if (Math.abs(t) > 1e-6) {
              t = g0 / t;
            } else {
              continue;
            }
            const a0 = e0 & 1,
              b0 = e1 & 1;
            vx += a0 !== b0 ? (a0 ? 1.0 - t : t) : (a0 ? 1.0 : 0);
            const a1 = e0 & 2,
              b1 = e1 & 2;
            vy += a1 !== b1 ? (a1 ? 1.0 - t : t) : (a1 ? 1.0 : 0);
            const a2 = e0 & 4,
              b2 = e1 & 4;
            vz += a2 !== b2 ? (a2 ? 1.0 - t : t) : (a2 ? 1.0 : 0);
          }
          const s = 1.0 / eCount;
          if (3 * (nv + 1) > positions.length) {
            positions = grow(positions, Float32Array, 3 * nv, 3);
          }
          positions[3 * nv] = (x[0] + s * vx) * pixdims[0];
          positions[3 * nv + 1] = (x[1] + s * vy) * pixdims[1];
          positions[3 * nv + 2] = (x[2] + s * vz) * pixdims[2];
          buffer[m] = nv;
          ++nv;
          for (let i = 0; i < 3; ++i) {
            if (!(edgeMask & (1 << i))) {
              continue;
            }
            const iu = (i + 1) % 3;
            const iv = (i + 2) % 3;
            if (x[iu] === 0 || x[iv] === 0) {
              continue;
            }
            const du = R[iu];
            const dv = R[iv];
            if (ni + 6 > indices.length) {
              indices = grow(indices, Uint32Array, ni, 6);
            }
            const v0 = buffer[m],
              v1 = buffer[m - du - dv];
            if (mask & 1) {
              const v2 = buffer[m - du],
                v3 = buffer[m - dv];
              indices[ni] = v0; indices[ni + 1] = v1; indices[ni + 2] = v2;
              indices[ni + 3] = v0; indices[ni + 4] = v3; indices[ni + 5] = v1;
            } else {
              const v2 = buffer[m - dv],
                v3 = buffer[m - du];
              indices[ni] = v0; indices[ni + 1] = v1; indices[ni + 2] = v2;
              indices[ni + 3] = v0; indices[ni + 4] = v3; indices[ni + 5] = v1;
            }
            ni += 6;
          }
        }
      }
    }
  }

  // trimmed copies: their buffers are exactly what gets transferred
  return { positions: positions.slice(0, 3 * nv), indices: indices.slice(0, ni) };
};

module.exports = surfaceNets;
