/**
 * The viewer's zoom: a scale, and a translation (x, y) given as fractions of the
 * unzoomed box, so that it still holds when the viewer is resized. A point p of
 * the box (also in fractions) shows the content at (p - translation) / scale.
 * The zoomed image may spread over a frame around the box, given in the same
 * fractions (by default, the box itself).
 *
 * Authored as CommonJS, like viewLink.js, so that mocha can `require` it.
 */

const MIN_SCALE = 1;
const MAX_SCALE = 10;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

const noZoom = () => ({ scale: 1, x: 0, y: 0 });

const boxFrame = { x: [0, 1], y: [0, 1] };

/**
 * Zoom by a factor, keeping the content under `at` where it is, then move it by `by`.
 * Along each axis the zoomed image can be moved as long as it covers its box, or
 * stays inside the frame. At scale 1 it is back in its box.
 * @param {object} zoom { scale, x, y }
 * @param {number} factor Multiplies the scale
 * @param {object} at { x, y } in fractions of the box
 * @param {object} [by] { x, y } in fractions of the box
 * @param {object} [frame] { x: [start, end], y: [start, end] } in fractions of the box
 * @returns {object} The new { scale, x, y }
 */
// eslint-disable-next-line max-params
const zoomAt = (zoom, factor, at, by = { x: 0, y: 0 }, frame = boxFrame) => {
  const scale = clamp(zoom.scale * factor, MIN_SCALE, MAX_SCALE);
  const ratio = scale / zoom.scale;
  const axis = (k) => {
    if (scale === 1) { return 0; }
    const [start, end] = frame[k];

    return clamp(at[k] - ((at[k] - zoom[k]) * ratio) + by[k], Math.min(1 - scale, start), Math.max(0, end - scale));
  };

  return { scale, x: axis('x'), y: axis('y') };
};

/**
 * The zoom factor for a wheel event. A trackpad pinch arrives as a wheel event
 * with ctrlKey and small deltas.
 * @param {object} e { deltaY, deltaMode, ctrlKey }
 * @returns {number} The factor
 */
const wheelFactor = ({ deltaY, deltaMode, ctrlKey }) => {
  const pixels = clamp(deltaY * (deltaMode === 1 ? 16 : 1), -100, 100);

  return Math.exp(-pixels * (ctrlKey ? 0.01 : 0.002));
};

module.exports = { MIN_SCALE, MAX_SCALE, noZoom, zoomAt, wheelFactor };
