/**
 * The viewer's side of the relay (controller/mri/render3d-follow.js): something the viewer
 * tells of its changes as it tells its own 3D window, with the same functions.
 */

const toBase64 = (bytes) => {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) { binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); }

  return btoa(binary);
};

/**
 * @param {object} o Where to send, and what
 * @param {string} o.url The channel's address
 * @param {function} o.volume Gives the whole annotation, as gzipped NIfTI bytes
 * @param {function} o.onJoin Called when a follower joins, to send it what there is
 * @param {function} [o.EventSource] For the tests
 * @param {function} [o.fetch] For the tests
 * @returns {object} The target: listening, and the setRender3D... functions
 */
const createFollowSender = ({ url, volume, onJoin, EventSource = window.EventSource, fetch = window.fetch.bind(window) }) => {
  let queue = Promise.resolve(); // one request at a time: the changes arrive in order
  let section = null; // { plane }: the latest one, not yet sent

  const send = (message) => {
    queue = queue.then(() => fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(typeof message === 'function' ? message() : message)
    })).catch((err) => { console.log('render3D: not sent to the follower', err.message); });

    return queue;
  };

  const target = {
    listening: false,
    setRender3DVolume: () => send(() => ({ type: 'volume', niigz: toBase64(volume()) })),
    setRender3DVoxels: (indices, values) => send({ type: 'voxels', indices: Array.from(indices), values: Array.from(values) }),
    setRender3DLabels: (colors, names) => send({ type: 'labels', colors, names }),
    // the slider moves faster than the requests go: only the last position is sent
    setRender3DSection: (plane) => {
      const waiting = section !== null;
      section = { plane };
      if (waiting) { return queue; }

      return send(() => {
        const message = { type: 'section', ...section };
        section = null;

        return message;
      });
    }
  };

  const source = new EventSource(url + '?role=viewer');
  source.onmessage = (event) => {
    if (JSON.parse(event.data).type !== 'join') { return; }
    target.listening = true;
    onJoin(target);
  };

  return target;
};

module.exports = { createFollowSender };
