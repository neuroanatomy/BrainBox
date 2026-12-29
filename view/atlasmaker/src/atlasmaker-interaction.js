/* eslint-disable max-lines */
/* global AtlasMakerWidget */
/*! AtlasMaker: Interaction */

/* it seems that this file is not used currently */
/* eslint-disable */

import { getData, setData } from '../../shared/domData.js';
import pako from 'pako';
import { resizableColumns } from 'nwl-components/resize';
import { textArea } from 'nwl-components/chat';
import geometryModule from '../../shared/geometry.js';
import showHideModule from '../../shared/showHide.js';
import viewLinkModule from '../../shared/viewLink.js';
import sectionPlaneModule from '../../shared/sectionPlane.js';
import followSenderModule from '../../shared/followSender.js';

// Showing and hiding elements (view/shared)
const { show, hide } = showHideModule;
// Measuring, placing and styling elements (view/shared)
const { cssDimension, offset, setOffset, setStyle } = geometryModule;
// Where the displayed section sits in the volume (view/shared)
const { createFollowSender } = followSenderModule;
const { sectionPlane } = sectionPlaneModule;
// Links to a plane and slice (view/shared)
const { linkToView } = viewLinkModule;

// The image canvas, for measuring: the first canvas in the viewer,
// and undefined values (giving NaN) when there is none
const viewerCanvas = () => document.querySelector('#atlasmaker canvas');
const canvasCss = (dimension) => { const c = viewerCanvas(); return c ? cssDimension(c, dimension) : undefined; };
const canvasAttr = (name) => { const c = viewerCanvas(); return c ? c.getAttribute(name) : undefined; };
const canvasOffset = () => offset(viewerCanvas());

// Text to put in an SVG/HTML string as character data
const escapeXML = (str) => String(str).replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;');

/**
 * Forget the position the toolbar was dragged to
 * @returns {void}
 */
const clearToolsSidePosition = () => {
  const toolsSide = document.getElementById('tools-side');
  if(!toolsSide) { return; }
  toolsSide.style.left = '';
  toolsSide.style.top = '';
  toolsSide.style.right = '';
  toolsSide.style.height = '';
};

/**
 * Move the viewer (#atlasmaker) into another element, keeping its listeners,
 * or leave it detached when there is no such element
 * @param {HTMLElement|null} parent Where to move it
 * @returns {void}
 */
const moveAtlasMakerTo = (parent) => {
  const atlasmaker = document.getElementById('atlasmaker');
  if(!atlasmaker) { return; }
  atlasmaker.remove();
  if(parent) { parent.appendChild(atlasmaker); }
};

/**
 * @page AtlasMaker: Interaction
 */
export const AtlasMakerInteraction = {
  //========================================================================================
  // Load graphic tools and commands
  //========================================================================================
  _loadCommandTool: function(tool) {
    const me = AtlasMakerWidget;
    // const path = `/lib/atlasmaker-tools/${tool.name}.js`;
    // const path = `../tools/${tool.name}.js`;
    // let cmd = await import(path);
    // let cmd = await import(/* webpackIgnore: true */`/lib/atlasmaker-tools/${tool.name}.js`);
    // console.log("cmd:", tool.name, cmd, cmd());

    return me.loadScript(`/lib/atlasmaker-tools/${tool.name}.js`);
  },
  _loadTools: function(list) {
    const me = AtlasMakerWidget;
    for(const tool of list) {
      if(tool.type === 'cmd') {
        me._loadCommandTool(tool);
      }
    }
  },

  /**
     * @function loadTools
     * @description Load graphic tools and commands
     * @returns {void}
     */
  loadTools: function () {
    const me = AtlasMakerWidget;
    // A failed request is ignored
    fetch('/lib/atlasmaker-tools/tools.json')
      .then((res) => (res.ok ? res.json() : null))
      .then((res) => {
        if (res) { me._loadTools(res); }
      })
      .catch(() => null);
  },

  //========================================================================================
  // Generic UI functionalities
  //========================================================================================
  /**
     * @function changeToolbarDisplay
     * @desc Changes the way in which the toolbar is displayed
     * @param {string} display Position where the toolbar is displayed
     * @returns {void}
     */
  changeToolbarDisplay: function (display) {
    switch(display) {
    case 'minimize':
      hide(document.getElementById('tools-maximized'));
      show(document.getElementById('tools-minimized'));
      break;
    case 'maximize':
      show(document.getElementById('tools-maximized'));
      hide(document.getElementById('tools-minimized'));
      break;
    case 'left':
      document.body.setAttribute('data-toolbarDisplay', 'left');
      clearToolsSidePosition();
      document.getElementById('tools-maximized').style.height = '';
      break;
    case 'right':
      document.body.setAttribute('data-toolbarDisplay', 'right');
      clearToolsSidePosition();
      document.getElementById('tools-maximized').style.height = '';
      break;
    }
  },

  initToolsDrag: function () {
    const handle = document.getElementById('toolsDragHandle');
    const panel = document.getElementById('tools-side');
    if (!handle || !panel) { return; }
    let startX, startY, startLeft, startTop;

    const onMouseDown = function(e) {
      e.preventDefault();
      handle.style.cursor = 'grabbing';

      const rect = panel.getBoundingClientRect();
      startX = e.clientX;
      startY = e.clientY;
      startLeft = rect.left;
      startTop = rect.top;

      panel.style.position = 'fixed';
      panel.style.left = startLeft + 'px';
      panel.style.top = startTop + 'px';
      panel.style.right = 'auto';
      panel.style.height = 'auto';
      document.getElementById('tools-maximized').style.height = 'auto';
      document.body.setAttribute('data-toolbarDisplay', 'free');

      const onMouseMove = function(e) {
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        panel.style.left = (startLeft + dx) + 'px';
        panel.style.top = (startTop + dy) + 'px';
      };

      const onMouseUp = function() {
        handle.style.cursor = 'grab';
        document.removeEventListener('mousemove', onMouseMove);
        document.removeEventListener('mouseup', onMouseUp);
      };

      document.addEventListener('mousemove', onMouseMove);
      document.addEventListener('mouseup', onMouseUp);
    };

    const onTouchStart = function(e) {
      e.preventDefault();
      const touch = e.touches[0];
      const rect = panel.getBoundingClientRect();
      startX = touch.clientX;
      startY = touch.clientY;
      startLeft = rect.left;
      startTop = rect.top;

      panel.style.position = 'fixed';
      panel.style.left = startLeft + 'px';
      panel.style.top = startTop + 'px';
      panel.style.right = 'auto';
      panel.style.height = 'auto';
      document.getElementById('tools-maximized').style.height = 'auto';
      document.body.setAttribute('data-toolbarDisplay', 'free');

      const onTouchMove = function(e) {
        e.preventDefault();
        const t = e.touches[0];
        const dx = t.clientX - startX;
        const dy = t.clientY - startY;
        panel.style.left = (startLeft + dx) + 'px';
        panel.style.top = (startTop + dy) + 'px';
      };

      const onTouchEnd = function() {
        document.removeEventListener('touchmove', onTouchMove);
        document.removeEventListener('touchend', onTouchEnd);
      };

      document.addEventListener('touchmove', onTouchMove);
      document.addEventListener('touchend', onTouchEnd);
    };

    handle.addEventListener('mousedown', onMouseDown);
    handle.addEventListener('touchstart', onTouchStart, {passive: false});
  },

  /**
   * The chat and script area (nwl-components/chat's textArea), made once per
   * toolbar: its Chat/Script switch, and #textInputResize resizing it (at least 100 px)
   * @returns {object|null} { show(mode) }, or null without the area (toolsLight, toolsEmbed)
   */
  _getTextArea: function () {
    const me = AtlasMakerWidget;
    const block = document.getElementById('textInputBlock');
    const chat = document.getElementById('logChat');
    const script = document.getElementById('logScript');
    if (!block || !chat || !script) { return null; }
    if (!me._textArea || me._textArea.block !== block) {
      me._textArea = { block, area: textArea({ block, chat, script, handle: document.getElementById('textInputResize') }) };
    }

    return me._textArea.area;
  },

  /**
   * Make #textInputResize resize the chat and script area
   * @returns {void}
   */
  initTextInputResize: function () {
    AtlasMakerWidget._getTextArea();
  },

  /**
     * @function changeView
     * @param {string} theView The view plane to use.
     * @returns {void}
     */
  changeView: function (theView) {
    const me = AtlasMakerWidget;

    // Ignore clicks made before the volume's geometry is known. The toolbar is
    // also visually inert while loading (see embed-layout.css), but the guard
    // has to live here too: the full page shares this code path. Put the
    // pressed button back, so the toolbar keeps reflecting the real plane.
    if(!me.isViewerReady()) {
      me.setPlaneButton(me.User.view);

      return;
    }

    // 3D is one of the choices in the same button set as the planes: they all
    // answer "what am I looking at", so they are mutually exclusive, and
    // leaving 3D is just picking a plane again.
    if(theView === '3d') {
      me.enterRender3D();

      return;
    }
    me.exitRender3D();

    switch(theView) {
    case 'sag':
      me.User.view = 'sag';
      break;
    case 'cor':
      me.User.view = 'cor';
      break;
    case 'axi':
      me.User.view = 'axi';
      break;
    }
    me.sendUserDataMessage(JSON.stringify({ 'view':me.User.view }));
    me.rememberMRI({ view: me.User.view, slice: null });
    me.configureBrainImage();
    me.configureAtlasImage();
    me.resizeWindow();
    me.drawImages();
    me.initCursor();
  },

  /**
     * @function changeTool
     * @desc Change the tool that defines the effect of mouse clicks
     * @param { string } theTool Name of the tool: Paint, Erase, Measure, Adjust
     * @returns {void}
     */
  changeTool: function (theTool) {
    const me = AtlasMakerWidget;
    if(theTool.toLowerCase() === me.User.tool) {
      return;
    }

    switch(theTool) {
    case 'Show':
      me.User.tool = 'show';
      break;
    case 'Paint':
      me.User.tool = 'paint';
      break;
    case 'Erase':
      me.User.tool = 'erase';
      break;
    case 'Landmark':
      me.User.tool = 'landmark';
      break;
    case 'Measure':
      me.User.tool = 'measure';
      break;
    case 'Adjust':
      me.User.tool = 'adjust';
      if(!document.getElementById('adjust')) {
        me.loadScript('/lib/atlasmaker-tools/adjust.js');
      }
      break;
    case 'Eyedrop':
      me.User.tool = 'eyedrop';
      break;
    }
    me.sendUserDataMessage(JSON.stringify({ 'tool':me.User.tool }));
    me.User.measureLength = null;
  },

  /**
     * @function changePenSize
     * @param {number} theSize Size of the pen
     * @returns {void}
     */
  changePenSize: function (theSize) {
    const me = AtlasMakerWidget;
    me.User.penSize = parseInt(theSize, 10);
    me.sendUserDataMessage(JSON.stringify({ 'penSize':me.User.penSize }));
  },

  /**
     * @function changePenColor
     * @param {number} index Index of the color to use for the pen
     * @returns {void}
     */
  changePenColor: function (index) {
    const me = AtlasMakerWidget;
    me.changePenValue(me.ontology.labels[index].value);
  },

  /**
     * @function changePenValue
     * @param {number} value Value to paint with, whether or not the labelset has a label for it
     * @returns {void}
     */
  changePenValue: function (value) {
    const me = AtlasMakerWidget;
    const c = me.ontologyValueToColor(value);
    const colorButton = document.getElementById('color');
    if(colorButton) { colorButton.style.backgroundColor = 'rgb(' + c[0] + ', ' + c[1] + ', ' + c[2] + ')'; }
    me.User.penValue = value;
    me.sendUserDataMessage(JSON.stringify({ 'penValue':me.User.penValue }));
  },

  /**
     * @function changeSlice
     * @param {number} x New slice number
     * @returns {void}
     */
  changeSlice: function (x) {
    const me = AtlasMakerWidget;
    if(!me.isViewerReady()) { return; }
    me.User.slice = x;
    me.sendUserDataMessage(JSON.stringify({ 'slice':me.User.slice }));
    me.rememberMRI({ slice: me.User.slice });
    me.sendSectionToRender3D();
    me.drawImages();
  },

  /**
     * @function prevSlice
     * @returns {void}
     */
  prevSlice: function () {
    const me = AtlasMakerWidget;
    const elem = document.getElementById('slice');
    let x = getData(elem, 'val') - 1;
    if(x<0) { x = 0; }
    x = Math.round(x);
    if(x !== getData(elem, 'val')) {
      setData(elem, { val: x });
      me.changeSlice(x);
      elem.dispatchEvent(new CustomEvent('updateDisplay'));
    }
  },

  /**
     * @function nextSlice
     * @returns {void}
     */
  nextSlice: function () {
    const me = AtlasMakerWidget;
    const elem = document.getElementById('slice');
    const max = getData(elem, 'max');
    let x = getData(elem, 'val') + 1;
    if(x>max) { x = max; }
    x = Math.round(x);
    if(x !== getData(elem, 'val')) {
      setData(elem, { val: x });
      me.changeSlice(x);
      elem.dispatchEvent(new CustomEvent('updateDisplay'));
    }
  },

  /**
     * @function toggleFill
     * @param {bool} doFill Whether to fill or not
     * @returns {void}
     */
  toggleFill: function (doFill) {
    const me = AtlasMakerWidget;
    me.User.doFill = doFill;
    me.sendUserDataMessage(JSON.stringify({ 'doFill':me.User.doFill }));
  },

  /**
     * @function toggleTextInput
     * @param {string} mode One from Chat or Script
     * @returns {void}
     */
  toggleTextInput: function (mode) {
    const area = AtlasMakerWidget._getTextArea();
    if (area) { area.show(mode); }
    try { localStorage.setItem('AtlasMaker.textInputMode', mode); } catch (e) { /* storage unavailable */ }
  },

  /**
     * @function rememberMRI
     * @desc Keep, in localStorage, what is needed to resume work on the current MRI:
     *       the view, the slice and the annotation (atlas) being edited, under the
     *       MRI's url in AtlasMaker.mri. Read back by BrainBox.configureBrainBox.
     * @param {object} patch Fields to update, among view, slice, atlas
     * @returns {void}
     */
  rememberMRI: function (patch) {
    const me = AtlasMakerWidget;
    const key = me.User && me.User.dirname;
    if (!key) { return; }
    try {
      const all = JSON.parse(localStorage.getItem('AtlasMaker.mri') || '{}');
      all[key] = Object.assign(all[key] || {}, patch);
      localStorage.setItem('AtlasMaker.mri', JSON.stringify(all));
    } catch (e) { /* storage unavailable or full */ }
  },

  /**
     * @function restoreTextInput
     * @desc Reapply the Chat/Script/closed choice kept in localStorage by toggleTextInput
     * @returns {void}
     */
  restoreTextInput: function () {
    const me = AtlasMakerWidget;
    let mode = null;
    try { mode = localStorage.getItem('AtlasMaker.textInputMode'); } catch (e) { /* storage unavailable */ }
    if (!['Chat', 'Script', 'none'].includes(mode)) { return; }
    const text = document.getElementById('text');
    if (!text) { return; }
    text.querySelectorAll('.nwl-tool-button').forEach((b) => {
      me.setPressed(b, b.getAttribute('title') === mode);
    });
    const area = me._getTextArea();
    if (area) { area.show(mode); }
    // show() focuses the chat input; keyDown only handles keys (arrows change the
    // slice) while the focus is on the body, so give the focus back
    const active = document.activeElement;
    if (active && active !== document.body && typeof active.blur === 'function') { active.blur(); }
  },

  /**
     * @function toggleFullscreen
     * @returns {void}
     */
  /**
   * @function canUseNativeFullscreen
   * @desc Whether the browser will let us take over the screen for real. Inside
   *       a cross-origin iframe this additionally requires the host page to
   *       have set allow="fullscreen" on it, which we can only discover by
   *       trying - hence the rejection handler in toggleFullscreen().
   * @returns {boolean} True when the Fullscreen API is usable here
   */
  canUseNativeFullscreen: function () {
    const me = AtlasMakerWidget;

    return Boolean(document.fullscreenEnabled && me.container && me.container.requestFullscreen);
  },

  /**
   * @function syncFullscreenButton
   * @desc Keep the toolbar button in step with reality. The Fullscreen API can
   *       be left by means we do not control (Esc, the browser's own UI), and
   *       the toggle helper flips the pressed state on click regardless.
   * @returns {void}
   */
  syncFullscreenButton: function () {
    const me = AtlasMakerWidget;
    const button = document.getElementById('fullscreen');
    if(button) { me.setPressed(button, me.fullscreen === true); }
  },

  /**
   * @function onNativeFullscreenChange
   * @desc Handler for the browser's fullscreenchange event.
   * @returns {void}
   */
  onNativeFullscreenChange: function () {
    const me = AtlasMakerWidget;
    me.fullscreen = document.fullscreenElement === me.container;
    me.syncFullscreenButton();
    me.resizeWindow();
    me.drawImages();
  },

  /**
   * @function _isFullscreen
   * @returns {boolean} True when the viewer is already fullscreen, natively or in the CSS layout
   */
  _isFullscreen: function () {
    const me = AtlasMakerWidget;

    return (Boolean(me.container) && document.fullscreenElement === me.container) ||
      document.body.classList.contains('atlasmaker-fullscreen');
  },

  // eslint-disable-next-line max-statements
  toggleFullscreen: function () {
    const me = AtlasMakerWidget;

    // The user's choice (or the request itself) supersedes a pending fullscreen request
    clearTimeout(me._fullscreenRequestTimer);
    me._fullscreenRequestTimer = null;

    // The embed is inside an iframe, where the CSS "fullscreen" below is a lie:
    // position:fixed resolves against the iframe's own viewport, so the viewer
    // simply rearranges itself inside the same small box while the toolbar ends
    // up on top of the image. Use the real thing instead - the flex layout
    // (embed-layout.css) already fills whatever box it is given, so entering
    // fullscreen needs no repositioning of its own.
    if(me.embedMode && me.canUseNativeFullscreen()) {
      if(document.fullscreenElement) {
        document.exitFullscreen();
      } else {
        me.container.requestFullscreen()
          .catch((err) => {
            // Typically a host page that framed us without allow="fullscreen".
            console.warn('Fullscreen refused, falling back to in-frame layout:', err && err.message);
            me._toggleCssFullscreen();
          });
      }

      return;
    }

    me._toggleCssFullscreen();
  },

  // eslint-disable-next-line max-statements
  _toggleCssFullscreen: function () {
    const me = AtlasMakerWidget;
    if(me.fullscreen === false) {
      // Enter fullscreen
      //-----------------

      // add black overlay
      const black = document.createElement('div');
      black.id = 'blackOverlay';
      Object.assign(black.style, { position:'fixed', top:'0px', left:'0px', width:'100%', height:'100%', zIndex:'5', backgroundColor:'var(--nwl-bg)' });
      document.body.appendChild(black);

      // configure display mode
      document.body.classList.add('atlasmaker-fullscreen');
      moveAtlasMakerTo(document.body);
      me.resizeWindow();
      me.drawImages();

      // configure toolbar for edit mode
      me.fullscreen = true;
    } else {

      // Exit fullscreen
      //----------------

      // remove black overlay
      const black = document.getElementById('blackOverlay');
      if(black) { black.remove(); }

      // go back to display mode
      document.body.classList.remove('atlasmaker-fullscreen');
      const toolsSide = document.getElementById('tools-side');
      toolsSide.style.position = '';
      toolsSide.style.left = '';
      toolsSide.style.top = '';
      toolsSide.style.right = '';
      toolsSide.style.width = '';
      toolsSide.style.height = '';
      document.getElementById('tools-maximized').style.height = '';
      const textInputBlock = document.getElementById('textInputBlock');
      if (textInputBlock) { textInputBlock.style.flex = ''; }
      document.body.setAttribute('data-toolbarDisplay', 'right');
      moveAtlasMakerTo(document.getElementById('stereotaxic'));
      const resizable = document.getElementById('resizable');
      if(resizable) {
        resizable.style.width = '';
        resizable.style.height = '';
      }
      me.resizeWindow();
      me.drawImages();
      me.fullscreen = false;
    }
  },

  /**
     * @function ontologyValueToColor
     * @param {number} val Numerical value used for painting with the selected label
     * @returns {array} Red, green and blue colors
     */
  ontologyValueToColor: function (val) {
    const me = AtlasMakerWidget;
    let c = [0, 0, 0];
    let i;
    if(val in me.ontology.valueToIndex) { i = me.ontology.valueToIndex[val]; }
    if(typeof i !== 'undefined') {
      c = me.ontology.labels[i].color;
    } else if(val) {
      // unavailable labels have the colour given to them when the labelset was loaded
      c = (me.unlabelledColors && me.unlabelledColors[val]) || [255, 0, 0];
    }

    return c;
  },

  /**
     * @function colorUnlabelledValues
     * @desc Give a random colour to each value an atlas can hold (one byte) for
     *       which the labelset has no label
     * @returns {void}
     */
  colorUnlabelledValues: function () {
    const me = AtlasMakerWidget;
    me.unlabelledColors = {};
    for(let value = 1; value < 256; value++) {
      if(!(value in me.ontology.valueToIndex)) { me.unlabelledColors[value] = me.randomColor(); }
    }
  },

  /**
     * @function randomColor
     * @returns {array} Red, green and blue of a random saturated colour
     */
  randomColor: function () {
    const c = [255, Math.floor(Math.random() * 256), 0];
    const shift = Math.floor(Math.random() * 3);

    return [...c.slice(shift), ...c.slice(0, shift)];
  },
  _voxelCoord2ScreenCoord: function (position) {
    const me = AtlasMakerWidget;
    const {view} = me.User;
    let x, y;
    let newSlice;
    const {sdim} = me.User.s2v;
    if(view === 'sag') {
      [x, y, newSlice] = [position[1], sdim[2] - 1 - position[2], position[0]];
    } else if(view === 'cor') {
      [x, y, newSlice] = [position[0], sdim[2] - 1 - position[2], position[1]];
    } else if (view === 'axi' ) {
      [x, y, newSlice] = [position[0], sdim[1] - 1 - position[1], position[2]];
    }

    return [x, y, newSlice];
  },

  /**
     * @function initCursor
     * @returns {void}
     */
  // eslint-disable-next-line max-statements
  initCursor: function () {
    const me = AtlasMakerWidget;
    const W = parseFloat(canvasCss('width'));
    const H = parseFloat(canvasCss('height'));
    const w = parseFloat(canvasAttr('width'));
    const h = parseFloat(canvasAttr('height'));

    me.Crsr.x = parseInt(w/2, 10);
    me.Crsr.y = parseInt(h/2, 10);

    me.Crsr.fx = parseInt(w/2, 10)*(W/w);
    me.Crsr.fy = parseInt(h/2, 10)*(H/h);
    setStyle(document.getElementById('cursor'), { left:(me.Crsr.x*(W/w)) + 'px', top:(me.Crsr.y*(H/h)) + 'px', width:me.User.penSize*(W/w), height:me.User.penSize*(H/h) });

    if(me.flagUsePreciseCursor) {
      let finger = document.getElementById('finger');
      if(!finger) {
        finger = document.createElement('div');
        finger.id = 'finger';
        finger.className = 'touchDevice';
        me.container.appendChild(finger);

        // configure touch events for tablets

        // finger.ontouchstart = function(e) { me.touchstart(e); };
        // finger.ontouchend = function(e) { me.touchend(e); };
        // finger.ontouchmove = function(e) { me.touchmove(e); };
        finger.ontouchstart = me.touchstart;
        finger.ontouchend = me.touchend;
        finger.ontouchmove = me.touchmove;

        // turn off eventual touch events handled by canvas
        me.canvas.ontouchstart = null;
        me.canvas.ontouchmove = null;
        me.canvas.ontouchend = null;
        me.canvas.ontouchcancel = null;
      }
      me.updateCursor();

      finger.style.left = me.Crsr.fx + 'px';
      finger.style.top = me.Crsr.fy + 'px';
    } else {
      // remove precise cursor
      const finger = document.getElementById('finger');
      if(finger) { finger.remove(); }

      // configure touch events for tablets
      me.canvas.ontouchstart = me.canvasTouchStart;
      me.canvas.ontouchmove = me.canvasTouchMove;
      me.canvas.ontouchend = me.canvasTouchEnd;
      me.canvas.ontouchcancel = me.canvasTouchEnd;
    }
  },

  /**
     * @function updateCursor
     * @returns {void}
     */
  updateCursor: function () {
    const me = AtlasMakerWidget;
    const finger = document.getElementById('finger');
    if(!finger) { return; }
    finger.classList.remove('move', 'draw', 'configure');
    switch(me.Crsr.state) {
    case 'move': finger.classList.add('move'); break;
    case 'draw': finger.classList.add('draw'); break;
    case 'configure': finger.classList.add('configure'); break;
    }
  },
  _eventCoords2ImageCoords: function(ex, ey) {
    const W = parseFloat(canvasCss('width'));
    const H = parseFloat(canvasCss('height'));
    const w = parseFloat(canvasAttr('width'));
    const h = parseFloat(canvasAttr('height'));
    const o = canvasOffset();
    const wratio = w/W;
    const hratio = h/H;
    // the canvas offset includes the zoom's translation, but W and H, like the
    // cursor's position, are in unzoomed CSS pixels
    const {scale} = AtlasMakerWidget.zoom;
    const x = parseInt((ex-o.left)*wratio/scale, 10);
    const y = parseInt((ey-o.top)*hratio/scale, 10);

    return {x, y, wratio, hratio};
  },

  // ====================================
  //   Mouse, touch and keyboard events
  // ====================================
  /**
     * @function mousedown
     * @param {object} e Event object
     * @returns {void}
     */
  mousedown: function (e) {
    const me = AtlasMakerWidget;
    e.preventDefault();
    const {x, y} = me._eventCoords2ImageCoords(e.pageX, e.pageY);
    // compensation for rectangular pixels: f(brainWdim, brainHdim)
    me.down(x, Math.round(y*me.brainWdim/me.brainHdim));
  },

  /**
     * @function mousemove
     * @desc Handles a mouse move event. The x and y slice screens are computed from the pageX and pageY screen coordinates and dispatched to the generic move handler. The position and size of the cursor are adjusted.
     * @param {object} e Event object
     * @returns {void}
     */
  mousemove: function (e) {
    const me = AtlasMakerWidget;
    e.preventDefault();
    const {x, y, wratio, hratio} = me._eventCoords2ImageCoords(e.pageX, e.pageY);

    setStyle(document.getElementById('cursor'), {
      left: (x/wratio) + 'px',
      top: (y/hratio) + 'px',
      width: me.User.penSize/wratio,
      height: me.User.penSize/hratio
    });
    // compensation for rectangular pixels: f(brainWdim, brainHdim)
    me.move(x, Math.round(y*me.brainWdim/me.brainHdim));
  },

  /**
     * @function mouseup
     * @param {object} e Event object
     * @returns {void}
     */
  mouseup: function (e) {
    const me = AtlasMakerWidget;
    e.preventDefault();
    const {x, y} = me._eventCoords2ImageCoords(e.pageX, e.pageY);
    // compensation for rectangular pixels: f(brainWdim, brainHdim)
    me.up(x, Math.round(y*me.brainWdim/me.brainHdim));
  },

  longpress: function (e) {
    const me = AtlasMakerWidget;
    e.preventDefault();
    // two fingers are not a long press; a still finger is, and the tool
    // has not heard of it yet
    if(me.touchGesture && me.touchGesture.pinch) { return; }
    me.startStroke();
    const {tool} = me.User;
    const {pageXOffset, pageYOffset} = window;
    const {x, y} = me._eventCoords2ImageCoords(
      e.detail.clientX + pageXOffset,
      e.detail.clientY + pageYOffset
    );

    if({}.hasOwnProperty.call(me.longPressTools, tool)) {
      me.longPressTools[tool](x, y);
    }
  },

  /**
     * @function touchstart
     * @param {object} e Event object
     * @returns {void}
     */
  // eslint-disable-next-line max-statements
  touchstart: function (e) {
    const me = AtlasMakerWidget;
    e.preventDefault();

    let touchEvent;
    if(e.originalEvent) {
      [touchEvent] = Array.from(e.originalEvent);
    } else {
      [touchEvent] = Array.from(e.changedTouches);
    }
    // var x = parseInt((touchEvent.pageX-o.left)*(w/W));
    // var y = parseInt((touchEvent.pageY-o.top)*(h/H));
    const {x, y} = me._eventCoords2ImageCoords(touchEvent.pageX, touchEvent.pageY);

    if(me.flagUsePreciseCursor) {
      // Precision cursor
      me.Crsr.x0 = x;
      me.Crsr.cachedX = x;
      me.Crsr.y0 = y;
      me.Crsr.cachedY = y;
      me.Crsr.fx = offset(document.getElementById('finger')).left;
      me.Crsr.fy = offset(document.getElementById('finger')).top;
      me.Crsr.touchStarted = true;
      setTimeout(function() {
        if( me.Crsr.cachedX === me.Crsr.x0 && me.Crsr.cachedY === me.Crsr.y0 && !me.Crsr.touchStarted) {
          // short tap: change mode
          me.Crsr.state = (me.Crsr.state === 'move')?'draw':'move';
          me.updateCursor();
        }
      }, 200);
      setTimeout(function() {
        if (me.Crsr.cachedX === me.Crsr.x0 && me.Crsr.cachedY === me.Crsr.y0 && me.Crsr.touchStarted) {
          // long tap: change to configure mode
          me.Crsr.prevState = me.Crsr.state;
          me.Crsr.state = 'configure';
          me.updateCursor();
        }
      }, 1000);
      me.down(me.Crsr.x, Math.round(me.Crsr.y*me.brainWdim/me.brainHdim));
    } else { me.down(x, Math.round(y*me.brainWdim/me.brainHdim)); }
  },

  /**
     * @function touchmove
     * @param {object} e Event object
     * @returns {void}
     */
  // eslint-disable-next-line max-statements
  touchmove: function (e) {
    const me = AtlasMakerWidget;
    if(me.Crsr.touchStarted === false && me.debug) {
      console.log('WARNING: touch can move without having started');
    }
    e.preventDefault();

    let touchEvent;
    if(e.originalEvent) {
      [touchEvent] = Array.from(e.originalEvent.changedTouches);
    } else {
      [touchEvent] = Array.from(e.changedTouches);
    }
    // var x = parseInt((touchEvent.pageX-o.left)*(w/W));
    // var y = parseInt((touchEvent.pageY-o.top)*(h/H));
    const {x, y, wratio, hratio} = me._eventCoords2ImageCoords(touchEvent.pageX, touchEvent.pageY);

    if(me.flagUsePreciseCursor) {
      // Precision cursor
      const dx = x-me.Crsr.x0;
      const dy = y-me.Crsr.y0;
      if(me.Crsr.state === 'move'||me.Crsr.state === 'draw') {
        me.Crsr.x += dx;
        me.Crsr.y += dy;
        setStyle(document.getElementById('cursor'), { left:me.Crsr.x/wratio, top:me.Crsr.y/hratio, width:me.User.penSize/wratio, height:me.User.penSize/hratio });
        if(me.Crsr.state === 'draw') { me.move(me.Crsr.x, Math.round(me.Crsr.y*me.brainWdim/me.brainHdim)); }
      }
      // #finger is not zoomed with the image
      me.Crsr.fx += dx*me.zoom.scale/wratio;
      me.Crsr.fy += dy*me.zoom.scale/hratio;
      setOffset(document.getElementById('finger'), { left:me.Crsr.fx, top:me.Crsr.fy });

      me.Crsr.x0 = x;
      me.Crsr.y0 = y;
    } else {
      setStyle(document.getElementById('cursor'), {
        left: (x/wratio) + 'px',
        top: (y/hratio) + 'px',
        width: me.User.penSize/wratio,
        height: me.User.penSize/hratio
      });
      me.move(x, Math.round(y*me.brainWdim/me.brainHdim));
    }
  },

  /**
     * @function touchend
     * @param {object} e Event object
     * @returns {void}
     */
  touchend: function (e) {
    const me = AtlasMakerWidget;
    e.preventDefault();
    let touchEvent;
    if(e.originalEvent) {
      [touchEvent] = Array.from(e.originalEvent);
    } else {
      [touchEvent] = Array.from(e.changedTouches);
    }
    const {x, y} = me._eventCoords2ImageCoords(touchEvent.pageX, touchEvent.pageY);

    if(me.flagUsePreciseCursor) {
      // Precision cursor
      me.Crsr.touchStarted = false;
      if(me.Crsr.state === 'configure') {
        me.Crsr.state = me.Crsr.prevState;
        me.updateCursor();
      }
    }
    me.up(x, y);
  },

  /**
   * @function down
   * @desc Generic pointer down event: Deals with down events generated by mouse clicks or touch events. The effect of the down event is determined by the current User.tool
   * @param { integer } x X coordinate in slice space
   * @param { integer } y Y coordinate in slice space
   * @returns {void}
   */
  down: function (x, y) {
    const me = AtlasMakerWidget;
    const {tool} = me.User;
    if({}.hasOwnProperty.call(me.clickDownTools, tool)) {
      me.clickDownTools[tool](x, y);
    }

    // init annotation length counter
    me.annotationLength = 0;
  },

  /**
   * @function move
   * @desc Generic pointer move event: Deals with move events generated by mouse clicks or touch events. The effect of the move event is determined by the current User.tool
   * @param {number} x X coordinate in slice space
   * @param {number} y Y coordinate in slice space
   * @returns {void}
   */
  move: function (x, y) {
    const me = AtlasMakerWidget;
    if(!me.User.mouseIsDown) { return; }
    const {tool} = me.User;
    if({}.hasOwnProperty.call(me.moveTools, tool)) {
      me.moveTools[tool](x, y);
    }
  },

  /**
   * @function up
   * @desc Generic pointer up event: Deals with up events generated by mouse clicks or touch events.
   * @param {number} x Coordinate
   * @param {number} y Coordinate
   * @returns {void}
   */
  up: function (x, y) {
    const me = AtlasMakerWidget;

    const {tool} = me.User;
    if({}.hasOwnProperty.call(me.clickUpTools, tool)) {
      me.clickUpTools[tool](x, y);
    }

    // Send mouse/touch ended message
    me.User.mouseIsDown = false;
    me.User.x0 = -1;
    me.sendUserDataMessage(JSON.stringify({ 'mouseIsDown': false }));

    // const msg = { "c": "mu" };
    // me.sendPaintMessage(msg)
    // TEST
    // me.sendRequestSliceMessage();
  },

  /**
   * @function keyDown
   * @param {object} e Event object
   * @returns {void}
   */
  // eslint-disable-next-line max-statements
  keyDown: function (e) {
    const me = AtlasMakerWidget;
    // console.log("key:", e.which);

    if(e.which === 13 && e.target.getAttribute && e.target.getAttribute('contenteditable')) {
      e.preventDefault();

      return;
    }

    if(e.target.tagName !== 'BODY') { return; }

    switch(e.which) {
    case 27: // escape
      // The conventional way out; picking a plane is the visible one.
      me.exitRender3D();
      me.setPlaneButton(me.User.view);
      break;
    case 13: // return
      if(me.User.measureLength) {
        let length = 0;
        const p = me.User.measureLength;
        const wdim = me.brainWdim;
        const hdim = me.brainHdim;
        let i;
        for(i = 1; i<p.length; i++) { length += Math.sqrt((wdim*(p[i].x-p[i-1].x))**2 + (hdim*(p[i].y-p[i-1].y))**2); }
        const chatText = document.querySelector('#logChat .text');
        if(chatText) { chatText.insertAdjacentHTML('beforeend', 'Length: ' + length + '<br/>'); }
        me.User.measureLength = null;
        me.displayInformation();
      }
      break;
    case 37: // left arrow
      me.prevSlice();
      e.preventDefault();
      break;
    case 39: // right arrow
      me.nextSlice(this);
      e.preventDefault();
      break;
    }
  },

  /**
   * Enter in #msg (chatInput gives the trimmed text, and has cleared #msg):
   * send it, or, while disconnected, put it back in #msg, as before
   * @param {string} text The text typed
   * @returns {void}
   */
  onChatInput: function (text) {
    const me = AtlasMakerWidget;
    if (me.flagConnected === 0) {
      const msg = document.getElementById('msg');
      if (msg) { msg.value = text; }

      return;
    }
    me.sendChatMessage(text);
  },

  // ==============
  //      Tools
  // ==============
  /**
   * @function render3D
   * @desc Show the 3D rendering of the current annotation.
   * @returns {void}
   */
  render3D: function () {
    const me = AtlasMakerWidget;

    // An embed lives on someone else's page. Opening a popup there is blocked
    // by default, and sending the visitor to a new tab costs them their place
    // on the host page - worst of all on a phone. Render in the space the
    // slices already occupy instead.
    if(me.embedMode) {
      me.toggleRender3D();

      return;
    }

    // puts a fresh version of the segmentation in localStorage
    localStorage.brainbox = URL.createObjectURL(new Blob([me.encodeNifti()]));

    const newWindow = window.open('', 'Render 3D', 'width=800,height=600');
    me.render3DPopup = newWindow;
    me.render3DLive = true;
    // with nwl-components' fonts, as the mriRender3D page the embed frames (UI kit step 13c)
    newWindow.document.write(`
        <html lang="en">
        <head><link rel="stylesheet" href="/lib/nwl-components/fonts.css"></head>
        <body>
          <script>const path = "${me.User.dirname}${me.User.atlasFilename}";</script>
          <script src="/lib/atlasmaker-tools/render3D.js"></script>
        </body>
        </html>`
    );
    newWindow.document.close();
  },

  /**
   * @function toggleRender3D
   * @desc Swap the viewer area between the slice canvas and the 3D rendering.
   *       The renderer is a self-contained app that owns its document (it sets
   *       document.body.innerHTML and sizes itself from window.innerWidth), so
   *       it is hosted in a same-origin iframe filling the viewer area: inside
   *       that frame every one of its assumptions is simply true, and its own
   *       resize handling makes it follow the outer box for free.
   * @returns {void}
   */
  enterRender3D: function () {
    const me = AtlasMakerWidget;
    const box = me.viewerBox || me.container;

    // Idempotent: 3D is a choice in a radio group, so clicking it while it is
    // already chosen must do nothing rather than tear the view down.
    if(document.getElementById('render3d-frame')) { return; }
    if(!me.isViewerReady()) { return; }

    const frame = document.createElement('iframe');
    frame.id = 'render3d-frame';
    frame.title = '3D rendering';
    frame.setAttribute('allow', 'fullscreen; xr-spatial-tracking');
    frame.src = me.getRender3DURL();
    box.appendChild(frame);
    me.render3DLive = true;
    me.container.setAttribute('data-mode', '3d');
  },

  /**
   * @function getRender3DURL
   * @desc The address of the page that renders the current annotation in 3D.
   * @returns {string} It
   */
  getRender3DURL: function (hostname = AtlasMakerWidget.hostname) {
    const me = AtlasMakerWidget;
    const params = new URLSearchParams({
      url: me.User.source,
      atlas: me.User.atlasFilename
    });

    return hostname + '/mri/render3d?' + params.toString();
  },

  /**
   * @function getShareURL
   * @desc The same page, at the address another device (a headset, a phone) can open: that of
   *       the QR code. It differs from this viewer's when cfg.json has a shareHostname.
   * @returns {string} It
   */
  getShareURL: function () {
    const me = AtlasMakerWidget;
    const atlas = me.User.dirname + me.User.atlasFilename;

    // whoever opens it follows this viewer: its edits, saved or not, and its section
    if(!me._follower || me._follower.atlas !== atlas) {
      const id = Array.from(window.crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('');
      me._follower = {
        id,
        atlas,
        target: createFollowSender({
          url: me.hostname + '/mri/render3d/follow/' + id,
          volume: () => new Uint8Array(me.encodeNifti()),
          onJoin: (target) => {
            if(me.User.dirname + me.User.atlasFilename !== atlas) { return; }
            target.setRender3DVolume();
            target.setRender3DLabels(me.getLabelColors(), me.getLabelNames());
            target.setRender3DSection(me.getSectionPlane());
          }
        })
      };
    }
    me.render3DLive = true;

    return me.getRender3DURL(me.shareHostname || me.hostname) + '&follow=' + me._follower.id;
  },

  _follower: null, // the channel of the last QR code asked for

  /**
   * @function getSectionPlane
   * @desc The plane of the section displayed, in voxel terms, for the 3D rendering
   *       to draw (it asks for it when it starts, see sendSectionToRender3D for the rest).
   * @returns {object|null} {view, axis, voxel}, see view/shared/sectionPlane.js
   */
  getSectionPlane: function () {
    const me = AtlasMakerWidget;

    return sectionPlane(me.User.s2v, me.User.view, me.User.slice);
  },

  /**
   * @function getLabelColors
   * @desc The colours of the labels of the annotation, for the 3D rendering to colour its meshes with.
   * @returns {object} The colour [r, g, b] of each label value
   */
  getLabelColors: function () {
    const me = AtlasMakerWidget;
    const colors = { ...me.unlabelledColors };
    if(me.ontology && Array.isArray(me.ontology.labels)) {
      me.ontology.labels.forEach((label) => { colors[label.value] = label.color; });
    }

    return colors;
  },

  /**
   * @function getLabelNames
   * @desc The names of the labels of the annotation, for the list of the parts of the 3D rendering.
   * @returns {object} The name of each label value
   */
  getLabelNames: function () {
    const me = AtlasMakerWidget;
    const names = {};
    if(me.ontology && Array.isArray(me.ontology.labels)) {
      me.ontology.labels.forEach((label) => { names[label.value] = label.name; });
    }

    return names;
  },

  /**
   * @function sendLabelsToRender3D
   * @desc Tell the 3D rendering, in its popup or in the viewer, the colours of the labels.
   * @returns {void}
   */
  sendLabelsToRender3D: function () {
    const me = AtlasMakerWidget;
    const target = me.getRender3DWindow();
    if(!target) { return; }
    try {
      if(typeof target.setRender3DLabels === 'function') { target.setRender3DLabels(me.getLabelColors(), me.getLabelNames()); }
    } catch(err) {
      console.log('render3D: labels not sent', err.message);
    }
  },

  /**
   * @function getRender3DWindow
   * @desc The window of the 3D rendering, in the viewer or in its popup.
   * @returns {Window|null} It, or null if there is none open (and then nothing is kept for it)
   */
  getRender3DWindow: function () {
    const me = AtlasMakerWidget;
    const frame = document.getElementById('render3d-frame');
    const popup = me.render3DPopup && !me.render3DPopup.closed ? me.render3DPopup : null;
    const local = frame ? frame.contentWindow : popup;
    me.render3DLive = Boolean(local || me._follower);
    const follower = me._follower;
    const remote = follower && follower.target.listening && follower.atlas === me.User.dirname + me.User.atlasFilename ? follower.target : null;
    const targets = [local, remote].filter(Boolean);
    if(targets.length < 2) { return targets[0] || null; }

    // both: each is told the same
    const both = {};
    ['setRender3DSection', 'setRender3DVoxels', 'setRender3DVolume', 'setRender3DLabels'].forEach((name) => {
      both[name] = (...args) => targets.forEach((target) => {
        if(typeof target[name] === 'function') { target[name](...args); }
      });
    });

    return both;
  },

  /**
   * @function sendSectionToRender3D
   * @desc Tell the 3D rendering, in its popup or in the viewer, which section is
   *       displayed now. Does nothing when there is none.
   * @returns {void}
   */
  sendSectionToRender3D: function () {
    const me = AtlasMakerWidget;
    // the slider changes the slice many times a second, the rendering follows once per frame
    if(!me.render3DLive || me._sectionPushScheduled) { return; }
    me._sectionPushScheduled = true;
    window.requestAnimationFrame(() => {
      me._sectionPushScheduled = false;
      me._pushSectionToRender3D();
    });
  },

  _sectionPushScheduled: false,

  /**
   * @function _pushSectionToRender3D
   * @returns {void}
   */
  _pushSectionToRender3D: function () {
    const me = AtlasMakerWidget;
    const target = me.getRender3DWindow();
    if(!target) { return; }
    try {
      if(typeof target.setRender3DSection === 'function') {
        target.setRender3DSection(me.getSectionPlane());
      }
    } catch(err) {
      // a window that left the origin has nothing to draw into
      console.log('render3D: section not sent', err.message);
    }
  },

  /**
   * @function exitRender3D
   * @desc Go back to the slice view. Safe to call when not in 3D.
   * @returns {void}
   */
  exitRender3D: function () {
    const me = AtlasMakerWidget;
    const frame = document.getElementById('render3d-frame');
    if(!frame) { return; }

    frame.remove();
    me.render3DLive = Boolean((me.render3DPopup && !me.render3DPopup.closed) || me._follower);
    me.container.removeAttribute('data-mode');
    me.resizeWindow();
    me.drawImages();
  },

  /**
   * @function toggleRender3D
   * @desc Show 3D, or go back to slices if it is already showing.
   * @returns {void}
   */
  toggleRender3D: function () {
    const me = AtlasMakerWidget;
    if(document.getElementById('render3d-frame')) {
      me.exitRender3D();
      me.setPlaneButton(me.User.view);

      return;
    }
    me.enterRender3D();
  },

  /**
     * @function link
     * @desc Offer a link to this page showing the current plane and slice
     *       (each set once in the query; the MRI page reads them back)
     * @returns {void}
     */
  link: function () {
    window.prompt('Copy to clipboard:', linkToView(location.href, AtlasMakerWidget.User));
  },

  /**
     * @function upload
     * @returns {void}
     */
  upload: function () {
    const me = AtlasMakerWidget;
    me._chooseVolume(function (data) {
      // copy uploaded data to atlas data
      let i;
      for(i = 0; i<me.atlas.data.length; i++) { me.atlas.data[i] = data[i]; }
      me.markAllVoxels();

      // send uploaded data to server (compressed)
      me.sendAtlasDataMessage(data);

      // redraw images
      me.drawImages();
    });
  },

  /**
     * @function uploadAdd
     * @desc Like upload, but only the voxels that are not zero in the uploaded
     *       volume change the annotation
     * @returns {void}
     */
  uploadAdd: function () {
    const me = AtlasMakerWidget;
    me._chooseVolume(function (data) {
      let i;
      for(i = 0; i<me.atlas.data.length; i++) {
        if(data[i] !== 0) { me.atlas.data[i] = data[i]; }
      }
      me.markAllVoxels();

      // the server replaces its annotation: send it the merged one
      me.sendAtlasDataMessage(me.atlas.data);

      me.drawImages();
    });
  },

  /**
     * @function _chooseVolume
     * @desc Ask for a NIfTI file of the same dimensions as the brain
     * @param {Function} onData Receives the voxel data of the chosen file
     * @returns {void}
     */
  _chooseVolume: function (onData) {
    const me = AtlasMakerWidget;
    const input = document.createElement('input');
    hide(input);
    document.body.appendChild(input);
    input.type = 'file';
    input.onchange = function () {
      const [name] = this.files;
      const reader = new FileReader();
      // eslint-disable-next-line max-statements
      reader.onload = function (e) {
        const {result} = e.target;
        let nii;
        if(name.name.split('.').pop() === 'gz') {
          const inflate = new pako.Inflate();
          inflate.push(new Uint8Array(result), true);
          nii = inflate.result.buffer;
        } else { nii = result; }
        const mri = me.loadNifti(nii);

        if( mri.dim[0] !== me.User.dim[0] ||
                    mri.dim[1] !== me.User.dim[1] ||
                    mri.dim[2] !== me.User.dim[2]) {
          console.log('ERROR: Volume dimensions do not match');

          return;
        }

        onData(mri.data);
      };
      reader.readAsArrayBuffer(name);
      input.remove();
    };
    input.click();
  },

  /**
     * @function download
     * @returns {void}
     */
  download: function () {
    const me = AtlasMakerWidget;
    const a = document.createElement('a');
    const niigz = me.encodeNifti();
    const niigzBlob = new Blob([niigz]);
    a.href = window.URL.createObjectURL(niigzBlob);
    a.download = me.atlasName + '.nii.gz';
    document.body.appendChild(a);
    a.click();
  },

  /**
     * @function color
     * @returns {void}
     */
  // eslint-disable-next-line max-statements
  color: function () {
    const me = AtlasMakerWidget;
    const labelset = document.getElementById('labelset');
    me.container.appendChild(labelset);
    // a flex box: nwl-components' .nwl-panel, whose header stays while the labels scroll
    labelset.style.display = 'flex';

    labelset.querySelector('span#labels-name').textContent = me.ontology.name;
    labelset.querySelector('#label-list').innerHTML = '';
    for(let i = 0; i<me.ontology.labels.length; i++) {
      const l = me.ontology.labels[i];
      const la = labelset
        .querySelector('#label-template')
        .cloneNode(true);
      la.removeAttribute('id');
      la.setAttribute('data-index', i);
      la.querySelector('.label-color').style.backgroundColor = 'rgb(' + l.color[0] + ', ' + l.color[1] + ', ' + l.color[2] + ')';
      la.querySelector('.label-name').textContent = l.name;
      la.onclick = function() {
        me.changePenColor(this.getAttribute('data-index'));
        labelset.style.display = 'none';
      };
      labelset
        .querySelector('#label-list')
        .appendChild(la);
      la.style.display = 'block';
    }
  },

  /**
     * @function togglePreciseCursor
     * @returns {void}
     */
  togglePreciseCursor: function () {
    const me = AtlasMakerWidget;
    me.flagUsePreciseCursor = !me.flagUsePreciseCursor;
    me.initCursor();
  },

  _showToolDown: function (x, y) {
    const me = AtlasMakerWidget;
    me.User.mouseIsDown = true;
    me.sendUserDataMessage(JSON.stringify({ 'mouseIsDown':true }));
    me.showxy(-1, 'm', x, y, me.User);
  },
  _showToolMove: function (x, y) {
    const me = AtlasMakerWidget;
    me.showxy(-1, 'm', x, y, me.User);
  },
  _showToolUp: function () {
    const me = AtlasMakerWidget;
    const msg = { 'c': 'u' };
    me.sendShowMessage(msg);
  },

  _paintToolDown: function (x, y) {
    const me = AtlasMakerWidget;
    if(me.editMode === 0) {
      // check for 'edit' access
      return;
    }
    if(me.User.doFill) {
      // fill
      me.paintxy(-1, 'f', x, y, me.User);
    } else {
      //paint
      me.User.mouseIsDown = true;
      me.sendUserDataMessage(JSON.stringify({ 'mouseIsDown':true }));
      me.paintxy(-1, 'mf', x, y, me.User);
    }
  },
  _paintToolMove: function (x, y) {
    const me = AtlasMakerWidget;
    me.paintxy(-1, 'lf', x, y, me.User);
  },
  _paintToolUp: function () {
    const me = AtlasMakerWidget;
    const msg = { c: 'mu' };
    me.sendPaintMessage(msg);

    // add annotated length to User.annotation length and post to DB
    me.logToDatabase('annotationLength', {
      source:me.User.source,
      atlas:me.User.atlasFilename,
      length:me.annotationLength
    })
      .then(function(response) {
        const length = parseInt(response.length, 10);
        me.info.length = length + ' mm';
        me.displayInformation();
      })
      .catch(function(err) {
        // the stroke is painted and sent anyway; only the length display isn't updated
        console.warn('Could not log the annotation length:', err.message);
      });

    me.annotationLength = 0;

    // compute total segmented volume
    const vol = me.computeSegmentedVolume();
    me.info.volume = parseInt(vol, 10) + ' mm3';
  },

  _eraseToolDown: function (x, y) {
    const me = AtlasMakerWidget;
    if(me.editMode === 0) {
      // check for 'edit' access
      return;
    }
    if(me.User.doFill) {
      // fill
      me.paintxy(-1, 'e', x, y, me.User);
    } else {
      // erase
      me.User.mouseIsDown = true;
      me.sendUserDataMessage(JSON.stringify({ 'mouseIsDown':true }));
      me.paintxy(-1, 'me', x, y, me.User);
    }
  },
  _eraseToolMove: function (x, y) {
    const me = AtlasMakerWidget;
    me.paintxy(-1, 'le', x, y, me.User);
  },

  _adjustToolDown: function (x, y) {
    const me = AtlasMakerWidget;
    me.User.mouseIsDown = true;
    me.info.x = x/me.brainW;
    me.info.y = 1-y/me.brainH;
  },
  _adjustToolMove: function (x, y) {
    const me = AtlasMakerWidget;
    me.info.x = x/me.brainW;
    me.info.y = 1-y/me.brainH;
    me.drawImages();
  },

  /**
   * @function eyedrop
   * @param {number} x X or horizontal coordinate
   * @param {number} y Y or vertical coordinate
   * @param {object} usr User structure for the current user
   * @returns {number} The value at the given location
   */
  _eyedropToolDown: function (x, y) {
    const me = AtlasMakerWidget;
    const value = me.eyedrop( x, y, me.User );
    if (value) {
      const index = me.ontology.valueToIndex[value];
      me.info.region = (typeof index === 'undefined') ? `${value} (not in labelset)` : me.ontology.labels[index].name;
      me.changePenValue( value );
    }
  },
  _eyedropToolUp: function () {
    const me = AtlasMakerWidget;
    me.displayInformation();

    const msg = { 'c':'mu' };
    me.sendPaintMessage(msg);
  },
  eyedrop : function ( x, y, usr) {
    const me = AtlasMakerWidget;
    const z = usr.slice;
    const i = me.slice2index( x, y, z, usr.view );

    return me.atlas.data[i];
  },

  // Landmark tool
  _landmarkToolDown: function (x, y) {
    const me = AtlasMakerWidget;
    me.User.mouseIsDown = true;
    for(let i=0; i<me.User.vectorial.length; i++) {
      const ann = me.User.vectorial[i];
      if(ann.type !== 'text') {
        continue;
      }
      const [sx, sy, sz] = me._voxelCoord2ScreenCoord(ann.position);
      if (me.User.slice === sz && (x-sx)**2 + (y-sy)**2 < 2**2) {
        me.User.x0 = x;
        me.User.y0 = y;
        me.User.indexOfMovingLandmark = i;

        return;
      }
    }
  },
  _landmarkToolMove: function (x, y) {
    const me = AtlasMakerWidget;
    const index = me.User.indexOfMovingLandmark;
    if(typeof index === 'undefined') {
      return;
    }
    const position = me.slice2xyzi(x, y, me.User.slice, me.User.view);
    me.User.vectorial[index].position = position;
    me.displayInformation();
  },
  _landmarkToolLong: function () {
    const me = AtlasMakerWidget;
    me.User.mouseIsDown = false;
    me.landmarkClick();
  },
  _landmarkToolUp: function (x, y) {
    const me = AtlasMakerWidget;
    const type = 'text';
    const position = me.slice2xyzi(x, y, me.User.slice, me.User.view);
    if(typeof me.User.vectorial === 'undefined') {
      me.User.vectorial = [];
    }
    if(me.User.mouseIsDown && typeof me.User.indexOfMovingLandmark === 'undefined') {
      const text = prompt('Landmark label');
      if(text === null) {
        return;
      }
      me.User.vectorial.push({type, position, text});
      me.sendVectorialAnnotationMessage(me.User.vectorial);
      me.displayInformation();
    }
    delete me.User.indexOfMovingLandmark;
  },
  landmarkClick: function () {
    const me = AtlasMakerWidget;
    if(typeof me.User.vectorial === 'undefined') {
      me.User.vectorial = [];
    }
    const vectorial = JSON.parse(JSON.stringify(me.User.vectorial));
    const dialog = document.querySelector('#landmarksDialog');

    const tbody = dialog.querySelector('tbody');

    // rows are built with textContent: labels are shared with other users, never markup
    const displayTable = () => {
      tbody.innerHTML = '';
      for(let i=0; i<vectorial.length; i++) {
        const ann = vectorial[i];
        if(ann.type !== 'text') { continue; }
        const worldCoords = me.mulMatVec(me.User.v2w, ann.position).map((v) => parseInt(v*10, 10)/10.0);
        const tr = document.createElement('tr');
        tr.dataset.row = i;
        const label = document.createElement('td');
        label.contentEditable = 'true';
        label.className = 'noEmptyWithPlaceholder';
        label.setAttribute('placeholder', 'Enter landmark label');
        label.textContent = ann.text === null || typeof ann.text === 'undefined' ? '' : ann.text;
        const voxel = document.createElement('td');
        voxel.className = 'noEmpty';
        voxel.textContent = ann.position.slice(0, 3).join(', ');
        const world = document.createElement('td');
        world.className = 'noEmpty';
        world.textContent = worldCoords.join(', ');
        tr.append(label, voxel, world);
        tbody.appendChild(tr);
      }
      if(tbody.rows.length > 0) {
        tbody.rows[0].classList.add('selected');
        tbody.rows[0].setAttribute('aria-selected', 'true');
      }
      dialog.style.display = 'inline-block';
      // every column can be resized (nwl-components/resize), not remembered; a second call does nothing
      resizableColumns(dialog.querySelector('table'));
    };
    const exit = () => {
      for(const l of listeners) {
        dialog.querySelector(l.sel).removeEventListener(l.ev || 'click', l.func);
      }
      dialog.style.display = 'none';
    };
    const listeners = [
      {
        sel: '#landmarksDialogOk',
        func: () => {
          me.User.vectorial = vectorial;
          me.sendVectorialAnnotationMessage(me.User.vectorial);
          me.displayInformation();
          exit();
        }
      },
      { sel: '#landmarksDialogCancel', func: exit },
      // { sel: "#importLandmarks", func: () => { console.log("import"); }},
      {
        sel: '#exportLandmarks',
        func: () => {
          const csv = [
            'Label, i, j, k, x, y, z',
            ...vectorial.filter((ann) => ann.type === 'text').map((ann) => {
              const worldCoords = me.mulMatVec(me.User.v2w, ann.position).map((v) => parseInt(v*10, 10)/10.0);

              return `${ann.text}, ${ann.position.slice(0, 3)}, ${worldCoords}`;
            })
          ].join('\n');
          const csvData = 'data:text/ascii;charset=utf-8,'+encodeURIComponent(csv);
          const a = document.createElement('a');
          a.href = csvData;
          a.download = 'landmarks.csv';
          document.body.appendChild(a);
          a.click();
        }
      },
      // {sel: "#addLandmark",func: () => {vectorial.push({type, text: "", position: [0, 0, 0]}); displayTable();}},
      {
        sel: '#removeLandmark',
        func: () => {
          const tr = tbody.querySelector('tr.selected');
          if(!tr) { return; }
          vectorial.splice(parseInt(tr.dataset.row, 10), 1);
          displayTable();
        }
      },
      {
        sel: 'tbody',
        ev: 'click',
        func: (ev) => {
          const tr = ev.target.closest('tr');
          if(!tr) { return; }
          for(const row of tbody.rows) {
            row.classList.remove('selected');
            row.removeAttribute('aria-selected');
          }
          tr.classList.add('selected');
          tr.setAttribute('aria-selected', 'true');
        }
      },
      {
        // keep the edited labels: they are what Save sends
        sel: 'tbody',
        ev: 'input',
        func: (ev) => {
          const tr = ev.target.closest('tr');
          if(!tr) { return; }
          vectorial[parseInt(tr.dataset.row, 10)].text = tr.cells[0].textContent.trim();
        }
      }
    ];
    for(const l of listeners) {
      dialog.querySelector(l.sel).addEventListener(l.ev || 'click', l.func);
    }
    displayTable();
  },
  landmarkToolDisplayInformation: function (svgStr) {
    const me = AtlasMakerWidget;
    const {slice} = me.User;
    const W = parseFloat(canvasCss('width'));
    const w = parseFloat(canvasAttr('width'));
    const zx = W/w;
    const zy = zx*me.brainHdim/me.brainWdim;
    if(typeof me.User.vectorial !== 'undefined') {
      for(const a of me.User.vectorial.filter((o) => o.type === 'text')) {
        const {text, position} = a;
        const [x, y, z] = me._voxelCoord2ScreenCoord(position);
        const onSlice = (z === slice);
        if(onSlice) {
          svgStr +=
`
<g transform='translate(${zx*x},${zy*y}) scale(0.85)'>
<path class='landmark' fill='#ffffff' stroke='#00000080' d="m 0,0 c 0,0 6,-6 9,-11 3,-5 0,-15 -9,-15 -9,0 -12,10 -9,15 3,5 9,11 9,11 z"></path>
<text fill='white' x=10 y='-10'>${escapeXML(text === null || typeof text === 'undefined' ? '' : text)}</text>
</g>
`;
          //   <circle class='landmark' fill='#00ff00' cx=${zx*x} cy=${zy*y} r=3 />
        }
      }
    }

    return svgStr;
  },

  // Measure tool
  _measureToolDownHandler: function (x, y) {
    const me = AtlasMakerWidget;
    if(me.User.measureLength === null) {
      me.User.measureLength = [{ x:x, y:y }];
    } else {
      me.User.measureLength.push({ x:x, y:y });
    }
    me.displayInformation();
  },
  measureToolDisplayInformation: function (svgStr) {
    const me = AtlasMakerWidget;
    if(me.User.measureLength) {
      const W = parseFloat(canvasCss('width'));
      const w = parseFloat(canvasAttr('width'));
      const zx = W/w;
      const zy = zx*me.brainHdim/me.brainWdim;
      const p = me.User.measureLength;
      let str1 = 'M' + zx*p[0].x + ', ' + zy*p[0].y;
      let i;
      for(i = 1; i<p.length; i++) {
        str1 += 'L' + zx*p[i].x + ', ' + zy*p[i].y;
      }
      svgStr += [
        '<circle fill=\'#00ff00\' cx=' + zx*p[0].x + ' cy=' + zy*p[0].y + ' r=3 />',
        '<path stroke=\'#00ff00\' fill=\'none\' d=\'' + str1 + '\'/>',
        (i>0)?'<circle fill=\'#00ff00\' cx=' + zx*p[i-1].x + ' cy=' + zy*p[i-1].y + ' r=3 />':''
      ].join('\n');
    }

    return svgStr;
  }
};
