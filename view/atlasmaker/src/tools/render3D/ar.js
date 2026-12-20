/* eslint-disable max-lines */
// The mesh in augmented reality (WebXR), in a headset that offers it: a button, and,
// in the session, the mesh in front of the user. As in model-browser: a grip (or the
// trigger, or a pinch) holds it, two grips resize and turn it, the right stick
// pushes, pulls and turns it, and a panel on the left hand has the shading and the
// parts, which can also be moved one by one. Nothing is changed or saved.
// The mesh is in the millimeters of the volume and WebXR in meters: a group holds
// the scale.
import * as THREE from 'three';
import { HTMLMesh } from 'three/examples/jsm/interactive/HTMLMesh.js';
import { createARPanel } from './arPanel.js';

const SIZE = 0.3; // the largest dimension of the mesh when it appears, in meters
const PLACE = new THREE.Vector3(0, -0.15, -0.6); // from the head, in the direction it looks
const PANEL_SCALE = 0.35; // 25 cm wide, as model-browser's toolbar // HTMLMesh draws a pixel as a millimeter
const DESKTOP = { near: 1, far: 2000 };
const HEADSET = { near: 0.01, far: 100 };
const DEAD_ZONE = 0.2; // of the stick
const PUSH_SPEED = 0.5; // meters a second
const TURN_SPEED = 1.5; // radians a second
const UP = new THREE.Vector3(0, 1, 0);

const createRay = () => {
  const line = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, -1)]),
    new THREE.LineBasicMaterial({ color: 0x4a9eff })
  );
  line.scale.z = 1.5;

  return line;
};

/**
 * @param {object} o What the session needs
 * @param {THREE.WebGLRenderer} o.renderer The renderer
 * @param {THREE.Scene} o.scene The scene
 * @param {THREE.Camera} o.camera The camera of the desktop view
 * @param {THREE.Group} o.holder What holds the mesh, at the identity on the desktop
 * @param {function} o.parts The group of each part of the mesh
 * @param {object} o.view What the panel shows and changes, see arPanel.js
 * @param {function} o.onChange Called with true when a session starts, false when it ends
 * @returns {{button: HTMLButtonElement, update: function}} The button, hidden until AR is known to be available, and what to call at each frame
 */
// eslint-disable-next-line max-statements
export const createAR = ({ renderer, scene, camera, holder, parts, view, onChange }) => {
  const button = document.createElement('button');
  Object.assign(button, { id: 'ar-button', type: 'button', textContent: 'Enter AR', hidden: true });
  if (navigator.xr) {
    navigator.xr.isSessionSupported('immersive-ar')
      .then((supported) => { button.hidden = !supported; })
      .catch((err) => { console.log('render3D: no AR', err.message); });
  }

  const raycaster = new THREE.Raycaster();
  const holding = new Map(); // a hand that holds -> which of its buttons do
  let grab = null; // { target, offset }: what is held, and how, since the grip last changed
  let panel = null; // { dom, mesh }, during a session
  let lastTime = null;
  let frames = 0; // since the session started

  const meshes = () => parts().flatMap((part) => part.children);

  // the middle and size of what is shown, in the world
  const bounds = () => {
    scene.updateMatrixWorld();
    const box = new THREE.Box3();
    meshes().filter((mesh) => mesh.visible)
      .forEach((mesh) => {
        mesh.geometry.computeBoundingBox();
        box.union(mesh.geometry.boundingBox.clone().applyMatrix4(mesh.matrixWorld));
      });
    if (box.isEmpty()) { box.setFromCenterAndSize(new THREE.Vector3(), new THREE.Vector3(1, 1, 1)); }

    return { center: box.getCenter(new THREE.Vector3()), size: Math.max(...box.getSize(new THREE.Vector3()).toArray()) };
  };

  const reset = () => {
    holding.clear();
    grab = null;
    parts().concat(holder)
      .forEach((object) => {
        object.position.set(0, 0, 0);
        object.quaternion.identity();
        object.scale.setScalar(1);
      });
  };

  // where the head is and which way it looks, level with the floor
  const facing = () => {
    const head = renderer.xr.getCamera();
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(head.quaternion);

    return { position: head.position.clone(), turn: new THREE.Quaternion().setFromAxisAngle(UP, Math.atan2(-forward.x, -forward.z)) };
  };

  // where the mesh appears: before the user, turned as it is seen on the screen
  const place = () => {
    reset();
    const { center, size } = bounds();
    const { position, turn } = facing();
    holder.quaternion.copy(turn).multiply(camera.userData.seen.clone().invert());
    holder.scale.setScalar(SIZE / size);
    holder.position.copy(center)
      .multiplyScalar(-SIZE / size)
      .applyQuaternion(holder.quaternion)
      .add(PLACE.clone().applyQuaternion(turn))
      .add(position);
  };

  const hands = [0, 1].map((i) => {
    const hand = renderer.xr.getController(i);
    const grip = renderer.xr.getControllerGrip(i);
    hand.userData.grip = grip;
    scene.add(hand, grip);

    return hand;
  });

  // the pose the hands give: that of the one that holds, or, with two, their middle,
  // the direction from one to the other, and their distance
  const gripPose = () => {
    const [a, b] = [...holding.keys()];
    const position = a.getWorldPosition(new THREE.Vector3());
    if (!b) {
      return new THREE.Matrix4().compose(position, a.getWorldQuaternion(new THREE.Quaternion()), new THREE.Vector3(1, 1, 1));
    }
    const other = b.getWorldPosition(new THREE.Vector3());
    const between = other.clone().sub(position);
    const distance = Math.max(between.length(), 0.01);
    const turn = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), between.normalize());

    return new THREE.Matrix4().compose(position.add(other).multiplyScalar(0.5), turn, new THREE.Vector3(distance, distance, distance));
  };

  const aim = (hand) => {
    hand.updateMatrixWorld();
    raycaster.ray.origin.setFromMatrixPosition(hand.matrixWorld);
    raycaster.ray.direction.set(0, 0, -1).transformDirection(hand.matrixWorld);
  };

  // the part a hand points at, when parts are moved one by one
  const pointedPart = (hand) => {
    aim(hand);
    const [hit] = raycaster.intersectObjects(meshes().filter((mesh) => mesh.visible), false);

    return hit ? hit.object.parent : null;
  };

  // two hands always take the whole mesh
  const regrab = (target) => {
    if (!holding.size) {
      grab = null;

      return;
    }
    scene.updateMatrixWorld();
    const held = holding.size > 1 ? holder : target;
    grab = null;
    if (held) {
      const offset = gripPose().invert()
        .multiply(held.matrixWorld);
      grab = { target: held, offset };
    }
  };

  const hold = (hand, source) => {
    const buttons = holding.get(hand) || new Set();
    const already = holding.has(hand);
    holding.set(hand, buttons.add(source));
    if (!already) { regrab(panel.dom.movingParts() && holding.size === 1 ? pointedPart(hand) : holder); }
  };

  const release = (hand, source) => {
    const buttons = holding.get(hand);
    if (!buttons) { return; }
    buttons.delete(source);
    if (buttons.size) { return; }
    holding.delete(hand);
    regrab(holder);
  };

  // a click of the trigger on the panel; false if the hand does not point at it
  const press = (hand) => {
    aim(hand);
    const [hit] = raycaster.intersectObject(panel.mesh, false);
    if (!hit) { return false; }
    const data = new THREE.Vector2(hit.uv.x, 1 - hit.uv.y);
    ['mousedown', 'mouseup', 'click'].forEach((type) => { panel.mesh.dispatchEvent({ type, data }); });

    return true;
  };

  hands.forEach((hand) => {
    hand.add(createRay());
    hand.addEventListener('connected', (event) => { hand.userData.source = event.data; });
    hand.addEventListener('disconnected', () => { hand.userData.source = null; });
    hand.addEventListener('selectstart', () => { if (panel && !press(hand)) { hold(hand, 'select'); } });
    hand.addEventListener('selectend', () => { release(hand, 'select'); });
    hand.addEventListener('squeezestart', () => { if (panel) { hold(hand, 'squeeze'); } });
    hand.addEventListener('squeezeend', () => { release(hand, 'squeeze'); });
  });

  // on the left hand, or, until there is one, beside the mesh
  const placePanel = () => {
    const left = hands.find((hand) => hand.userData.source && hand.userData.source.handedness === 'left');
    const parent = left ? left.userData.grip : scene;
    if (panel.mesh.parent === parent) { return; }
    parent.add(panel.mesh);
    if (left) {
      panel.mesh.position.set(0, 0.2, -0.05);
      panel.mesh.rotation.set(-Math.PI / 6, 0, 0);
    } else {
      const { position, turn } = facing();
      panel.mesh.position.set(-0.45, -0.1, -0.6).applyQuaternion(turn)
        .add(position);
      panel.mesh.quaternion.copy(turn).multiply(new THREE.Quaternion().setFromAxisAngle(UP, Math.PI / 6));
    }
  };

  // the right stick: forward and back push and pull, left and right turn
  // eslint-disable-next-line max-statements
  const stick = (seconds) => {
    const right = hands.map((hand) => hand.userData.source)
      .find((source) => source && source.handedness === 'right' && source.gamepad);
    if (!right || holding.size) { return; }
    const [, , x = 0, y = 0] = right.gamepad.axes;
    if (Math.abs(x) < DEAD_ZONE && Math.abs(y) < DEAD_ZONE) { return; }
    const { center } = bounds();
    if (Math.abs(y) >= DEAD_ZONE) {
      const head = renderer.xr.getCamera().getWorldPosition(new THREE.Vector3());
      const away = center.clone().sub(head);
      const distance = away.length();
      const step = Math.max(-y * PUSH_SPEED * seconds, 0.15 - distance); // not into the head
      holder.position.add(away.setLength(1).multiplyScalar(step));
      center.add(away.setLength(1).multiplyScalar(step));
    }
    if (Math.abs(x) >= DEAD_ZONE) {
      const turn = new THREE.Quaternion().setFromAxisAngle(UP, x * TURN_SPEED * seconds);
      holder.position.sub(center).applyQuaternion(turn)
        .add(center);
      holder.quaternion.premultiply(turn);
    }
  };

  // eslint-disable-next-line max-statements
  const update = (time) => {
    const seconds = lastTime === null ? 0 : Math.min((time - lastTime) / 1000, 0.1);
    lastTime = time;
    if (!panel) { return; }
    // where the head is is only known once the session has drawn
    frames += 1;
    if (frames < 3) { return; }
    if (frames === 3) {
      place();
      holder.visible = true;
    }
    placePanel();
    stick(seconds);
    if (!grab) { return; }
    scene.updateMatrixWorld();
    const { target, offset } = grab;
    gripPose().multiply(offset)
      .premultiply(target.parent.matrixWorld.clone().invert())
      .decompose(target.position, target.quaternion, target.scale);
  };

  const openPanel = () => {
    const dom = createARPanel({ ...view, reset: place });
    document.body.appendChild(dom.element);
    dom.render();
    const mesh = new HTMLMesh(dom.element);
    mesh.scale.setScalar(PANEL_SCALE);
    panel = { dom, mesh };
  };

  const closePanel = () => {
    panel.mesh.removeFromParent();
    panel.mesh.dispose();
    panel.dom.element.remove();
    panel = null;
  };

  // eslint-disable-next-line max-statements
  const enter = async () => {
    const session = await navigator.xr.requestSession('immersive-ar', { optionalFeatures: ['hand-tracking'] });
    // the session moves the camera, and changes its field of view
    const seen = { position: camera.position.clone(), quaternion: camera.quaternion.clone(), fov: camera.fov };
    camera.userData.seen = seen.quaternion;
    lastTime = null;
    openPanel();
    frames = 0;
    holder.visible = false; // until placed
    Object.assign(camera, HEADSET);
    renderer.setClearAlpha(0); // the room shows through
    renderer.xr.setReferenceSpaceType('local');
    onChange(true);
    await renderer.xr.setSession(session);
    // added after three's own, to run once the session is over for it too
    session.addEventListener('end', () => {
      reset();
      holder.visible = true;
      closePanel();
      Object.assign(camera, DESKTOP, { fov: seen.fov, zoom: 1 });
      camera.scale.setScalar(1);
      camera.position.copy(seen.position);
      camera.quaternion.copy(seen.quaternion);
      renderer.setClearAlpha(1);
      hands.forEach((hand) => { hand.userData.source = null; });
      onChange(false);
    });
  };

  button.addEventListener('click', () => {
    enter().catch((err) => {
      console.log('render3D: AR did not start', err.message);
      button.textContent = 'AR did not start';
    });
  });

  return { button, update };
};
