'use strict';

/**
 * Whether an address belongs to Google Cloud. Bulk crawlers run there: on 30
 * November 2026, 10 of its addresses downloaded about 2300 scans, and on 9
 * December two of them opened 1000 viewer connections each in a few hours
 * (docs/disk-full-outage-report-2026-12-01.md, docs/cloud-crawler-treatment.md).
 *
 * The ranges are Google's published list, kept in google-cloud-ranges.json:
 * `npm run update-cloud-ranges` refreshes it.
 */

const { BlockList } = require('net');
const ranges = require('./google-cloud-ranges.json');

const list = new BlockList();
for (const prefix of ranges.prefixes) {
  const [address, length] = prefix.split('/');
  list.addSubnet(address, Number(length), address.includes(':') ? 'ipv6' : 'ipv4');
}

/**
 * @param {string} address An IPv4 or IPv6 address, as `req.ip` or a socket give it (IPv4-mapped IPv6 included)
 * @returns {boolean} True if it is a Google Cloud address
 */
const isCloudAddress = (address) => {
  if (typeof address !== 'string' || address === '') { return false; }
  const mapped = (/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i).exec(address);
  const plain = mapped ? mapped[1] : address;
  const type = plain.includes(':') ? 'ipv6' : 'ipv4';
  try {
    return list.check(plain, type);
  } catch (err) {
    return false; // not an address
  }
};

module.exports = { isCloudAddress, prefixCount: ranges.prefixes.length, listDate: ranges.creationTime };
