'use strict';

const { assert } = require('chai');
const L = require('../../view/shared/levels.js');

const levels = (black, gamma, white) => ({ black, gamma, white });

describe('levels of the MRI (Adjust tool)', function () {
  it('leave the image as it is by default', function () {
    assert.isTrue(L.isDefault(L.DEFAULT_LEVELS));
    assert.isFalse(L.isDefault(levels(0, 1.1, 255)));
    const lut = L.lookupTable(L.DEFAULT_LEVELS);
    assert.deepEqual([...lut], Array.from({ length: 256 }, (_, i) => i));
  });

  it('stretch the values from black to white', function () {
    const lut = L.lookupTable(levels(50, 1, 150));
    assert.deepEqual([0, 50, 100, 150, 255].map((v) => lut[v]), [0, 0, 128, 255, 255]);
  });

  it('turn the midpoint into middle grey with gamma', function () {
    for (const gamma of [0.5, 1, 2]) {
      const l = levels(20, gamma, 220);
      assert.closeTo(L.lookupTable(l)[Math.round(L.midpoint(l))], 128, 2);
      assert.closeTo(L.gammaFromMidpoint(l, L.midpoint(l)), gamma, 1e-9);
    }
    assert.isAbove(L.lookupTable(levels(0, 2, 255))[64], 64, 'gamma above 1 brightens');
  });

  it('keep each level within its limits', function () {
    const l = levels(10, 1, 200);
    assert.strictEqual(L.setLevel(l, 'black', 250).black, 198);
    assert.strictEqual(L.setLevel(l, 'black', -5000).black, -1020);
    assert.strictEqual(L.setLevel(l, 'white', 3).white, 12);
    assert.strictEqual(L.setLevel(l, 'white', '3000').white, 1275);
    assert.strictEqual(L.setLevel(l, 'gamma', 100).gamma, 9.99);
    assert.strictEqual(L.setLevel(l, 'gamma', 0).gamma, 0.1);
    assert.strictEqual(L.setLevel(l, 'gamma', 1.23456).gamma, 1.23);
    assert.deepEqual(L.setLevel(l, 'white', 'abc'), l);
  });

  it('are the default ones with brightness and contrast in the middle', function () {
    assert.deepEqual([L.brightnessOf(L.DEFAULT_LEVELS), L.contrastOf(L.DEFAULT_LEVELS)], [50, 50]);
    assert.deepEqual(L.withBrightness(L.DEFAULT_LEVELS, 50), L.DEFAULT_LEVELS);
    assert.deepEqual(L.withContrast(L.DEFAULT_LEVELS, 50), L.DEFAULT_LEVELS);
  });

  it('move together with brightness, and around their centre with contrast', function () {
    const l = levels(40, 2, 200);
    const brighter = L.withBrightness(l, 70);
    assert.isBelow(brighter.black, 40);
    assert.closeTo(brighter.white - brighter.black, 160, 1e-2);
    assert.closeTo(L.brightnessOf(brighter), 70, 1e-2);
    assert.closeTo(L.contrastOf(brighter), L.contrastOf(l), 1e-2);
    const sharper = L.withContrast(l, 80);
    assert.isAbove(sharper.black, 40);
    assert.closeTo(sharper.black + sharper.white, 240, 1e-2);
    assert.closeTo(L.contrastOf(sharper), 80, 1e-2);
    assert.strictEqual(sharper.gamma, 2);
  });

  it('cover the whole travel of the sliders, with black and white apart', function () {
    for (const x of [0, 25, 75, 100]) {
      for (const y of [0, 25, 75, 100]) {
        const l = L.withContrast(L.withBrightness(L.DEFAULT_LEVELS, x), y);
        assert.isAtLeast(l.white - l.black, 1.999);
        assert.closeTo(L.brightnessOf(l), x, 0.1);
        assert.closeTo(L.contrastOf(l), y, 0.1);
      }
    }
  });

  it('change the colours of the pixels, not their transparency, and count them', function () {
    const data = new Uint8ClampedArray([10, 10, 10, 255, 100, 100, 100, 200]);
    const counts = L.histogram(data);
    assert.deepEqual([counts.length, counts[10], counts[100], counts[0]], [256, 1, 1, 0]);
    L.applyLookupTable(data, L.lookupTable(levels(10, 1, 100)));
    assert.deepEqual([...data], [0, 0, 0, 255, 255, 255, 255, 200]);
  });
});
