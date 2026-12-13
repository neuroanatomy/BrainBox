/* global AtlasMakerWidget */
import html from './index.html';
import levelsModule from '../../../../shared/levels.js';
import { setData } from '../../../../shared/domData.js';

const {
  DEFAULT_LEVELS, setLevel, midpoint, gammaFromMidpoint, histogram,
  brightnessOf, withBrightness, contrastOf, withContrast
} = levelsModule;

/**
 * Set a slider's value and move its thumb there
 * @param {string} id The slider's id
 * @param {number} val The value, from 0 to 100
 * @returns {void}
 */
const setSlider = (id, val) => {
  const elem = document.getElementById(id);
  setData(elem, { max: 100, val });
  elem.querySelector('.thumb').style.left = val + '%';
};

// append HTML
const el = document.createElement('div');
el.id = 'adjust';
el.style.width = 'calc(100% - 20px )';
el.style.position = 'absolute';
el.style.bottom = 0;
el.style.left = 0;
el.style.padding = '10px';

el.innerHTML = html;
AtlasMakerWidget.container.querySelector('#resizable').appendChild(el);

// Transparency
AtlasMakerWidget.slider(document.getElementById('alphaLevel'), function (x) {
  const alphaLevelElem = document.getElementById('alphaLevel');
  setData(alphaLevelElem, {val: x});
  alphaLevelElem.querySelector('.thumb').style.left = x + '%';
  AtlasMakerWidget.alphaLevel = x / 100;
  AtlasMakerWidget.drawImages();
});

setSlider('alphaLevel', AtlasMakerWidget.alphaLevel * 100);

// Histogram and levels of the MRI
const histogramCanvas = document.getElementById('histogram');
const track = document.getElementById('levelsTrack');
// the pixels of the slice are read in a canvas of their own
const sliceCanvas = document.createElement('canvas');
const sliceContext = sliceCanvas.getContext('2d', { willReadFrequently: true });
let histogramImg = null;

/**
 * Draw the histogram of the slice shown, as received: the levels do not change it
 * @returns {void}
 */
const drawHistogram = () => {
  const { img } = AtlasMakerWidget.brainImg;
  if (!img || img === histogramImg) { return; }
  histogramImg = img;
  sliceCanvas.width = img.width;
  sliceCanvas.height = img.height;
  sliceContext.drawImage(img, 0, 0);
  const counts = histogram(sliceContext.getImageData(0, 0, img.width, img.height).data);
  // the black around the head, or a few very frequent values, would flatten
  // everything else: the scale is set by the 5th tallest bar above black, and
  // the taller ones are cut at the top
  const top = Math.max(1, 1.25 * counts.slice(4).sort((a, b) => b - a)[4]);

  const context = histogramCanvas.getContext('2d');
  const { width, height } = histogramCanvas;
  context.clearRect(0, 0, width, height);
  context.fillStyle = '#ccc';
  counts.forEach((n, v) => {
    const h = Math.min(height, height * n / top);
    context.fillRect(v, height - h, 1, h);
  });
  // tests wait on it, as the pixels alone don't tell which slice they are from
  histogramCanvas.dataset.slice = AtlasMakerWidget.brainImg.slice;
};

/**
 * Show the levels in the handles, and in the brightness and contrast sliders
 * @returns {void}
 */
const showLevels = () => {
  const { levels } = AtlasMakerWidget;
  const positions = { black: levels.black, gamma: midpoint(levels), white: levels.white };
  for (const [name, value] of Object.entries(positions)) {
    // a level outside the histogram keeps its handle at the end of it
    const position = Math.min(255, Math.max(0, value));
    track.querySelector(`[data-level="${name}"]`).style.left = (position * 100 / 255) + '%';
  }
  setSlider('minLevel', brightnessOf(levels));
  setSlider('maxLevel', contrastOf(levels));
};

const applyLevels = (levels) => {
  AtlasMakerWidget.levels = levels;
  showLevels();
  AtlasMakerWidget.drawImages();
};

const changeLevel = (name, value) => { applyLevels(setLevel(AtlasMakerWidget.levels, name, value)); };

// Brightness and contrast: black and white seen as a centre and a width
AtlasMakerWidget.slider(document.getElementById('minLevel'), (x) => {
  applyLevels(withBrightness(AtlasMakerWidget.levels, x));
});
AtlasMakerWidget.slider(document.getElementById('maxLevel'), (x) => {
  applyLevels(withContrast(AtlasMakerWidget.levels, x));
});

// the handle nearest to where the track is pressed follows the pointer
let dragged = null;
const valueAt = (clientX) => {
  const r = track.getBoundingClientRect();

  return Math.min(255, Math.max(0, (clientX - r.left) * 255 / r.width));
};
const moveHandle = (ev) => {
  const value = valueAt(ev.clientX);
  changeLevel(dragged, dragged === 'gamma' ? gammaFromMidpoint(AtlasMakerWidget.levels, value) : value);
};
track.addEventListener('pointerdown', (ev) => {
  ev.preventDefault();
  const distance = (handle) => {
    const r = handle.getBoundingClientRect();

    return Math.abs(ev.clientX - (r.left + (r.width / 2)));
  };
  dragged = [...track.querySelectorAll('[data-level]')]
    .sort((a, b) => distance(a) - distance(b))[0].dataset.level;
  track.setPointerCapture(ev.pointerId);
});
track.addEventListener('pointermove', (ev) => { if (dragged) { moveHandle(ev); } });
track.addEventListener('pointerup', () => { dragged = null; });
track.addEventListener('pointercancel', () => { dragged = null; });

histogramCanvas.addEventListener('dblclick', () => { applyLevels({ ...DEFAULT_LEVELS }); });

// the histogram follows the slice, as long as the panel is there
const { container } = AtlasMakerWidget;
const onBrainDrawn = () => {
  if (el.isConnected) {
    drawHistogram();
  } else {
    container.removeEventListener('atlasmaker:braindrawn', onBrainDrawn);
  }
};
container.addEventListener('atlasmaker:braindrawn', onBrainDrawn);

showLevels();
drawHistogram();

const observer = new MutationObserver(function (mutations) {
  mutations.forEach(function (mutation) {
    if (mutation.attributeName === 'class') {
      console.log('mutation', mutation);
      // the Adjust button of the full toolbar (a tool of a group, .nwl-tool-button--sub) is no
      // longer pressed: as the former check, className === 'a sub', of the div tools
      const { classList } = mutation.target;
      if (classList.contains('nwl-tool-button--sub') && !classList.contains('pressed')) {
        const panel = document.getElementById('adjust');
        if (panel) { panel.remove(); }
      }
      observer.disconnect();
      // delete observer;
    }
  });
});
observer.observe(document.querySelector('#paintTool [title="Adjust"]'), {
  attributes: true
});
