import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const baseSha = process.env.GITHUB_BASE_SHA;

function runYarn(args) {
  const result = spawnSync('yarn', args, { stdio: 'inherit' });
  if (result.error) {
    console.error('Unable to start Yarn:', result.error.message);
    return 1;
  }
  return result.status ?? 1;
}

function git(args) {
  return spawnSync('git', args, { encoding: 'utf8' });
}

function runFull(reason) {
  console.log(`[unit-tests] Running the full suite: ${reason}`);
  return runYarn(['test:unit']);
}

if (!baseSha || !/^[0-9a-f]{40}$/i.test(baseSha)) {
  process.exit(runFull('the pull request base SHA is missing or invalid'));
}

const baseExists = git(['cat-file', '-e', `${baseSha}^{commit}`]);
if (baseExists.status !== 0) {
  process.exit(runFull('the base commit is not available in the checkout'));
}

const diff = git(['diff', '--name-status', '--diff-filter=ACDMRT', `${baseSha}...HEAD`]);
if (diff.status !== 0) {
  process.exit(runFull('Git could not determine the changed files'));
}

const changedEntries = diff.stdout
  .split('\n')
  .map((line) => line.trim())
  .filter(Boolean)
  .map((line) => {
    const [status, ...paths] = line.split('\t');
    return { status, paths };
  });

if (changedEntries.length === 0) {
  process.exit(runFull('the change set is empty or could not be determined'));
}

if (changedEntries.some(({ status }) => status.startsWith('D') || status.startsWith('R'))) {
  process.exit(
    runFull(
      'a file was deleted or renamed, so the current import graph may not represent its previous dependencies',
    ),
  );
}

const changedFiles = changedEntries.flatMap(({ paths }) => paths);

const fullSuiteTriggers = [
  /^\.github\//,
  /^\.env(?:\.|$)/,
  /^package\.json$/,
  /^yarn\.lock$/,
  /^\.yarnrc(?:\.yml)?$/,
  /^vitest\.config\./,
  /^vite\.config\./,
  /^tsconfig(?:\.[^/]+)?\.json$/,
  /^src\/test\//,
  /^src\/vite-env\.d\.ts$/,
  /^scripts\/run-affected-unit-tests\.mjs$/,
  /^src\/services\/syncService\./,
  /^src\/services\/providers\//,
  /^src\/utils\/migration\./,
];

const fullTrigger = changedFiles.find((file) =>
  fullSuiteTriggers.some((pattern) => pattern.test(file)),
);

if (fullTrigger) {
  process.exit(runFull(`shared test/runtime configuration changed (${fullTrigger})`));
}

const isDocumentation = (file) => file.startsWith('docs/') || file.toLowerCase().endsWith('.md');

if (changedFiles.every(isDocumentation)) {
  console.log('[unit-tests] Skipping unit tests: documentation-only change.');
  process.exit(0);
}

const nonSourceFile = changedFiles.find((file) => !file.startsWith('src/'));
if (nonSourceFile) {
  process.exit(
    runFull(
      `a non-source file changed outside the documentation-only allowlist (${nonSourceFile})`,
    ),
  );
}

console.log(
  `[unit-tests] Running tests affected by ${changedFiles.length} changed source file(s), relative to ${baseSha.slice(0, 7)}.`,
);
const reportDirectory = mkdtempSync(join(tmpdir(), 'xe-affected-unit-tests-'));
const reportPath = join(reportDirectory, 'vitest-report.json');
let testStatus;
let report;

try {
  testStatus = runYarn([
    'test:unit',
    '--changed',
    baseSha,
    '--reporter=default',
    '--reporter=json',
    `--outputFile=${reportPath}`,
  ]);
  if (testStatus === 0) {
    report = JSON.parse(readFileSync(reportPath, 'utf8'));
  }
} finally {
  rmSync(reportDirectory, { recursive: true, force: true });
}

if (testStatus !== 0) {
  process.exit(testStatus);
}
if (!Number.isInteger(report?.numTotalTestSuites)) {
  throw new Error('Vitest did not report the number of selected test suites.');
}
if (report.numTotalTestSuites === 0) {
  process.exit(runFull('Vitest found no tests related to the changed files'));
}
