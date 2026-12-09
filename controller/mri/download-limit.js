'use strict';

/**
 * Each client may start a limited number of new MRI downloads an hour, so that
 * one address cannot fill the server's disk and memory: 10 addresses
 * downloaded about 2300 scans on 30 November 2026
 * (docs/disk-full-outage-report-2026-12-01.md).
 *
 * There are three tiers. A logged-in user is counted by name (200 an hour). An
 * anonymous visitor is counted by address (20 an hour), unless the address
 * belongs to Google Cloud, where bulk crawlers run: a very heavy tier of 2 an
 * hour (controller/network/cloud-ranges.js). A logged-in user is never in the
 * cloud tier, whatever their address.
 *
 * The limits are set in the admin page and kept in the `settings` collection
 * (`_id: 'downloadLimits'`). Until one is set, it comes from the environment
 * (DOWNLOADS_PER_HOUR_ANONYMOUS, DOWNLOADS_PER_HOUR_USER,
 * DOWNLOADS_PER_HOUR_CLOUD) or is the default above. 0 means no limit. The
 * counts are kept in memory: a restart clears them.
 */

const { visitor } = require('neuroweblab');
const { isCloudAddress } = require('../network/cloud-ranges');

const HOUR = 3600 * 1000;
const DEFAULTS = { anonymous: 20, user: 200, cloud: 2 };
const ENVIRONMENT = { anonymous: 'DOWNLOADS_PER_HOUR_ANONYMOUS', user: 'DOWNLOADS_PER_HOUR_USER', cloud: 'DOWNLOADS_PER_HOUR_CLOUD' };
const SETTINGS_ID = 'downloadLimits';
// when more clients than this are counted, the idle ones are forgotten
const SWEEP_ABOVE = 10000;

// when each client started its downloads in the last hour
const starts = new Map();
let stored = {};

const isLimit = (value) => Number.isInteger(value) && value >= 0;

/**
 * The limits in force
 * @returns {{anonymous: number, user: number, cloud: number}} Downloads an hour; 0 for none
 */
const limits = () => {
  const result = {};
  for (const kind of Object.keys(DEFAULTS)) {
    const fromEnvironment = process.env[ENVIRONMENT[kind]];
    const number = Number(fromEnvironment);
    if (isLimit(stored[kind])) {
      result[kind] = stored[kind];
    } else if (fromEnvironment && isLimit(number)) {
      result[kind] = number;
    } else {
      result[kind] = DEFAULTS[kind];
    }
  }

  return result;
};

/**
 * Forget the clients that have not started a download for an hour
 * @param {number} [now] The time, in ms
 * @returns {void}
 */
const sweep = (now = Date.now()) => {
  for (const [key, times] of starts) {
    if (times[times.length - 1] <= now - HOUR) { starts.delete(key); }
  }
};

const tierOf = (req, user) => {
  if (user) { return 'user'; }

  return isCloudAddress(req.ip) ? 'cloud' : 'anonymous';
};

/**
 * Count a new download of a client, if it may start one
 * @param {object} req Express request
 * @param {number} [now] The time, in ms
 * @returns {number} 0 if the client may start it (and it is counted), else the
 * seconds to wait
 */
const take = (req, now = Date.now()) => {
  const user = visitor(req);
  const key = user ? `user:${user}` : `ip:${req.ip}`;
  const limit = limits()[tierOf(req, user)];
  if (limit === 0) { return 0; }

  const times = (starts.get(key) || []).filter((time) => time > now - HOUR);
  if (times.length >= limit) {
    starts.set(key, times);

    return Math.ceil((times[times.length - limit] + HOUR - now) / 1000);
  }
  times.push(now);
  starts.set(key, times);
  if (starts.size > SWEEP_ABOVE) { sweep(now); }

  return 0;
};

/**
 * Read the limits kept in the database
 * @param {object} db The native MongoDB database
 * @returns {Promise<void>} Once they are in force
 */
const load = async (db) => {
  const doc = await db.collection('settings').findOne({ _id: SETTINGS_ID });
  stored = {};
  for (const kind of Object.keys(DEFAULTS)) {
    if (doc && isLimit(doc[kind])) { stored[kind] = doc[kind]; }
  }
};

/**
 * Set the limits, and keep them in the database
 * @param {object} db The native MongoDB database
 * @param {{anonymous: number, user: number, cloud: number}} values Downloads an hour; 0 for none.
 * `cloud` may be left out (older clients): it then keeps its current value
 * @param {string} username Who sets them
 * @returns {Promise<{anonymous: number, user: number, cloud: number}>} The limits in force
 */
const save = async (db, values, username) => {
  const set = {};
  for (const kind of Object.keys(DEFAULTS)) {
    if (kind === 'cloud' && typeof values.cloud === 'undefined') {
      set.cloud = limits().cloud;
      continue;
    }
    if (!isLimit(values[kind])) { throw Object.assign(new Error(`The limit for ${kind} must be a whole number, 0 or more`), { status: 400 }); }
    set[kind] = values[kind];
  }
  await db.collection('settings').updateOne({ _id: SETTINGS_ID }, { $set: { ...set, modifiedBy: username, modified: new Date() } }, { upsert: true });
  stored = set;

  return limits();
};

/**
 * Forget the counts and the limits set (for tests)
 * @returns {void}
 */
const reset = () => {
  starts.clear();
  stored = {};
};

module.exports = { take, limits, load, save, sweep, reset, size: () => starts.size, DEFAULTS };
