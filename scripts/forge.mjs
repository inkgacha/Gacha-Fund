// Runs the forge that npm installed, or the one on PATH.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { root } from './plan.mjs';
const bundled = path.join(root, 'node_modules', '@foundry-rs', 'forge-win32-amd64', 'bin', 'forge.exe');
process.exit(spawnSync(fs.existsSync(bundled) ? bundled : 'forge', process.argv.slice(2), { stdio: 'inherit', cwd: root }).status ?? 1);
