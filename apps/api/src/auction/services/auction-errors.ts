import {
  BadRequestException,
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { type BidDecision, validPrice } from '../domain/bidding';

export function conflict(code: string, message: string, details?: object): never {
  throw new ConflictException({ code, message, details });
}

export function validatePrice(value: unknown) {
  if (!validPrice(value)) throw new BadRequestException('Недопустимая сумма');
}

export function rejectBid(decision: Extract<BidDecision, { accepted: false }>): never {
  const messages = {
    BIDDING_CLOSED: 'Приём ставок завершён',
    NOT_STARTED: 'Торги ещё не начались',
    ALREADY_LEADING: 'Ваша компания уже лидирует',
    PRICE_LIMIT_REACHED: 'Достигнут предел цены',
    BID_TOO_LOW: 'Ставка ниже минимума',
    INSUFFICIENT_FUNDS: 'Недостаточно доступных средств',
  };
  const { code } = decision;
  if (code === 'INSUFFICIENT_FUNDS')
    throw new UnprocessableEntityException({ code, message: messages[code] });
  conflict(code, messages[code], code === 'BID_TOO_LOW' ? decision.details : undefined);
}
