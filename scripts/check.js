import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

let failed = false;
for (const directory of ['src', 'public', 'scripts', 'test']) {
  for (const file of readdirSync(directory).filter(name => name.endsWith('.js'))) {
    const result = spawnSync(process.execPath, ['--check', `${directory}/${file}`], { stdio: 'inherit' });
    if (result.status !== 0) failed = true;
  }
}
if (failed) process.exit(1);
console.log('JavaScript syntax checks passed.');
