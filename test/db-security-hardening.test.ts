import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDb, type TestDb } from './db/harness.ts';

let t: TestDb;
let owner1: string;
let owner2: string;
let adminUser: string;
let outsider: string;
let orgId: string;
let openEventId: string;
let closedEventId: string;

before(async () => {
  t = await createTestDb();
  owner1 = await t.createUser('owner1@test.com');
  owner2 = await t.createUser('owner2@test.com');
  adminUser = await t.createUser('admin@test.com');
  outsider = await t.createUser('outsider@test.com');

  [{ id: orgId }] = (
    await t.user<{ r: { id: string } }>(owner1, `SELECT public.create_organization('Hardened Org') AS r`)
  ).map((x) => x.r);

  await t.sql(
    `INSERT INTO public.organization_members (organization_id, user_id, role) VALUES ($1, $2, 'owner'), ($1, $3, 'admin')`,
    [orgId, owner2, adminUser]
  );

  // Set outsider profile to 'participant' to test self-promotion protection
  await t.sql(`UPDATE public.profiles SET account_type = 'participant' WHERE id = $1`, [outsider]);

  [{ id: openEventId }] = await t.sql<{ id: string }>(
    `INSERT INTO public.events (slug, title, organization_id, status) VALUES ('open-sec', 'Open Sec', $1, 'open') RETURNING id`,
    [orgId]
  );
  [{ id: closedEventId }] = await t.sql<{ id: string }>(
    `INSERT INTO public.events (slug, title, organization_id, status) VALUES ('closed-sec', 'Closed Sec', $1, 'closed') RETURNING id`,
    [orgId]
  );
});

after(async () => t?.close());

test('AUD-18: internal SECURITY DEFINER helpers are revoked from anon and authenticated', async () => {
  await assert.rejects(
    t.anon(`SELECT public.event_slots_used($1)`, [openEventId]),
    /permission denied/i
  );
  await assert.rejects(
    t.anon(`SELECT public.org_member_count($1)`, [orgId]),
    /permission denied/i
  );
  await assert.rejects(
    t.anon(`SELECT public.is_event_finished($1)`, [openEventId]),
    /permission denied/i
  );
  await assert.rejects(
    t.user(outsider, `SELECT public.event_slots_used($1)`, [openEventId]),
    /permission denied/i
  );
  await assert.rejects(
    t.user(outsider, `SELECT public.org_member_count($1)`, [orgId]),
    /permission denied/i
  );
});

test('AUD-19: org admin cannot demote or remove an owner even when 2 owners exist', async () => {
  // Admin tries to demote owner2 -> 0 rows updated by RLS
  const demoted = await t.user(
    adminUser,
    `UPDATE public.organization_members SET role = 'member' WHERE organization_id = $1 AND user_id = $2 RETURNING user_id`,
    [orgId, owner2]
  );
  assert.equal(demoted.length, 0);

  // Admin tries to remove owner2 -> 0 rows deleted by RLS
  const removed = await t.user(
    adminUser,
    `DELETE FROM public.organization_members WHERE organization_id = $1 AND user_id = $2 RETURNING user_id`,
    [orgId, owner2]
  );
  assert.equal(removed.length, 0);

  // Owner1 CAN demote owner2 (since owner1 remains as owner)
  const ownerDemoted = await t.user(
    owner1,
    `UPDATE public.organization_members SET role = 'admin' WHERE organization_id = $1 AND user_id = $2 RETURNING role`,
    [orgId, owner2]
  );
  assert.equal(ownerDemoted.length, 1);
  // Restore owner2 role
  await t.user(
    owner1,
    `UPDATE public.organization_members SET role = 'owner' WHERE organization_id = $1 AND user_id = $2`,
    [orgId, owner2]
  );
});

test('AUD-20: regular user cannot self-promote profiles.account_type or tamper with email', async () => {
  await assert.rejects(
    t.user(outsider, `UPDATE public.profiles SET account_type = 'organizer' WHERE id = $1`, [outsider]),
    /Tidak diizinkan mengubah tipe akun sendiri/
  );
  await assert.rejects(
    t.user(outsider, `UPDATE public.profiles SET email = 'spoof@test.com' WHERE id = $1`, [outsider]),
    /Tidak diizinkan mengubah email profil/
  );
  // Updating own full_name still works
  const ok = await t.user<{ full_name: string }>(
    outsider,
    `UPDATE public.profiles SET full_name = 'Peserta Baru' WHERE id = $1 RETURNING full_name`,
    [outsider]
  );
  assert.equal(ok[0]?.full_name, 'Peserta Baru');
});

test('AUD-21: create_registration_atomic validates proof path prefix, traversal, and payload size', async () => {
  // Cross-event payment proof path rejected
  await assert.rejects(
    t.anon(
      `SELECT public.create_registration_atomic($1, '{}'::jsonb, $2, 'Budi', '08123456789', 'b@t.com')`,
      [openEventId, `${closedEventId}/proof.jpg`]
    ),
    /Path bukti pembayaran tidak sesuai dengan event ini/
  );

  // Path traversal rejected
  await assert.rejects(
    t.anon(
      `SELECT public.create_registration_atomic($1, '{}'::jsonb, $2, 'Budi', '08123456789', 'b@t.com')`,
      [openEventId, `${openEventId}/../other/proof.jpg`]
    ),
    /Path bukti pembayaran tidak valid/
  );

  // Oversized answers JSONB rejected (>200 KB)
  const huge = JSON.stringify({ note: 'x'.repeat(210000) });
  await assert.rejects(
    t.anon(
      `SELECT public.create_registration_atomic($1, $2::jsonb, '', 'Budi', '08123456789', 'b@t.com')`,
      [openEventId, huge]
    ),
    /Ukuran data formulir melebihi batas maksimum/
  );

  // Valid proof path under `<event_id>/...` succeeds
  const res = await t.anon<{ r: { code: string; payment_proof_path: string } }>(
    `SELECT public.create_registration_atomic($1, '{"team":"Garuda"}'::jsonb, $2, 'Budi', '08123456789', 'b@t.com') AS r`,
    [openEventId, `${openEventId}/proof-123.jpg`]
  );
  assert.equal(res[0].r.payment_proof_path, `${openEventId}/proof-123.jpg`);
});

test('AUD-05 & AUD-06: form-attachments blocks anon listing of participant folders & scopes authenticated INSERT', async () => {
  // Seed one branding asset and one participant attachment
  await t.sql(
    `INSERT INTO storage.objects (bucket_id, name, owner) VALUES ('form-attachments', 'logos/org.png', $1), ('form-attachments', $2, NULL)`,
    [owner1, `${openEventId}/ktp-peserta.jpg`]
  );

  // Anon can see branding asset, CANNOT see participant event attachment
  const anonRows = await t.anon<{ name: string }>(
    `SELECT name FROM storage.objects WHERE bucket_id = 'form-attachments'`
  );
  assert.deepEqual(
    anonRows.map((r) => r.name),
    ['logos/org.png']
  );

  // Org owner CAN see both branding asset and their event's participant attachment
  const ownerRows = await t.user<{ name: string }>(
    owner1,
    `SELECT name FROM storage.objects WHERE bucket_id = 'form-attachments' ORDER BY name`
  );
  assert.equal(ownerRows.length, 2);

  // Outsider (not in any org) CANNOT upload to logos/ or closed event folder
  await assert.rejects(
    t.user(
      outsider,
      `INSERT INTO storage.objects (bucket_id, name, owner) VALUES ('form-attachments', 'logos/hijack.png', $1)`,
      [outsider]
    ),
    /row-level security/i
  );
  await assert.rejects(
    t.user(
      outsider,
      `INSERT INTO storage.objects (bucket_id, name, owner) VALUES ('form-attachments', $1, $2)`,
      [`${closedEventId}/spam.jpg`, outsider]
    ),
    /row-level security/i
  );
});
