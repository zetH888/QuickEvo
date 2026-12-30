// Runs the browser tests in two passes. The speed tests (@speed) run afterwards and alone:
// other browsers on the same processor make their timings random.
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const cli = createRequire(import.meta.url).resolve('@playwright/test/cli');
const args = process.argv.slice(2);
for (const pass of [['--grep-invert', '@speed'], ['--grep', '@speed', '--workers=1', '--trace', 'off']]) {
    const { status } = spawnSync(process.execPath, [cli, 'test', ...args, ...pass, '--pass-with-no-tests'], { stdio: 'inherit' });
    if (status !== 0) process.exit(status ?? 1);
}
