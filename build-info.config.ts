// ビルド時に埋め込むバージョン情報（診断画面に表示）
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

function gitSha(): string {
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return process.env.GITHUB_SHA?.slice(0, 7) ?? 'local';
  }
}
const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

export const APP_DEFINES = {
  __APP_VERSION__: JSON.stringify(`${pkg.version}+${gitSha()}`),
  __BUILD_TIME__: JSON.stringify(new Date().toISOString().replace(/\.\d+Z$/, 'Z')),
};
