/* eslint-disable mocha/no-setup-in-describe */
const { expect } = require('chai');
const surfaceNets = require('../../view/atlasmaker/src/tools/render3D/surfacenets.js');
const { sectionContour } = require('../../view/shared/sectionContour.js');

const cube = () => {
  const dim = [12, 12, 12];
  const data = new Uint8Array(12 * 12 * 12);
  for (let z = 3; z < 8; z += 1) {
    for (let y = 3; y < 8; y += 1) {
      for (let x = 3; x < 8; x += 1) { data[x + 12 * (y + 12 * z)] = 1; }
    }
  }

  return surfaceNets(data, dim, [1, 1, 1], 1);
};

// the points of a contour, with how many times each appears
const endpoints = (contour) => {
  const count = new Map();
  for (let i = 0; i < contour.length; i += 3) {
    const key = [contour[i], contour[i + 1], contour[i + 2]].map((x) => x.toFixed(4)).join(',');
    count.set(key, (count.get(key) || 0) + 1);
  }

  return count;
};

describe('section contour', function() {
  [0, 1, 2].forEach((axis) => {
    [4, 5.5, 6].forEach((level) => {
      it(`of a cube is a closed line in the plane (axis ${axis}, at ${level})`, function() {
        const { positions, indices } = cube();
        const contour = sectionContour(positions, indices, axis, level);
        expect(contour.length).to.be.above(0);
        expect(contour.length % 6).to.equal(0);
        for (let i = axis; i < contour.length; i += 3) { expect(contour[i]).to.equal(level); }
        // closed: no loose end, every point is the end of an even number of segments
        endpoints(contour).forEach((times) => expect(times % 2).to.equal(0));
      });
    });
  });

  it('stays within the mask, and goes around it', function() {
    const { positions, indices } = cube();
    const contour = sectionContour(positions, indices, 2, 5);
    for (let i = 0; i < contour.length; i += 3) {
      expect(contour[i]).to.be.within(2.4, 7.6);
      expect(contour[i + 1]).to.be.within(2.4, 7.6);
    }
    const xs = Array.from(contour).filter((_, i) => i % 3 === 0);
    expect(Math.max(...xs) - Math.min(...xs)).to.be.above(3);
  });

  it('is empty for a plane that misses the mesh', function() {
    const { positions, indices } = cube();
    expect(sectionContour(positions, indices, 0, 0.5)).to.have.lengthOf(0);
    expect(sectionContour(positions, indices, 1, 40)).to.have.lengthOf(0);
  });

  it('is empty for an empty mesh', function() {
    expect(sectionContour(new Float32Array(0), new Uint32Array(0), 0, 1)).to.have.lengthOf(0);
  });

  it('cuts a single triangle where the plane crosses its edges', function() {
    const positions = new Float32Array([0, 0, 0, 4, 0, 0, 0, 4, 0]);
    const contour = sectionContour(positions, new Uint32Array([0, 1, 2]), 0, 1);
    expect(contour).to.have.lengthOf(6);
    expect([...endpoints(contour).keys()].sort()).to.deep.equal(['1.0000,0.0000,0.0000', '1.0000,3.0000,0.0000']);
  });
});
