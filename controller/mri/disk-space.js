'use strict';

/**
 * Scans (downloads and uploads from a URL) leave a reserve free on the disk,
 * for the database, the annotations and the backup: brainbox.pasteur.fr
 * stopped when downloads and the backup filled its disk and MongoDB could not
 * write (docs/disk-full-outage-report-2026-12-01.md).
 *
 * The reserve is MIN_FREE_DISK_GB (in GB, 10 if unset; 0 for none).
 */

const fs = require('fs');
const path = require('path');
const { Transform } = require('stream');

const GB = 1e9;
const DEFAULT_RESERVE_GB = 10;
// while a file is written, the free space is read again after this many bytes
const CHECK_EVERY_BYTES = 16 * 1024 * 1024;

const reserveBytes = () => {
  const value = process.env.MIN_FREE_DISK_GB;
  const gigabytes = Number(value);

  return GB * ((value && Number.isFinite(gigabytes) && gigabytes >= 0) ? gigabytes : DEFAULT_RESERVE_GB);
};

/**
 * The free bytes of the disk that has a directory, or will have it
 * @param {string} dir The directory
 * @returns {Promise<number>} The bytes a user other than root may still write
 */
const freeBytes = async (dir) => {
  try {
    const { bavail, bsize } = await fs.promises.statfs(dir);

    return bavail * bsize;
  } catch (err) {
    if (err.code !== 'ENOENT' || path.dirname(dir) === dir) {
      throw err;
    }

    return freeBytes(path.dirname(dir));
  }
};

/**
 * Check that writing a number of bytes would leave the reserve free
 * @param {string} dir Where they would be written
 * @param {number} [bytes] How many, if known
 * @returns {Promise<void>} Rejects, with status 507, if there is not enough room
 */
const assertRoom = async (dir, bytes) => {
  const free = await freeBytes(dir);
  const reserve = reserveBytes();
  if (free - (bytes || 0) < reserve) {
    console.log(`WARNING: low disk space: ${(free / GB).toFixed(2)} GB free, ${(reserve / GB).toFixed(2)} GB reserved, ${bytes || 'unknown'} bytes to write`);
    throw Object.assign(new Error('Not enough disk space on the server for this file'), { status: 507 });
  }
};

/**
 * A stream that passes a file on while the disk has room for it, and fails once
 * the free space reaches the reserve: for a file of unknown size, and for files
 * written at the same time
 * @param {string} dir Where the file is written
 * @returns {Transform} The stream
 */
const roomLimit = (dir) => {
  let unchecked = CHECK_EVERY_BYTES;

  return new Transform({
    transform (chunk, encoding, callback) {
      unchecked += chunk.length;
      if (unchecked < CHECK_EVERY_BYTES) {
        callback(null, chunk);

        return;
      }
      unchecked = 0;
      assertRoom(dir, chunk.length).then(() => callback(null, chunk), callback);
    }
  });
};

/**
 * A middleware that refuses a request with a file before any of it is written:
 * to come before multer, which writes the file as it arrives
 * @param {Object} req Express request
 * @param {Object} res Express response
 * @param {Function} next The next middleware
 * @returns {Promise<void>} Once passed on, or refused
 */
const requireRoomForUpload = async (req, res, next) => {
  try {
    await assertRoom(path.join(req.dirname, 'public/data'), Number(req.headers['content-length']) || 0);
  } catch (err) {
    // the request is read to its end and dropped, written nowhere: an answer
    // sent before that can be lost, the sender seeing only a broken connection
    req.once('end', () => {
      res.status(err.status || 500).json({ success: false, error: err.status ? err.message : 'Cannot check the disk space' });
    });
    req.resume();

    return;
  }
  next();
};

module.exports = {
  assertRoom,
  roomLimit,
  requireRoomForUpload
};
