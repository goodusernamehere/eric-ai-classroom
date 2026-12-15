/**
 * This deployment's DeepSeek configuration.
 *
 * `openmaic.yml` refuses to start when a `${VAR}` it names is empty. The
 * published app must still load before `DEEPSEEK_API_KEY` is set, and must
 * use that key as soon as it is present, without a new publish. While
 * `OPENMAIC_HOSTED_DEEPSEEK=1`, the process reads
 * `config/openmaic.pending.yml` until the key is set and
 * `config/openmaic.deepseek.yml` after that. `deploymentConfig` reloads when
 * the key appears or disappears.
 */
import fs from 'node:fs';
import path from 'node:path';

export const HOSTED_DEEPSEEK_ENV = 'OPENMAIC_HOSTED_DEEPSEEK';
export const DEEPSEEK_API_KEY_ENV = 'DEEPSEEK_API_KEY';

const PENDING_FILE = 'config/openmaic.pending.yml';
const DEEPSEEK_FILE = 'config/openmaic.deepseek.yml';

/** `'set'`, `'unset'`, or null when this process is not the hosted copy. */
export function hostedDeepseekKeyState(
  env: NodeJS.ProcessEnv = process.env,
): 'set' | 'unset' | null {
  if (env[HOSTED_DEEPSEEK_ENV] !== '1') return null;
  return env[DEEPSEEK_API_KEY_ENV]?.trim() ? 'set' : 'unset';
}

/**
 * Point `OPENMAIC_CONFIG` at the file that matches the key. An operator who
 * set `OPENMAIC_CONFIG` to some other path keeps it. No-op unless the hosted
 * flag is on and both files are present, so upstream checkouts are unchanged.
 */
export function selectHostedDeepseekConfig(
  env: NodeJS.ProcessEnv = process.env,
  cwd: string = process.cwd(),
): void {
  if (env[HOSTED_DEEPSEEK_ENV] !== '1') return;
  const pending = path.resolve(cwd, PENDING_FILE);
  const deepseek = path.resolve(cwd, DEEPSEEK_FILE);
  if (!fs.existsSync(pending) || !fs.existsSync(deepseek)) return;
  const current = env.OPENMAIC_CONFIG?.trim();
  if (current && current !== PENDING_FILE && current !== DEEPSEEK_FILE) return;
  env.OPENMAIC_CONFIG = env[DEEPSEEK_API_KEY_ENV]?.trim() ? DEEPSEEK_FILE : PENDING_FILE;
}
