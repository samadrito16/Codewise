import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const live = process.argv.includes('--live');
const script = fileURLToPath(new URL(live ? '../tests/ai/runEditorEvaluation.ts' : '../tests/editorEval.test.ts', import.meta.url));
const result = spawnSync(process.execPath, [require.resolve('tsx/cli'), ...(!live ? ['--test'] : []), script], { stdio: 'inherit' });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
