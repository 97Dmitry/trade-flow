import { createClient, type Schema } from './client';
const api = createClient();
const params = { id: 'example' };
const example: Promise<Schema['Receipt']> = api('post', '/auctions/{id}/bids', {
  params,
  body: { amountMinor: '100' },
});
void example;
// @ts-expect-error суммы в JSON передаются строками
api('post', '/auctions/{id}/bids', { params, body: { amountMinor: 100 } });
// @ts-expect-error этот метод отсутствует
api('patch', '/wallet', {});
// @ts-expect-error в пути нужен id
api('get', '/auctions/{id}', {});
// @ts-expect-error недопустимый фильтр
api('get', '/auctions', { query: { phase: 'SOLD' } });
