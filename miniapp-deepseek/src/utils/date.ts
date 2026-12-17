import dayjs from 'dayjs';

type DateValue = string | number | null | undefined;

function toDayjs(value: DateValue) {
  if (value === null || value === undefined || value === '') return dayjs(NaN);
  // Backend timestamps are Unix seconds; dayjs expects milliseconds.
  if (typeof value === 'number' && value < 1e12) return dayjs(value * 1000);
  return dayjs(value);
}

export function formatDate(value: DateValue): string {
  const d = toDayjs(value);
  if (!d.isValid()) return '—';
  return d.format('DD.MM.YYYY');
}

export function formatDateShort(value: DateValue): string {
  const d = toDayjs(value);
  if (!d.isValid()) return '—';
  return d.format('DD.MM');
}

export function formatDateTime(value: DateValue): string {
  const d = toDayjs(value);
  if (!d.isValid()) return '—';
  return d.format('DD.MM.YYYY HH:mm');
}

export function timeAgo(value: DateValue): string {
  const d = toDayjs(value);
  if (!d.isValid()) return '';
  const diff = dayjs().diff(d, 'day');
  if (diff === 0) return 'сегодня';
  if (diff === 1) return 'вчера';
  if (diff < 7) return `${diff} дн назад`;
  return d.format('DD.MM.YYYY');
}