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

  it('keeps the colour given to a value when the label set was loaded', function () {
    me.colorUnlabelledValues();
    const color = me.ontologyValueToColor(63);

    me._eyedropToolDown(3, 0);
    me._eyedropToolDown(3, 0);

    assert.deepEqual(me.ontologyValueToColor(63), color);
    assert.equal(colorButton.style.backgroundColor, `rgb(${color.join(', ')})`);
    assert.deepEqual(me.getLabelColors()[63], color);
  });

  it('gives colours to the values without a label only, anew with each label set', function () {
    const { random } = Math;
    try {
      Math.random = () => 0.1;
      me.colorUnlabelledValues();
      const first = me.ontologyValueToColor(63);
      Math.random = () => 0.9;
      me.colorUnlabelledValues();

      assert.notDeepEqual(me.ontologyValueToColor(63), first);
    } finally {
      Math.random = random;
    }

    assert.deepEqual(me.ontologyValueToColor(2), [40, 50, 60]);
    assert.deepEqual(me.ontologyValueToColor(0), [0, 0, 0]);
    assert.lengthOf(Object.keys(me.unlabelledColors), 253);
  });

  it('takes nothing from the background', function () {
    me._eyedropToolDown(0, 0);

    assert.equal(me.User.penValue, 1);
    assert.isUndefined(me.info.region);
    assert.isEmpty(me.sent);
  });
});
