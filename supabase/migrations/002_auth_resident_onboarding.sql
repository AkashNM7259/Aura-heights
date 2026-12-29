-- ============================================================================
-- AURA HEIGHTS RESIDENCES
-- Migration: 002_auth_resident_onboarding.sql
-- Purpose: Automatically assign least-privilege 'resident' app_metadata.role
--          and create/link a residents record when a new user registers via
--          Supabase Auth Sign-Up (Option 1).
--
-- STATUS: PREPARED FOR REVIEW ONLY — NOT EXECUTED AUTOMATICALLY.
-- Execute in Supabase SQL Editor AFTER reviewing & applying
-- 001_database_security_remediation.sql.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
    v_full_name TEXT;
    v_flat_number TEXT;
    v_res_type public.resident_type;
    v_flat_id UUID;
    v_existing_res_id UUID;
BEGIN
    -- Always assign least-privilege role ('resident') if admin has not explicitly set one
    IF COALESCE(NEW.raw_app_meta_data->>'role', '') = '' THEN
        UPDATE auth.users
        SET raw_app_meta_data = COALESCE(raw_app_meta_data, '{}'::jsonb) || '{"role": "resident"}'::jsonb
        WHERE id = NEW.id;
    END IF;

    -- Do not auto-create resident profile for admin/security/staff accounts
    IF LOWER(COALESCE(NEW.raw_app_meta_data->>'role', 'resident')) != 'resident' THEN
        RETURN NEW;
    END IF;

    v_full_name := COALESCE(NULLIF(TRIM(NEW.raw_user_meta_data->>'full_name'), ''), split_part(NEW.email, '@', 1));
    v_flat_number := NULLIF(UPPER(TRIM(NEW.raw_user_meta_data->>'flat_number')), '');
    v_res_type := CASE
        WHEN UPPER(COALESCE(NEW.raw_user_meta_data->>'resident_type', 'OWNER')) = 'TENANT' THEN 'TENANT'::public.resident_type
        ELSE 'OWNER'::public.resident_type
    END;

    -- Match flat_id by flat_number if it exists in flats
    IF v_flat_number IS NOT NULL THEN
        SELECT id INTO v_flat_id
        FROM public.flats
        WHERE UPPER(flat_number) = v_flat_number
        LIMIT 1;
    END IF;

    -- If an unlinked resident row already exists with the same email, link it instead of duplicating
    SELECT id INTO v_existing_res_id
    FROM public.residents
    WHERE LOWER(email) = LOWER(NEW.email)
      AND auth_user_id IS NULL
    LIMIT 1;

    IF v_existing_res_id IS NOT NULL THEN
        UPDATE public.residents
        SET auth_user_id = NEW.id
        WHERE id = v_existing_res_id;
    ELSE
        INSERT INTO public.residents (
            auth_user_id,
            flat_id,
            full_name,
            email,
            phone,
            resident_type,
            move_in_date,
            kyc_verified
        ) VALUES (
            NEW.id,
            v_flat_id,
            v_full_name,
            NEW.email,
            'Pending',
            v_res_type,
            CURRENT_DATE,
            FALSE
        );
    END IF;

    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.handle_new_auth_user() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_on_auth_user_created ON auth.users;
CREATE TRIGGER trg_on_auth_user_created
AFTER INSERT ON auth.users
FOR EACH ROW
EXECUTE FUNCTION public.handle_new_auth_user();
