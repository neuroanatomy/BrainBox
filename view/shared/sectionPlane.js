/**
 * Where the section shown in the slice viewer sits in the volume, so that the
 * 3D rendering (render3D) can draw it. The viewer reads a voxel from a point of
 * its "screen" space with S2I (atlasmaker-io.js):
 *   voxel[0] = X + dx * s[s2v.x],  voxel[1] = Y + dy * s[s2v.y],  voxel[2] = Z + dz * s[s2v.z]
 * and the plane 'sag', 'cor' or 'axi' is the one of constant screen coordinate
 * 0, 1 or 2 (slice2xyzi in atlasmaker-paint.js). The same formulas are used here,
 * so that the plane drawn is the one displayed.
 *
 * Authored as CommonJS, like embedSizing.js, so that mocha can `require` it.
 */

const SCREEN_AXIS = { sag: 0, cor: 1, axi: 2 };

/**
 * The plane of a section
 * @param {object} s2v The viewer's screen-to-voxel transformation (User.s2v)
 * @param {string} view 'sag', 'cor' or 'axi'
 * @param {number} slice The slice number
 * @returns {{view: string, axis: number, voxel: number}|null} The voxel axis (0, 1, 2) the plane is perpendicular to, and the voxel coordinate of the plane along it; null if it cannot be known
 */
const sectionPlane = (s2v, view, slice) => {
  if (!s2v || !(view in SCREEN_AXIS) || typeof slice !== 'number' || !Number.isFinite(slice)) { return null; }
  const screenAxis = SCREEN_AXIS[view];
  const axis = [s2v.x, s2v.y, s2v.z].indexOf(screenAxis);
  if (axis < 0) { return null; }
  const voxel = [s2v.X, s2v.Y, s2v.Z][axis] + [s2v.dx, s2v.dy, s2v.dz][axis] * slice;

  return { view, axis, voxel };
};

/**
 * The box of the slab of voxels of a section, in the coordinates of the mesh
 * (voxel index times voxel size: the surface passes through voxel centres)
 * @param {number[]} dim Volume dimensions, in voxels
 * @param {number[]} pixdim Voxel sizes
 * @param {{axis: number, voxel: number}} plane A plane, from sectionPlane
 * @returns {{center: number[], size: number[]}} The box: one voxel thick, covering the volume otherwise
 */
const sectionBox = (dim, pixdim, plane) => {
  const center = [];
  const size = [];
  for (let i = 0; i < 3; i += 1) {
    if (i === plane.axis) {
      center.push(plane.voxel * pixdim[i]);
      size.push(pixdim[i]);
    } else {
      center.push((dim[i] - 1) / 2 * pixdim[i]);
      size.push(dim[i] * pixdim[i]);
    }
  }

  return { center, size };
};

module.exports = { sectionPlane, sectionBox };
