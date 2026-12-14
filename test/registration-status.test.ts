import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_UNPAID_NOTE,
  getRegistrationStatusLabel,
  isDefaultUnpaidNote,
  isRegistrationUnpaid,
} from '../src/lib/registration-status.ts';

test('isRegistrationUnpaid identifies paid pending registrations without proof', () => {
  assert.equal(
    isRegistrationUnpaid({
      status: 'pending',
      total_amount: 100000,
      payment_proof_path: '',
      admin_note: '',
    }),
    true
  );
});

test('isRegistrationUnpaid returns false when proof is uploaded and note is not unpaid', () => {
  assert.equal(
    isRegistrationUnpaid({
      status: 'pending',
      total_amount: 100000,
      payment_proof_path: 'evt-1/proof.jpg',
      admin_note: '',
    }),
    false
  );
});

test('isRegistrationUnpaid identifies paid pending registrations explicitly marked unpaid via admin_note', () => {
  assert.equal(
    isRegistrationUnpaid({
      status: 'pending',
      total_amount: 100000,
      payment_proof_path: 'evt-1/old-proof.jpg',
      admin_note: DEFAULT_UNPAID_NOTE,
    }),
    true
  );
  // Public status RPC result omits payment_proof_path
  assert.equal(
    isRegistrationUnpaid({
      status: 'pending',
      total_amount: 100000,
      admin_note: 'Bayar nanti di lokasi',
    }),
    true
  );
  assert.equal(
    isRegistrationUnpaid({
      status: 'pending',
      total_amount: 100000,
      admin_note: '',
    }),
    false
  );
});

test('isRegistrationUnpaid returns false for free events or non-pending statuses', () => {
  assert.equal(
    isRegistrationUnpaid({
      status: 'pending',
      total_amount: 0,
      payment_proof_path: '',
      admin_note: DEFAULT_UNPAID_NOTE,
    }),
    false
  );
  assert.equal(
    isRegistrationUnpaid({
      status: 'verified',
      total_amount: 100000,
      payment_proof_path: '',
      admin_note: DEFAULT_UNPAID_NOTE,
    }),
    false
  );
  assert.equal(
    isRegistrationUnpaid({
      status: 'rejected',
      total_amount: 100000,
      payment_proof_path: '',
    }),
    false
  );
});

test('getRegistrationStatusLabel returns human-friendly Indonesian labels', () => {
  assert.equal(getRegistrationStatusLabel({ status: 'verified', total_amount: 50000 }), 'Terverifikasi');
  assert.equal(getRegistrationStatusLabel({ status: 'rejected', total_amount: 50000 }), 'Ditolak');
  assert.equal(getRegistrationStatusLabel({ status: 'waitlisted', total_amount: 50000 }), 'Daftar Tunggu');
  assert.equal(
    getRegistrationStatusLabel({ status: 'pending', total_amount: 50000, payment_proof_path: '' }),
    'Belum Bayar'
  );
  assert.equal(
    getRegistrationStatusLabel({
      status: 'pending',
      total_amount: 50000,
      payment_proof_path: 'evt/proof.png',
    }),
    'Menunggu Verifikasi'
  );
  assert.equal(isDefaultUnpaidNote(DEFAULT_UNPAID_NOTE), true);
  assert.equal(isDefaultUnpaidNote('Diverifikasi'), false);
});
