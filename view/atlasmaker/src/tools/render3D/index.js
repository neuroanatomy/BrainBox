/* eslint-disable max-lines */
import 'nwl-components/tokens.css';
import './style.css';
import * as THREE from 'three';
import { CHUNK_SIZE } from './chunkmesher.js';
import { HTMLMesh } from 'three/examples/jsm/interactive/HTMLMesh.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { TrackballControls } from 'three/examples/jsm/controls/TrackballControls.js';
import contourModule from '../../../../shared/sectionContour.js';
import { createAR } from './ar.js';
import { createPartsPanel } from './partsPanel.js';
import { createQrPanel } from './qrPanel.js';
import html from './index.html';
import pako from 'pako';
import sectionModule from '../../../../shared/sectionPlane.js';

const { sectionBox } = sectionModule;
const { sectionContour } = contourModule;

let camera, renderer, scene, trackball;

// The scene is drawn when something changed, not at every frame: a mesh of a million
// triangles drawn 60 times a second, for nothing, takes the thread and the graphics
// of the viewer that opened this window (they are the same).
let needsRender = true;
const requestRender = () => { needsRender = true; };
let sectionDirty = false; // the viewer sent a section, not shown yet
let renders = 0; // how many times the scene was drawn, for the tests
let contourMaterial; // its material, which has to know the size of the window
let htmlMesh;
let ar; // the mesh in augmented reality
let world; // the group of everything in volume coordinates, put where the mesh is centered
const chunkMeshes = new Map(); // 'i,j,k' of a chunk of the surface -> its mesh
const partGroups = new Map(); // label -> the group of its chunks, which AR can move
const partGroup = (label) => {
  if (!partGroups.has(label)) {
    partGroups.set(label, new THREE.Group());
    world.add(partGroups.get(label));
  }

  return partGroups.get(label);
};
const level = 1;
let dot = 0; // dot for "wait" animation

import work from 'webworkify-webpack';
const snw = work(require.resolve('./surfacenets.worker.js'));

const updatePanelPosition = () => {
  if (!htmlMesh || !camera) {

    return;
  }
  const vFov = camera.fov * Math.PI / 180;
  const dist = 1;
  const halfH = Math.tan(vFov / 2) * dist;
  const halfW = halfH * camera.aspect;
  htmlMesh.position.set(-halfW + 0.18, halfH - 0.12, -dist);
};

const onWindowResize = () => {
  if (renderer.xr.isPresenting) { return; } // the headset has its own size
  const W = window.innerWidth;
  const H = window.innerHeight;
  renderer.setSize(W, H);
  camera.aspect = W / H;
  camera.updateProjectionMatrix();
  updatePanelPosition();
  if (contourMaterial) { contourMaterial.resolution.set(W, H); }
  requestRender();
};

// polygonOffset: the contour lies on the surface, it has to win over it
const offset = { polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 };
const materials = {
  normal: new THREE.MeshNormalMaterial(offset),
  flat: new THREE.MeshPhongMaterial({ color: 0xdddddd, flatShading: true, ...offset })
};

let activeShading = 'labels';

// Each label has its own mesh, in the colour of the label (from the viewer's labelset).
// A label the labelset does not have is red, as in the viewer.
let labelColors = {}; // value -> [r, g, b]
const labelMaterials = new Map(); // value -> material
// the colours of the labelset are sRGB, as on the slices
const colorOf = (label) => {
  const [r, g, b] = labelColors[label] || [255, 0, 0];

  return new THREE.Color().setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace);
};
const materialFor = (label) => {
  if (activeShading !== 'labels') { return materials[activeShading]; }
  if (!labelMaterials.has(label)) {
    labelMaterials.set(label, new THREE.MeshPhongMaterial({ color: colorOf(label), shininess: 20, ...offset }));
  }

  return labelMaterials.get(label);
};

let labelNames = {}; // value -> name
let partsPanel = null; // the list of the parts, once there is a scene
let partsList = []; // those parts: {value, name, color}
let changeShading; // set by the shading panel
let toggleSection; // the same
// The address of this rendering, for its QR code: the viewer's, as the popup it
// opens has none of its own; without a viewer, this page's
let shareURL = () => window.location.href;

const setLabelColors = (colors, names) => {
  labelColors = colors || {};
  labelNames = names || {};
  labelMaterials.forEach((material, label) => { material.color.copy(colorOf(label)); });
  requestRender();
};

// The list of the parts: the labels that have a mesh
const refreshParts = () => {
  if (!partsPanel) { return; }
  const labels = [...new Set([...chunkMeshes.values()].map((chunk) => chunk.userData.label))].sort((a, b) => a - b);
  partsList = labels.map((value) => ({
    value,
    name: labelNames[value] || `Label ${value}`,
    color: `rgb(${(labelColors[value] || [255, 0, 0]).join(', ')})`
  }));
  partsPanel.setParts(partsList);
};

// The viewer tells the colours and names of the labels, now and when its labelset changes
window.setRender3DLabels = (colors, names) => {
  setLabelColors(JSON.parse(JSON.stringify(colors || {})), JSON.parse(JSON.stringify(names || {})));
  refreshParts();
};

// The section displayed in the slice viewer: a transparent slab, one voxel thick,
// across the volume.
const SECTION_COLOR = 0x999999;
let volume = null; // { dim, pixdim } of the volume being meshed
let section = null; // { view, axis, voxel }, from the viewer
let sectionVisible = true;
let sectionSlab;
let contourLine; // where the slab meets the surface
let contourSegments = 0;

/**
 * The contour the plane makes with the surface: that of each chunk it crosses
 * @param {number} axis The axis the plane is perpendicular to
 * @param {number} where Where the plane is along it, in volume coordinates
 * @returns {Float32Array} The segments, pairs of xyz points
 */
const contourOfChunks = (axis, where) => {
  const parts = [];
  let total = 0;
  chunkMeshes.forEach((chunk, key) => {
    if (!chunk.visible) { return; }
    // the key is the label, and the chunk's coordinates; its vertices are in the voxels from one before its first cell to its last
    const first = Number(key.split('|')[1].split(',')[axis]) * CHUNK_SIZE;
    const pd = volume.pixdim[axis];
    if (where < (first - 1) * pd - 1e-3 || where > (first + CHUNK_SIZE) * pd + 1e-3) { return; }
    const { position } = chunk.geometry.attributes;
    const part = sectionContour(position.array, chunk.geometry.index.array, axis, where);
    parts.push(part);
    total += part.length;
  });
  const segments = new Float32Array(total);
  let at = 0;
  parts.forEach((part) => { segments.set(part, at); at += part.length; });

  return segments;
};

// eslint-disable-next-line max-statements
const updateSection = () => {
  if (!sectionSlab || !volume) { return; }
  requestRender();
  if (!section || !sectionVisible) {
    sectionSlab.visible = false;
    contourLine.visible = false;

    return;
  }
  const { center, size } = sectionBox(volume.dim, volume.pixdim, section);
  sectionSlab.position.set(...center);
  sectionSlab.scale.set(...size);
  sectionSlab.visible = true;

  const segments = contourOfChunks(section.axis, center[section.axis]);
  contourSegments = segments.length / 6;
  contourLine.visible = contourSegments > 0;
  if (contourSegments > 0) {
    // new buffers, and the old ones freed: setPositions on the geometry would leave them in the graphics memory
    const geometry = new LineSegmentsGeometry();
    geometry.setPositions(segments);
    contourLine.geometry.dispose();
    contourLine.geometry = geometry;
  }
};

// eslint-disable-next-line max-statements
const createSection = () => {
  const box = new THREE.BoxGeometry(1, 1, 1);
  sectionSlab = new THREE.Mesh(box, new THREE.MeshBasicMaterial({
    color: SECTION_COLOR, transparent: true, opacity: 0.12, depthWrite: false, side: THREE.DoubleSide
  }));
  sectionSlab.add(new THREE.LineSegments(
    new THREE.EdgesGeometry(box),
    new THREE.LineBasicMaterial({ color: SECTION_COLOR, transparent: true, opacity: 0.5, depthWrite: false })
  ));
  sectionSlab.visible = false;
  world.add(sectionSlab);

  // bright and thick: where the displayed section meets the mask
  contourMaterial = new LineMaterial({ color: 0xffd400, linewidth: 3 });
  contourMaterial.resolution.set(window.innerWidth, window.innerHeight);
  contourLine = new LineSegments2(new LineSegmentsGeometry(), contourMaterial);
  contourLine.frustumCulled = false;
  contourLine.visible = false;
  world.add(contourLine);
  updateSection();
};

// The viewer tells which section it shows, now and each time it changes
// (drawn at the next frame: the viewer sends one at each step of its slider)
window.setRender3DSection = (plane) => {
  section = plane;
  sectionDirty = true;
};

// what is drawn, for the tests
window.render3DSectionState = () => {
  if (sectionDirty) {
    sectionDirty = false;
    updateSection();
  }

  return {
    section,
    visible: Boolean(sectionSlab && sectionSlab.visible),
    chunks: chunkMeshes.size,
    renders,
    labels: [...chunkMeshes.values()].reduce((out, chunk) => ({ ...out, [chunk.userData.label]: chunk.material.color.getHex() }), {}),
    shading: activeShading,
    hidden: partsPanel ? [...partsPanel.hidden].sort((a, b) => a - b) : [],
    visibleLabels: [...new Set([...chunkMeshes.values()].filter((chunk) => chunk.visible).map((chunk) => chunk.userData.label))].sort((a, b) => a - b),
    triangles: [...chunkMeshes.values()].reduce((n, chunk) => n + chunk.geometry.index.count / 3, 0),
    contourSegments: contourLine && contourLine.visible ? contourSegments : 0,
    position: sectionSlab ? sectionSlab.position.toArray() : null,
    scale: sectionSlab ? sectionSlab.scale.toArray() : null,
    color: sectionSlab ? sectionSlab.material.color.getHex() : null
  };
};

// Opened by itself (from its QR code), there is no viewer: the page names the labelset
const loadLabelSet = async () => {
  // eslint-disable-next-line no-undef
  if (typeof labelSet !== 'string' || !labelSet || Object.keys(labelColors).length) { return; }
  try {
    // eslint-disable-next-line no-undef
    const res = await fetch(labelSet);
    if (!res.ok) { throw new Error('HTTP ' + res.status); }
    const { labels } = await res.json();
    window.setRender3DLabels(
      Object.fromEntries(labels.map(({ value, color }) => [value, color])),
      Object.fromEntries(labels.map(({ value, name }) => [value, name]))
    );
  } catch (err) {
    console.log('render3D: no labelset', err.message);
  }
};

const askViewerForSection = () => {
  try {
    const viewer = (window.opener || (window.parent !== window ? window.parent : null) || {}).AtlasMakerWidget;
    if (viewer && typeof viewer.getShareURL === 'function') {
      // asked when the QR code is shown: the viewer then starts to send its changes
      shareURL = () => viewer.getShareURL();
    }
    if (viewer && typeof viewer.getSectionPlane === 'function') {
      section = viewer.getSectionPlane();
    }
    if (viewer && typeof viewer.getLabelColors === 'function') {
      setLabelColors(JSON.parse(JSON.stringify(viewer.getLabelColors())), JSON.parse(JSON.stringify(viewer.getLabelNames())));
    }
  } catch (err) {
    console.log('render3D: no section from the viewer', err.message);
  }
};

// eslint-disable-next-line max-statements
const createShadingPanel = () => {
  // Scale CSS dimensions by devicePixelRatio so the HTMLMesh canvas texture
  // has enough pixels for retina displays. The HTMLMesh scale is reduced to
  // compensate, keeping the apparent size the same.
  const dpr = window.devicePixelRatio || 1;
  const panel = document.createElement('div');
  panel.style.cssText = `width:${200 * dpr}px; padding:${16 * dpr}px; background:rgba(30,30,30,0.9); border-radius:${8 * dpr}px; font-family:Helvetica,Arial,sans-serif; font-size:${14 * dpr}px; color:#fff;`;

  const title = document.createElement('div');
  title.textContent = 'Shading';
  title.style.cssText = `margin-bottom:${12 * dpr}px; font-weight:bold; font-size:${16 * dpr}px; text-align:center;`;
  panel.appendChild(title);

  const btnStyle = `display:block; width:100%; padding:${8 * dpr}px 0; margin-bottom:${8 * dpr}px; border:${dpr}px solid #666; border-radius:${4 * dpr}px; font-size:${14 * dpr}px; cursor:pointer; text-align:center; `;
  const activeStyle = 'background:#4a9eff; color:#fff; border-color:#4a9eff;';
  const inactiveStyle = 'background:#333; color:#ccc; border-color:#666;';

  const buttons = {};
  [['labels', 'Labels'], ['normal', 'Normal'], ['flat', 'Flat']].forEach(([mode, text]) => {
    buttons[mode] = document.createElement('button');
    buttons[mode].textContent = text;
    buttons[mode].style.cssText = btnStyle + (mode === activeShading ? activeStyle : inactiveStyle);
    panel.appendChild(buttons[mode]);
  });

  const btnSection = document.createElement('button');
  btnSection.textContent = 'Section plane';
  btnSection.style.cssText = btnStyle + activeStyle + `margin-top:${12 * dpr}px;`;
  panel.appendChild(btnSection);

  const setShading = (mode) => {
    if (!world) {

      return;
    }
    activeShading = mode;
    requestRender();
    chunkMeshes.forEach((chunk) => {
      chunk.material = materialFor(chunk.userData.label);
      chunk.material.needsUpdate = true;
    });
    Object.entries(buttons).forEach(([name, button]) => {
      button.style.cssText = btnStyle + (name === mode ? activeStyle : inactiveStyle);
    });

    // refresh the HTMLMesh texture
    if (htmlMesh) {
      htmlMesh.material.map.update();
    }
  };

  changeShading = setShading;
  toggleSection = () => { btnSection.click(); };
  Object.keys(buttons).forEach((mode) => { buttons[mode].addEventListener('click', () => { setShading(mode); }); });
  btnSection.addEventListener('click', () => {
    sectionVisible = !sectionVisible;
    btnSection.style.cssText = btnStyle + (sectionVisible ? activeStyle : inactiveStyle) + `margin-top:${12 * dpr}px;`;
    updateSection();
    if (htmlMesh) { htmlMesh.material.map.update(); }
  });

  document.body.appendChild(panel);

  return panel;
};

// the parts hidden in the list are not shown, and have no contour
const applyVisibility = () => {
  chunkMeshes.forEach((chunk) => { chunk.visible = !partsPanel.hidden.has(chunk.userData.label); });
  updateSection();
};

// eslint-disable-next-line max-statements
const createScene = (meshCenter) => {
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); // see-through in AR
  renderer.xr.enabled = true;
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.setClearColor(0x000000);
  const W = window.innerWidth;
  const H = window.innerHeight;
  renderer.setSize(W, H);
  document.body.appendChild(renderer.domElement);

  camera = new THREE.PerspectiveCamera(50, W / H, 1, 2000);
  camera.position.z = 200;
  scene = new THREE.Scene();

  // lighting (needed for Phong/Standard materials)
  const ambientLight = new THREE.AmbientLight(0x404040);
  scene.add(ambientLight);
  const directionalLight = new THREE.DirectionalLight(0xffffff, 1);
  directionalLight.position.set(0, 0, 1);
  camera.add(directionalLight);
  scene.add(camera);
  const hemiLight = new THREE.HemisphereLight(0xffffff, 0x444444, 0.6);
  hemiLight.position.set(0, 200, 0);
  scene.add(hemiLight);

  trackball = new TrackballControls(camera, renderer.domElement);
  trackball.addEventListener('change', requestRender);

  window.addEventListener('resize', onWindowResize, false);

  partsPanel = createPartsPanel(applyVisibility);
  document.body.appendChild(partsPanel.element);
  document.body.appendChild(createQrPanel(shareURL));

  world = new THREE.Group();
  world.position.copy(meshCenter).negate();
  // the holder moves and resizes the whole in AR, and does nothing on the desktop
  const holder = new THREE.Group();
  holder.add(world);
  scene.add(holder);
  createSection();

  ar = createAR({
    renderer,
    scene,
    camera,
    holder,
    parts: () => [...partGroups.values()],
    view: {
      state: () => ({ shading: activeShading, parts: partsList, hidden: partsPanel.hidden, sectionVisible }),
      toggleSection: () => { toggleSection(); },
      setShading: (mode) => { changeShading(mode); },
      togglePart: (value) => { partsPanel.toggle(value); },
      showAll: () => { partsPanel.showAll(); }
    },
    // no panel stuck to the head, and no mouse control, during a session
    onChange: (presenting) => {
      htmlMesh.visible = !presenting;
      trackball.enabled = !presenting;
      if (!presenting) { onWindowResize(); }
    }
  });
  document.body.appendChild(ar.button);

  // HTMLMesh shading panel — attached to camera so it stays fixed on screen
  const panelDom = createShadingPanel();
  htmlMesh = new HTMLMesh(panelDom);
  // position in camera-local coordinates: top-left corner, just in front of near plane
  const vFov = camera.fov * Math.PI / 180;
  const dist = 1; // distance from camera
  const halfH = Math.tan(vFov / 2) * dist;
  const halfW = halfH * camera.aspect;
  const dpr = window.devicePixelRatio || 1;
  htmlMesh.scale.setScalar(1.5 / dpr);
  htmlMesh.position.set(-halfW + 0.18, halfH - 0.12, -dist);
  camera.add(htmlMesh);

  // Custom pointer handler: only intercept events that hit the panel,
  // let everything else through to TrackballControls.
  // Use stopImmediatePropagation so same-element listeners (TrackballControls)
  // don't fire. Track whether pointer is on the panel to also block moves/ups.
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  let pointerOnPanel = false;

  const hitTestPanel = (event) => {
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.x = (event.clientX - rect.left) / rect.width * 2 - 1;
    pointer.y = -(event.clientY - rect.top) / rect.height * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const intersects = raycaster.intersectObject(htmlMesh, false);
    if (intersects.length > 0) {
      requestRender();
      const [{uv}] = intersects;
      htmlMesh.dispatchEvent({ type: event.type, data: new THREE.Vector2(uv.x, 1 - uv.y) });

      return true;
    }

    return false;
  };

  const onPointerDown = (event) => {
    if (hitTestPanel(event)) {
      pointerOnPanel = true;
      event.stopImmediatePropagation();
    }
  };

  const onPointerMove = (event) => {
    if (pointerOnPanel) {
      hitTestPanel(event);
      event.stopImmediatePropagation();
    }
  };

  const onPointerUp = (event) => {
    if (pointerOnPanel) {
      hitTestPanel(event);
      pointerOnPanel = false;
      event.stopImmediatePropagation();
    }
  };

  const onClick = (event) => {
    if (hitTestPanel(event)) {
      event.stopImmediatePropagation();
    }
  };

  renderer.domElement.addEventListener('pointerdown', onPointerDown, true);
  renderer.domElement.addEventListener('pointermove', onPointerMove, true);
  renderer.domElement.addEventListener('pointerup', onPointerUp, true);
  renderer.domElement.addEventListener('click', onClick, true);

  console.log('mesh done.');
};

/**
 * Show the chunks of the surface that came from the worker.
 * @param {object[]} chunks {key, positions, indices, normals}; no indices: the chunk has no surface any more
 * @param {boolean} all Whether they are all the chunks there are: the others go
 * @returns {void}
 */
// eslint-disable-next-line max-statements
const applyChunks = (chunks, all) => {
  const present = new Set();
  // eslint-disable-next-line max-statements
  chunks.forEach(({ key, label, positions, indices, normals }) => {
    const old = chunkMeshes.get(key);
    if (indices.length === 0) { return; }
    present.add(key);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    if (old) {
      old.geometry.dispose();
      old.geometry = geometry;
    } else {
      const chunk = new THREE.Mesh(geometry, materialFor(label));
      chunk.userData.label = label;
      chunk.visible = !partsPanel.hidden.has(label);
      partGroup(label).add(chunk);
      chunkMeshes.set(key, chunk);
    }
  });
  const listed = new Set(chunks.map((chunk) => chunk.key));
  [...chunkMeshes.keys()].forEach((key) => {
    // gone: listed without a surface, or, when all are listed, not listed
    if (!present.has(key) && (listed.has(key) || all)) {
      const chunk = chunkMeshes.get(key);
      chunk.geometry.dispose();
      chunk.removeFromParent();
      chunkMeshes.delete(key);
    }
  });
  refreshParts();
  updateSection();
};


/**
 * Where to center the view the first time: on the surface, or on the volume if there is none
 * @param {object[]} chunks The chunks of the surface
 * @returns {THREE.Vector3} The center, in volume coordinates
 */
const firstCenter = (chunks) => {
  const box = new THREE.Box3();
  chunks.forEach(({ positions }) => {
    for (let i = 0; i < positions.length; i += 3) { box.expandByPoint(new THREE.Vector3(positions[i], positions[i + 1], positions[i + 2])); }
  });
  if (box.isEmpty()) {
    return new THREE.Vector3(...volume.dim.map((d, a) => (d - 1) / 2 * volume.pixdim[a]));
  }

  return box.getCenter(new THREE.Vector3());
};

const animate = (time) => {
  if (sectionDirty) {
    sectionDirty = false;
    updateSection();
  }
  const presenting = renderer.xr.isPresenting;
  if (presenting) { ar.update(time); } else { trackball.update(); }
  // in a headset every frame is drawn: the head moves
  if (needsRender || presenting) {
    needsRender = false;
    renders += 1;
    renderer.render(scene, camera);
  }
};

// eslint-disable-next-line max-statements
const configureNifti = (niigz) => {
  const inflate = new pako.Inflate();
  try {
    inflate.push(new Uint8Array(niigz), true);
  } catch (ex) {
    // self.postMessage({msg:"ERROR: cannot decompress segmentation data"});
    self.close();
  }
  const data = inflate.result.buffer;
  const dv = new DataView(data);
  const brain = {};
  brain.dim = [];
  brain.dim[0] = dv.getInt16(42, true);
  brain.dim[1] = dv.getInt16(44, true);
  brain.dim[2] = dv.getInt16(46, true);
  brain.datatype = dv.getInt16(72, true);
  brain.pixdim = [];
  brain.pixdim[0] = dv.getFloat32(80, true);
  brain.pixdim[1] = dv.getFloat32(84, true);
  brain.pixdim[2] = dv.getFloat32(88, true);
  const voxOffset = dv.getFloat32(108, true);

  switch (brain.datatype) {
  case 2:
  case 8:
    brain.data = new Uint8Array(data, voxOffset);
    break;
  case 16:
    brain.data = new Int16Array(data, voxOffset);
    break;
  case 32:
    brain.data = new Float32Array(data, voxOffset);
    break;
  }

  console.log('dim', brain.dim[0], brain.dim[1], brain.dim[2]);
  console.log('datatype', brain.datatype);
  console.log('pixdim', brain.pixdim[0], brain.pixdim[1], brain.pixdim[2]);
  console.log('voxOffset', voxOffset);

  return brain;
};

const startWaitingAnimation = () => {
  setInterval(() => {
    if(document.getElementById('dot')) {
      document.getElementById('dot').style.marginLeft = 50*(1+Math.sin(dot)) + '%';
    }
    dot+=0.1;
  }, 33);
};

/**
 * Hand a gzipped NIfTI volume to the meshing worker.
 * @param {ArrayBuffer} niigz The .nii.gz payload
 * @returns {void}
 */
const meshVolume = (niigz) => {
  const brain = configureNifti(niigz);
  brain.level = level;
  volume = { dim: brain.dim.slice(), pixdim: brain.pixdim.slice() };

  // the volume is handed over to the worker, not copied
  snw.postMessage({
    cmd: 'init',
    dim: brain.dim,
    pixdim: brain.pixdim,
    level: brain.level,
    data: brain.data
  }, [brain.data.buffer]);
};

/**
 * Report a failure in place of the endless "computing mesh" animation.
 * @param {string} message What to tell the user
 * @returns {void}
 */
const showError = (message) => {
  const splash = document.getElementById('splash');
  if (!splash) { return; }
  const label = splash.querySelector('p');
  if (label) { label.textContent = message; }
  const spinner = document.getElementById('dot');
  if (spinner) { spinner.style.display = 'none'; }
};

/**
 * Load the volume to render.
 *
 * Two sources, in order of preference:
 *  1. localStorage.brainbox - a blob URL the opener created from the *current*,
 *     possibly unsaved, in-memory segmentation. Only available when another
 *     BrainBox document on this origin put it there.
 *  2. the `path` global - the saved annotation on the server. This is what the
 *     embed uses: it is read-only, so there is nothing unsaved to carry over,
 *     and a blob URL created by a different document cannot be relied upon
 *     across third-party storage partitioning anyway.
 *
 * Until now only (1) existed; (2) was a console.log promising a fallback that
 * was never written, so a document without localStorage.brainbox simply hung.
 * @returns {Promise} Resolves once the volume has been sent to the worker
 */
const startRender3D = async () => {
  const sources = [];
  if (typeof localStorage !== 'undefined' && localStorage.brainbox) { sources.push(localStorage.brainbox); }
  // eslint-disable-next-line no-undef
  if (typeof path === 'string' && path) { sources.push(path); }

  for (const source of sources) {
    try {
      // Sequential on purpose: the second source is a fallback, only worth
      // fetching once the first has actually failed.
      // eslint-disable-next-line no-await-in-loop
      const res = await fetch(source);
      if (!res.ok) { throw new Error('HTTP ' + res.status); }
      // eslint-disable-next-line no-await-in-loop
      meshVolume(await res.arrayBuffer());

      return;
    } catch (err) {
      console.log('render3D: could not load', source, err.message);
    }
  }

  showError('This annotation could not be loaded.');
};

// Opened from a QR code: what the viewer that showed it changes and displays, as it goes.
// Its first message is the whole annotation, which also gives one that was never saved.
const followViewer = () => {
  const id = new URLSearchParams(window.location.search).get('follow');
  if (!id) { return; }
  const source = new EventSource('/mri/render3d/follow/' + encodeURIComponent(id));
  source.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.type === 'volume') {
      const niigz = Uint8Array.from(atob(message.niigz), (c) => c.charCodeAt(0));
      if (volume) {
        window.setRender3DVolume(configureNifti(niigz).data);
      } else {
        meshVolume(niigz);
      }
    } else if (message.type === 'voxels' && volume) {
      window.setRender3DVoxels(message.indices, message.values);
    } else if (message.type === 'section') {
      window.setRender3DSection(message.plane);
    } else if (message.type === 'labels') {
      window.setRender3DLabels(message.colors, message.names);
    }
  };
};

const loadHTML = () => {
  document.body.innerHTML = html;
};

const init = () => {
  askViewerForSection();
  loadLabelSet();
  loadHTML();
  startWaitingAnimation();
  startRender3D().then(followViewer); // after: the saved file is older than what the viewer sends
};

snw.addEventListener('message', (event) => {
  const { chunks, all } = event.data;
  if (!scene) {
    createScene(firstCenter(chunks));
    document.getElementById('splash').remove();
    renderer.setAnimationLoop(animate); // the headset's frames, in AR
  }
  applyChunks(chunks, all);
});

// The viewer tells which voxels of the annotation it changed, while the user draws:
// only the chunks of the surface they touch are meshed again.
window.setRender3DVoxels = (indices, values) => {
  snw.postMessage({ cmd: 'edit', indices: Int32Array.from(indices), values: Int32Array.from(values) });
};

// ...or the whole annotation, when it was replaced
window.setRender3DVolume = (data) => {
  const copy = data.slice();
  snw.postMessage({ cmd: 'volume', data: copy }, [copy.buffer]);
};

init();
