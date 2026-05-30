#!/usr/bin/env node
/**
 * Creates config.json and staff-users.txt from examples if missing.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { randomBytes } from 'crypto';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

function copyIfMissing(src, dest) {
  if (!fs.existsSync(dest)) {
    fs.copyFileSync(src, dest);
    console.log('Created', dest);
  }
}

copyIfMissing(path.join(root, 'config.example.json'), path.join(root, 'config.json'));
copyIfMissing(path.join(root, 'staff-users.example.txt'), path.join(root, 'staff-users.txt'));

const cfgPath = path.join(root, 'config.json');
if (fs.existsSync(cfgPath)) {
  const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  if (cfg.sessionSecret?.includes('CHANGE_ME')) {
    cfg.sessionSecret = randomBytes(32).toString('hex');
    cfg.bridgeToken = randomBytes(24).toString('hex');
    fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
    console.log('Generated sessionSecret and bridgeToken in config.json');
    console.log('Set the same bridge-token in StaffBridge plugin config.yml');
  }
}

fs.mkdirSync(path.join(root, 'data'), { recursive: true });
console.log('Setup complete. Run: npm start');
