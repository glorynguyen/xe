import { spawnSync } from 'node:child_process';

const baseSha = process.env.GITHUB_BASE_SHA;

function runYarn(args) {
  const result = spawnSync('yarn', args, { stdio: 'inherit' });
  if (result.error) {
    console.error('Unable to start Yarn:', result.error.message);
    process.exit(1);
  }
  process.exit(result.status ?? 1);
}

function git(args) {
  return spawnSync('git', args, { encoding: 'utf8' });
}

function runFull(reason) {
  console.log(`[unit-tests] Running the full suite: ${reason}`);
  runYarn(['test:unit']);
}

if (!baseSha || !/^[0-9a-f]{40}$/i.test(baseSha)) {
  runFull('the pull request base SHA is missing or invalid');
}

const baseExists = git(['cat-file', '-e', `${baseSha}^{commit}`]);
if (baseExists.status !== 0) {
  runFull('the base commit is not available in the checkout');
}

const diff = git(['diff', '--name-status', '--diff-filter=ACDMRT', `${baseSha}...HEAD`]);
if (diff.status !== 0) {
  runFull('Git could not determine the changed files');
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
  runFull('the change set is empty or could not be determined');
}

if (changedEntries.some(({ status }) => status.startsWith('D') || status.startsWith('R'))) {
  runFull('a file was deleted or renamed, so the current import graph may not represent its previous dependencies');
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
];

const fullTrigger = changedFiles.find((file) =>
  fullSuiteTriggers.some((pattern) => pattern.test(file)),
);

if (fullTrigger) {
  runFull(`shared test/runtime configuration changed (${fullTrigger})`);
}

const isDocumentation = (file) =>
  file.startsWith('docs/') ||
  file.toLowerCase().endsWith('.md');

if (changedFiles.every(isDocumentation)) {
  console.log('[unit-tests] Skipping unit tests: documentation-only change.');
  process.exit(0);
}

const nonSourceFile = changedFiles.find((file) => !file.startsWith('src/'));
if (nonSourceFile) {
  runFull(`a non-source file changed outside the documentation-only allowlist (${nonSourceFile})`);
}

console.log(
  `[unit-tests] Running tests affected by ${changedFiles.length} changed source file(s), relative to ${baseSha.slice(0, 7)}.`,
);
runYarn(['test:unit', '--changed', baseSha, '--passWithNoTests']);
