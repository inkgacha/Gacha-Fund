import { formatUnits, parseUnits } from 'viem';
export const usd = (v: bigint) => {
  const n = Number(formatUnits(v, 6));
  return `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: n > 0 && n < 0.01 ? 6 : 2 })}`;
};
export const ether = (v: bigint) => `${Number(formatUnits(v, 18)).toLocaleString('en-US', { maximumFractionDigits: 5 })} ETH`;
export const coins = (v: bigint) => Math.round(Number(formatUnits(v, 18))).toLocaleString('en-US');
export const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
export const units = (s: string) => { try { const v = parseUnits(s.trim() || '0', 6); return v < 0n ? 0n : v; } catch { return 0n; } };
export const span = (s: number) => {
  if (!Number.isFinite(s)) return 'no end';
  if (s <= 0) return '0 min';
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return d ? `${d} d${h ? ` ${h} h` : ''}` : h ? `${h} h${m ? ` ${m} min` : ''}` : m ? `${m} min` : `${Math.floor(s)} s`;
};
