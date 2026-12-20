/**
 * The relay between a viewer and the 3D renderings that follow it on other devices (a headset
 * that scanned its QR code): what the viewer posts to a channel, unsaved edits and the section
 * it shows, goes to those listening (server-sent events). Nothing is kept: when one joins, the
 * viewer is told, and sends what there is. A channel is named by a random number only the
 * viewer and its QR code have.
 */
const ID = /^[a-f0-9]{16}$/u;
const TYPES = ['volume', 'voxels', 'section', 'labels'];
const MAX_CHANNELS = 500;
const MAX_LISTENERS = 8; // of each role, in a channel
const HEARTBEAT = 25000; // ms, under the usual proxy timeouts

const channels = new Map(); // id -> { viewer: Set<res>, follower: Set<res> }

const write = (res, message) => {
  res.write(`data: ${JSON.stringify(message)}\n\n`);
  if (res.flush) { res.flush(); } // the compression middleware holds it otherwise
};

// eslint-disable-next-line max-statements
const listen = (req, res) => {
  const { id } = req.params;
  const role = req.query.role === 'viewer' ? 'viewer' : 'follower';
  if (!ID.test(id)) { return res.status(400).end(); }
  if (!channels.has(id) && channels.size >= MAX_CHANNELS) { return res.status(503).end(); }
  const channel = channels.get(id) || { viewer: new Set(), follower: new Set() };
  if (channel[role].size >= MAX_LISTENERS) { return res.status(503).end(); }
  channels.set(id, channel);
  channel[role].add(res);
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' });
  write(res, { type: 'hello' });
  // the viewer is told of each one that joins, and, when it (re)connects, of those already there
  if (role === 'follower') {
    channel.viewer.forEach((viewer) => { write(viewer, { type: 'join' }); });
  } else if (channel.follower.size) {
    write(res, { type: 'join' });
  }
  const beat = setInterval(() => { write(res, { type: 'beat' }); }, HEARTBEAT);
  req.on('close', () => {
    clearInterval(beat);
    channel[role].delete(res);
    if (!channel.viewer.size && !channel.follower.size) { channels.delete(id); }
  });

  return null;
};

const publish = (req, res) => {
  const { id } = req.params;
  if (!ID.test(id) || !req.body || !TYPES.includes(req.body.type)) { return res.status(400).end(); }
  const channel = channels.get(id);
  if (channel) { channel.follower.forEach((follower) => { write(follower, req.body); }); }

  return res.status(204).end();
};

module.exports = { listen, publish, channels };
