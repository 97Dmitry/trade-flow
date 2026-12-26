import { z } from 'zod';
const rubles = z.string().regex(/^(0|[1-9]\d{0,12})([.,]\d{1,2})?$/);
export function minor(value: string) {
  if (!rubles.safeParse(value.trim()).success) return null;
  const [r, k = ''] = value.trim().split(/[.,]/);
  return BigInt(r + k.padEnd(2, '0')).toString();
}
export function decimal(amount?: string | null) {
  if (!amount) return '';
  const n = amount.replace(/^-/, '').padStart(3, '0');
  return (amount.startsWith('-') ? '-' : '') + n.slice(0, -2) + ',' + n.slice(-2);
}
export function money(amount?: string | null) {
  return amount ? decimal(amount).replace(/\B(?=(\d{3})+,)/g, '\u00a0') + ' ₽' : '—';
}
export const date = (value?: string | null) =>
  value ? new Date(value).toLocaleString('ru-RU') : '—';
export const phases = {
  DRAFT: 'Черновик',
  LIVE: 'Идут торги',
  SCHEDULED: 'Запланирован',
  SETTLING: 'Подводим итоги',
  SOLD: 'Продан',
  UNSOLD: 'Без ставок',
  CANCELLED: 'Отменён',
};
export const roles = {
  OWNER: 'Владелец',
  MANAGER: 'Менеджер',
  TRADER: 'Участник торгов',
  VIEWER: 'Наблюдатель',
};
