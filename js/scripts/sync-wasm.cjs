#!/usr/bin/env node

const fs = require('fs');
const path = require('path');

const projectDir = __dirname ? path.resolve(__dirname, '..') : path.resolve('..');
const sourceDir = path.join(projectDir, 'wasm');
const distDir = path.join(projectDir, 'dist');
const targetDir = path.join(distDir, 'wasm');

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function copyRecursive(src, dest) {
  const stats = fs.statSync(src);
  if (stats.isDirectory()) {
    ensureDir(dest);
    const entries = fs.readdirSync(src);
    for (const entry of entries) {
      copyRecursive(path.join(src, entry), path.join(dest, entry));
    }
    return;
  }
  fs.copyFileSync(src, dest);
}

function main() {
  if (!fs.existsSync(sourceDir)) {
    console.warn(`[sync-wasm] Source directory not found: ${sourceDir}`);
    return;
  }
  ensureDir(distDir);
  ensureDir(targetDir);
  copyRecursive(sourceDir, targetDir);
  console.log(`[sync-wasm] Copied wasm artifacts to ${path.relative(projectDir, targetDir)}`);
}

main();
