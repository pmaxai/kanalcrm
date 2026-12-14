import { parsePhoneNumberWithError } from 'libphonenumber-js/max';

/** Default country for numbers typed without +43, e.g. "0664 1234567". */
const DEFAULT_COUNTRY = 'AT';

/** Any common notation → E.164 ("+436641234567"), or undefined if it is no valid number. */
export function normalizePhone(input: string): string | undefined {
  try {
    const phone = parsePhoneNumberWithError(input, DEFAULT_COUNTRY);
    return phone.isValid() ? phone.number : undefined;
  } catch {
    return undefined;
  }
}

/** Forms of a stored number that a search may contain: "+436641234567 06641234567". */
export function phoneSearchForms(e164: string): string[] {
  try {
    const national = parsePhoneNumberWithError(e164).formatNational().replace(/\D/g, '');
    return [e164, national];
  } catch {
    return [e164];
  }
}

/** Stored number for people to read: "+436641234567" → "+43 664 1234567". */
export function formatPhone(e164: string): string {
  try {
    return parsePhoneNumberWithError(e164).formatInternational();
  } catch {
    return e164;
  }
}
