/* eslint-disable max-lines */
import 'nwl-components/tokens.css';
import './style.css';
import * as THREE from 'three';
import { HTMLMesh } from 'three/examples/jsm/interactive/HTMLMesh.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { TrackballControls } from 'three/examples/jsm/controls/TrackballControls.js';
import contourModule from '../../../../shared/sectionContour.js';
import html from './index.html';
import pako from 'pako';
import sectionModule from '../../../../shared/sectionPlane.js';

const { sectionBox } = sectionModule;
const { sectionContour } = contourModule;

let camera, renderer, scene, trackball;
let contourMaterial; // its material, which has to know the size of the window
let brainMesh, htmlMesh;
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
  const W = window.innerWidth;
  const H = window.innerHeight;
  renderer.setSize(W, H);
  camera.aspect = W / H;
  camera.updateProjectionMatrix();
  updatePanelPosition();
  if (contourMaterial) { contourMaterial.resolution.set(W, H); }
};

// polygonOffset: the contour lies on the surface, it has to win over it
const offset = { polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 };
const materials = {
  normal: new THREE.MeshNormalMaterial(offset),
  flat: new THREE.MeshPhongMaterial({ color: 0xdddddd, flatShading: true, ...offset })
};

let activeShading = 'normal';

// The section displayed in the slice viewer: a transparent slab, one voxel thick,
// across the volume.
const SECTION_COLOR = 0x999999;
let volume = null; // { dim, pixdim } of the volume being meshed
let section = null; // { view, axis, voxel }, from the viewer
let sectionVisible = true;
let sectionOrigin, sectionSlab; // the slab, and the group that puts it where the mesh is after centering
let contourLine; // where the slab meets the surface
let mesh = null; // { positions, indices, center }: the centered mesh, and where it was
let contourSegments = 0;

// eslint-disable-next-line max-statements
const updateSection = () => {
  if (!sectionSlab || !volume) { return; }
  if (!section || !sectionVisible) {
    sectionSlab.visible = false;
    contourLine.visible = false;

    return;
  }
  const { center, size } = sectionBox(volume.dim, volume.pixdim, section);
  sectionSlab.position.set(...center);
  sectionSlab.scale.set(...size);
  sectionSlab.visible = true;

  // the contour is in the coordinates of the centered mesh
  const segments = sectionContour(mesh.positions, mesh.indices, section.axis, center[section.axis] - mesh.center.getComponent(section.axis));
  contourSegments = segments.length / 6;
  contourLine.visible = contourSegments > 0;
  if (contourSegments > 0) { contourLine.geometry.setPositions(segments); }
};

// eslint-disable-next-line max-statements
const createSection = (meshCenter, positions, indices) => {
  mesh = { positions, indices, center: meshCenter };
  const box = new THREE.BoxGeometry(1, 1, 1);
  sectionSlab = new THREE.Mesh(box, new THREE.MeshBasicMaterial({
    color: SECTION_COLOR, transparent: true, opacity: 0.12, depthWrite: false, side: THREE.DoubleSide
  }));
  sectionSlab.add(new THREE.LineSegments(
    new THREE.EdgesGeometry(box),
    new THREE.LineBasicMaterial({ color: SECTION_COLOR, transparent: true, opacity: 0.5, depthWrite: false })
  ));
  sectionSlab.visible = false;
  // the slab is placed in volume coordinates, the mesh was centered: do the same
  sectionOrigin = new THREE.Group();
  sectionOrigin.position.copy(meshCenter).negate();
  sectionOrigin.add(sectionSlab);
  scene.add(sectionOrigin);

  // bright and thick: where the displayed section meets the mask
  contourMaterial = new LineMaterial({ color: 0xffd400, linewidth: 3 });
  contourMaterial.resolution.set(window.innerWidth, window.innerHeight);
  contourLine = new LineSegments2(new LineSegmentsGeometry(), contourMaterial);
  contourLine.frustumCulled = false;
  contourLine.visible = false;
  scene.add(contourLine);
  updateSection();
};

// The viewer tells which section it shows, now and each time it changes
window.setRender3DSection = (plane) => {
  section = plane;
  updateSection();
};

// what is drawn, for the tests
window.render3DSectionState = () => ({
  section,
  visible: Boolean(sectionSlab && sectionSlab.visible),
  contourSegments: contourLine && contourLine.visible ? contourSegments : 0,
  position: sectionSlab ? sectionSlab.position.toArray() : null,
  scale: sectionSlab ? sectionSlab.scale.toArray() : null,
  color: sectionSlab ? sectionSlab.material.color.getHex() : null
});

const askViewerForSection = () => {
  try {
    const viewer = (window.opener || (window.parent !== window ? window.parent : null) || {}).AtlasMakerWidget;
    if (viewer && typeof viewer.getSectionPlane === 'function') {
      section = viewer.getSectionPlane();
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

  const btnNormal = document.createElement('button');
  btnNormal.textContent = 'Normal';
  btnNormal.style.cssText = btnStyle + activeStyle;
  panel.appendChild(btnNormal);

  const btnFlat = document.createElement('button');
  btnFlat.textContent = 'Flat';
  btnFlat.style.cssText = btnStyle + inactiveStyle;
  panel.appendChild(btnFlat);

  const btnSection = document.createElement('button');
  btnSection.textContent = 'Section plane';
  btnSection.style.cssText = btnStyle + activeStyle + `margin-top:${12 * dpr}px;`;
  panel.appendChild(btnSection);

  const setShading = (mode) => {
    if (!brainMesh) {

      return;
    }
    activeShading = mode;
    brainMesh.material = materials[mode];
    brainMesh.material.needsUpdate = true;

    if (mode === 'normal') {
      btnNormal.style.cssText = btnStyle + activeStyle;
      btnFlat.style.cssText = btnStyle + inactiveStyle;
    } else {
      btnNormal.style.cssText = btnStyle + inactiveStyle;
      btnFlat.style.cssText = btnStyle + activeStyle;
    }

    // refresh the HTMLMesh texture
    if (htmlMesh) {
      htmlMesh.material.map.update();
    }
  };

  btnNormal.addEventListener('click', () => { setShading('normal'); });
  btnFlat.addEventListener('click', () => { setShading('flat'); });
  btnSection.addEventListener('click', () => {
    sectionVisible = !sectionVisible;
    btnSection.style.cssText = btnStyle + (sectionVisible ? activeStyle : inactiveStyle) + `margin-top:${12 * dpr}px;`;
    updateSection();
    if (htmlMesh) { htmlMesh.material.map.update(); }
  });

  document.body.appendChild(panel);

  return panel;
};

// eslint-disable-next-line max-statements
const createMesh = (positions, indices) => {
  renderer = new THREE.WebGLRenderer({ antialias: true });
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

  window.addEventListener('resize', onWindowResize, false);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeBoundingBox();
  const meshCenter = geometry.boundingBox.getCenter(new THREE.Vector3());
  geometry.center();

  geometry.computeVertexNormals();
  brainMesh = new THREE.Mesh(geometry, materials[activeShading]);
  scene.add(brainMesh);
  createSection(meshCenter, positions, indices);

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

const render = () => {
  renderer.render(scene, camera);
  trackball.update();
};

const animate = () => {
  requestAnimationFrame(animate);
  render();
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
  snw.postMessage([
    brain.dim,
    brain.datatype,
    brain.pixdim,
    brain.level,
    brain.data
  ], [brain.data.buffer]);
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

const loadHTML = () => {
  document.body.innerHTML = html;
};

const init = () => {
  askViewerForSection();
  loadHTML();
  startWaitingAnimation();
  startRender3D();
};

snw.addEventListener('message', (event) => {
  const [positions, indices] = event.data;
  createMesh(positions, indices);
  document.getElementById('splash').remove();
  animate();
});

init();
