export { clock, remaining } from "./model/auction-clock";
export { readAuction } from "./api/auction-queries";

export const phases = {
  DRAFT: "Черновик",
  LIVE: "Идут торги",
  SCHEDULED: "Запланирован",
  SETTLING: "Подводим итоги",
  SOLD: "Продан",
  UNSOLD: "Без ставок",
  CANCELLED: "Отменён",
};
