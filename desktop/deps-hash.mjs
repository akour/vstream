// Prints a hash of the dependencies in package-lock.json, ignoring vStream's own version
// number (it changes with every release), so installers only reinstall when a dependency changed.
import crypto from 'node:crypto';
import fs from 'node:fs';
const lock = JSON.parse(fs.readFileSync(process.argv[2] || 'package-lock.json', 'utf8'));
delete lock.version;
if (lock.packages?.['']) delete lock.packages[''].version;
process.stdout.write(crypto.createHash('sha256').update(JSON.stringify(lock)).digest('hex'));
