/* eslint-disable max-lines, max-depth, complexity, max-statements, max-lines-per-function, no-continue, no-plusplus, no-nested-ternary, sort-vars, prefer-destructuring */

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

// vertex number of the cells of two consecutive slices of the region being meshed, reused between calls
let sharedBuffer = new Int32Array(0);

/**
 * Mesh the part of a volume's surface in a region of cells.
 *
 * A cell is indexed by its lowest corner. Its vertex is made from its 8 voxels;
 * the faces of the surface are quads, each made by the "emitter" cell at one of
 * its 3 low edges, with its neighbours at lower coordinates. So the region has
 * three nested ranges, all inclusive: the cells `scan`ned for a vertex, the
 * `emit`ters whose faces are made, and the ones whose faces are `draw`n. With
 * `extras`, the faces that are made but not drawn (a halo around the drawn ones)
 * still count for the normals, so that the normals of the vertices at the edge of
 * a region are those of the whole surface.
 * @param {TypedArray} data The volume, x fastest
 * @param {number[]} dims Its dimensions
 * @param {number[]} pixdims Voxel size along each axis
 * @param {number} level The surface level
 * @param {object} region {scan, emit, draw}, each {lo: number[3], hi: number[3]}
 * @param {boolean} extras Also give the normals and the cell of each vertex, and drop the vertices no drawn face uses
 * @param {number} [label] Mesh the voxels of this value, as a binary mask, instead of those from `level` up
 * @returns {{positions: Float32Array, indices: Uint32Array, normals: (Float32Array|undefined), cells: (Int32Array|undefined)}} xyz triplets and triangles as index triplets
 */
const meshRegion = (data, dims, pixdims, level, region, extras, label) => {
  const labelled = typeof label !== 'undefined';
  const d0 = dims[0],
    d1 = dims[1];
  const { scan, emit, draw } = region;
  const nx = scan.hi[0] - scan.lo[0] + 1;
  const ny = scan.hi[1] - scan.lo[1] + 1;
  const slice = nx * ny;
  if (sharedBuffer.length < 2 * slice) { sharedBuffer = new Int32Array(2 * slice); }
  const buffer = sharedBuffer;
  const grid = new Float32Array(8);
  const x = new Int32Array(3);
  const R = new Int32Array([1, nx, 0]);
  const offsets = new Int32Array([0, 1, d0, d0 + 1, d0 * d1, d0 * d1 + 1, d0 * d1 + d0, d0 * d1 + d0 + 1]);

  let positions = new Float32Array(3 * 1024);
  let normals = extras ? new Float32Array(3 * 1024) : null;
  let cells = extras ? new Int32Array(1024) : null;
  let indices = new Uint32Array(3 * 2048);
  let nv = 0; // vertices
  let ni = 0; // indices

  // area-weighted normal of a triangle, added to its 3 vertices (as three.js does)
  const addNormal = (a, b, c) => {
    const ux = positions[3 * c] - positions[3 * b];
    const uy = positions[3 * c + 1] - positions[3 * b + 1];
    const uz = positions[3 * c + 2] - positions[3 * b + 2];
    const wx = positions[3 * a] - positions[3 * b];
    const wy = positions[3 * a + 1] - positions[3 * b + 1];
    const wz = positions[3 * a + 2] - positions[3 * b + 2];
    const nx0 = uy * wz - uz * wy;
    const ny0 = uz * wx - ux * wz;
    const nz0 = ux * wy - uy * wx;
    for (const v of [a, b, c]) {
      normals[3 * v] += nx0;
      normals[3 * v + 1] += ny0;
      normals[3 * v + 2] += nz0;
    }
  };
  const within = (r) => x[0] >= r.lo[0] && x[0] <= r.hi[0] && x[1] >= r.lo[1] && x[1] <= r.hi[1] && x[2] >= r.lo[2] && x[2] <= r.hi[2];
  const triangle = (a, b, c, drawn) => {
    if (drawn) {
      indices[ni] = a; indices[ni + 1] = b; indices[ni + 2] = c;
      ni += 3;
    }
    if (extras) { addNormal(a, b, c); }
  };

  for (x[2] = scan.lo[2]; x[2] <= scan.hi[2]; ++x[2]) {
    R[2] = (x[2] & 1) ? slice : -slice;
    for (x[1] = scan.lo[1]; x[1] <= scan.hi[1]; ++x[1]) {
      const rowBase = x[2] * d0 * d1 + x[1] * d0;
      const mRow = (x[2] & 1) * slice + (x[1] - scan.lo[1]) * nx - scan.lo[0];
      for (x[0] = scan.lo[0]; x[0] <= scan.hi[0]; ++x[0]) {
        const n = rowBase + x[0];
        const m = mRow + x[0];
        let mask = 0;
        for (let g = 0; g < 8; ++g) {
          const raw = data[n + offsets[g]];
          const p = labelled ? (raw === label ? 0 : -1) : raw - level;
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
          if (extras) {
            normals = grow(normals, Float32Array, 3 * nv, 3);
            cells = grow(cells, Int32Array, nv, 1);
          }
        }
        positions[3 * nv] = (x[0] + s * vx) * pixdims[0];
        positions[3 * nv + 1] = (x[1] + s * vy) * pixdims[1];
        positions[3 * nv + 2] = (x[2] + s * vz) * pixdims[2];
        if (extras) {
          normals[3 * nv] = 0;
          normals[3 * nv + 1] = 0;
          normals[3 * nv + 2] = 0;
          cells[nv] = n;
        }
        buffer[m] = nv;
        ++nv;
        if (!within(emit)) {
          continue;
        }
        const drawn = within(draw);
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
            triangle(v0, v1, buffer[m - du], drawn);
            triangle(v0, buffer[m - dv], v1, drawn);
          } else {
            triangle(v0, v1, buffer[m - dv], drawn);
            triangle(v0, buffer[m - du], v1, drawn);
          }
        }
      }
    }
  }

  if (!extras) {
    // trimmed copies: their buffers are exactly what gets transferred
    return { positions: positions.slice(0, 3 * nv), indices: indices.slice(0, ni) };
  }

  // keep the vertices the drawn faces use
  const remap = new Int32Array(nv).fill(-1);
  let kept = 0;
  for (let i = 0; i < ni; ++i) {
    if (remap[indices[i]] < 0) { remap[indices[i]] = kept++; }
  }
  const outPositions = new Float32Array(3 * kept);
  const outNormals = new Float32Array(3 * kept);
  const outCells = new Int32Array(kept);
  for (let v = 0; v < nv; ++v) {
    const k = remap[v];
    if (k < 0) { continue; }
    outPositions.set(positions.subarray(3 * v, 3 * v + 3), 3 * k);
    const nxv = normals[3 * v],
      nyv = normals[3 * v + 1],
      nzv = normals[3 * v + 2];
    const length = Math.sqrt(nxv * nxv + nyv * nyv + nzv * nzv) || 1;
    outNormals[3 * k] = nxv / length;
    outNormals[3 * k + 1] = nyv / length;
    outNormals[3 * k + 2] = nzv / length;
    outCells[k] = cells[v];
  }
  const outIndices = new Uint32Array(ni);
  for (let i = 0; i < ni; ++i) { outIndices[i] = remap[indices[i]]; }

  return { positions: outPositions, indices: outIndices, normals: outNormals, cells: outCells };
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
  const bounds = dims[0] > 1 && dims[1] > 1 && dims[2] > 1 ? boundsAtOrAbove(data, dims, level) : null;
  if (!bounds) {
    return { positions: new Float32Array(0), indices: new Uint32Array(0) };
  }
  // cells are indexed by their lowest corner: the ones holding a voxel of the box are those from min-1 to max
  const lo = [0, 1, 2].map((a) => Math.max(bounds[2 * a] - 1, 0));
  const hi = [0, 1, 2].map((a) => Math.min(bounds[2 * a + 1], dims[a] - 2));
  const range = { lo, hi };

  return meshRegion(data, dims, pixdims, level, { scan: range, emit: range, draw: range }, false);
};

/**
 * Mesh one chunk of a volume: the faces made by the cells of a block of
 * `size`^3 cells, with the vertices they use (a vertex at the border of two
 * chunks is in both, identical), and the normals of the whole surface.
 * @param {TypedArray} data The volume, x fastest
 * @param {number[]} dims Its dimensions
 * @param {number[]} pixdims Voxel size along each axis
 * @param {number} level The surface level
 * @param {number[]} chunk Chunk coordinates
 * @param {number} size Chunk size, in cells
 * @param {number} [label] Mesh the voxels of this value, as a binary mask, instead of those from `level` up
 * @returns {{positions: Float32Array, indices: Uint32Array, normals: Float32Array, cells: Int32Array}} like surfaceNets, with the normals and the cell (index of its lowest voxel) of each vertex
 */
const surfaceNetsChunk = (data, dims, pixdims, level, chunk, size, label) => {
  const last = dims.map((d) => d - 2); // last cell
  const drawLo = chunk.map((c) => c * size);
  const drawHi = drawLo.map((lo, a) => Math.min(lo + size - 1, last[a]));
  if (dims.some((d) => d < 2) || drawLo.some((lo, a) => lo > last[a])) {
    return { positions: new Float32Array(0), indices: new Uint32Array(0), normals: new Float32Array(0), cells: new Int32Array(0) };
  }
  const emit = { lo: drawLo.map((v) => Math.max(v - 1, 0)), hi: drawHi.map((v, a) => Math.min(v + 1, last[a])) };
  const scan = { lo: emit.lo.map((v) => Math.max(v - 1, 0)), hi: emit.hi };

  return meshRegion(data, dims, pixdims, level, { scan, emit, draw: { lo: drawLo, hi: drawHi } }, true, label);
};

module.exports = surfaceNets;
module.exports.surfaceNetsChunk = surfaceNetsChunk;
