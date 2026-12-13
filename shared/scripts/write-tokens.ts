// Writes theme/tokens.json from the TypeScript tokens.
// Run with --check to fail instead of writing when the file is out of date.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { tokens } from '../theme/index';

const target = fileURLToPath(new URL('../theme/tokens.json', import.meta.url));
const json = `${JSON.stringify(tokens, null, 2)}\n`;

if (process.argv.includes('--check')) {
  const current = readFileSync(target, 'utf8').replace(/\r\n/g, '\n');
  if (current !== json) {
    console.error('theme/tokens.json is out of date. Run: npm run tokens');
    process.exitCode = 1;
  }
} else {
  writeFileSync(target, json);
}
