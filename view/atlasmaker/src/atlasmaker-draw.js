/*global AtlasMakerWidget*/
/*! AtlasMaker: Image Drawing */

/**
 * @page AtlasMaker: Image Drawing
 * @returns object
 */

import levelsModule from '../../shared/levels.js';
import { setData } from '../../shared/domData.js';

const { isDefault, lookupTable, applyLookupTable } = levelsModule;

export const AtlasMakerDraw = {

  /**
     * @function resizeWindow
     * @returns {void}
     */
  resizeWindow: function () {
    const me = AtlasMakerWidget;

    // The canvas is fitted to the *viewer box*, which excludes the toolbar.
    // me.viewerBox is only set by viewers that lay the toolbar out as a
    // sibling of the canvas within a fixed-height container (the embed - see
    // css/embed-layout.css). Everywhere else it is null and the container is
    // measured directly, exactly as before.
    const box = me.viewerBox || me.container;
    const wH = box.clientHeight;
    const wW = box.clientWidth;
    const wAspect = wW/wH;
    const bAspect = me.brainW*me.brainWdim/(me.brainH*me.brainHdim);

    if(wAspect>bAspect) {
      const resizable = document.getElementById('resizable');
      resizable.style.width = (100*bAspect/wAspect) + '%';
      resizable.style.height = '100%';
    } else {
      const resizable = document.getElementById('resizable');
      resizable.style.width = '100%';
      resizable.style.height = (100*wAspect/bAspect) + '%';
    }

    // Single notification point for anything that needs to react to the
    // viewer changing size or shape (the embed reports its content height to
    // the host page from here). Dispatched on the container so listeners do
    // not have to monkey-patch this function.
    me.container.dispatchEvent(new CustomEvent('atlasmaker:resize', { bubbles: false }));
  },

  /**
     * @function configureBrainImage
     * @returns {void}
     */
  // eslint-disable-next-line max-statements
  configureBrainImage: function () {
    const me = AtlasMakerWidget;
    if(me.User.view === null) { me.User.view = 'sag'; }

    // The screen-to-volume transform only exists once the MRI info has been
    // fetched. Reaching here before that (a plane clicked while still loading)
    // used to throw on s2v.sdim and abort whatever called us.
    if(!me.User.s2v) { return; }

    const {s2v} = me.User;
    // another plane or brain: the zoomed region no longer means anything
    const shape = [me.User.view, me.User.source].join(' ');
    if(me.zoomShape !== shape) {
      me.zoomShape = shape;
      me.resetZoom();
    }
    switch(me.User.view) {
    case 'sag': [me.brainW, me.brainH, me.brainD, me.brainWdim, me.brainHdim] = [s2v.sdim[1], s2v.sdim[2], s2v.sdim[0], s2v.wpixdim[1], s2v.wpixdim[2]]; break; // sagital
    case 'cor': [me.brainW, me.brainH, me.brainD, me.brainWdim, me.brainHdim] = [s2v.sdim[0], s2v.sdim[2], s2v.sdim[1], s2v.wpixdim[0], s2v.wpixdim[2]]; break; // coronal
    case 'axi': [me.brainW, me.brainH, me.brainD, me.brainWdim, me.brainHdim] = [s2v.sdim[0], s2v.sdim[1], s2v.sdim[2], s2v.wpixdim[0], s2v.wpixdim[1]]; break; // axial
    }

    me.canvas.width = me.brainW;
    me.canvas.height = me.brainH*me.brainHdim/me.brainWdim;

    if(me.User.slice === null || me.User.slice >= me.brainD-1) { me.User.slice = parseInt(me.brainD/2, 10); }

    me.sendUserDataMessage(JSON.stringify({ 'view':me.User.view, 'slice':me.User.slice }));

    // configure toolbar slider
    const sliceSlider = document.getElementById('slice');
    setData(sliceSlider, { max: me.brainD-1, val: me.User.slice });
    sliceSlider.dispatchEvent(new CustomEvent('updateDisplay'));

    me.sendSectionToRender3D();
    me.drawImages();
    me.initCursor();
  },

  /**
     * @function configureAtlasImage
     * @returns {void}
     */
  configureAtlasImage: function () {
    const me = AtlasMakerWidget;
    // has to be run *after* configureBrainImage
    me.atlasOffcn.width = me.brainW;
    me.atlasOffcn.height = me.brainH;
    me.atlasPix = me.atlasOfftx.getImageData(0, 0, me.atlasOffcn.width, me.atlasOffcn.height);
  },

  /**
     * @function nearestNeighbour
     * @param {object} ctx Drawing context
     * @returns {void}
     */
  nearestNeighbour: function (ctx) {
    ctx.imageSmoothingEnabled = false;
    ctx.mozImageSmoothingEnabled = false;
  },

  /**
     * @function computeSegmentedVolume
     * @returns {number} Volume in voxel units
     */
  computeSegmentedVolume: function () {
    const me = AtlasMakerWidget;
    let i;
    let sum = 0;
    const {data, dim} = me.atlas;

    for(i = 0; i<dim[0]*dim[1]*dim[2]; i++) {
      if(data[i]>0) { sum+=1; }
    }

    return sum*me.User.pixdim[0]*me.User.pixdim[1]*me.User.pixdim[2];
  },

  /**
   * @function displayInformation
   * @desc Overlays text and vectorial information on top of the annotation volume slice. Text information is added from the AtlasMakerWidget.info object. Vectorial information is displayed using svg format
   * @returns {void}
   */
  displayInformation: function () {
    const me = AtlasMakerWidget;
    const text = me.container.querySelector('#text-layer');
    const vector = me.container.querySelector('#vector-layer');

    me.info.slice = me.User.slice;

    // as text: a region's name comes from the label set's file
    text.replaceChildren(...Object.keys(me.info).flatMap((k) => {
      const span = document.createElement('span');
      span.textContent = k + ': ' + me.info[k];

      return [span, document.createElement('br')];
    }));

    // call registered displayInformation functions. They scale voxel
    // coordinates by the canvas size and the voxel dimensions, which are only
    // known once configureBrainImage has run: before that (e.g., the vectorial
    // annotations arrive before the atlas data) they gave NaN coordinates, or
    // threw without the MRI geometry, so the layer stays empty
    let svgStr = '';
    if(me.brainW) {
      for(const func of me.displayInformationFunctions) {
        svgStr = func(svgStr);
      }
    }
    vector.innerHTML = svgStr;
  },

  /**
   * Draw the current brain image, atlas image and information overlay at the
   * next animation frame, and ask the server for the user's slice now if it is
   * not the one shown. Painting, other users' strokes, the slice slider and the
   * slices that arrive each ask for a redraw, often more than once per frame,
   * and each redraw goes over every pixel of the slice although only the last
   * one is seen: the calls made before a frame give one redraw
   * (from PR #342, bb8e33b, Nicolas Traut).
   * @function drawImages
   * @returns {void}
   */
  drawImages: function () {
    const me = AtlasMakerWidget;
    // the atlas slice a draw made now would show, before a slice request changes it
    me.drawPending = { view: me.flagLoadingImg.view, slice: me.flagLoadingImg.slice };
    if(!me.drawScheduled) {
      me.drawScheduled = true;
      window.requestAnimationFrame(() => {
        me.drawScheduled = false;
        me.drawImagesNow();
      });
    }

    if(!me.brainImg.img || me.brainImg.view !== me.User.view || me.brainImg.slice !== me.User.slice) {
      me.sendRequestSliceMessage();
    }
  },

  /**
   * Draw the current brain image, atlas image and information overlay right
   * away. Called by drawImages at the next frame
   * @function drawImagesNow
   * @returns {void}
   */
  drawImagesNow: function () {
    const me = AtlasMakerWidget;
    const { view, slice } = me.drawPending || me.flagLoadingImg;
    if(me.brainImg.img
           && view
           // eslint-disable-next-line no-undefined
           && slice !== undefined) {
      me.context.clearRect(0, 0, me.context.canvas.width, me.canvas.height);
      me.displayInformation();

      // me.nearestNeighbour(me.context);

      me.context.drawImage(me.leveledBrainImage(), 0, 0, me.brainW, me.brainH*me.brainHdim/me.brainWdim);
      me.drawAtlasImage(view, slice);
      // for the histogram of the Adjust tool
      me.container.dispatchEvent(new CustomEvent('atlasmaker:braindrawn'));
    }
  },

  /**
   * The current MRI slice with the levels of the Adjust tool applied. The
   * annotation is not changed. The pixels are only computed again for a new
   * slice or new levels, not at every redraw (painting)
   * @function leveledBrainImage
   * @returns {HTMLImageElement|HTMLCanvasElement} The image to draw
   */
  leveledBrainImage: function () {
    const me = AtlasMakerWidget;
    const { img } = me.brainImg;
    if(isDefault(me.levels)) { return img; }

    const key = [me.levels.black, me.levels.gamma, me.levels.white].join(' ');
    if(!me.leveled || me.leveled.img !== img || me.leveled.key !== key) {
      me.brainOffcn.width = img.width;
      me.brainOffcn.height = img.height;
      me.brainOfftx.drawImage(img, 0, 0);
      const pixels = me.brainOfftx.getImageData(0, 0, img.width, img.height);
      applyLookupTable(pixels.data, lookupTable(me.levels));
      me.brainOfftx.putImageData(pixels, 0, 0);
      me.leveled = { img, key };
    }

    return me.brainOffcn;
  },

  /**
     * @function drawAtlasImage
     * @param {string} view View string: 'sag', 'cor', or 'axi'
     * @param {number} slice The slice number
     * @returns {void}
     */
  // eslint-disable-next-line max-statements
  drawAtlasImage: function (view, slice) {
    const me = AtlasMakerWidget;
    if(!me.atlas) { return; }
    const {data} = me.atlas;
    let i, s, x, y;
    const [ys, yc, ya] = [slice, slice, slice];
    for(y = 0; y < me.brainH; y++) {
      for(x = 0; x < me.brainW; x++) {
        switch(view) {
        case 'sag': s = [ys, x, me.brainH-1-y]; break;
        case 'cor': s = [x, yc, me.brainH-1-y]; break;
        case 'axi': s = [x, me.brainH-1-y, ya]; break;
        }
        // eslint-disable-next-line new-cap
        i = me.S2I(s, me.User);
        const c = me.ontologyValueToColor(data[i]);
        const alpha = (data[i]>0)?255:0;
        i = (y*me.atlasOffcn.width + x)*4;
        if (i <= me.atlasPix.data.length - 4) {
          me.atlasPix.data.set([...c, alpha*me.alphaLevel], i);
        }
      }
    }
    me.atlasOfftx.putImageData(me.atlasPix, 0, 0);
    me.nearestNeighbour(me.context);
    me.context.drawImage(me.atlasOffcn, 0, 0, me.brainW, me.brainH*me.brainHdim/me.brainWdim);
  }
};
