#!/usr/bin/env node
// Cut a release: bump the version of the front-end and the API together,
// add a CHANGELOG entry, commit, and create the annotated vX.Y.Z tag.
//
//   node scripts/bump-version.mjs patch|minor|major|X.Y.Z
//   git push origin main --follow-tags      <- this triggers the deploy
//
// Nothing is pushed by this script, so a release can still be inspected
// (git show) or undone (git tag -d vX.Y.Z && git reset --hard HEAD~1).

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const fail = (message) => {
  console.error(`bump-version: ${message}`);
  process.exit(1);
};

const PACKAGES = ['front-end', 'server'];
const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;

const readJson = (file) => JSON.parse(readFileSync(join(root, file), 'utf8'));
const writeJson = (file, data) => writeFileSync(join(root, file), `${JSON.stringify(data, null, 2)}\n`);

const arg = process.argv[2];
if (!arg) fail('usage: node scripts/bump-version.mjs patch|minor|major|X.Y.Z');

if (git('status', '--porcelain', '--untracked-files=no')) {
  fail('commit or stash your changes first; the release commit must contain only the version bump.');
}
const branch = git('rev-parse', '--abbrev-ref', 'HEAD');
if (branch !== 'main') fail(`releases are cut from main (you are on ${branch}).`);

const versions = PACKAGES.map((dir) => readJson(`${dir}/package.json`).version);
if (new Set(versions).size !== 1) {
  fail(`front-end (${versions[0]}) and server (${versions[1]}) versions differ; align them by passing an explicit X.Y.Z.`);
}
const current = versions[0];

let next;
if (SEMVER.test(arg)) {
  next = arg;
} else {
  const [, major, minor, patch] = current.match(SEMVER).map(Number);
  next = {
    major: `${major + 1}.0.0`,
    minor: `${major}.${minor + 1}.0`,
    patch: `${major}.${minor}.${patch + 1}`
  }[arg];
  if (!next) fail(`unknown bump "${arg}"; use patch, minor, major or X.Y.Z.`);
}

const tag = `v${next}`;
if (git('tag', '--list', tag)) fail(`tag ${tag} already exists.`);

for (const dir of PACKAGES) {
  const pkg = readJson(`${dir}/package.json`);
  pkg.version = next;
  writeJson(`${dir}/package.json`, pkg);

  const lockFile = `${dir}/package-lock.json`;
  const lock = readJson(lockFile);
  lock.version = next;
  if (lock.packages?.['']) lock.packages[''].version = next;
  writeJson(lockFile, lock);
}

// CHANGELOG: commit subjects since the previous tag (merges and earlier
// release commits skipped).
let previousTag = '';
try {
  previousTag = git('describe', '--tags', '--abbrev=0', '--match', 'v*');
} catch {
  // first release: no earlier tag
}
const range = previousTag ? `${previousTag}..HEAD` : 'HEAD';
const subjects = git('log', range, '--no-merges', '--invert-grep', '--grep=^chore(release):', '--pretty=format:- %s (%h)');
const today = new Date().toISOString().slice(0, 10);
const entry = `## ${tag} — ${today}\n\n${subjects || '- Maintenance release'}\n`;

const changelogPath = join(root, 'CHANGELOG.md');
const header = '# Changelog\n\nReleases are cut with `node scripts/bump-version.mjs` and deployed by pushing the tag.\n';
const existing = existsSync(changelogPath) ? readFileSync(changelogPath, 'utf8') : '';
// Keep earlier entries (everything from the first "## " heading on), newest first.
const firstEntry = existing.indexOf('\n## ');
const olderEntries = firstEntry === -1 ? '' : `\n${existing.slice(firstEntry + 1)}`;
writeFileSync(changelogPath, `${header}\n${entry}${olderEntries}`);

git('add', 'CHANGELOG.md', ...PACKAGES.flatMap((dir) => [`${dir}/package.json`, `${dir}/package-lock.json`]));
git('commit', '-m', `chore(release): ${tag}`);
git('tag', '-a', tag, '-m', `Release ${tag}\n\n${subjects}`);

console.log(`\nReleased ${current} -> ${next} (tag ${tag}).`);
console.log('Push to deploy:  git push origin main --follow-tags');
