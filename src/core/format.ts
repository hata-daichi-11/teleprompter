/** ms → mm:ss */
export function formatTime(ms: number, withSign = false): string {
  const neg = ms < 0;
  const total = Math.floor(Math.abs(ms) / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  const str = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return neg ? '-' + str : withSign ? '+' + str : str;
}

/** ms → 小数 1 桁の秒表記 */
export function formatSec(ms: number): string {
  return (ms / 1000).toFixed(1) + '秒';
}

/** ms → mm:ss.d（0.1 秒単位で四捨五入） */
export function formatTimeTenths(ms: number): string {
  const t = Math.round(ms / 100);
  return `${formatTime(Math.floor(t / 10) * 1000)}.${t % 10}`;
}
