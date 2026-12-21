-- NMT CBT — "Adding a student email is itself the authorization" (spec's
-- own wording). Refines admin_add_student() only; does not touch 0008,
-- 0009, or 0010, all already deployed.
--
-- INSPECTED FIRST (per this session's own explicit instruction): the
-- fresh-invite path is already correct — handle_new_auth_user()
-- (0008_access_expiration.sql, unchanged here) already sets a brand-new
-- student's status to 'active' immediately on their first sign-in when
-- their email matches an invited_students row, no admin approval step
-- involved. The ONE real gap is admin_add_student()'s OTHER branch: when
-- the email already belongs to an existing public.users row (they signed
-- in once before ever being added, or were previously disabled), that
-- branch only ever updated access_started_at/access_expires_at — it
-- never touched status, so that student stayed 'pending' (or stayed
-- 'disabled') until an admin separately clicked "Activate", which is
-- exactly the second approval step this task asks to remove.

create or replace function public.admin_add_student(p_email text, p_days int default null, p_custom_expires_at timestamptz default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text := lower(trim(p_email));
  v_expires timestamptz;
  v_existing_id uuid;
begin
  if not public.is_admin(auth.uid()) then
    raise exception 'Not authorized';
  end if;
  perform public.validate_access_days(p_days);

  v_expires := coalesce(p_custom_expires_at, case when p_days is not null then now() + (p_days || ' days')::interval else null end);

  select id into v_existing_id from public.users where email = v_email;

  if v_existing_id is not null then
    -- The only real change from the previous version of this function:
    -- status = 'active' added. An admin explicitly adding/re-adding a
    -- known email is, per this task's own framing, the approval action
    -- itself — this covers a student who signed in once before ever
    -- being added (landed as 'pending') and a previously-disabled
    -- student the admin is now explicitly re-granting access to. Both
    -- are the admin's own explicit choice to authorize this email, same
    -- as adding a brand-new one.
    update public.users set status = 'active', access_started_at = now(), access_expires_at = v_expires where id = v_existing_id;
  else
    insert into public.invited_students (email, access_expires_at, created_by)
    values (v_email, v_expires, auth.uid())
    on conflict (email) do update set access_expires_at = excluded.access_expires_at;
  end if;

  insert into public.access_audit_log (admin_id, action, target_user_id, target_email, new_expires_at)
  values (auth.uid(), 'ACCESS_GRANTED', v_existing_id, v_email, v_expires);
end;
$$;

-- Grants unchanged — same function name/signature as before, so the
-- existing grant from 0008/0009 already covers this replacement; no new
-- grant/revoke statements are needed here.

-- Nothing else changes: handle_new_auth_user(), is_active_user(),
-- has_test_access(), admin_extend_access()/admin_set_expiration()/
-- admin_set_status()/admin_remove_access()/admin_extend_access_bulk(),
-- invited_students' own schema, RLS policies, and every other migration
-- are all untouched by this file.
