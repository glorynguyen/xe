# Pull request unit-test selection

Pull request CI uses Vitest's `--changed` mode to run unit tests whose module dependency graph includes changed source files. The comparison baseline is the pull request's base commit SHA, not the previous commit on the feature branch.

The selector is intentionally conservative:

- Run the full unit suite if the base SHA is unavailable, Git cannot calculate the diff, or the change set is empty.
- Run the full suite when a file is deleted or renamed, or when shared test/runtime configuration changes (`.github/**`, environment files, `package.json`, `yarn.lock`, Yarn config, Vite/Vitest config, TypeScript config, test setup, or the selector itself).
- Run the full suite for changes outside `src/**`, except documentation-only changes.
- Skip unit tests for documentation-only changes.
- For source-only changes, run Vitest with `--changed <base-sha>`. `--passWithNoTests` permits source changes that do not currently have a directly related unit test; type checking, lint, build, and the browser integration tests still run independently.

The production deployment workflow deliberately continues to run the **full unit suite with coverage**. This keeps the optimized PR feedback loop separate from the full regression and coverage gate on the main branch.

## Safety boundary

Vitest selects related tests through its module dependency graph. This is not a substitute for integration tests, and it cannot infer dependencies that are invisible to the module graph (for example, external runtime resources). Changes to shared setup/configuration therefore use the full-suite fallback. When introducing a new global test dependency or runtime configuration file, add it to the selector's `fullSuiteTriggers` list.

The selector fails closed: uncertainty about the diff or a non-source change results in the full suite rather than a narrower selection.
