import QRCode from 'qrcode';

export interface Transfer {
  name: string;
  iban: string;
  bic?: string | undefined;
  amountCents: number;
  /** Unstructured remittance information, e.g. "Rechnung 2026-0001". */
  text: string;
}

/**
 * Content of an EPC QR code ("Zahlen mit Code") for a SEPA credit transfer, version 002 with UTF-8
 * (EPC069-12): service tag, version, character set, SCT, BIC, name, IBAN, amount, purpose,
 * structured reference, text. Without an amount in the permitted range there is no code.
 */
export function epcPayload(transfer: Transfer): string | undefined {
  if (transfer.amountCents < 1 || transfer.amountCents > 99_999_999_999) return undefined;
  const amount = `EUR${Math.floor(transfer.amountCents / 100)}.${String(transfer.amountCents % 100).padStart(2, '0')}`;
  return [
    'BCD',
    '002',
    '1',
    'SCT',
    transfer.bic ?? '',
    transfer.name.slice(0, 70),
    transfer.iban.replace(/\s/g, ''),
    amount,
    '',
    '',
    transfer.text.slice(0, 140),
  ].join('\n');
}

/** QR code as PNG; error correction M as the EPC guidelines ask. */
export function qrPng(content: string): Promise<Buffer> {
  return QRCode.toBuffer(content, { errorCorrectionLevel: 'M', margin: 1, width: 360 });
}
