// The progress sync folder (for example iCloud Drive\KarteiKarte, shared with the Mac and iPhone). Used by main.js and
// the node tests. Asynchronous: iCloud may have to download the file while it is being read.
'use strict';
const fs = require('fs/promises');
const path = require('path');

const FILE = 'progress.json';

/** Which version of the file is there: changes whenever another program replaces it. null = no file. */
async function stampOf(file) {
  try { const s = await fs.stat(file); return `${s.mtimeMs}|${s.size}|${s.ino}`; }
  catch (e) { if (e.code === 'ENOENT') return null; throw e; }
}

/** { state: 'ok'|'missing'|'noAccess'|'notDownloaded'|'unreadable', data, stamp } */
async function readShared(folder) {
  if (!folder) return { state: 'noAccess' };
  try { await fs.readdir(folder); } catch (e) { return { state: 'noAccess' }; }
  const file = path.join(folder, FILE);
  let stamp, text;
  try {
    stamp = await stampOf(file);
    if (stamp == null) return { state: 'missing', stamp: null };
    text = await fs.readFile(file, 'utf8');
  } catch (e) {
    return { state: ['EACCES', 'EPERM'].includes(e.code) ? 'noAccess' : 'notDownloaded' };
  }
  try { return { state: 'ok', data: JSON.parse(text), stamp }; } catch (e) { return { state: 'unreadable' }; }
}

/** Replaces the file in one step, unless it is no longer the version `stamp` that was read. */
async function writeShared(folder, obj, stamp) {
  const file = path.join(folder, FILE), tmp = `${file}.${process.pid}.tmp`;
  try {
    await fs.writeFile(tmp, JSON.stringify(obj));
    if (await stampOf(file) !== (stamp ?? null)) { await fs.rm(tmp, { force: true }); return 'changed'; }
    await fs.rename(tmp, file);
    return 'ok';
  } catch (e) {
    console.error('shared save', e);
    await fs.rm(tmp, { force: true }).catch(() => {});
    return 'failed';
  }
}

module.exports = { readShared, writeShared };
