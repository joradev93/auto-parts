// Step logic of an order draft, without DB or Telegram: given the draft and
// what the customer did, returns the new draft and which question to show.
//
// A draft has three fields (quantity, phone, address). After every input the
// draft moves to the first empty field; when none is empty it is at the
// summary ('confirm'). Editing a field clears it, so the same rule leads the
// customer to that question and back to the summary.
import type { DraftStep } from './order-store.ts';

export type DraftField = 'qty' | 'phone' | 'address';

export interface Draft {
  status: DraftStep;
  qty: number | null;
  phone: string | null;
  address: string | null;
}

export type FlowInput =
  | { kind: 'qtyButton'; qty: number }
  | { kind: 'qtyOther' }
  | { kind: 'text'; text: string }
  | { kind: 'contact'; phone: string }
  | { kind: 'nonText' }
  | { kind: 'edit' }
  | { kind: 'editField'; field: DraftField }
  | { kind: 'back' };

export type Prompt =
  | 'askQty'
  | 'askQtyNumber'
  | 'qtyTooMany'
  | 'askContact'
  | 'badPhone'
  | 'askAddress'
  | 'badAddress'
  | 'summary'
  | 'editMenu';

export interface FlowStep {
  draft: Draft;
  prompt: Prompt;
  /** True when this input set the phone: the contact reply keyboard must go. */
  phoneAccepted: boolean;
}

export const MAX_QTY = 99;
const MIN_ADDRESS = 5;
const MAX_ADDRESS = 300;

export function nextStatus(d: Omit<Draft, 'status'>): DraftStep {
  if (d.qty === null) return 'qty';
  if (d.phone === null) return 'contact';
  if (d.address === null) return 'address';
  return 'confirm';
}

export function promptFor(status: DraftStep): Prompt {
  return ({ qty: 'askQty', contact: 'askContact', address: 'askAddress', confirm: 'summary' } as const)[status];
}

/** A whole number 1–99, nothing else. */
export function parseQty(text: string): number | null {
  const t = text.trim();
  if (!/^\d{1,2}$/.test(t)) return null;
  const n = Number(t);
  return n >= 1 && n <= MAX_QTY ? n : null;
}

/** Phone without spaces, dashes and brackets: optional "+", then 8–15 digits. */
export function parsePhone(text: string): string | null {
  const cleaned = text.replace(/[\s\-()]/g, '');
  return /^\+?\d{8,15}$/.test(cleaned) ? cleaned : null;
}

export function parseAddress(text: string): string | null {
  const t = text.trim();
  return t.length >= MIN_ADDRESS && t.length <= MAX_ADDRESS ? t : null;
}

const stay = (d: Draft, prompt: Prompt): FlowStep => ({ draft: d, prompt, phoneAccepted: false });

/** Moves to the next missing field after changing some fields. */
function advance(d: Draft, change: Partial<Omit<Draft, 'status'>>, phoneAccepted = false): FlowStep {
  const fields = { qty: d.qty, phone: d.phone, address: d.address, ...change };
  const status = nextStatus(fields);
  return { draft: { status, ...fields }, prompt: promptFor(status), phoneAccepted };
}

function setQty(d: Draft, qty: number, stockQty: number): FlowStep {
  // The exact stock is never shown, only "not that many".
  return qty > stockQty ? stay(d, 'qtyTooMany') : advance(d, { qty });
}

/**
 * Applies one customer input to the draft. Returns null for a button that does
 * not belong to the draft's current step (an old message): nothing changes.
 */
export function applyInput(d: Draft, input: FlowInput, stockQty: number): FlowStep | null {
  switch (input.kind) {
    case 'qtyButton':
      return d.status === 'qty' ? setQty(d, input.qty, stockQty) : null;
    case 'qtyOther':
      return d.status === 'qty' ? stay(d, 'askQtyNumber') : null;
    case 'edit':
      return d.status === 'confirm' ? stay(d, 'editMenu') : null;
    case 'back':
      return d.status === 'confirm' ? stay(d, 'summary') : null;
    case 'editField':
      return d.status === 'confirm' ? advance(d, { [input.field]: null }) : null;
    case 'nonText':
      return stay(d, promptFor(d.status));
    case 'contact':
      return d.status === 'contact' ? advance(d, { phone: input.phone }, true) : stay(d, promptFor(d.status));
    case 'text':
      return applyText(d, input.text, stockQty);
  }
}

function applyText(d: Draft, text: string, stockQty: number): FlowStep {
  switch (d.status) {
    case 'qty': {
      const qty = parseQty(text);
      return qty === null ? stay(d, 'askQty') : setQty(d, qty, stockQty);
    }
    case 'contact': {
      const phone = parsePhone(text);
      return phone === null ? stay(d, 'badPhone') : advance(d, { phone }, true);
    }
    case 'address': {
      const address = parseAddress(text);
      return address === null ? stay(d, 'badAddress') : advance(d, { address });
    }
    case 'confirm':
      return stay(d, 'summary');
  }
}
