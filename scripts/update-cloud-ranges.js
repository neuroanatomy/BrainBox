#!/usr/bin/env node
'use strict';

// Refreshes controller/network/google-cloud-ranges.json from Google's
// published list of Cloud address ranges (needs network access).

const fs = require('fs').promises;
const path = require('path');
const https = require('https');

const url = 'https://www.gstatic.com/ipranges/cloud.json';
const target = path.join(__dirname, '../controller/network/google-cloud-ranges.json');

https.get(url, (res) => {
  const chunks = [];
  res.on('data', (chunk) => chunks.push(chunk));
  res.on('end', async () => {
    try {
      if (res.statusCode !== 200) { throw new Error(`HTTP ${res.statusCode}`); }
      const list = JSON.parse(Buffer.concat(chunks).toString());
      const prefixes = list.prefixes.map((p) => p.ipv4Prefix || p.ipv6Prefix).filter(Boolean)
        .sort();
      if (prefixes.length < 100) { throw new Error(`only ${prefixes.length} ranges: refusing to use it`); }
      await fs.writeFile(target, JSON.stringify({ source: url, syncToken: list.syncToken, creationTime: list.creationTime, prefixes }) + '\n');
      console.log(`${prefixes.length} ranges, list of ${list.creationTime}`);
    } catch (err) {
      console.error('Cannot update the ranges:', err.message);
      process.exitCode = 1;
    }
  });
}).on('error', (err) => {
  console.error('Cannot update the ranges:', err.message);
  process.exitCode = 1;
});
