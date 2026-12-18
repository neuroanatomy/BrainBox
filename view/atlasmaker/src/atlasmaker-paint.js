/* eslint-disable max-lines */
/* global AtlasMakerWidget */
/*! AtlasMaker: Painting commands */

import showIcon from 'nwl-components/dist/icons/show.svg';

/**
 * @function placeCollaboratorPointer
 * @desc Show another user's cursor at slice coordinates (x, y), creating it inside #zoom-layer on first use
 * @param {integer} u The number of the user
 * @param {integer} x X coordinate in slice space
 * @param {integer} y Y coordinate in slice space
 * @param {Object} usr The user's object; the cursor element is kept in usr.pointer
 * @returns {void}
 */
const placeCollaboratorPointer = (u, x, y, usr) => {
  const me = AtlasMakerWidget;
  const resizable = document.getElementById('resizable');
  if(!usr.pointer) {
    const div = document.createElement('div');
    const icon = new Image();
    icon.src = showIcon;
    icon.style.cssText = 'height:100%';
    div.appendChild(icon);
    div.style.cssText = 'display:inline-block;height:20px;margin-left:-10px;margin-top:-10px;position:absolute;color:white';
    // the name another user sent: text, never HTML
    div.appendChild(document.createTextNode((usr.username === 'Anonymous')?u:usr.username));
    usr.pointer = div;
    // in the zoomed layer, with the image
    document.getElementById('zoom-layer').appendChild(div);
  }
  // The content-box size (#resizable has no padding or border)
  const style = getComputedStyle(resizable);
  usr.pointer.style.left = `${x*parseFloat(style.width)/me.brainW}px`;
  usr.pointer.style.top = `${y*parseFloat(style.height)/me.brainH}px`;
};

/**
 * @page AtlasMaker: Painting commands
 */
export const AtlasMakerPaint = {
  //====================================================================================
  // Paint functions
  //====================================================================================
  // eslint-disable-next-line max-statements
  showxy: function (u, c, x, y, usr) {
    const me=AtlasMakerWidget;
    // u: user number
    // c: command
    // x, y: coordinates
    const msg={c: c, x: x, y: y};
    if(u === -1 && JSON.stringify(msg)!==JSON.stringify(me.msg0)) {
      me.sendShowMessage(msg);
      me.msg0=msg;
    }
    if(u !== -1) {
      switch(c) {
      case 'u':
        if(usr.pointer) {
          usr.pointer.remove();
          delete usr.pointer;
        }
        break;
      case 'm':
        placeCollaboratorPointer(u, x, y, usr);
        break;
      }
    }
    usr.x0=x;
    usr.y0=y;
  },

  /**
     * @function paintxy
     * @desc Dispatches paint/erase commands to the annotation volume and to the server for broadcast
     * @param {integer} u The number of the user producing the paint event. u === -1 means that the paint event was produced by a different user, and it is not broadcasted (to prevent loops)
     * @param {character} c The paint command: le, lf, e, f.
     * @param {integer} x X coordinate in slice space
     * @param {integer} y Y coordinate in slice space
     * @param {Object} usr User object for the current user. Contains the painting value, view and slice
     * @returns {void}
     */
  // eslint-disable-next-line max-statements
  paintxy: function (u, c, x, y, usr) {
    const me=AtlasMakerWidget;
    // u: user number
    // c: command
    // x, y: coordinates
    const msg={c:c, x:x, y:y};

    if(u === -1 && JSON.stringify(msg) !== JSON.stringify(me.msg0)) {
      me.sendPaintMessage(msg);
      me.msg0 = msg;
    }

    const coord={x:x, y:y, z:usr.slice};
    if(usr.x0<0) {
      usr.x0=coord.x;
      usr.y0=coord.y;
    }

    if(u !== -1) {
      if(c === 'mu') {
        if(usr.pointer) {
          usr.pointer.remove();
          delete usr.pointer;
        }
      } else {
        placeCollaboratorPointer(u, x, y, usr);
      }
    }
    const val = usr.penValue;
    switch(c) {
    case 'le':
      me.line(coord.x, coord.y, 0, usr);
      break;
    case 'lf':
      me.line(coord.x, coord.y, val, usr);
      break;
    case 'e':
      me.fill(coord.x, coord.y, coord.z, 0, usr.view);
      break;
    case 'f':
      me.fill(coord.x, coord.y, coord.z, val, usr.view);
      break;
    }

    usr.x0=coord.x;
    usr.y0=coord.y;
  },

  /**
     * @function paintvol
     * @desc Paints a series of voxels as indicated in an array. This function is exclusively used for undoing
     * @param {Array} voxels Array where each object contains a voxel index and a voxel value. The voxel index goes from 0 to dim[0]*dim[1]*dim[2]-1
     * @returns {void}
     */
  paintvol: function (voxels) {
    const me=AtlasMakerWidget;
    let i;
    for(i=0; i<voxels.length; i++) {
      // ind: voxel index
      // val: voxel delta-value, such that -=val undoes
      const [ind, val] = voxels[i];
      me.atlas.data[ind]=val;
      me.markVoxel(ind);
    }
    me.drawImages();
  },

  /**
     * @function markVoxel
     * @desc Note that a voxel of the annotation changed, for the 3D rendering to follow
     *       (nothing is kept when there is none). Call it after each change of a voxel.
     * @param {number} index The voxel index
     * @returns {void}
     */
  markVoxel: function (index) {
    const me=AtlasMakerWidget;
    if(!me.render3DLive || me._allVoxelsChanged) { return; }
    me._changedVoxels.add(index);
    // a change this big is cheaper to send as a whole
    if(me._changedVoxels.size > 500000) { me.markAllVoxels(); } else { me._scheduleVoxelsToRender3D(); }
  },

  /**
     * @function markAllVoxels
     * @desc Note that the whole annotation may have changed
     * @returns {void}
     */
  markAllVoxels: function () {
    const me=AtlasMakerWidget;
    if(!me.render3DLive) { return; }
    me._allVoxelsChanged = true;
    me._changedVoxels.clear();
    me._scheduleVoxelsToRender3D();
  },

  render3DLive: false, // whether a 3D rendering is open, which is told of the changes
  _changedVoxels: new Set(),
  _allVoxelsChanged: false,
  _voxelsTimer: null,

  /**
     * @function _scheduleVoxelsToRender3D
     * @desc A stroke changes many voxels: they are sent together, a few times a second
     * @returns {void}
     */
  _scheduleVoxelsToRender3D: function () {
    const me=AtlasMakerWidget;
    if(me._voxelsTimer !== null) { return; }
    me._voxelsTimer = setTimeout(() => {
      me._voxelsTimer = null;
      me.sendVoxelsToRender3D();
    }, 50);
  },

  /**
     * @function sendVoxelsToRender3D
     * @desc Tell the 3D rendering, in its popup or in the viewer, which voxels changed
     * @returns {void}
     */
  sendVoxelsToRender3D: function () {
    const me=AtlasMakerWidget;
    const target = me.getRender3DWindow();
    const all = me._allVoxelsChanged;
    const changed = [...me._changedVoxels];
    me._allVoxelsChanged = false;
    me._changedVoxels.clear();
    if(!target || !me.atlas || (!all && changed.length === 0)) { return; }
    try {
      if(all && typeof target.setRender3DVolume === 'function') {
        target.setRender3DVolume(me.atlas.data);
      } else if(!all && typeof target.setRender3DVoxels === 'function') {
        target.setRender3DVoxels(changed, changed.map((i) => me.atlas.data[i]));
      }
    } catch(err) {
      console.log('render3D: voxels not sent', err.message);
    }
  },

  /**
     * @function fill
     * @desc Fills a 2D slice in an annotation volume starting at coordinates x, y, z replacing all the connected pixels of same value as the original value at x, y, z
     * @param {number} x X coordinate in voxel space
     * @param {number} y Y coordinate in voxel space
     * @param {number} z Z coordinate in voxel space
     * @param {number} val Value to fill with
     * @param {string} myView The stereotaxic plane along which to fill: either 'cor', 'axi' or 'sag'
     * @returns {void}
     */
  // eslint-disable-next-line max-statements
  fill: function (x, y, z, val, myView) {
    const me = AtlasMakerWidget;
    const {atlas} = me;

    const Q=[];
    let left, n, right;
    let max = 0;
    const bval = atlas.data[me.slice2index(x, y, z, myView)]; // background-value: value of the voxel where the click occurred

    if(bval === val) { return; }

    Q.push({x:x, y:y});
    while(Q.length>0) {
      if(Q.length>max) { max=Q.length; }
      n=Q.shift();
      if(atlas.data[me.slice2index(n.x, n.y, z, myView)] !== bval) { continue; }
      left=n.x;
      right=n.x;
      ({y}=n);
      while (left-1>=0 && atlas.data[me.slice2index(left-1, y, z, myView)] === bval) {
        left-=1;
      }
      while (right + 1<me.brainW && atlas.data[me.slice2index(right + 1, y, z, myView)] === bval) {
        right+=1;
      }
      for(x=left; x<=right; x++) {
        atlas.data[me.slice2index(x, y, z, myView)]=val;
        me.markVoxel(me.slice2index(x, y, z, myView));
        if(y-1>=0 && atlas.data[me.slice2index(x, y-1, z, myView)] === bval) { Q.push({x:x, y:y-1}); }
        if(y + 1<me.brainH && atlas.data[me.slice2index(x, y + 1, z, myView)] === bval) { Q.push({x:x, y:y + 1}); }
      }
    }
    me.drawImages();
    console.log('max array size for fill:', max);
  },

  /**
     * @function line
     * @param {number} x X coordinate
     * @param {number} y Y coordinate
     * @param {number} val Value to use when painting
     * @param {object} usr User object
     * @returns {void}
     */
  // eslint-disable-next-line max-statements
  line: function (x, y, val, usr) {
    const me=AtlasMakerWidget;
    // Bresenham's line algorithm adapted from
    // http://stackoverflow.com/questions/4672279/bresenham-algorithm-in-javascript

    const {atlas} = me;
    let xyzi1=new Array(4);
    let xyzi2=new Array(4);
    let i, j, k;
    let x1=usr.x0;
    let y1=usr.y0;
    const x2=x;
    const y2=y;
    const z=usr.slice;

    // Define differences and error check
    const dx = Math.abs(x2 - x1);
    const dy = Math.abs(y2 - y1);
    const sx = (x1 < x2) ? 1 : -1;
    const sy = (y1 < y2) ? 1 : -1;
    let err = dx - dy;

    xyzi1=me.slice2xyzi(x1, y1, z, usr.view);
    xyzi2=me.slice2xyzi(x2, y2, z, usr.view);
    me.annotationLength+=Math.sqrt( (me.brainPixdim[0]*(xyzi1[0]-xyzi2[0]))**2+
                                        (me.brainPixdim[1]*(xyzi1[1]-xyzi2[1]))**2+
                                        (me.brainPixdim[2]*(xyzi1[2]-xyzi2[2]))**2);

    for(j=0; j<Math.min(usr.penSize, me.brainW-x1); j++) {
      for(k=0; k<Math.min(usr.penSize, me.brainH-y1); k++) {
        i=me.slice2index(x1+j, y1+k, z, usr.view);
        atlas.data[i]=val;
        me.markVoxel(i);
      }
    }

    while (!((x1 === x2) && (y1 === y2))) {
      const e2 = err << 1;
      if (e2 > -dy) {
        err -= dy;
        x1 += sx;
      }
      if (e2 < dx) {
        err += dx;
        y1 += sy;
      }
      for(j=0; j<Math.min(usr.penSize, me.brainW-x1); j++) {
        for(k=0; k<Math.min(usr.penSize, me.brainH-y1); k++) {
          i=me.slice2index(x1+j, y1+k, z, usr.view);
          atlas.data[i]=val;
          me.markVoxel(i);
        }
      }
    }
    me.drawImages();
  },

  /**
     * @function slice2index
     * @desc Convert slice coordinates into voxel index
     * @param {number} mx X coordinate
     * @param {number} my Y coordinate
     * @param {number} mz Z coordinate
     * @param {string} myView String representing the view: 'sag', 'cor' or 'axi'
     * @returns {number} MRI volume voxel index
     */
  slice2index: function (mx, my, mz, myView) {
    const me=AtlasMakerWidget;
    let x, y, z;
    switch(myView) {
    case 'sag': x=mz; y=mx; z=me.brainH-1-my; break; // sagital
    case 'cor': x=mx; y=mz; z=me.brainH-1-my; break; // coronal
    case 'axi': x=mx; y=me.brainH-1-my; z=mz; break; // axial
    }
    const s=[x, y, z];
    // eslint-disable-next-line new-cap
    const i=me.S2I(s, me.User);

    return i;
  },

  /**
     * @function slice2xyzi
     * @desc Convert slice coordinates into voxel coordinates
     * @param {number} mx X coordinate
     * @param {number} my Y coordinate
     * @param {number} mz Z coordinate
     * @param {string} myView String representing the view: 'sag', 'cor' or 'axi'
     * @returns {array} An array [x,y,z,i] where the first 3 values are the voxel coordinates and the 4th value is the voxel index (value from 0 to dim[0]*dim[1]*dim[2]-1)
     */
  slice2xyzi: function (mx, my, mz, myView) {
    const me=AtlasMakerWidget;
    let x, y, z;
    switch(myView) {
    case 'sag': x=mz; y=mx; z=me.brainH-1-my; break; // sagital
    case 'cor': x=mx; y=mz; z=me.brainH-1-my; break; // coronal
    case 'axi': x=mx; y=me.brainH-1-my; z=mz; break; // axial
    }
    const s=[x, y, z];
    // eslint-disable-next-line new-cap
    const i=me.S2I(s, me.User);

    return [x, y, z, i];
  }
};
