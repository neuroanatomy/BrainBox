// The eyedropper takes the value under the pointer and paints with it, also
// when the label set of the annotation has no label with that value.

const { assert } = require('chai');
const { JSDOM } = require('jsdom');

const { AtlasMakerInteraction } = require('../../view/atlasmaker/src/atlasmaker-interaction.js');

const savedGlobals = {};

// The voxel under the pointer (x, y) is the one at index x
const makeWidget = () => ({
  ...AtlasMakerInteraction,
  User: { view: 'sag', slice: 0, penValue: 1 },
  info: {},
  atlas: { data: [0, 1, 2, 63] },
  ontology: {
    labels: [
      { name: 'clear', value: 0, color: [0, 0, 0] },
      { name: 'cortex', value: 1, color: [10, 20, 30] },
      { name: 'white matter', value: 2, color: [40, 50, 60] }
    ],
    valueToIndex: [0, 1, 2]
  },
  sent: [],
  slice2index: (x) => x,
  redraws: 0,
  drawImages() { this.redraws += 1; },
  sendLabelsToRender3D: () => null,
  sendUserDataMessage(msg) { this.sent.push(JSON.parse(msg)); }
});

describe('Atlasmaker eyedropper: ', function () {
  let colorButton, me;

  beforeEach(function () {
    const dom = new JSDOM('<!DOCTYPE html><html><body><button id="color"></button></body></html>');
    for (const name of ['document', 'AtlasMakerWidget']) {
      savedGlobals[name] = global[name];
    }
    global.document = dom.window.document;
    me = makeWidget();
    global.AtlasMakerWidget = me;
    colorButton = dom.window.document.getElementById('color');
  });

  afterEach(function () {
    Object.assign(global, savedGlobals);
  });

  it('takes a value of the label set, with its name and colour', function () {
    me._eyedropToolDown(2, 0);

    assert.equal(me.User.penValue, 2);
    assert.equal(me.info.region, 'white matter');
    assert.equal(colorButton.style.backgroundColor, 'rgb(40, 50, 60)');
    assert.deepEqual(me.sent, [{ penValue: 2 }]);
  });

  it('takes a value which is not in the label set, named by its number', function () {
    me._eyedropToolDown(3, 0);

    assert.equal(me.User.penValue, 63);
    assert.equal(me.info.region, '63 (not in labelset)');
    assert.deepEqual(me.sent, [{ penValue: 63 }]);
  });

  it('gives a value which is not in the label set a new colour at each pick, also on the slice', function () {
    const { random } = Math;
    const colors = [];
    try {
      for (const r of [0.1, 0.9]) {
        Math.random = () => r;
        me._eyedropToolDown(3, 0);
        const color = me.ontologyValueToColor(63);
        assert.equal(colorButton.style.backgroundColor, `rgb(${color.join(', ')})`);
        assert.deepEqual(me.getLabelColors()[63], color);
        colors.push(color);
      }
    } finally {
      Math.random = random;
    }

    assert.notDeepEqual(colors[0], colors[1]);
    assert.equal(me.redraws, 2);
    assert.deepEqual(me.ontologyValueToColor(64), [255, 0, 0]);
  });

  it('takes nothing from the background', function () {
    me._eyedropToolDown(0, 0);

    assert.equal(me.User.penValue, 1);
    assert.isUndefined(me.info.region);
    assert.isEmpty(me.sent);
  });
});
