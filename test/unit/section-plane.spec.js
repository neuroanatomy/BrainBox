/* eslint-disable mocha/no-setup-in-describe, new-cap, no-undefined */
const { expect } = require('chai');
const { sectionPlane, sectionBox } = require('../../view/shared/sectionPlane.js');

// the viewer's S2I, to check that the plane is where the slice is read from
const S2I = (s, s2v) => [s2v.X + s2v.dx * s[s2v.x], s2v.Y + s2v.dy * s[s2v.y], s2v.Z + s2v.dz * s[s2v.z]];
const identity = { x: 0, y: 1, z: 2, dx: 1, dy: 1, dz: 1, X: 0, Y: 0, Z: 0 };
// RAS volume stored flipped along its first and third axes, 10x20x30 voxels
const flipped = { x: 0, y: 1, z: 2, dx: -1, dy: 1, dz: -1, X: 9, Y: 0, Z: 29 };
// voxel axes 0, 1, 2 hold screen axes 1, 0, 2: x and y swapped
const swapped = { x: 1, y: 0, z: 2, dx: 1, dy: -1, dz: 1, X: 0, Y: 19, Z: 0 };

describe('section plane', function() {
  it('is perpendicular to the voxel axis of the view, at the slice', function() {
    expect(sectionPlane(identity, 'sag', 7)).to.deep.equal({ view: 'sag', axis: 0, voxel: 7 });
    expect(sectionPlane(identity, 'cor', 8)).to.deep.equal({ view: 'cor', axis: 1, voxel: 8 });
    expect(sectionPlane(identity, 'axi', 9)).to.deep.equal({ view: 'axi', axis: 2, voxel: 9 });
  });

  it('follows the flips of the volume', function() {
    expect(sectionPlane(flipped, 'sag', 2)).to.deep.equal({ view: 'sag', axis: 0, voxel: 7 });
    expect(sectionPlane(flipped, 'axi', 4)).to.deep.equal({ view: 'axi', axis: 2, voxel: 25 });
  });

  it('follows the swapped axes of the volume', function() {
    expect(sectionPlane(swapped, 'sag', 3)).to.include({ axis: 1, voxel: 16 });
    expect(sectionPlane(swapped, 'cor', 3)).to.include({ axis: 0, voxel: 3 });
  });

  [identity, flipped, swapped].forEach((s2v, n) => {
    ['sag', 'cor', 'axi'].forEach((view) => {
      it(`is where the viewer reads the slice (transformation ${n}, ${view})`, function() {
        const k = { sag: 0, cor: 1, axi: 2 }[view];
        const { axis, voxel } = sectionPlane(s2v, view, 5);
        const s = [1, 2, 3];
        s[k] = 5;
        expect(S2I(s, s2v)[axis]).to.equal(voxel);
      });
    });
  });

  it('is unknown before the volume is, or for a view or slice that makes no sense', function() {
    expect(sectionPlane(undefined, 'sag', 1)).to.equal(null);
    expect(sectionPlane(identity, null, 1)).to.equal(null);
    expect(sectionPlane(identity, 'sag', null)).to.equal(null);
    expect(sectionPlane(identity, 'sag', NaN)).to.equal(null);
    expect(sectionPlane({ ...identity, y: 0 }, 'cor', 1)).to.equal(null);
  });

  it('gives a slab one voxel thick covering the volume', function() {
    const box = sectionBox([10, 20, 30], [1, 2, 0.5], { axis: 1, voxel: 4 });
    expect(box.center).to.deep.equal([4.5, 8, 7.25]);
    expect(box.size).to.deep.equal([10, 2, 15]);
  });
});
