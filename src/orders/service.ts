// The order service: checkout, the staff side and the customer's history,
// composed into one object. Telegram is reached only through `Sender`.
import type { CartService } from '../cart/service.ts';
import { createCheckout, type Checkout } from './checkout.ts';
import { createHistory, type History } from './history.ts';
import { createStaff, type Staff } from './staff.ts';
import type { OrderServiceDeps } from './types.ts';

export type { ChatInfo, MessageInput, OrderServiceDeps, Sender } from './types.ts';

export interface OrderService extends Checkout, Staff, History {}

export function createOrderService(deps: OrderServiceDeps, cart: CartService): OrderService {
  const staff = createStaff(deps);
  const checkout = createCheckout(deps, cart, staff);
  const history = createHistory(deps, staff);
  return { ...checkout, ...staff, ...history };
}
