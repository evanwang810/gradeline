'use strict';
/*
 * Builds public/towns.json, the list behind "search your district by town name".
 * StudentVUE's district finder only accepts ZIP codes, so the page turns a town into one of
 * its ZIP codes first. Source: the GeoNames US postal code file (CC BY 4.0, geonames.org),
 * https://download.geonames.org/export/zip/US.zip. Unzip it and run:
 *
 *   node tools/make-towns.js path/to/US.txt
 *
 * Output: { "WA": "Bellevue:98004;Redmond:98052;...", ... }, one ZIP per town (the first listed).
 */
const fs = require('node:fs');
const path = require('node:path');

const src = process.argv[2];
if (!src) throw new Error('Give the path to US.txt');
const byState = new Map();
let rows = 0;
for (const line of fs.readFileSync(src, 'utf8').split(/\r?\n/)) {
  const f = line.split('\t');
  if (f.length < 5 || f[0] !== 'US') continue;
  const zip = f[1].trim();
  const town = f[2].trim().replace(/[:;]/g, ' ');
  const st = f[4].trim().toUpperCase();
  if (!/^\d{5}$/.test(zip) || !town || !/^[A-Z]{2}$/.test(st)) continue;
  rows += 1;
  if (!byState.has(st)) byState.set(st, new Map());
  const towns = byState.get(st);
  if (!towns.has(town)) towns.set(town, zip);
}
const out = {};
let count = 0;
for (const st of [...byState.keys()].sort()) {
  const towns = [...byState.get(st)].sort((a, b) => a[0].localeCompare(b[0]));
  count += towns.length;
  out[st] = towns.map(([t, z]) => `${t}:${z}`).join(';');
}
const file = path.join(__dirname, '..', 'public', 'towns.json');
fs.writeFileSync(file, JSON.stringify(out));
console.log(`${rows} postal codes -> ${count} towns in ${byState.size} states/territories, ${fs.statSync(file).size} bytes`);
