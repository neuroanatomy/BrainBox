/*global AtlasMakerWidget*/
/*! AtlasMaker: Zoom with the wheel or with two fingers, and move the zoomed image */

import zoomModule from '../../shared/zoom.js';

const { noZoom, zoomAt, wheelFactor } = zoomModule;

// How far (in screen pixels) one finger must travel before it counts as a
// stroke: until then a second finger can still turn the touch into a pinch
const TOUCH_SLOP = 8;

const pinchOf = ([a, b]) => ({
  x: (a.clientX + b.clientX) / 2,
  y: (a.clientY + b.clientY) / 2,
  distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)
});

export const AtlasMakerZoom = {

  /**
   * @function initZoom
   * @desc Listen to the wheel, and to the trackpad pinch of Safari on the Mac
   * @returns {void}
   */
  initZoom: function () {
    const me = AtlasMakerWidget;
    const box = me.container.querySelector('#resizable');
    me.zoom = noZoom();
    // the room around the image changes with the window and in fullscreen
    me.container.addEventListener('atlasmaker:resize', () => {
      me.zoomAtClient(1, 0, 0);
    });

    box.addEventListener('wheel', (e) => {
      // with Shift, scrolling moves the zoomed image, as the content of a page
      if(e.shiftKey && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        const unit = e.deltaMode === 1 ? 16 : 1;
        me.zoomAtClient(1, e.clientX, e.clientY, -e.deltaX * unit, -e.deltaY * unit);

        return;
      }
      // an embed leaves plain scrolling to the page that hosts it
      if(me.embedMode && !e.ctrlKey && !e.metaKey) { return; }
      e.preventDefault();
      me.zoomAtClient(wheelFactor(e), e.clientX, e.clientY);
    }, { passive: false });

    // On iPad these events come with the touches, which are handled below
    let lastScale = 1;
    box.addEventListener('gesturestart', (e) => { e.preventDefault(); lastScale = 1; });
    box.addEventListener('gesturechange', (e) => {
      e.preventDefault();
      if(me.touchGesture) { return; }
      me.zoomAtClient(e.scale / lastScale, e.clientX, e.clientY);
      lastScale = e.scale;
    });
  },

  /**
   * @function zoomFrame
   * @desc The image's box, and how far (in pixels, negative to the left and
   *       top) the viewer area, without the toolbar below it, extends around it
   * @returns {object} { box, left, top, right, bottom }
   */
  zoomFrame: function () {
    const me = AtlasMakerWidget;
    const box = me.container.querySelector('#resizable').getBoundingClientRect();
    const area = me.viewerBox || me.container;
    const { left, top } = area.getBoundingClientRect();

    return {
      box,
      left: Math.min(0, left - box.left),
      top: Math.min(0, top - box.top),
      right: Math.max(0, left + area.clientWidth - box.right),
      bottom: Math.max(0, top + area.clientHeight - box.bottom)
    };
  },

  /**
   * @function zoomAtClient
   * @desc Zoom around a point of the viewport, then move by (dx, dy) pixels
   * @param {number} factor Multiplies the zoom
   * @param {number} clientX Viewport x
   * @param {number} clientY Viewport y
   * @param {number} [dx] Horizontal move
   * @param {number} [dy] Vertical move
   * @returns {void}
   */
  zoomAtClient: function (factor, clientX, clientY, dx = 0, dy = 0) {
    const me = AtlasMakerWidget;
    const { box: rect, left, top, right, bottom } = me.zoomFrame();
    // a hidden viewer has no size to measure
    if(!rect.width || !rect.height) { return; }
    me.setZoom(zoomAt(
      me.zoom,
      factor,
      { x: (clientX - rect.left) / rect.width, y: (clientY - rect.top) / rect.height },
      { x: dx / rect.width, y: dy / rect.height },
      {
        x: [left / rect.width, 1 + (right / rect.width)],
        y: [top / rect.height, 1 + (bottom / rect.height)]
      }
    ));
  },

  setZoom: function (zoom) {
    const me = AtlasMakerWidget;
    const layer = me.container.querySelector('#zoom-layer');
    me.zoom = zoom;
    layer.style.transform = zoom.scale === 1 ? '' : `translate(${100 * zoom.x}%, ${100 * zoom.y}%) scale(${zoom.scale})`;
    // zoomed, the image may spread over the viewer area; this also clips
    // what can be touched
    const {left, top, right, bottom} = me.zoomFrame();
    me.container.querySelector('#resizable').style.clipPath = zoom.scale === 1
      ? ''
      : `inset(${top}px ${-right}px ${-bottom}px ${left}px)`;
    // keeps the square cursor's outline thin
    layer.style.setProperty('--zoom', zoom.scale);
  },

  resetZoom: function () {
    const me = AtlasMakerWidget;
    me.setZoom(noZoom());
  },

  /*
    Touches on the canvas. A touch only reaches the current tool (down) once it
    moves or lifts, so that putting down two fingers does not paint, fill or add
    a landmark.
  */
  canvasTouchStart: function (e) {
    const me = AtlasMakerWidget;
    e.preventDefault();
    if(e.touches.length === 1) {
      const [{ clientX, clientY, pageX, pageY }] = e.changedTouches;
      me.touchGesture = { pinch: null, started: false, clientX, clientY, pageX, pageY };
    } else if(me.touchGesture && !me.touchGesture.pinch) {
      if(me.touchGesture.started) { me.endStroke(); }
      me.touchGesture.pinch = pinchOf(e.touches);
    }
  },

  canvasTouchMove: function (e) {
    const me = AtlasMakerWidget;
    e.preventDefault();
    const gesture = me.touchGesture;
    if(!gesture) { return; }
    if(gesture.pinch) {
      if(e.touches.length >= 2) { me.pinchMove(pinchOf(e.touches)); }

      return;
    }
    if(!gesture.started) {
      const [{ clientX, clientY }] = e.changedTouches;
      if(Math.hypot(clientX - gesture.clientX, clientY - gesture.clientY) < TOUCH_SLOP) { return; }
      me.startStroke();
    }
    me.touchmove(e);
  },

  // Zoom as the fingers spread, and move the image with them
  pinchMove: function (now) {
    const me = AtlasMakerWidget;
    const before = me.touchGesture.pinch;
    const factor = before.distance ? now.distance / before.distance : 1;
    me.zoomAtClient(factor, before.x, before.y, now.x - before.x, now.y - before.y);
    me.touchGesture.pinch = now;
  },

  canvasTouchEnd: function (e) {
    const me = AtlasMakerWidget;
    e.preventDefault();
    const gesture = me.touchGesture;
    if(!gesture) { return; }
    // after a pinch, the finger that is left does nothing
    if(!gesture.pinch) {
      me.startStroke();
      me.touchend(e);
    }
    if(e.touches.length === 0) { me.touchGesture = null; }
  },

  // Give the tool the touch that was held back, where it began
  startStroke: function () {
    const me = AtlasMakerWidget;
    const gesture = me.touchGesture;
    if(!gesture || gesture.started || gesture.pinch) { return; }
    gesture.started = true;
    me.touchstart({ preventDefault: () => null, changedTouches: [{ pageX: gesture.pageX, pageY: gesture.pageY }] });
  },

  // A second finger arrived during a stroke: close it without the tool's
  // click (no landmark prompt)
  endStroke: function () {
    const me = AtlasMakerWidget;
    if(me.User.tool === 'paint' || me.User.tool === 'erase') {
      me.up(me.User.x0, me.User.y0);

      return;
    }
    delete me.User.indexOfMovingLandmark;
    me.User.mouseIsDown = false;
    me.User.x0 = -1;
    me.sendUserDataMessage(JSON.stringify({ mouseIsDown: false }));
  }
};
