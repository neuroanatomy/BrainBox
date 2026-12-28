/* eslint-disable max-lines */
/*! AtlasMaker */

import 'structjs';
import 'nwl-components/tokens.css';
import 'nwl-components/widgets.css';
import 'nwl-components/resize/style.css';
import './css/atlasmaker.css';
import './css/loading-style.css';

import {AtlasMakerDraw} from './atlasmaker-draw.js';
import {AtlasMakerIO} from './atlasmaker-io.js';
import {AtlasMakerInteraction} from './atlasmaker-interaction.js';
import {AtlasMakerPaint} from './atlasmaker-paint.js';
import {AtlasMakerUI} from './atlasmaker-ui.js';
import {AtlasMakerWS} from './atlasmaker-ws.js';
import {AtlasMakerZoom} from './atlasmaker-zoom.js';

import Config from './../../../cfg.json';
import { chatInput } from 'nwl-components/chat';
import deepExtendModule from '../../shared/deepExtend.js';
import downloadIcon from 'nwl-components/dist/icons/download.svg';
import toolsEmbed from './html/toolsEmbed.html';
import { toolsFull } from './atlasmaker-tools-full.js';
import toolsLight from './html/toolsLight.html';

const { deepExtend } = deepExtendModule;

/**
 * The outcome of a request: `ok` for a 2xx answer
 * whose body could be read (a body sent as JSON must parse), `data` the body
 * (parsed if JSON, text otherwise), `responseJSON` the parsed body if it was JSON
 * (also for errors), and `status` 0 when the server could not be reached.
 * @param {string} url Request URL
 * @param {object} options fetch() options
 * @returns {Promise<object>} { ok, status, data, responseJSON }
 */
const request = async (url, options) => {
  let res;
  try {
    res = await fetch(url, options);
  } catch (err) {
    return { ok: false, status: 0 };
  }
  const text = await res.text();
  if ((res.headers.get('Content-Type') || '').includes('json')) {
    try {
      const parsed = JSON.parse(text);

      return { ok: res.ok, status: res.status, data: parsed, responseJSON: parsed };
    } catch (err) {
      // A JSON body that does not parse is a failure, whatever the status
      return { ok: false, status: res.status };
    }
  }

  return { ok: res.ok, status: res.status, data: text };
};

/**
 * AtlasMakerWidget base object
 * @namespace AtlasMakerWidget
 */
const me = {
  //========================================================================================
  // Globals
  //========================================================================================
  debug: 1, // integer, debug level. None = 0
  version: 1, // version of the configuration file (slice number, plane, etc). Default=1

  // connection
  hostname: Config.hostname, // string, host url
  wshostname: Config.wshostname, // string, websocket url
  secure: Config.secure, // wss used?
  shareHostname: Config.shareHostname, // string, optional: the address other devices reach this server at

  // icons built into the bundle (data URIs), so they also load when the viewer is embedded on another host
  downloadIcon, // string, download icon for the MRI and atlas links

  // canvas and drawing
  container: null, // [DOM element] where atlasmaker lives
  viewerBox: null, // [DOM element] area the canvas may occupy, excluding the toolbar. null = use container
  canvas: null, // [canvas] canvas for brain and atlas mri
  context: null, // [CanvasRenderingContext2D], canvas rendering context for brain and atlas mri
  brainOffcn: null, // [canvas] offscreen canvas for brain mri
  brainOfftx: null, // [CanvasRenderingContext2D] offscreen canvas rendering context for brain mri
  levels: { black: 0, gamma: 1, white: 255 }, // levels of the MRI, set with the Adjust tool
  leveled: null, // {img, key}, the slice and levels drawn in brainOffcn
  brainW: null, // integer, width of the brain image (one of the dimensions of the voxel matrix)
  brainH: null, // integer, height of the brain image
  brainD: null, // integer, depth of the brain image: number of slices
  brainWdim: null, // real, width of a brain image pixel
  brainHdim: null, // real, height of a brain image pixel
  atlas: null, // object: {data, dim, name}
  atlasOffcn: null, // [canvas] offscreen canvas for atlas rendering
  atlasOfftx: null, // [CanvasRenderingContext2D], associated canvas rendering context
  atlasPix: null, // [ImageData]: pixels of the current atlas image
  brainImg: { // the image currently rendered
    img: null, // [img]
    view: null, //string, "sag", "cor", "axi"
    slice: null // integer
  },
  // brain: 0, // UNUSED: REMOVE
  alphaLevel: 0.5, // real, blending of brain and atlas image
  flagUsePreciseCursor: false, // use precise cursor?
  Crsr: { // precise cursor object
    x:null, // cursor x coord
    y:null, // cursor y coord
    fx:null, // finger x coord
    fy:null, // finger y coord
    x0:null, // previous finger x coord
    y0:null, // previous finger y coord
    cachedX:null, // finger x coord at touch start
    cachedY:null, // finger y coord at touch start
    state:'move', // cursor state: mosve, draw, configure
    prevState:null, // state before configure
    touchStarted:false // touch started flag
  },
  viewerState: 'loading', // 'loading' | 'ready' | 'error', see setViewerState()
  editMode: 0, // editMode=0 to prevent editing, editMode=1 to accept it. Set by configureAtlasMaker from the atlas' access, and to 0 when the server refuses a write
  writeRefused: null, // the last write the server refused: { write, atlas, reason } (see receiveWriteRefusedMessage)
  accessLevels: ['none', 'view', 'edit', 'add', 'remove'], // access levels, from lowest to highest
  fullscreen: false, // fullscreen mode?
  _fullscreenRequestTimer: null, // pending fullscreen request from configureAtlasMaker
  useFullTools: true, // use full tools or light version?
  embedMode: false, // true for the read-only, chromeless embed viewer (overrides useFullTools)
  embedTicket: null, // string, server-minted ticket proving this connection came from a legitimate embed page

  name: null, // string, name given to the current brain mri, ex.: "Lion"
  url: null, // string, path of the mri data and atlas in the server. Starts with /data/
  atlasFilename: null, // string, name of the current atlas file in the server, ex.: "atlas.nii.gz"
  atlasName: null, // string, name given to the current atlas, ex.: "Cerebrum"
  max: 0,
  ontology: null, // {name:"", source:"http...", labels:[{name, value, color: [r, g, b], url}], valueToIndex: []} current ontology used for segmentation

  // FIX: TRY TO KEEP ALL 3D STUFF INSIDE Users
  brainDim: new Array(3), // brainDim IS ONLY USED IN ATLASMAKER-WS.JS LINE 204
  brainPixdim: new Array(3), // brainPixdim IS USED DURING PAINTING
  // brainDatatype: null, // UNUSED: REMOVE!
  //}

  _requestMRIId: 0, // counter to cancel stale _requestMRIInfo polls
  annotationLength: 0, // real, how much the user has drawn in the current atlas
  measureLength: null, // real, the result produced by the length measurement tool
  User: {
    view: null, // string, sag, axi, cor
    tool: 'show', // string, show, paint, erase, ...
    slice: null, // integer
    penSize: 1, // integer
    penValue: 1, // integer, from the ontology
    doFill: false, // boolean
    mouseIsDown: false, // boolean
    x0: -1, // real
    y0: -1, // real
    mri: null // string, name of the mri file, ex.: "brain.nii.gz"
    // atlasFilename: string, name of the current atlas voxel volume file, ex.: "atlas.nii.gz"
    // dim: array, 3 integers, dimensions of the voxels matrix
    // dirname: name of the directory containing brain and atlases in the server
    // isMRILoaded: boolean
    // measureLength: length measured with the measure tool
    // pixdim: array, 3 reals, with world-dimensions of the voxels
    // source: string, original url where the mri is located, ex.: "https://zenodo.org/brain.nii.gz"
    // specimenName: string, name given to the brain mri volume, ex.: "Lion"
    // username: string, name of the current user, ex.: "Anonymonus", "foo"
    // vectorial: layer containing vectorial informatioin
    // s2v: object, screen to volume transformation
    // v2w: matrix, 9 reals, volume to world transformation
    // wori: array, 3 reals, world origin
  },

  // real-time connection
  Collab: [], // array, other users connected at the same time
  socket: null, // [WebSocket]
  receiveFunctions: [], // array, functions receiving messages from the websocket
  sendFunctions: [], // array, functions to send messages through the websocket
  socketReady: null, // promise, resolved once the WebSocket is open (set by initAtlasMaker)
  flagConnected: 0, // boolean, is the user is currently connected to the server?
  // the waits before reconnecting after the WebSocket closed (ms, see _reconnectionWait)
  reconnectionTimeout: 1000, // the next one: 1 s, doubled at each try
  reconnectionMinTimeout: 1000,
  reconnectionMaxTimeout: 30000, // never more than 30 s
  stableConnectionTime: 10000, // back to 1 s after a connection that stayed open 10 s
  connectedAt: null, // when the WebSocket opened (ms), null while closed
  flagLoadingImg: {loading:false}, // is an image is loading?
  drawScheduled: false, // is a redraw waiting for the next animation frame? (drawImages)
  drawPending: null, // the atlas view and slice that redraw will show
  isMRILoaded: false, // is the currently requested MRI already loaded in the server?

  clickDownTools: [], // array, functions handling clicks made by different tools: show, paint, erase, ...
  moveTools: [], // array, functions handling click or touch moves
  clickUpTools: [], // array, functions handling clicks made by different tools: show, paint, erase, ...
  longPressTools: [], // array, functions handling long clicks
  displayInformationFunctions: [], // array, functions handling data display: landmarks, length measurement
  info:{}, // information displayed over each brain slice
  msg: null, // ?
  msg0: '', // ?
  prevData: 0, // ?

  /**
   * Closes the websocket before leaving
   * @function quit
   * @return {void}
   */
  quit: function () {
    me.log('', 'Goodbye!');
    me.socket.close();
    me.socket = null;
  },

  /**
   * Loads script from path if test is not fulfilled
   * @function loadScript
   * @param {string} path Path to script, either a local path or a url
   * @param {function} testScriptPresent Function to test if the script is already present.
   *        If undefined, the script will be loaded.
   * @returns {object} A promise
   */
  loadScript: function (path, testScriptPresent) {
    const pr = new Promise((resolve, reject) => {
      if(testScriptPresent && testScriptPresent()) {
        console.log('[loadScript] Script', path, 'already present, not loading it again');

        return resolve();
      }
      const s = document.createElement('script');
      s.src = path;
      s.onload=function () {
        console.log('Loaded', path);
        resolve();
      };
      s.onerror = function (e) {
        reject(e);
      };
      document.body.appendChild(s);
    });

    return pr;
  },
  _removeVariablesFromURL: function (url) {
    return url.split('&')[0];
  },
  _registerToolDown: function(tool) {
    const {name, func} = tool;
    me.clickDownTools[name] = func;
  },
  _registerToolMove: function(tool) {
    const {name, func} = tool;
    me.moveTools[name] = func;
  },
  _registerToolUp: function(tool) {
    const {name, func} = tool;
    me.clickUpTools[name] = func;
  },
  _registerToolLongPress: function(tool) {
    const {name, func} = tool;
    me.longPressTools[name] = func;
  },
  _registerToolDisplayInformation: function (func) {
    me.displayInformationFunctions.push(func);
  },
  _registerAllToolsDown: function () {
    const arr = [
      {name: 'show', func: me._showToolDown},
      {name: 'paint', func: me._paintToolDown},
      {name: 'erase', func: me._eraseToolDown},
      {name: 'measure', func: me._measureToolDownHandler},
      {name: 'landmark', func: me._landmarkToolDown},
      {name: 'adjust', func: me._adjustToolDown},
      {name: 'eyedrop', func: me._eyedropToolDown}
    ];
    for(const tool of arr) {
      me._registerToolDown(tool);
    }
  },
  _registerAllToolsMove: function () {
    const arr = [
      {name: 'landmark', func: me._landmarkToolMove},
      {name: 'paint', func: me._paintToolMove},
      {name: 'erase', func: me._eraseToolMove},
      {name: 'show', func: me._showToolMove}
    ];
    for(const tool of arr) {
      me._registerToolMove(tool);
    }
  },
  _registerAllToolsUp: function () {
    const arr = [
      {name: 'show', func: me._showToolUp},
      {name: 'eyedrop', func: me._eyedropToolUp},
      {name: 'landmark', func: me._landmarkToolUp},
      {name: 'paint', func: me._paintToolUp}, // same up function for paint and erase
      {name: 'erase', func: me._paintToolUp} // same up function for paint and erase
    ];
    for(const tool of arr) {
      me._registerToolUp(tool);
    }
  },
  _registerAllToolsLongPress: function () {
    const arr = [{name: 'landmark', func: me._landmarkToolLong}];
    for(const tool of arr) {
      me._registerToolLongPress(tool);
    }
  },
  _registerAllToolsDisplayInformation: function () {
    me._registerToolDisplayInformation(me.landmarkToolDisplayInformation);
    me._registerToolDisplayInformation(me.measureToolDisplayInformation);
  },
  _addAtlasMakerComponents: function () {
    Object.assign(me, AtlasMakerDraw);
    Object.assign(me, AtlasMakerInteraction);
    Object.assign(me, AtlasMakerIO);
    Object.assign(me, AtlasMakerPaint);
    Object.assign(me, AtlasMakerUI);
    Object.assign(me, AtlasMakerWS);
    Object.assign(me, AtlasMakerZoom);
  },

  /**
   * Single owner of the viewer's load lifecycle: 'loading' -> 'ready' | 'error'.
   * Writes data-state on the container (CSS keys the toolbar's inert look off
   * it) and drives #loadingIndicator, which until now was styled display:none
   * and never shown by anything - so every viewer sat on a black rectangle for
   * the whole load with no feedback at all.
   * @function setViewerState
   * @param {object} opts Options
   * @param {string} opts.state One of 'loading', 'ready', 'error'
   * @param {string} [opts.message] Text to show next to the spinner
   * @param {number} [opts.progress] Download progress, 0-100
   * @returns {void}
   */
  setViewerState: function ({ state, message, progress }) {
    me.viewerState = state;

    if(me.container) {
      me.container.setAttribute('data-state', state);
    }

    const indicator = document.getElementById('loadingIndicator');
    if(!indicator) { return; }

    indicator.style.display = (state === 'loading' || state === 'error') ? 'flex' : 'none';
    indicator.classList.toggle('error', state === 'error');

    const label = indicator.querySelector('p');
    if(label) {
      let text = message || (state === 'error' ? 'This brain could not be loaded.' : 'Loading brain…');
      if(state === 'loading' && typeof progress === 'number' && isFinite(progress)) {
        text += ' ' + Math.round(progress) + '%';
      }
      label.textContent = text;
    }
  },

  /**
   * Mark the plane the viewer is showing as pressed in the toolbar. Called both
   * at toolbar-init time (so a viewer opened with ?view=cor does not spend the
   * whole load claiming to be sagittal) and after the volume is configured.
   * @function setPlaneButton
   * @param {string} view One of 'sag', 'cor', 'axi'
   * @returns {void}
   */
  setPlaneButton: function (view) {
    if(!view) { return; }
    const plane = document.getElementById('plane');
    if(!plane) { return; }
    plane.querySelectorAll('.nwl-tool-button').forEach((el) => { me.setPressed(el, false); });
    const button = plane.querySelector('.nwl-tool-button[title="' + view + '"]');
    if(button) { me.setPressed(button, true); }
  },

  /**
   * @function isViewerReady
   * @desc True once the volume's geometry is known and slices can be drawn.
   *       Interactions that depend on that geometry must check this: clicking
   *       a plane before it is known used to throw on User.s2v being undefined.
   * @returns {boolean} Whether the viewer can be interacted with
   */
  isViewerReady: function () {
    return me.viewerState === 'ready' && Boolean(me.User && me.User.s2v);
  },

  _createOffscreenCanvases: function () {
    // Create offscreen canvases for mri and atlas
    me.brainOffcn = document.createElement('canvas');
    me.brainOfftx = me.brainOffcn.getContext('2d', { willReadFrequently: true });
    me.atlasOffcn = document.createElement('canvas');
    me.atlasOfftx = me.atlasOffcn.getContext('2d');
  },
  // eslint-disable-next-line max-statements
  _createOnscreenCanvases: function (elem) {
    // Set widget div (create one if none)
    if(typeof elem === 'undefined') {
      me.container = document.getElementById('atlasmaker');
      document.body.appendChild(me.container);
    } else {
      me.container = elem;
      if(me.debug) { console.log('Container: ', me.container); }
    }
    // Init drawing canvas. In embed mode the canvas lives inside a #viewer-area
    // wrapper: the toolbar is a sibling of that wrapper, so the wrapper (not the
    // whole container) is the space the canvas may occupy, and the toolbar can
    // never be pushed outside the iframe. See resizeWindow() and embed-layout.css.
    const canvasHTML = '<div id="resizable"><div id="zoom-layer"><canvas id="canvas" data-long-press-delay="500"></canvas></div></div>';
    me.container.innerHTML = me.embedMode ? '<div id="viewer-area">' + canvasHTML + '</div>' : canvasHTML;
    me.viewerBox = me.embedMode ? me.container.querySelector('#viewer-area') : null;
    me.canvas = me.container.querySelector('canvas');
    me.context = me.canvas.getContext('2d');
    const resizable = me.container.querySelector('#resizable');

    // Add a div to display the slice number
    const textLayer = document.createElement('div');
    textLayer.id = 'text-layer';
    resizable.appendChild(textLayer);

    // Add a div to display the vector layer
    const vectorLayer = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    vectorLayer.id = 'vector-layer';
    const zoomLayer = resizable.querySelector('#zoom-layer');
    zoomLayer.appendChild(vectorLayer);

    // Add the cursor (a small div)
    const cursor = document.createElement('div');
    cursor.id = 'cursor';
    zoomLayer.appendChild(cursor);
    me.initZoom();

    document.body.setAttribute('data-toolbarDisplay', 'right');

    // Add precise cursor
    const isTouchArr = [];//["iPad","iPod"];
    const [, curDevice] = navigator.userAgent.split(/[(;]/);
    if(isTouchArr.indexOf(curDevice)>=0) {
      me.flagUsePreciseCursor=true;
      me.initCursor();
    }

    // get pointer to progress div (there is none in the current pages: me.progress is then null)
    me.progress=document.querySelector('a.download_MRI');
  },

  //====================================================================================
  // Configuration
  //====================================================================================
  /**
     * Generates the GUI for AMW and connects all the different events. It
     * should be called only one, when AMW is started.
     * @function initAtlasMaker
     * @param {object} elem DOM element
     * @return {object} Returns a promise
     */
  // eslint-disable-next-line max-statements
  initAtlasMaker: function (elem) {
    me._addAtlasMakerComponents();

    // check if user is loged in
    // (if the request fails, nothing is assumed about the user)
    request('/loggedIn').then(function({ ok, data: res }) {
      if(!ok) { return; }
      if(res.loggedIn) {
        me.User.username=res.username;
      } else {
        me.User.username='Anonymous';
      }
    });

    me._createOffscreenCanvases();
    me._createOnscreenCanvases(elem);

    // event connect: Configure mouse events for desktop computers
    // (touch events are configured in the initCursor function)
    me.canvas.onmousedown = me.mousedown;
    me.canvas.onmousemove = me.mousemove;
    me.canvas.onmouseup = me.mouseup;


    // text input (scripting console - not available in the read-only embed viewer,
    // which has no #logScript element and shouldn't expose a JS console anyway).
    // Shipped in public/vendor/ (provenance and checksums: public/vendor/vendor.json,
    // `npm run verify-vendor`). Started as soon as both are loaded: the toolbar,
    // with #logScript, is in the page by then, and the window's load event may
    // already have fired (waiting for it left the console unstarted).
    if (!me.embedMode) {
      Promise.all([
        me.loadScript('/vendor/codeflask/codeflask.min.js'), // codeflask@1.4.1
        me.loadScript('/vendor/consolita/consolita.js') // consolita.js@0.2.1
      ]).then(() => {
        const logScript = document.getElementById('logScript');
        // consolita 0.2 takes the element, not a selector
        // eslint-disable-next-line no-undef
        if (logScript) { Consolita.init(logScript); }
      })
        .catch((err) => {
          console.warn('Scripting console unavailable:', err && err.type);
        });
    }

    // long-press event. These CDN scripts are optional enhancements: an embed
    // runs on someone else's page, where a CDN can be blocked by CSP, an ad
    // blocker, a corporate proxy or plain offline use. Failing to load one must
    // degrade quietly, not raise an unhandled rejection.
    me.loadScript('https://cdn.jsdelivr.net/gh/john-doherty/long-press-event@2.1.0/dist/long-press-event.min.js')
      .then(() => {
        me.container.addEventListener('long-press', me.longpress);
      })
      .catch((err) => {
        console.warn('Long-press support unavailable:', err && err.type);
      });

    // event connect: keep our idea of "fullscreen" in step with the browser's,
    // which the user can leave with Esc or the browser's own UI
    document.addEventListener('fullscreenchange', me.onNativeFullscreenChange);

    // event connect: Connect event to respond to window resizing
    window.addEventListener('resize', function() {
      me.resizeWindow();
      me.drawImages();
    });

    // Init the toolbar

    // configure and append tools
    let tools;
    if(typeof me.useFullTools === 'undefined') {
      me.useFullTools = true;
    }
    if(me.embedMode) {
      tools = toolsEmbed;
    } else if(me.useFullTools) {
      tools = toolsFull;
    } else {
      tools = toolsLight;
    }
    me.container.insertAdjacentHTML('beforeend', tools);

    // The toolbar exists from here on, so the viewer can finally say what it is
    // doing. Everything below is inert until the volume arrives.
    me.setViewerState({ state: 'loading' });
    me.setPlaneButton(me.User.view);

    // event connect: get keyboard events
    document.addEventListener('keydown', function(e) { me.keyDown(e); });

    // The canvas and the tools cancel the focus change of a click, and keys are only handled
    // while no field has the focus: using the viewer takes it out of the field (of the page,
    // such as the MRI's name, or the chat) that had it. Capture: before anything stops it.
    const leaveTextField = function(e) {
      const textField = 'input, textarea, [contenteditable]:not([contenteditable="false"])';
      const active = document.activeElement;
      if (active && active.matches(textField) && !e.target.closest(textField)) { active.blur(); }
    };
    me.container.addEventListener('pointerdown', leaveTextField, true);
    // the toolbar on its own too: the project page moves it out of the viewer's box
    document.getElementById('tools-side').addEventListener('pointerdown', leaveTextField, true);

    // event connect: configure annotation tools
    document.getElementById('tools-minimized').addEventListener('click', function() { me.changeToolbarDisplay('maximize'); });
    me.push(document.getElementById('display-minimize'), function() { me.changeToolbarDisplay('minimize'); });
    me.push(document.getElementById('display-left'), function() { me.changeToolbarDisplay('left'); });
    me.push(document.getElementById('display-right'), function() { me.changeToolbarDisplay('right'); });
    me.keepFocusOnClick(document.getElementById('tools-side'));
    me.initToolsDrag();
    me.initTextInputResize();
    me.slider(document.getElementById('slice'), function(x) { me.changeSlice(Math.round(x)); });
    me.chose(document.getElementById('plane'), me.changeView);
    me.chose(document.getElementById('paintTool'), me.changeTool);
    me.chose(document.getElementById('penSize'), me.changePenSize);
    me.toggle(document.getElementById('precise'), me.togglePreciseCursor);
    me.toggle(document.getElementById('fill'), me.toggleFill);
    me.toggle(document.getElementById('fullscreen'), me.toggleFullscreen);
    me.chose3state(document.getElementById('text'), me.toggleTextInput);
    me.restoreTextInput();
    me.push(document.getElementById('3drender'), me.render3D);
    me.push(document.getElementById('link'), me.link);
    me.push(document.getElementById('upload'), me.upload);
    me.push(document.getElementById('upload-add'), me.uploadAdd);
    me.push(document.getElementById('download'), me.download);
    me.push(document.getElementById('color'), me.color);
    me.push(document.getElementById('undo'), me.sendUndoMessage);
    me.push(document.getElementById('save'), me.sendSaveMessage);
    me.push(document.getElementById('prev'), me.prevSlice);
    me.push(document.getElementById('next'), me.nextSlice);

    // event connect: chat message input. Enter sends the trimmed text and
    // clears the input; empty text sends nothing (nwl-components/chat).
    // While disconnected, the text stays in the input (onChatInput)
    const msg = document.getElementById('msg');
    if(msg) { chatInput(msg, (text) => { me.onChatInput(text); }); }

    const toolsMinimized = document.getElementById('tools-minimized');
    if(toolsMinimized) { toolsMinimized.style.display = 'none'; }

    // load tools
    me.loadTools();

    // event connect: register click tools
    me._registerAllToolsDown();
    me._registerAllToolsMove();
    me._registerAllToolsUp();
    me._registerAllToolsLongPress();

    // register functions displaying information
    me._registerAllToolsDisplayInformation();

    // start websocket
    // try {
    //   await me.initSocketConnection();
    // } catch(err) {
    //   throw new Error(err);
    // }
    const pr = new Promise(function(resolve, reject) {
      me.initSocketConnection()
        .then( () => {
          resolve();
        })
        .catch( (err) => {
          console.error('ERROR:', err);
          reject(err);
        });
    });

    // kept so that code that must send at once can wait for the connection
    me.socketReady = pr;

    return pr;
  },

  /**
   * Requests information about an MRI from the server, potentially triggering
   * a download. The function uses polling to prevent hangouts on lengthy downloads
   * @function _requestMRIInfo
   * @param {string} source The MRI source, a URL
   * @return {object} A promise
   */
  /**
   * @function _manualUploadFallback
   * @desc Prompts the user to manually download and upload an MRI file when
   *       the server cannot download it directly (e.g. WAF/bot protection).
   * @param {string} url The source URL of the MRI file
   * @returns {Promise} Resolves with the MRI info object from the server
   */
  _manualUploadFallback: function (url) {
    return new Promise(function(resolve, reject) {
      const filename = url.split('/').pop();
      document.body.insertAdjacentHTML('beforeend',
        '<div id="manual-upload-panel" style="' +
        'position:fixed;top:0;left:0;width:100%;height:100%;' +
        'background:rgba(0,0,0,0.7);z-index:10000;display:flex;' +
        'align-items:center;justify-content:center">' +
        '<div style="background:#222;color:#eee;padding:30px;border-radius:8px;max-width:500px;text-align:center">' +
        '<h3>Manual download required</h3>' +
        '<p>The remote server blocked the automatic download.<br>' +
        'Please download the file manually and upload it here:</p>' +
        '<p><strong>1.</strong> <a href="' + url + '" target="_blank" rel="noopener" style="color:#6cf">Download ' + filename + '</a></p>' +
        '<p><strong>2.</strong> Upload it here:</p>' +
        '<input type="file" id="manual-mri-upload" accept=".nii,.gz,.mgz" style="margin:10px 0"/>' +
        '<p id="manual-upload-status"></p>' +
        '<button id="manual-upload-cancel" style="margin-top:10px;padding:5px 15px;background:#444;color:#eee;border:1px solid #666;border-radius:4px;cursor:pointer">Cancel</button>' +
        '</div></div>'
      );
      const panel = document.body.lastElementChild;
      const status = panel.querySelector('#manual-upload-status');
      const input = panel.querySelector('#manual-mri-upload');
      const cancel = panel.querySelector('#manual-upload-cancel');

      cancel.addEventListener('click', function() {
        panel.remove();
        reject(new Error('Upload cancelled by user'));
      });

      input.addEventListener('change', function(e) {
        const [file] = e.target.files;
        if (!file) { return; }

        status.textContent = 'Uploading to server...';
        input.disabled = true;
        cancel.disabled = true;

        const formData = new FormData();
        formData.append('url', url);
        formData.append('mriFile', file, filename);

        // no Content-Type: fetch sets the multipart one itself, with its boundary
        request(me.hostname + '/mri/upload-from-url', { method: 'POST', body: formData })
          .then(function(res) {
            if(res.ok) {
              panel.remove();
              resolve(res.data);

              return;
            }
            const msg = (res.responseJSON && res.responseJSON.error) || 'Upload failed';
            status.textContent = 'Error: ' + msg;
            input.disabled = false;
            cancel.disabled = false;
          });
      });
    });
  },

  /**
   * @function _handleMRIInfoError
   * @desc A failed request for MRI info: offer the manual upload if the server
   *       cannot download the file itself, otherwise reject with the server's error
   * @param {object} opts Options
   * @param {object} opts.res The failed request's outcome, from request()
   * @param {string} opts.url The MRI source URL
   * @param {function} opts.resolve Resolves _requestMRIInfo's promise
   * @param {function} opts.reject Rejects _requestMRIInfo's promise
   * @returns {void}
   */
  _handleMRIInfoError: function ({ res, url, resolve, reject }) {
    if (res.responseJSON && res.responseJSON.clientDownloadRequired) {
      console.log('Server cannot download directly, asking user to download manually');
      me._manualUploadFallback(url)
        .then(resolve)
        .catch(reject);

      return;
    }
    const errorMsg = (res.responseJSON && res.responseJSON.error)
      || 'Download failed (HTTP ' + res.status + ')';
    console.error('ERROR: requestMRIInfo', errorMsg);
    reject(new Error(errorMsg));
  },

  _requestMRIInfo: function (source) {
    const url = me._removeVariablesFromURL(source);
    me._requestMRIId += 1;
    const myRequestId = me._requestMRIId;
    me.setViewerState({ state: 'loading' });
    const pr = new Promise(function(resolve, reject) {
      let timer = null;
      // A newer request cancels this one, also while one of its polls is in flight
      const isSuperseded = function () {
        if(me._requestMRIId === myRequestId) {
          return false;
        }
        clearInterval(timer);
        console.log('requestMRIInfo cancelled: a newer request superseded this one');
        reject(new Error('source changed'));

        return true;
      };
      const poll = function () {
        if(isSuperseded()) {
          return;
        }
        console.log('polling for data...', url);
        // A form-encoded body
        request(me.hostname + '/mri/json', { method: 'POST', body: new URLSearchParams({url}) })
          .then(function(res) {
            if(isSuperseded()) {
              return;
            }
            if(!res.ok) {
              clearInterval(timer);
              me._handleMRIInfoError({ res, url, resolve, reject });

              return;
            }
            const info = res.data;
            if(info.success === true) {
              console.log('requestMRIInfo promise resolved');
              clearInterval(timer);
              resolve(info);
            } else if(info.success === 'downloading') {
              me.setViewerState({ state: 'loading', message: 'Downloading brain…', progress: info.cur/info.len*100 });
            } else {
              console.log('ERROR: requestMRIInfo', info);
              clearInterval(timer);
              reject(new Error('requestMRIInfo: ' + (info.error || JSON.stringify(info))));
            }
          })
          // Anything else that fails (e.g. the answer cannot be read) also ends
          // the polling, instead of leaving the request pending forever
          .catch(function (err) {
            console.error('ERROR: requestMRIInfo', err);
            clearInterval(timer);
            reject(new Error('requestMRIInfo: ' + err.message));
          });
      };
      // Ask at once, then every 2 s while the server is still downloading the brain
      timer = setInterval(poll, 2000);
      poll();
    });

    return pr;
  },

  /**
   * Queries the server to obtain and configure all information
   * relative to voxel data associated with an atlas: paths to brain and
   * atlas MRIs, matrix and voxel dimensions, transformation matrices.
   * @function _configureMRI
   * @param {object} info Object with mri information
   * @param {number} index Index of the atlas to use
   * @return {object} A promise
   */
  // eslint-disable-next-line max-statements
  _configureMRI: async function (info, index) {
    me.User.source = info.source;
    let info2;
    info2 = await me._requestMRIInfo(info.source);

    if(!info.dim) {
      // the mri object used to call this function does not have a 'dim'
      // property, indicating that it had not been downloaded at the time of the
      // call. Here we merge the fields from info2 that are initialised upon
      // download of the mri server-side. The mri field in the original 'info',
      // which contains the newly created text 'annotations', is conserved
      deepExtend(info, info2);
    }
    info2 = info;

    // Get data from AtlasMaker object
    me.name = info2.name||'Untitled'; // 1
    me.url = info2.url; // 2; NII
    // index < 0 means "no atlas": the MRI alone (embed with annotation=none)
    const atlasInfo = index >= 0 ? info2.mri.atlas[index] : null;
    me.atlasFilename = atlasInfo ? atlasInfo.filename : null; // 3; NII
    me.atlasName = atlasInfo ? atlasInfo.name : null;

    // get local file path from url
    me.User.dirname = me.url; // REPEATED (2); NII
    me.User.mri = info2.filename; // NII
    me.User.specimenName = me.name; // REPEATED (1)
    me.User.atlasFilename = me.atlasFilename; // REPEATED (3); NII
    me.User.isMRILoaded = false; // NII

    // @todo it's silly to have to put vol dim twice...
    // (first here, once again further down)
    me.User.dim = info2.dim; // 4; NII
    me.User.pixdim = info2.pixdim; // 5; NII

    // compute space transformations
    me.User.v2w = info2.voxel2world; // NII
    me.User.wori = info2.worldOrigin; // NII
    me.computeS2VTransformation();
    //me.testS2VTransformation();

    me.flagLoadingImg = {loading:false}; // NII

    me.brainImg.img = null; // NII

    // get volume dimensions
    me.brainDim = info2.dim; // REPEATED (4); NII
    if(info2.pixdim) {
      me.brainPixdim=info2.pixdim; // REPEATED (5); NII
    } else {
      me.brainPixdim=[1, 1, 1];
    }

    return info2;
  },

  /**
   * Uses information about an ontology to configure the labels and
   * colours that will be used for segmentation. It is called by configureAtlasMaker
   * when switching brain or atlas, but can also be called independently when
   * switching the ontology used for segmenting an atlas.
   * @param {object} json A json object with ontology information
   * @return {void}
   */
  configureOntology: function (json) {
    me.ontology=json;
    me.ontology.valueToIndex=[];
    me.ontology.labels.forEach(function(o, i) { me.ontology.valueToIndex[o.value]=i; });
    // to clear the region name being displayed on the info text-layer when having used eyedrop
    delete me.info.region;
    delete me.unlabelledColors;
    // the 3D rendering, if open, colours its labels with this ontology
    if(typeof me.sendLabelsToRender3D === 'function') { me.sendLabelsToRender3D(); }
  },

  /**
   * Set the brain and the atlas on which AMW is going to work.
   * It can be called several times, to change the brain or to change the atlas.
   * with an mri info object.
   * @param {object} info Object with mri information
   * @param {number} index Index of the atlas to use
   * @return {object} A promise
   */
  // eslint-disable-next-line max-statements
  configureAtlasMaker: async function (info, index) {
    // The caller asks for fullscreen by setting me.fullscreen=true before calling
    // us. Read that request now: once configuration starts, me.fullscreen follows
    // what the user does (the toolbar button, Esc leaving native fullscreen).
    const wantFullscreen = me.fullscreen === true && !me._isFullscreen();
    if(wantFullscreen) {
      me.fullscreen = false; // not fullscreen yet: a click before the request is served enters it
    }

    // configure MRI and ontology
    const info2 = await me._configureMRI(info, index);
    info = info2;

    if(index < 0) {
      return me._configureWithoutAtlas(info, wantFullscreen);
    }
    const res = await fetch(me.hostname + '/labels/' + info.mri.atlas[index].labels);
    const labels = await res.json();
    me.configureOntology(labels);
    me.User.penValue=me.ontology.labels[0].value;
    me.rememberMRI({ atlas: me.atlasFilename });

    // inform other connected users of the changes
    console.log('====> Inform server of my settings');
    me.sendUserDataMessage('allUserData');
    me.sendUserDataMessage('sendAtlas');

    // configure vectorial layer
    // [HERE]

    // Serve the fullscreen request once the server has my settings. Toggling
    // fullscreen in the meantime cancels it (see toggleFullscreen).
    clearTimeout(me._fullscreenRequestTimer);
    if(wantFullscreen) {
      me._fullscreenRequestTimer = setTimeout(() => {
        console.log('====> Request fullscreen');
        me.toggleFullscreen();
      }, 500);
    }

    // enforce stereotaxic plane setting
    me.setPlaneButton(me.User.view);


    // pick the first label for segmenting (it has to come after the
    // sendUserDataMessage calls, because it also sends ws messages)
    me.changePenColor( 0 );

    // allow painting only on an atlas the user may edit, whatever the path that
    // configured it (page load, change of file or of annotation layer). The embed
    // viewer is never editable.
    me.editMode = (!me.embedMode && me.canEdit(info.mri.atlas[index].access)) ? 1 : 0;

    return info;
  },

  /**
   * Finish configuring the viewer for the MRI alone: no labels are fetched, no
   * atlas is requested from the server and nothing is painted over the slices.
   * The slices themselves do not depend on the atlas, so the first one is
   * requested here (with an atlas it is the arrival of the atlas that does it).
   * @param {object} info Object with mri information
   * @param {boolean} wantFullscreen Whether the caller asked for fullscreen
   * @return {object} The mri information
   */
  _configureWithoutAtlas: async function (info, wantFullscreen) {
    // With an atlas, fetching the labels gives the socket time to open. Here
    // nothing waits, and a message sent before it opens is silently dropped
    // (sendUserDataMessage returns while not connected): the server would
    // never hear of this user and never send a slice.
    if(me.socketReady) { await me.socketReady; }

    me.atlas = null;
    me.ontology = {name: '', labels: [], valueToIndex: []};
    me.editMode = 0;
    me.sendUserDataMessage('allUserData');

    clearTimeout(me._fullscreenRequestTimer);
    if(wantFullscreen) {
      me._fullscreenRequestTimer = setTimeout(() => { me.toggleFullscreen(); }, 500);
    }

    me.setPlaneButton(me.User.view);
    me.configureBrainImage();
    me.resizeWindow();
    me.drawImages();

    return info;
  },

  /**
   * Whether an access level allows editing an atlas
   * @param {string} access One of me.accessLevels
   * @return {boolean} True for 'edit' or higher
   */
  canEdit: function (access) {
    return me.accessLevels.indexOf(access) >= me.accessLevels.indexOf('edit');
  }
};

export const AtlasMakerWidget = me;
