-- ============================================================
-- Migration: 20261214000000_security_hardening_rls_rpc_storage.sql
-- Security hardening from 2026-12-14 audit:
--   1. Storage (`form-attachments`): remove image/svg+xml from allowed MIME types,
--      block anonymous enumeration of participant <event_id>/... folders while
--      preserving public branding assets (logos/, covers/, qris/, images/),
--      and scope authenticated INSERT to org members / event managers. (AUD-05, AUD-06)
--   2. Internal SECURITY DEFINER helpers: REVOKE EXECUTE from PUBLIC, anon, authenticated
--      on event_slots_used, org_member_count, and is_event_finished. (AUD-18)
--   3. Organization roles: prevent `admin` from demoting or removing an `owner`
--      even when an organization has 2+ owners. (AUD-19)
--   4. Profiles: prevent non-platform-admins from self-promoting `account_type`
--      or tampering with `email` via direct PostgREST UPDATE. (AUD-20)
--   5. `create_registration_atomic`: validate `p_payment_proof_path` prefix/length,
--      `p_answers` JSONB byte size, and contact field lengths. (AUD-21)
-- ============================================================

-- 1. Storage hardening for `form-attachments`
--    Remove image/svg+xml (prevents Stored XSS on storage origin)
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'storage' AND table_name = 'buckets' AND column_name = 'file_size_limit'
    ) THEN
        EXECUTE $sql$
            UPDATE storage.buckets
            SET file_size_limit = 5242880,
                allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
            WHERE id = 'form-attachments'
        $sql$;
    END IF;
END;
$$;

-- Restrict anonymous SELECT/listing on `form-attachments` to non-event branding paths only
-- (any `<event_id>/...` path where proof_event_id(name) IS NOT NULL is hidden from anon,
-- preventing anon from calling .list('<event_id>') to enumerate participant attachments)
DROP POLICY IF EXISTS "Public can view form attachments" ON storage.objects;
CREATE POLICY "Public can view form attachments" ON storage.objects
    FOR SELECT TO anon, authenticated
    USING (
        bucket_id = 'form-attachments'
        AND public.proof_event_id(name) IS NULL
    );

-- Authorized organizers/verifiers/platform admins/owners can view/list event participant attachments
DROP POLICY IF EXISTS "Authorized users view event form attachments" ON storage.objects;
CREATE POLICY "Authorized users view event form attachments" ON storage.objects
    FOR SELECT TO authenticated
    USING (
        bucket_id = 'form-attachments'
        AND (
            public.is_platform_admin()
            OR owner = auth.uid()
            OR public.event_can(public.proof_event_id(name), 'events.manage')
            OR public.event_can(public.proof_event_id(name), 'registrations.verify')
        )
    );

-- Scope authenticated INSERT on `form-attachments`:
-- - Non-event branding assets (proof_event_id(name) IS NULL): org members or platform admins only
-- - Event attachment folders (<event_id>/...): event managers, platform admins, or open events
DROP POLICY IF EXISTS "Authenticated users upload form attachments" ON storage.objects;
DROP POLICY IF EXISTS "Authorized users upload form attachments" ON storage.objects;
CREATE POLICY "Authorized users upload form attachments" ON storage.objects
    FOR INSERT TO authenticated
    WITH CHECK (
        bucket_id = 'form-attachments'
        AND (
            public.is_platform_admin()
            OR (
                public.proof_event_id(name) IS NULL
                AND EXISTS (
                    SELECT 1 FROM public.organization_members om WHERE om.user_id = auth.uid()
                )
            )
            OR public.event_can(public.proof_event_id(name), 'events.manage')
            OR public.is_event_open(public.proof_event_id(name))
        )
    );

-- 2. Revoke direct RPC execution of internal SECURITY DEFINER helpers from PUBLIC/anon/authenticated
--    (all legitimate callers are themselves SECURITY DEFINER functions/triggers)
REVOKE ALL ON FUNCTION public.event_slots_used(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.org_member_count(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.is_event_finished(UUID) FROM PUBLIC, anon, authenticated;

-- 3. Prevent organization `admin` from demoting or removing an `owner`
DROP POLICY IF EXISTS "Org admins change roles" ON public.organization_members;
CREATE POLICY "Org admins change roles" ON public.organization_members
    FOR UPDATE TO authenticated
    USING (
        public.can_manage_org(organization_id)
        AND (role <> 'owner' OR public.org_role(organization_id) = 'owner' OR public.is_platform_admin())
    )
    WITH CHECK (
        public.can_manage_org(organization_id)
        AND (role <> 'owner' OR public.org_role(organization_id) = 'owner' OR public.is_platform_admin())
    );

DROP POLICY IF EXISTS "Org admins remove members, members can leave" ON public.organization_members;
CREATE POLICY "Org admins remove members, members can leave" ON public.organization_members
    FOR DELETE TO authenticated
    USING (
        user_id = auth.uid()
        OR (
            public.can_manage_org(organization_id)
            AND (role <> 'owner' OR public.org_role(organization_id) = 'owner' OR public.is_platform_admin())
        )
    );

-- 4. Lock `profiles.account_type` and `profiles.email` against self-promotion by regular users
CREATE OR REPLACE FUNCTION public.protect_profile_privileged_fields()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    -- Allow system/superuser/trigger updates (auth.uid() IS NULL) and platform admins
    IF auth.uid() IS NULL OR public.is_platform_admin() THEN
        RETURN NEW;
    END IF;

    IF NEW.account_type IS DISTINCT FROM OLD.account_type THEN
        RAISE EXCEPTION 'Tidak diizinkan mengubah tipe akun sendiri';
    END IF;

    IF NEW.email IS DISTINCT FROM OLD.email THEN
        RAISE EXCEPTION 'Tidak diizinkan mengubah email profil secara langsung';
    END IF;

    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.protect_profile_privileged_fields() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS profiles_protect_privileged_fields ON public.profiles;
CREATE TRIGGER profiles_protect_privileged_fields
    BEFORE UPDATE ON public.profiles
    FOR EACH ROW EXECUTE FUNCTION public.protect_profile_privileged_fields();

-- 5. Server-side input validation in `create_registration_atomic`
CREATE OR REPLACE FUNCTION public.create_registration_atomic(
    p_event_id UUID,
    p_answers JSONB,
    p_payment_proof_path TEXT,
    p_contact_name TEXT,
    p_contact_phone TEXT,
    p_contact_email TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_event RECORD;
    v_needed INT;
    v_used INT;
    v_status TEXT := 'pending';
    v_seq INT;
    v_next_num INT;
    v_reg_code TEXT;
    v_year TEXT;
    v_new_reg RECORD;
    v_ip TEXT := public.get_request_client_ip();
    v_clean_phone TEXT := REGEXP_REPLACE(COALESCE(p_contact_phone, ''), '[^0-9]', '', 'g');
    v_proof TEXT := BTRIM(COALESCE(p_payment_proof_path, ''));
    v_answers JSONB := COALESCE(p_answers, '{}'::jsonb);
BEGIN
    -- Basic input size & format validation (anti-bloat & cross-event proof reuse protection)
    IF jsonb_typeof(v_answers) <> 'object' THEN
        RAISE EXCEPTION 'Format jawaban formulir tidak valid';
    END IF;
    IF octet_length(v_answers::TEXT) > 200000 THEN
        RAISE EXCEPTION 'Ukuran data formulir melebihi batas maksimum';
    END IF;
    IF char_length(COALESCE(p_contact_name, '')) > 200 THEN
        RAISE EXCEPTION 'Nama kontak terlalu panjang (maks. 200 karakter)';
    END IF;
    IF char_length(COALESCE(p_contact_phone, '')) > 40 THEN
        RAISE EXCEPTION 'Nomor telepon terlalu panjang';
    END IF;
    IF char_length(COALESCE(p_contact_email, '')) > 254 THEN
        RAISE EXCEPTION 'Alamat email terlalu panjang';
    END IF;
    IF v_proof <> '' THEN
        IF char_length(v_proof) > 500 AND v_proof NOT LIKE 'data:%' THEN
            RAISE EXCEPTION 'Path bukti pembayaran tidak valid';
        END IF;
        IF v_proof LIKE '%..%' THEN
            RAISE EXCEPTION 'Path bukti pembayaran tidak valid';
        END IF;
        -- In Supabase Storage mode, proof paths must stay scoped under `<event_id>/...`
        IF v_proof NOT LIKE 'data:%' AND v_proof NOT LIKE (p_event_id::TEXT || '/%') THEN
            RAISE EXCEPTION 'Path bukti pembayaran tidak sesuai dengan event ini';
        END IF;
    END IF;

    -- Rate limit check: max 100 registrations per hour per IP per event (safely accommodates campus/corporate NATs)
    IF NOT public.check_and_record_rate_limit('reg_ip_' || p_event_id::TEXT, v_ip, 100, INTERVAL '1 hour', INTERVAL '1 hour') THEN
        RAISE EXCEPTION 'Terlalu banyak permintaan pendaftaran dari jaringan Anda. Silakan coba lagi dalam 1 jam.';
    END IF;

    -- Target rate limit check: max 5 registrations per hour per phone per event (prevents individual hoarding)
    IF v_clean_phone <> '' AND v_clean_phone <> '-' THEN
        IF NOT public.check_and_record_rate_limit('reg_phone_' || p_event_id::TEXT, v_clean_phone, 5, INTERVAL '1 hour', INTERVAL '1 hour') THEN
            RAISE EXCEPTION 'Nomor telepon ini telah mencapai batas pendaftaran untuk event ini. Silakan coba lagi dalam 1 jam.';
        END IF;
    END IF;

    -- Lock the event row so concurrent registrations cannot oversell
    SELECT * INTO v_event FROM public.events WHERE id = p_event_id FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Event tidak ditemukan';
    END IF;
    IF v_event.status <> 'open' THEN
        RAISE EXCEPTION 'Pendaftaran untuk event ini sedang ditutup';
    END IF;
    IF v_event.registration_deadline IS NOT NULL AND v_event.registration_deadline < NOW() THEN
        RAISE EXCEPTION 'Batas waktu pendaftaran telah berakhir';
    END IF;

    v_needed := CASE WHEN v_event.quota_mode = 'participant'
        THEN public.count_participants(v_event.form_schema, v_answers) ELSE 1 END;
    v_used := public.event_slots_used(p_event_id);

    IF v_event.quota IS NOT NULL AND v_event.quota > 0 AND v_used + v_needed > v_event.quota THEN
        IF v_event.waitlist_enabled THEN
            v_status := 'waitlisted';
        ELSIF v_used < v_event.quota THEN
            RAISE EXCEPTION 'Sisa kuota % peserta, pendaftaran ini berisi % peserta', v_event.quota - v_used, v_needed;
        ELSE
            RAISE EXCEPTION 'Kuota pendaftaran telah penuh';
        END IF;
    END IF;

    -- Sequence continues across all statuses so codes never repeat
    SELECT COUNT(*) INTO v_seq FROM public.registrations WHERE event_id = p_event_id;
    v_year := TO_CHAR(NOW(), 'YYYY');
    v_next_num := v_seq + 1;
    -- Clean format without hyphens: PREFIX + YEAR + 4-digit sequence (e.g. TIDDS20260005)
    v_reg_code := UPPER(COALESCE(v_event.prefix_code, 'EVT')) || v_year || LPAD(v_next_num::TEXT, 4, '0');
    WHILE EXISTS (SELECT 1 FROM public.registrations WHERE code = v_reg_code OR REPLACE(UPPER(code), '-', '') = v_reg_code) LOOP
        v_next_num := v_next_num + 1;
        v_reg_code := UPPER(COALESCE(v_event.prefix_code, 'EVT')) || v_year || LPAD(v_next_num::TEXT, 4, '0');
    END LOOP;

    INSERT INTO public.registrations (
        event_id, code, answers, schema_snapshot, total_amount, payment_proof_path,
        status, participant_count, contact_name, contact_phone, contact_email
    )
    VALUES (
        p_event_id,
        v_reg_code,
        v_answers,
        v_event.form_schema,
        public.calculate_registration_amount(v_event.price_type, v_event.price_amount, v_event.form_schema, v_answers),
        v_proof,
        v_status,
        public.count_participants(v_event.form_schema, v_answers),
        p_contact_name,
        p_contact_phone,
        p_contact_email
    )
    RETURNING * INTO v_new_reg;

    RETURN to_jsonb(v_new_reg);
END;
$$;

GRANT EXECUTE ON FUNCTION public.create_registration_atomic(UUID, JSONB, TEXT, TEXT, TEXT, TEXT) TO anon, authenticated;
