-- =============================================================================
-- HQ Lab · Inviti accettati SOLO dalla persona (revisione di produzione, decisione 311)
--
-- Prima `accept_workspace_invites()` partiva a ogni accesso e faceva entrare la persona in OGNI agenzia che avesse
-- scritto la sua email: un Capo qualunque poteva "agganciare" chiunque a una propria agenzia (e al suo lavoro). Ora:
--   * `list_my_invites()`: i miei inviti in attesa, solo con ciò che serve a decidere (nome dell'agenzia, ruolo, chi
--     invita, scadenza): nessun dato di lavoro;
--   * `accept_workspace_invite(id)`: accetta UN invito, solo se l'email verificata della sessione è quella dell'invito,
--     l'invito non è scaduto e l'agenzia è attiva;
--   * `decline_workspace_invite(id)`: lo rifiuta (l'invito sparisce).
-- La vecchia funzione si toglie: non esiste più un modo di entrare senza averlo chiesto.
-- =============================================================================

drop function public.accept_workspace_invites();

create function public.list_my_invites()
returns table (
  id uuid, workspace_id uuid, workspace_name text, role public.member_role, invited_by_name text,
  created_at timestamptz, expires_at timestamptz
)
language sql stable security definer
set search_path = ''
as $$
  select i.id, i.workspace_id, w.name, i.role,
    coalesce(
      (select m.display_name from public.members m where m.workspace_id = i.workspace_id and m.user_id = i.invited_by),
      case when exists (select 1 from private.platform_admins a where a.user_id = i.invited_by)
        then 'Il gestore della piattaforma' end
    ),
    i.created_at, i.expires_at
  from public.workspace_invites i
  join public.workspaces w on w.id = i.workspace_id and w.status = 'active'
  where i.email = private.my_verified_email()
    and i.accepted_at is null and i.expires_at > now()
  order by i.created_at;
$$;

create function public.accept_workspace_invite(p_invite_id uuid) returns public.members
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_email text := private.my_verified_email();
  v_meta jsonb;
  i public.workspace_invites;
  m public.members;
begin
  if v_uid is null or v_email is null then
    raise exception 'accedi con un indirizzo email verificato per accettare un invito' using errcode = '42501';
  end if;
  -- stesso messaggio per invito inesistente, di un'altra persona, scaduto o di un'agenzia sospesa: non si rivela nulla
  select w.* into i from public.workspace_invites w
  join public.workspaces ws on ws.id = w.workspace_id and ws.status = 'active'
  where w.id = p_invite_id and w.email = v_email and w.accepted_at is null and w.expires_at > now()
  for update of w;
  if not found then
    raise exception 'invito non trovato o non più valido' using errcode = 'P0002';
  end if;
  select u.raw_user_meta_data into v_meta from auth.users u where u.id = v_uid;
  insert into public.members (workspace_id, user_id, role, display_name, email)
  values (
    i.workspace_id, v_uid, i.role,
    left(coalesce(
      nullif(btrim(i.display_name), ''),
      nullif(btrim(v_meta ->> 'full_name'), ''),
      nullif(btrim(v_meta ->> 'name'), ''),
      split_part(v_email, '@', 1)
    ), 80),
    v_email
  )
  on conflict (workspace_id, user_id) do nothing
  returning * into m;
  update public.workspace_invites set accepted_at = now(), accepted_by = v_uid where id = i.id;
  if m.id is null then
    select * into m from public.members x where x.workspace_id = i.workspace_id and x.user_id = v_uid;
    return m;
  end if;
  insert into public.activity_feed (workspace_id, actor_type, actor_user_id, type, summary, subject_type, subject_id, payload)
  values (i.workspace_id, 'person', v_uid, 'member.joined',
    format('%s è entrato nel workspace come %s', m.display_name, m.role), 'member', v_uid::text,
    jsonb_build_object('role', m.role));
  return m;
end;
$$;

create function public.decline_workspace_invite(p_invite_id uuid) returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_email text := private.my_verified_email();
  i public.workspace_invites;
begin
  if v_uid is null or v_email is null then
    raise exception 'accedi con un indirizzo email verificato' using errcode = '42501';
  end if;
  delete from public.workspace_invites w
  where w.id = p_invite_id and w.email = v_email and w.accepted_at is null
  returning * into i;
  if not found then
    raise exception 'invito non trovato o non più valido' using errcode = 'P0002';
  end if;
  insert into public.activity_feed (workspace_id, actor_type, actor_user_id, type, summary, subject_type, subject_id, payload)
  values (i.workspace_id, 'person', v_uid, 'member.invite_declined',
    format('%s ha rifiutato l''invito', i.email), 'invite', i.id::text, '{}'::jsonb);
end;
$$;

revoke all on function public.list_my_invites() from public, anon;
revoke all on function public.accept_workspace_invite(uuid) from public, anon;
revoke all on function public.decline_workspace_invite(uuid) from public, anon;
grant execute on function public.list_my_invites() to authenticated;
grant execute on function public.accept_workspace_invite(uuid) to authenticated;
grant execute on function public.decline_workspace_invite(uuid) to authenticated;
