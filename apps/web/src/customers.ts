import type { components } from '@kanalcrm/contracts';
import { parsePhoneNumberWithError } from 'libphonenumber-js';

export type Customer = components['schemas']['Customer'];
export type CustomerInput = components['schemas']['CustomerInput'];
export type CustomerSummary = components['schemas']['CustomerSummary'];
export type CustomerType = components['schemas']['CustomerType'];
export type Salutation = components['schemas']['Salutation'];
export type Address = components['schemas']['Address'];

export const CUSTOMER_TYPES: readonly CustomerType[] = [
  'private',
  'company',
  'property_manager',
  'owners_association',
];

export const CUSTOMER_TYPE_LABELS: Record<CustomerType, string> = {
  private: 'Privat',
  company: 'Unternehmen',
  property_manager: 'Hausverwaltung',
  owners_association: 'Eigentümergemeinschaft',
};

export const SALUTATION_LABELS: Record<Salutation, string> = { ms: 'Frau', mr: 'Herr' };

/** "+436641234567" → "+43 664 1234567"; unknown formats stay as they are. */
export function formatPhone(e164: string): string {
  try {
    return parsePhoneNumberWithError(e164).formatInternational();
  } catch {
    return e164;
  }
}

/** "Testgasse 7/2/4, 2485 Testdorf", with the country only outside Austria. */
export function formatAddress(address: Address): string {
  const place = `${address.postalCode} ${address.city}`;
  const country = address.country === 'AT' ? '' : `, ${address.country}`;
  return `${address.street}, ${place}${country}`;
}

/** Address block lines: street, postcode and city, country only abroad. */
export function formatAddressLines(address: Address): string[] {
  return [
    address.street,
    `${address.postalCode} ${address.city}`,
    ...(address.country === 'AT' ? [] : [address.country]),
  ];
}
