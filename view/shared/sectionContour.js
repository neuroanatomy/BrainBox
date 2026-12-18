/**
 * The contour a plane makes with a triangle mesh: the segments where it cuts
 * the triangles. render3D draws it over the surface, to show where the displayed
 * section meets the mask.
 *
 * A vertex exactly on the plane counts as on the positive side, for every
 * triangle that shares it, so neighbouring triangles agree on where the plane
 * crosses their common edge and the contour has no gaps nor doubled segments.
 *
 * Authored as CommonJS, like embedSizing.js, so that mocha can `require` it.
 * @param {Float32Array} positions Vertex coordinates, xyz triplets
 * @param {Uint32Array} indices Triangles, as index triplets
 * @param {number} axis The axis (0, 1, 2) the plane is perpendicular to
 * @param {number} level The coordinate of the plane along that axis
 * @returns {Float32Array} The segments, as pairs of xyz points (6 values each)
 */
// eslint-disable-next-line max-statements
const sectionContour = (positions, indices, axis, level) => {
  let out = new Float32Array(6 * 4096);
  let n = 0;
  const d = [0, 0, 0];
  const v = [0, 0, 0];
  const point = (a, b) => {
    // between vertices a and b, of different sides: the denominator is not 0
    const t = d[a] / (d[a] - d[b]);
    for (let k = 0; k < 3; k += 1) {
      const pa = positions[3 * v[a] + k];
      out[n + k] = k === axis ? level : pa + t * (positions[3 * v[b] + k] - pa);
    }
    n += 3;
  };

  for (let i = 0; i < indices.length; i += 3) {
    v[0] = indices[i];
    v[1] = indices[i + 1];
    v[2] = indices[i + 2];
    d[0] = positions[3 * v[0] + axis] - level;
    d[1] = positions[3 * v[1] + axis] - level;
    d[2] = positions[3 * v[2] + axis] - level;
    const s0 = d[0] >= 0;
    const s1 = d[1] >= 0;
    const s2 = d[2] >= 0;
    if (s0 === s1 && s1 === s2) { continue; }
    if (n + 6 > out.length) {
      const bigger = new Float32Array(out.length * 2);
      bigger.set(out);
      out = bigger;
    }
    // the vertex alone on its side, then the two others
    let lone = 2;
    if (s0 !== s1) { lone = s0 === s2 ? 1 : 0; }
    const b = (lone + 1) % 3;
    const c = (lone + 2) % 3;
    point(lone, b);
    point(lone, c);
  }

  return out.slice(0, n);
};

module.exports = { sectionContour };
