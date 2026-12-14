import type { RegistrationStatus } from '../types/index.ts';

export const DEFAULT_UNPAID_NOTE = 'Belum melakukan pembayaran (Bayar nanti)';

const UNPAID_NOTE_PATTERN = /belum\s*(bayar|melakukan pembayaran)|bayar\s*nanti/i;

export interface UnpaidCheckInput {
  status: RegistrationStatus;
  total_amount?: number | null;
  payment_proof_path?: string | null;
  admin_note?: string | null;
}

/**
 * Determines whether a 'pending' registration represents an unpaid / pay-later state
 * rather than one that already submitted payment proof and is awaiting verification.
 *
 * Works without any database schema migration:
 * - If payment_proof_path is explicitly provided (admin side) and empty for a paid event -> unpaid.
 * - If admin_note explicitly marks the registration as unpaid / pay later -> unpaid.
 */
export function isRegistrationUnpaid(reg: UnpaidCheckInput): boolean {
  if (reg.status !== 'pending') return false;
  const amount = reg.total_amount ?? 0;
  if (amount <= 0) return false;

  if (UNPAID_NOTE_PATTERN.test(reg.admin_note || '')) {
    return true;
  }

  // Only treat missing payment_proof_path as unpaid when the field is actually present on the object
  // (e.g. Registration records in admin). Public status RPC results omit payment_proof_path.
  if ('payment_proof_path' in reg && reg.payment_proof_path !== undefined) {
    return !reg.payment_proof_path || reg.payment_proof_path.trim() === '';
  }

  return false;
}

export function getRegistrationStatusLabel(reg: UnpaidCheckInput): string {
  switch (reg.status) {
    case 'verified':
      return 'Terverifikasi';
    case 'rejected':
      return 'Ditolak';
    case 'waitlisted':
      return 'Daftar Tunggu';
    case 'pending':
      return isRegistrationUnpaid(reg) ? 'Belum Bayar' : 'Menunggu Verifikasi';
  }
}

export function isDefaultUnpaidNote(note?: string | null): boolean {
  if (!note) return false;
  return UNPAID_NOTE_PATTERN.test(note.trim());
}
