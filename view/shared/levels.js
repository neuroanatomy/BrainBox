/*
  The transfer function of an 8-bit grey image, as the levels of image editors:
  the values from `black` to `white` are stretched over the whole 0-255 range,
  and `gamma` brightens (above 1) or darkens (below 1) the values between them.

  Brightness and contrast are another way to set `black` and `white`: brightness
  moves both together, contrast moves them apart or closer around their centre.
  So black may be below 0 and white above 255 (a darker image, or less contrast:
  black is then shown grey, or white grey).
  CommonJS, so that mocha can require it.
*/

const DEFAULT_LEVELS = Object.freeze({ black: 0, gamma: 1, white: 255 });
const MIN_GAMMA = 0.1;
const MAX_GAMMA = 9.99;
// black and white stay this far apart, and at most
const MIN_RANGE = 2;
const MAX_RANGE = 2040;
const MIN_BLACK = -MAX_RANGE / 2;
const MAX_WHITE = 255 + (MAX_RANGE / 2);
const MIDDLE = 127.5;

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

const toNumber = (v, fallback) => {
  const n = parseFloat(v);

  return Number.isFinite(n) ? n : fallback;
};

/**
 * Levels within their limits, after a change of one of them
 * @param {object} levels { black, gamma, white } before the change
 * @param {string} name The level changed: 'black', 'gamma' or 'white'
 * @param {number|string} value Its new value; anything but a number leaves it as it was
 * @returns {object} { black, gamma, white }
 */
const setLevel = (levels, name, value) => {
  const next = { ...levels };
  const v = toNumber(value, levels[name]);
  if (name === 'black') {
    next.black = clamp(Math.round(v), MIN_BLACK, levels.white - MIN_RANGE);
  } else if (name === 'white') {
    next.white = clamp(Math.round(v), levels.black + MIN_RANGE, MAX_WHITE);
  } else {
    next.gamma = clamp(Math.round(v * 100) / 100, MIN_GAMMA, MAX_GAMMA);
  }

  return next;
};

// The contrast slider sets the angle of the slope of the transfer function: 45
// degrees (black to white over 255 values) in the middle of the slider, and from
// there evenly to the flattest slope on the left and the steepest on the right
const MIN_ANGLE = Math.atan(255 / MAX_RANGE);
const MID_ANGLE = Math.PI / 4;
const MAX_ANGLE = Math.atan(255 / MIN_RANGE);

// kept free of the rounding errors of the trigonometry, so that the middle of
// the sliders gives exactly the default levels
// (+ 0: not -0)
const tidy = (v) => (Math.round(v * 1000) / 1000) + 0;

const windowAt = (levels, centre, width) => ({
  ...levels,
  black: tidy(centre - (width / 2)),
  white: tidy(centre + (width / 2))
});

/**
 * @param {object} levels { black, white }
 * @returns {number} Where the brightness slider is, from 0 to 100, 50 for unchanged
 */
const brightnessOf = ({ black, white }) => clamp(50 - ((((black + white) / 2) - MIDDLE) * 50 / MIDDLE), 0, 100);

/**
 * @param {object} levels { black, gamma, white }
 * @param {number} x The brightness slider, from 0 to 100
 * @returns {object} The levels with black and white moved, as far apart as before
 */
const withBrightness = (levels, x) => windowAt(levels, MIDDLE - ((x - 50) * MIDDLE / 50), levels.white - levels.black);

/**
 * @param {object} levels { black, white }
 * @returns {number} Where the contrast slider is, from 0 to 100, 50 for unchanged
 */
const contrastOf = ({ black, white }) => {
  const angle = Math.atan(255 / (white - black));
  const x = angle < MID_ANGLE
    ? 50 * (angle - MIN_ANGLE) / (MID_ANGLE - MIN_ANGLE)
    : 50 + (50 * (angle - MID_ANGLE) / (MAX_ANGLE - MID_ANGLE));

  return clamp(x, 0, 100);
};

/**
 * @param {object} levels { black, gamma, white }
 * @param {number} x The contrast slider, from 0 to 100
 * @returns {object} The levels with black and white around the same centre
 */
const withContrast = (levels, x) => {
  const angle = x < 50
    ? MIN_ANGLE + ((MID_ANGLE - MIN_ANGLE) * x / 50)
    : MID_ANGLE + ((MAX_ANGLE - MID_ANGLE) * (x - 50) / 50);

  return windowAt(levels, (levels.black + levels.white) / 2, 255 / Math.tan(angle));
};

/**
 * @param {object} levels { black, gamma, white }
 * @returns {boolean} True if the levels leave the image as it is
 */
const isDefault = ({ black, gamma, white }) => black === 0 && gamma === 1 && white === 255;

/**
 * @param {object} levels { black, gamma, white }
 * @returns {Uint8ClampedArray} The new value of each of the 256 grey values
 */
const lookupTable = ({ black, gamma, white }) => {
  const lut = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v++) {
    lut[v] = 255 * clamp((v - black) / (white - black), 0, 1) ** (1 / gamma);
  }

  return lut;
};

/**
 * The input value that the levels turn into middle grey: where the gamma handle goes
 * @param {object} levels { black, gamma, white }
 * @returns {number} From black to white
 */
const midpoint = ({ black, gamma, white }) => black + ((white - black) * (0.5 ** gamma));

/**
 * The inverse of midpoint
 * @param {object} levels { black, white }
 * @param {number} value The input value to turn into middle grey
 * @returns {number} The gamma that does it, not yet limited
 */
const gammaFromMidpoint = ({ black, white }, value) => {
  const t = clamp((value - black) / (white - black), 0.001, 0.999);

  return Math.log(t) / Math.log(0.5);
};

/**
 * Change the pixels of a grey RGBA image according to a lookup table
 * @param {Uint8ClampedArray} data RGBA pixels, modified in place
 * @param {Uint8ClampedArray} lut From lookupTable
 * @returns {void}
 */
const applyLookupTable = (data, lut) => {
  for (let i = 0; i < data.length; i += 4) {
    data[i] = lut[data[i]];
    data[i + 1] = lut[data[i + 1]];
    data[i + 2] = lut[data[i + 2]];
  }
};

/**
 * @param {Uint8ClampedArray} data RGBA pixels of a grey image
 * @returns {number[]} The number of pixels of each of the 256 grey values
 */
const histogram = (data) => {
  const counts = new Array(256).fill(0);
  for (let i = 0; i < data.length; i += 4) {
    counts[data[i]] += 1;
  }

  return counts;
};

module.exports = {
  DEFAULT_LEVELS,
  setLevel,
  brightnessOf,
  withBrightness,
  contrastOf,
  withContrast,
  isDefault,
  lookupTable,
  midpoint,
  gammaFromMidpoint,
  applyLookupTable,
  histogram
};
