// The customer's car from their VIN, as one line for the AI and as a short
// label for people. Never contains the VIN.
import { modelFamilies } from '../search/model-family.ts';
import { canonicalMake } from '../search/search-by-vehicle.ts';
import { displayMake } from './vin.ts';
import type { ChatVehicle } from './vin-store.ts';
import type { DecodedCar } from './vpic.ts';

/** "Toyota RAV4 2017, 2AR-FE"; unknown parts are left out. */
export function carLabel(car: Pick<DecodedCar, 'make' | 'model' | 'year' | 'engine'>): string {
  const name = [car.make ? displayMake(car.make) : null, car.model, car.year].filter((x) => x !== null && x !== '').join(' ');
  return car.engine ? `${name}, ${car.engine}` : name;
}

/** The line put before the customer's text in the AI message (ends with a newline). */
export function carNote(v: ChatVehicle): string {
  let body: string;
  if (v.status === 'confirmed' || v.status === 'asked') {
    const name = [v.make ? displayMake(v.make) : null, v.model, v.year].filter((x) => x !== null).join(' ');
    const details = [name, v.engine ? `engine ${v.engine}` : null, v.chassis ? `chassis ${v.chassis}` : null].filter(Boolean).join(', ');
    body =
      v.status === 'confirmed'
        ? `Car from the customer's VIN, confirmed: ${details}`
        : `Car decoded from the customer's VIN, not confirmed yet: ${details}`;
  } else {
    const make = v.make ? displayMake(v.make) : 'make unknown';
    body = `Car from the customer's VIN, model unknown: ${make} ${v.year ?? 'year unknown'}`;
  }
  if (v.pendingText && !v.pendingUsed) body += `. Customer's message with the VIN: "${v.pendingText}"`;
  return `[${body}]\n`;
}

/** True when a searched car is the VIN car: same make, a shared model family, same year (if known). */
export function vehicleMatchesCar(q: { make: string; model: string; year: number }, car: Pick<DecodedCar, 'make' | 'model' | 'year'>): boolean {
  if (!car.make || !car.model) return false;
  if (canonicalMake(q.make) !== canonicalMake(car.make)) return false;
  if (car.year !== null && car.year !== q.year) return false;
  const wanted = new Set(modelFamilies(car.model));
  return modelFamilies(q.model).some((f) => wanted.has(f));
}
