import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {LOCK_ATTEMPTS, tryLock} from '../publish.mjs';

function tempRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'tp-lock-'));
}

test('tryLock creates a missing data directory and takes the lock', () => {
  const root = tempRoot();
  const lockDir = path.join(root, 'data', 'refresh.lock.dir');
  try {
    assert.equal(fs.existsSync(path.dirname(lockDir)), false);
    assert.equal(tryLock({lockDir, ci: false}), true);
    assert.equal(fs.readFileSync(path.join(lockDir, 'pid'), 'utf8'), String(process.pid));
  } finally {
    fs.rmSync(root, {recursive: true, force: true});
  }
});

test('tryLock replaces a stale lock whose pid is not alive', () => {
  const root = tempRoot();
  const lockDir = path.join(root, 'data', 'refresh.lock.dir');
  try {
    fs.mkdirSync(lockDir, {recursive: true});
    fs.writeFileSync(path.join(lockDir, 'pid'), '2147483647');
    assert.equal(tryLock({lockDir, ci: false}), true);
    assert.equal(fs.readFileSync(path.join(lockDir, 'pid'), 'utf8'), String(process.pid));
  } finally {
    fs.rmSync(root, {recursive: true, force: true});
  }
});

test('tryLock replaces a lock directory that has no pid file', () => {
  const root = tempRoot();
  const lockDir = path.join(root, 'data', 'refresh.lock.dir');
  try {
    fs.mkdirSync(lockDir, {recursive: true});
    assert.equal(tryLock({lockDir, ci: false}), true);
    assert.equal(fs.readFileSync(path.join(lockDir, 'pid'), 'utf8'), String(process.pid));
  } finally {
    fs.rmSync(root, {recursive: true, force: true});
  }
});

test('tryLock leaves a lock held by a live pid', () => {
  const root = tempRoot();
  const lockDir = path.join(root, 'data', 'refresh.lock.dir');
  try {
    fs.mkdirSync(lockDir, {recursive: true});
    fs.writeFileSync(path.join(lockDir, 'pid'), '4242');
    assert.equal(tryLock({lockDir, ci: false, isAlive: () => true}), false);
    assert.equal(fs.readFileSync(path.join(lockDir, 'pid'), 'utf8'), '4242');
  } finally {
    fs.rmSync(root, {recursive: true, force: true});
  }
});

test('tryLock stops after a few failed recoveries instead of recursing', () => {
  const root = tempRoot();
  const lockDir = path.join(root, 'data', 'refresh.lock.dir');
  let removals = 0;
  try {
    fs.mkdirSync(lockDir, {recursive: true});
    fs.writeFileSync(path.join(lockDir, 'pid'), '1');
    const started = Date.now();
    assert.throws(
      () => tryLock({
        lockDir,
        ci: false,
        maxAttempts: LOCK_ATTEMPTS,
        isAlive: () => false,
        removeLock() {
          removals++;
          throw new Error('lock directory cannot be removed');
        },
      }),
      (err) => {
        assert.equal(err instanceof RangeError, false);
        assert.match(err.message, new RegExp(`after ${LOCK_ATTEMPTS} attempts`));
        const frames = String(err.stack || '').split('\n').filter(line => line.includes('tryLock'));
        assert.ok(frames.length <= 2, err.stack);
        return true;
      },
    );
    assert.equal(removals, LOCK_ATTEMPTS);
    assert.ok(Date.now() - started < 2000);
  } finally {
    fs.rmSync(root, {recursive: true, force: true});
  }
});

test('CI skips the directory lock after creating data/', () => {
  const root = tempRoot();
  const lockDir = path.join(root, 'data', 'refresh.lock.dir');
  try {
    assert.equal(tryLock({lockDir, ci: true}), true);
    assert.equal(fs.existsSync(path.dirname(lockDir)), true);
    assert.equal(fs.existsSync(lockDir), false);
  } finally {
    fs.rmSync(root, {recursive: true, force: true});
  }
});
