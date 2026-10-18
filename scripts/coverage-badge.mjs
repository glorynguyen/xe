// Writes a shields.io endpoint badge from coverage/coverage-summary.json.
// Only the line-coverage percentage is emitted, so the output is safe to host publicly.
// Usage: node scripts/coverage-badge.mjs [outFile]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const summaryPath = 'coverage/coverage-summary.json';
const outFile = process.argv[2] ?? 'dist/coverage/badge.json';

const { total } = JSON.parse(readFileSync(summaryPath, 'utf8'));
const pct = total.lines.pct;

const color =
  pct >= 90
    ? 'brightgreen'
    : pct >= 80
      ? 'green'
      : pct >= 70
        ? 'yellowgreen'
        : pct >= 60
          ? 'yellow'
          : pct >= 50
            ? 'orange'
            : 'red';

const badge = {
  schemaVersion: 1,
  label: 'coverage',
  message: `${Math.round(pct * 10) / 10}%`,
  color,
};

mkdirSync(dirname(outFile), { recursive: true });
writeFileSync(outFile, `${JSON.stringify(badge)}\n`);
console.log(`Coverage badge written to ${outFile}: ${badge.message}`);
