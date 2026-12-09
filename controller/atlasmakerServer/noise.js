'use strict';

/**
 * Random noise that stands in for the data of the clients we do not serve: the
 * anonymous crawlers on Google Cloud addresses (docs/cloud-crawler-treatment.md).
 * Noise costs less than the real data: slices come from a few pre-drawn
 * images, and an atlas is a short random tile repeated, which gzip packs into
 * a few KB without the atlas ever being held in memory.
 */

const crypto = require('crypto');
const zlib = require('zlib');
const jpeg = require('jpeg-js');

const SLICE_VARIANTS = 4;
const SLICE_QUALITY = 60;
const MAX_SIZES = 50;
const TILE = 16 * 1024; // within gzip's 32 KB window: repeats cost nothing
const CHUNK = 1024 * 1024;

const slices = new Map();

const encodeNoise = (width, height) => {
  const frame = Buffer.alloc(width * height * 4, 0xFF);
  const grey = crypto.randomBytes(width * height);
  for (let i = 0; i < grey.length; i += 1) {
    frame[4 * i] = grey[i];
    frame[4 * i + 1] = grey[i];
    frame[4 * i + 2] = grey[i];
  }

  return jpeg.encode({ data: frame, width, height }, SLICE_QUALITY).data;
};

/**
 * @param {number} width Width in pixels
 * @param {number} height Height in pixels
 * @returns {Buffer} A JPEG of grey noise (one of a few for that size, picked at random)
 */
const noiseSlice = (width, height) => {
  const key = `${width}x${height}`;
  let variants = slices.get(key);
  if (!variants) {
    if (slices.size >= MAX_SIZES) { slices.clear(); }
    variants = [];
    slices.set(key, variants);
  }
  const index = crypto.randomInt(SLICE_VARIANTS);
  if (!variants[index]) {
    variants[index] = encodeNoise(width, height);
  }

  return variants[index];
};

/**
 * @param {number} length Number of bytes of voxel data
 * @returns {Promise<Buffer>} Gzipped random bytes of that length
 */
const noiseGzip = (length) => new Promise((resolve, reject) => {
  const gzip = zlib.createGzip();
  const chunks = [];
  gzip.on('data', (chunk) => chunks.push(chunk));
  gzip.on('end', () => resolve(Buffer.concat(chunks)));
  gzip.on('error', reject);
  const tile = crypto.randomBytes(TILE);
  const chunk = Buffer.alloc(CHUNK);
  for (let offset = 0; offset < CHUNK; offset += TILE) { tile.copy(chunk, offset); }
  let left = length;
  while (left > 0) {
    gzip.write(left >= CHUNK ? chunk : chunk.subarray(0, left));
    left -= CHUNK;
  }
  gzip.end();
});

module.exports = { noiseSlice, noiseGzip };
