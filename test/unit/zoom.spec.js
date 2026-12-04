const { assert } = require('chai');
const { MAX_SCALE, noZoom, zoomAt, wheelFactor } = require('../../view/shared/zoom.js');

describe('The viewer zoom', function () {
  const at = { x: 0.25, y: 0.75 };
  const contentAt = (zoom, p) => ({ x: (p.x - zoom.x) / zoom.scale, y: (p.y - zoom.y) / zoom.scale });

  it('keeps the content under the pointer where it is', function () {
    const first = zoomAt(noZoom(), 2, at);
    const second = zoomAt(first, 1.5, at);
    assert.deepStrictEqual(contentAt(first, at), at);
    assert.closeTo(contentAt(second, at).x, at.x, 1e-9);
    assert.closeTo(contentAt(second, at).y, at.y, 1e-9);
  });

  it('stays between 1 and the maximum, with the image covering the box', function () {
    assert.deepStrictEqual(zoomAt(zoomAt(noZoom(), 4, at), 0.01, at), { scale: 1, x: 0, y: 0 });
    assert.strictEqual(zoomAt(noZoom(), 1000, at).scale, MAX_SCALE);
    assert.include(zoomAt(noZoom(), 2, at, { x: 5, y: -5 }), { x: 0, y: -1 });
  });

  it('zooms in when scrolling up, faster for a trackpad pinch', function () {
    const scroll = wheelFactor({ deltaY: -10, deltaMode: 0, ctrlKey: false });
    assert.isAbove(scroll, 1);
    assert.isAbove(wheelFactor({ deltaY: -10, deltaMode: 0, ctrlKey: true }), scroll);
    assert.isBelow(wheelFactor({ deltaY: 3, deltaMode: 1, ctrlKey: false }), 1);
  });
});
