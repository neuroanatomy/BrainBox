/* eslint-disable max-lines */
const notifier = require('../../notifier');
const admins = require('./admins');
const annotations = require('./admin.annotations');
const projects = require('./admin.projects');
const downloadLimit = require('../mri/download-limit');
const { damagedProjectsRoutes, jsonForScript, MAX_NOTICE_LENGTH, noticeMessage, publicLoggedUser } = require('neuroweblab');

const { isAdmin, requestUsername } = admins;

const LOOPBACK_ADDRESSES = ['127.0.0.1', '::1', '::ffff:127.0.0.1'];
const FORWARDING_HEADERS = ['x-forwarded-for', 'forwarded', 'x-forwarded-host'];

/**
 * Address of the direct peer of the request (the front proxy, when there is one)
 * @param {object} req Request object
 * @returns {string|undefined} The address
 */
const peerAddress = (req) => {
  const socket = req.socket || req.connection;

  return socket ? socket.remoteAddress : undefined; // eslint-disable-line no-undefined
};

/**
 * Whether the request comes from the server itself: its direct peer is a
 * loopback address and it did not go through a proxy. The front proxy
 * (Apache) also connects from a loopback address, but it adds X-Forwarded-For
 * @param {object} req Request object
 * @returns {boolean} True for a direct local request
 */
const isDirectLocalRequest = (req) => {
  const headers = req.headers || {};

  return LOOPBACK_ADDRESSES.includes(peerAddress(req))
    && FORWARDING_HEADERS.every((name) => typeof headers[name] === 'undefined');
};

/**
 * Let through admins, and requests made on the server itself (scripts
 * calling the app's port directly, not through the front proxy)
 * @param {object} req Request object
 * @param {object} res Response object
 * @param {function} next Next middleware
 * @returns {void}
 */
const validator = (req, res, next) => {
  if (isAdmin(requestUsername(req))) {
    return next();
  }

  if (isDirectLocalRequest(req)) {
    return next();
  }

  const headers = req.headers || {};
  console.log('admin: refused', req.method, req.originalUrl, {
    peer: peerAddress(req),
    forwardedFor: headers['x-forwarded-for'],
    user: requestUsername(req)
  });
  res.status(403).send({ error: 'Unauthorized address' })
    .end();
};

/**
 * Save all atlases
 * @param {object} req Request object
 * @param {object} res Response object
 * @returns {void}
 */
const saveAllAtlases = (req, res) => {
  notifier.emit('saveAllAtlases');
  res.send({ msg: 'Will save all atlases', success: true });
};

/**
 * Broadcast a notice to all connected users (the pages with a viewer: MRI,
 * project and embedded viewer pages), and say to how many it was sent. The
 * message is in req.body.msg: neuroweblab's noticeMessage, a text of 1 to 500
 * characters, which the viewers show as text. Logged as microdraw logs it:
 * a console line, and an 'adminBroadcast' entry in the log collection
 * @param {object} req Request object
 * @param {object} res Response object
 * @returns {void}
 */
const broadcastMessage = async (req, res) => {
  const msg = noticeMessage((req.body || {}).msg);
  if (msg === null) {
    return res.status(400).json({ success: false, error: `Provide the msg: 1 to ${MAX_NOTICE_LENGTH} characters` });
  }
  // null for a script on the server
  const username = requestUsername(req) || null;
  let users = 0;
  notifier.emit('broadcastMessage', msg, (n) => { users = n; });
  console.log('admin: adminBroadcast', { username, users });
  if (req.nativeDb) {
    try {
      await req.nativeDb.collection('log')
        .insertOne({ key: 'adminBroadcast', value: { username, message: msg, users }, date: (new Date()).toJSON() });
    } catch (err) {
      // the message was sent: say so, and log the failure
      console.log('ERROR: cannot log the broadcast', err);
    }
  }
  res.send({ msg: `Message sent to ${users} connected user${users === 1 ? '' : 's'}: ${msg}`, users, success: true });
};

// requireAdmin: admins only (logged in, or authenticated by a token), 401/403
// JSON (NeuroWebLab createAdmins)
const { requireAdmin } = admins;

/**
 * Number of users connected through the WebSocket server who have
 * open the MRI with that source
 * @param {string} source Source URL of the MRI
 * @returns {number} Number of users
 */
const usersOnMRI = (source) => {
  let users = 0;
  notifier.emit('usersOnMRI', source, (n) => { users = n; });

  return users;
};

// The admin page (NeuroWebLab createAdmins): 401 askForLogin when logged out
// (shared suite 5.2), 403 to non-admins
const adminPage = admins.adminPage({
  title: 'BrainBox: Admin',
  userPayload: (req) => publicLoggedUser(req.user),
  loginPrompt: (req) => ({ loggedUser: jsonForScript(publicLoggedUser(req.user)) })
});

const serverError = (res, err) => {
  console.log('ERROR:', err);
  res.status(500).json({ success: false, error: 'Server error' });
};

const isStringArray = (value) => Array.isArray(value) && value.every((item) => typeof item === 'string');

/**
 * List the annotations of projects that do not exist anymore
 * @param {object} req Request object
 * @param {object} res Response object
 * @returns {void}
 */
const getOrphans = async (req, res) => {
  try {
    const list = await annotations.findOrphanAnnotations(req.nativeDb);
    res.json({ success: true, list });
  } catch (err) {
    serverError(res, err);
  }
};

/**
 * Remove all the annotations of a project that does not exist anymore.
 * The project is in req.body.project
 * @param {object} req Request object
 * @param {object} res Response object
 * @returns {void}
 */
const removeOrphans = async (req, res) => {
  const { project } = req.body;
  if (typeof project !== 'string' || project === '') {
    return res.status(400).json({ success: false, error: 'Provide the project' });
  }
  try {
    const result = await annotations.removeOrphanProjectAnnotations(req.nativeDb, {
      project,
      username: requestUsername(req),
      isOpen: (source) => usersOnMRI(source) > 0
    });
    if (result === null) {
      return res.status(409).json({ success: false, error: `Project ${project} exists: remove its annotations MRI by MRI` });
    }
    res.json({ success: true, ...result });
  } catch (err) {
    serverError(res, err);
  }
};

/**
 * List the annotations of an MRI. The MRI source is in req.query.url
 * @param {object} req Request object
 * @param {object} res Response object
 * @returns {void}
 */
const getMRI = async (req, res) => {
  const source = req.query.url;
  if (typeof source !== 'string' || source === '') {
    return res.status(400).json({ success: false, error: 'Provide the url of the MRI' });
  }
  try {
    const mri = await annotations.describeMRI(req.nativeDb, source);
    if (mri === null) {
      return res.status(404).json({ success: false, error: 'MRI not found' });
    }
    res.json({ success: true, ...mri, usersConnected: usersOnMRI(source) });
  } catch (err) {
    serverError(res, err);
  }
};

/**
 * Remove annotations from an MRI. req.body contains the MRI source (url),
 * the filenames of the volume annotations to remove (volume) and the
 * projects whose text annotations are removed (text)
 * @param {object} req Request object
 * @param {object} res Response object
 * @returns {void}
 */
const removeMRIAnnotations = async (req, res) => {
  const { url: source, volume = [], text = [] } = req.body;
  if (typeof source !== 'string' || source === '') {
    return res.status(400).json({ success: false, error: 'Provide the url of the MRI' });
  }
  if (!isStringArray(volume) || !isStringArray(text)) {
    return res.status(400).json({ success: false, error: 'volume and text must be lists of strings' });
  }
  if (usersOnMRI(source) > 0) {
    return res.status(409).json({ success: false, error: 'Someone has this MRI open: try again when nobody is using it' });
  }
  try {
    const removed = await annotations.removeAnnotations(req.nativeDb, { source, volume, text, username: requestUsername(req) });
    if (removed === null) {
      return res.status(404).json({ success: false, error: 'MRI not found' });
    }
    res.json({ success: true, removed });
  } catch (err) {
    serverError(res, err);
  }
};

/**
 * The limits on the new MRI downloads a client may start an hour
 * @param {object} req Request object
 * @param {object} res Response object
 * @returns {void}
 */
const getDownloadLimits = (req, res) => {
  res.json({ success: true, limits: downloadLimit.limits() });
};

/**
 * Set the limits on the new MRI downloads a client may start an hour:
 * req.body.anonymous, req.body.user and req.body.cloud (anonymous visitors on
 * Google Cloud addresses; optional), whole numbers, 0 for no limit
 * @param {object} req Request object
 * @param {object} res Response object
 * @returns {Promise<void>} Once answered
 */
const setDownloadLimits = async (req, res) => {
  try {
    const limits = await downloadLimit.save(req.nativeDb, req.body || {}, requestUsername(req));
    console.log(`admin: download limits set by ${requestUsername(req)}:`, limits);
    res.json({ success: true, limits });
  } catch (err) {
    if (err.status === 400) {
      return res.status(400).json({ success: false, error: err.message });
    }
    serverError(res, err);
  }
};

// The damaged projects tools (NeuroWebLab 1.24.0 damagedProjectsRoutes, over
// admin.projects.js): GET /admin/json/projects/damaged, POST
// /admin/json/projects/restore-files { project, version, save } and
// fix-current { project, version }; the 400 texts are microdraw's, a 500 is
// logged with console.log('ERROR:', err), as serverError
const { getDamagedProjects, restoreProjectFiles, fixProjectCurrentVersions } = damagedProjectsRoutes(projects, {
  nativeDb: (req) => req.nativeDb,
  requestUsername
});

module.exports = {
  validator,
  requireAdmin,
  adminPage,
  saveAllAtlases,
  broadcastMessage,
  getOrphans,
  removeOrphans,
  getMRI,
  removeMRIAnnotations,
  getDownloadLimits,
  setDownloadLimits,
  getDamagedProjects,
  restoreProjectFiles,
  fixProjectCurrentVersions
};
