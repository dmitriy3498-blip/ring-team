export function formatBytes(bytes: number | null | undefined): string {
  const value = Number(bytes || 0);
  if (!Number.isFinite(value) || value <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  const index = Math.min(units.length - 1, Math.floor(Math.log(value) / Math.log(1024)));
  const amount = value / Math.pow(1024, index);
  return `${amount >= 100 || index === 0 ? amount.toFixed(0) : amount.toFixed(1)} ${units[index]}`;
}

export function formatTraffic(used: number | null | undefined, limit: number | null | undefined): string {
  const usedText = formatBytes(used);
  if (!limit || Number(limit) <= 0) return `${usedText} / ∞`;
  return `${usedText} / ${formatBytes(limit)}`;
}
