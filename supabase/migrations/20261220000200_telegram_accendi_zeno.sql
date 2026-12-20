-- =============================================================================
-- HQ Lab · Bot Telegram: [Accendi Zeno] sotto un ordine non partito (contratti 1.7, decisioni 204 e seguenti)
--
-- Un ordine del gruppo che non parte perché Zeno (`nick-fury`) è spento per il cliente diventa "Non partito: …" con il
-- pulsante [Accendi Zeno]. Il pulsante lo vede tutto il gruppo, ma vale solo per chi è collegato ed è Capo o Manager
-- assegnato al cliente (la regola delle RLS di `client_agents`), ricontrollato a ogni tocco. Poi una seconda conferma
-- monouso per chi ha premuto ("Accendo Zeno per <cliente>?" [Sì] [No]); al [Sì] il server fidato accende Zeno COME la
-- persona (stessi controlli dell'app) e chiama `finish_telegram_zeno_enable`, che ricontrolla nel DB che Zeno sia
-- davvero acceso e ripropone LA STESSA proposta con [Vai] [Annulla] nuovi (token nuovi = chiave di lancio nuova).
--
-- Cosa cambia:
-- * `telegram_actions.kind`: + `zeno_enable`, `zeno_enable_confirm`, `zeno_enable_cancel` (legati alla proposta);
-- * `telegram_order_proposals.reoffers`: quante volte la proposta è stata riproposta (chiavi della coda per giro; al
--   massimo 3 giri con [Accendi Zeno]); `telegram_actions.proposal_round`: il giro in cui è nato un pulsante `zeno_*`
--   (un [Sì] di un giro passato non ripropone più);
-- * `private.telegram_proposal_outcome`: chiave dell'esito per giro (un secondo "Non partito" non va perso);
-- * `public.finish_telegram_order_launch`: nuovo parametro `p_refusal` (default null, la pulizia lo chiama come prima);
-- * `private.telegram_claim`: ramo dei pulsanti `zeno_*`;
-- * nuove: `private.telegram_zeno_off`, `private.telegram_zeno_enablers_linked`, `private.telegram_zeno_reoffer`,
--   `public.finish_telegram_zeno_enable` (solo ruolo di servizio).
-- Le migrazioni precedenti non si toccano.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Tabelle
-- -----------------------------------------------------------------------------

-- I vincoli senza nome della 20261219001900 (tipo del pulsante; "order_* se e solo se c'è la proposta") si sostituiscono
-- con vincoli con nome. Si cercano per definizione: il nome generato non è un contratto.
do $$
declare
  r record;
begin
  for r in
    select c.conname from pg_constraint c
    where c.conrelid = 'public.telegram_actions'::regclass and c.contype = 'c'
      and (pg_get_constraintdef(c.oid) like '%order_go%'
        or (pg_get_constraintdef(c.oid) like '%order%' and pg_get_constraintdef(c.oid) like '%proposal_id%'))
  loop
    execute format('alter table public.telegram_actions drop constraint %I', r.conname);
  end loop;
end;
$$;

alter table public.telegram_actions add constraint telegram_actions_kind_check check (kind in (
  'order_go', 'order_cancel', 'draft_approve', 'draft_reject', 'draft_approve_confirm', 'draft_reject_reason',
  'draft_confirm_cancel', 'zeno_enable', 'zeno_enable_confirm', 'zeno_enable_cancel'));
alter table public.telegram_actions add constraint telegram_actions_proposal_check
  check ((kind like 'order\_%' or kind like 'zeno\_%') = (proposal_id is not null));

alter table public.telegram_order_proposals
  add column reoffers smallint not null default 0 check (reoffers between 0 and 20);
comment on column public.telegram_order_proposals.reoffers is
  'Quante volte la proposta è tornata in attesa dopo [Accendi Zeno] (chiavi della coda per giro).';

alter table public.telegram_actions
  add column proposal_round smallint check (proposal_round is null or proposal_round between 0 and 20),
  add constraint telegram_actions_round_check check (proposal_round is null or kind like 'zeno\_%');
comment on column public.telegram_actions.proposal_round is
  'Pulsanti zeno_*: il giro della proposta (reoffers) in cui sono nati. Un [Sì] di un giro passato non ripropone.';

-- -----------------------------------------------------------------------------
-- 2. Funzioni di supporto
-- -----------------------------------------------------------------------------

-- Zeno è installato nel workspace ma spento per il cliente (nessuna riga accesa in client_agents = spento, come nel core).
create function private.telegram_zeno_off(p_workspace_id uuid, p_client_id uuid) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (select 1 from public.agents a where a.workspace_id = p_workspace_id and a.slug = 'nick-fury')
    and not exists (
      select 1 from public.client_agents ca
      where ca.workspace_id = p_workspace_id and ca.client_id = p_client_id and ca.agent_slug = 'nick-fury'
        and ca.enabled);
$$;

-- Qualcuno può premere [Accendi Zeno]: una persona collegata a Telegram nel workspace che è Capo o Manager assegnato.
create function private.telegram_zeno_enablers_linked(p_workspace_id uuid, p_client_id uuid) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.telegram_user_links l
    where l.workspace_id = p_workspace_id and private.can_manage_as(p_workspace_id, p_client_id, l.user_id));
$$;

-- Esito della proposta (modifica del messaggio della proposta, senza pulsanti). Come in 20261219001900, ma la chiave
-- della coda è per giro: dopo [Accendi Zeno] la stessa proposta può fallire, scadere o partire di nuovo.
create or replace function private.telegram_proposal_outcome(p_proposal_id uuid) returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  p public.telegram_order_proposals;
begin
  select * into p from public.telegram_order_proposals where id = p_proposal_id;
  -- una proposta mai mostrata (vocale non trascritto) non ha un messaggio da modificare: niente da fare qui
  if not exists (select 1 from public.telegram_outbox o where o.dedupe_key = 'order_proposal:' || p.id::text) then
    return;
  end if;
  perform private.telegram_enqueue(
    p.workspace_id, p.chat_id, p.message_thread_id, 'edit',
    jsonb_build_object('type', 'order_outcome', 'proposalId', p.id),
    null, null,
    'order_outcome:' || p.id::text || ':' || p.status || case when p.reoffers > 0 then ':' || p.reoffers::text else '' end
  );
end;
$$;

-- Zeno è stato acceso: la proposta (bloccata da chi chiama) torna in attesa con [Vai] [Annulla] nuovi. Le conferme
-- aperte dicono "acceso", tutti i pulsanti `zeno_*` si consumano, il "Non partito" perde [Accendi Zeno]. I vecchi
-- Vai/Annulla (già usati) si cancellano: la pulizia recupera un lancio interrotto dal PRIMO `order_go` della proposta,
-- che così è sempre quello del giro in corso.
create function private.telegram_zeno_reoffer(p_proposal_id uuid, p_by uuid) returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  p public.telegram_order_proposals;
  r record;
  v_outbox uuid;
begin
  select * into p from public.telegram_order_proposals where id = p_proposal_id;
  -- tetto delle riproposte anche qui (una conferma in ritardo non lo scavalca)
  if not found or p.status <> 'failed' or p.job_id is not null or p.text is null or p.reoffers >= 3 then
    return;
  end if;
  for r in
    select distinct x.outbox_id, x.message_id from public.telegram_actions x
    where x.proposal_id = p.id and x.kind = 'zeno_enable_confirm' and x.outbox_id is not null
      and x.message_id is not null
  loop
    perform private.telegram_enqueue(p.workspace_id, p.chat_id, p.message_thread_id, 'edit',
      jsonb_build_object('type', 'zeno_enable', 'proposalId', p.id, 'step', 'enabled', 'forUserId', p_by),
      null, r.message_id, 'zeno_confirm_closed:' || r.outbox_id::text);
  end loop;
  update public.telegram_actions set used_at = now(), used_by = p_by
  where proposal_id = p.id and kind like 'zeno\_%' and used_at is null;
  if p.proposal_message_id is not null then
    perform private.telegram_enqueue(p.workspace_id, p.chat_id, p.message_thread_id, 'edit',
      jsonb_build_object('type', 'zeno_enable', 'proposalId', p.id, 'step', 'offer_closed', 'forUserId', p_by),
      null, p.proposal_message_id, 'zeno_offer_closed:' || p.id::text || ':' || p.reoffers::text);
  end if;
  delete from public.telegram_actions where proposal_id = p.id and kind in ('order_go', 'order_cancel');
  update public.telegram_order_proposals
  set status = 'pending', failure_reason = null, confirmed_by = null, job_id = null, reoffers = reoffers + 1,
      expires_at = now() + interval '30 minutes', updated_at = now()
  where id = p.id
  returning * into p;
  v_outbox := private.telegram_enqueue(
    p.workspace_id, p.chat_id, p.message_thread_id, 'send',
    jsonb_build_object('type', 'order_proposal', 'proposalId', p.id),
    p.source_message_id, null, 'order_proposal:' || p.id::text || ':' || p.reoffers::text
  );
  if v_outbox is not null then
    perform private.telegram_new_action(p.workspace_id, 'order_go', p.id, null, p.chat_id, p.message_thread_id,
      v_outbox, p.requested_by, true, p.expires_at);
    perform private.telegram_new_action(p.workspace_id, 'order_cancel', p.id, null, p.chat_id, p.message_thread_id,
      v_outbox, p.requested_by, true, p.expires_at);
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- 3. Esito del lancio: con `agent_off_for_client` il "Non partito" porta [Accendi Zeno]
-- -----------------------------------------------------------------------------

drop function public.finish_telegram_order_launch(uuid, uuid, text);

create function public.finish_telegram_order_launch(
  p_proposal_id uuid, p_job_id uuid, p_error text default null, p_refusal text default null
) returns public.telegram_order_proposals
language plpgsql security definer
set search_path = ''
as $$
declare
  p public.telegram_order_proposals;
  v_status uuid;
  v_outbox uuid;
  v_token text;
  g public.telegram_groups;
begin
  if p_refusal is not null and p_refusal not in ('agent_off_for_client') then
    raise exception 'motivo del rifiuto non valido' using errcode = '22023';
  end if;
  select * into p from public.telegram_order_proposals where id = p_proposal_id for update;
  if not found then
    raise exception 'proposta % inesistente', p_proposal_id using errcode = 'P0002';
  end if;
  if p.status = 'launched' and p.job_id is not distinct from p_job_id then
    return p;
  end if;
  if p.status <> 'launching' then
    raise exception 'la proposta non è in lancio (stato %)', p.status using errcode = '55000';
  end if;
  if p_job_id is not null then
    if not exists (
      select 1 from public.job_queue j
      where j.id = p_job_id and j.workspace_id = p.workspace_id and j.client_id is not distinct from p.client_id
        and j.created_by is not distinct from p.confirmed_by
    ) then
      raise exception 'il job non è il lancio di questo ordine' using errcode = '22023';
    end if;
    update public.telegram_order_proposals set status = 'launched', job_id = p_job_id, updated_at = now()
    where id = p.id returning * into p;
    insert into public.telegram_status_messages (
      workspace_id, client_id, group_id, proposal_id, chat_id, message_thread_id, live_until
    )
    values (p.workspace_id, p.client_id, p.group_id, p.id, p.chat_id, p.message_thread_id, now() + interval '3 hours')
    on conflict (proposal_id) do nothing
    returning id into v_status;
    if v_status is not null then
      perform private.telegram_refresh_status(v_status);
    end if;
    perform private.telegram_proposal_outcome(p.id);
    return p;
  end if;

  update public.telegram_order_proposals
  set status = 'failed', failure_reason = left(coalesce(nullif(btrim(p_error), ''), 'lancio non riuscito'), 500),
      updated_at = now()
  where id = p.id returning * into p;
  perform private.telegram_proposal_outcome(p.id);

  -- [Accendi Zeno] solo se il server dice che il rifiuto è "Zeno spento" E il DB lo conferma, il gruppo è ancora
  -- legato, qualcuno che può accenderlo è collegato a Telegram, e la proposta non è già stata riproposta troppe volte.
  -- Il pulsante si lega alla modifica "Non partito" appena messa in coda (stessa transazione: non è ancora partita).
  if p_refusal = 'agent_off_for_client' and p.text is not null and p.reoffers < 3
     and private.telegram_zeno_off(p.workspace_id, p.client_id)
     and private.telegram_zeno_enablers_linked(p.workspace_id, p.client_id) then
    g := private.telegram_group_for(p.chat_id, p.message_thread_id);
    if g.id is not distinct from p.group_id and g.id is not null then
      select o.id into v_outbox from public.telegram_outbox o
      where o.dedupe_key = 'order_outcome:' || p.id::text || ':failed'
        || case when p.reoffers > 0 then ':' || p.reoffers::text else '' end
        and o.status = 'queued';
      if v_outbox is not null then
        v_token := private.telegram_new_action(p.workspace_id, 'zeno_enable', p.id, null, p.chat_id,
          p.message_thread_id, v_outbox, null, false, now() + interval '30 minutes');
        update public.telegram_actions set proposal_round = p.reoffers where token = v_token;
      end if;
    end if;
  end if;
  return p;
end;
$$;

-- -----------------------------------------------------------------------------
-- 4. Pressione dei pulsanti: come in 20261219002000, più il ramo `zeno_*`
-- -----------------------------------------------------------------------------

create or replace function private.telegram_claim(
  p_token text, p_chat_id bigint, p_thread_id bigint, p_telegram_user_id bigint
) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  a public.telegram_actions;
  v_user uuid;
  v_role public.member_role;
  p public.telegram_order_proposals;
  d public.drafts;
  v_client uuid;
  v_outbox uuid;
  v_exp timestamptz;
  g public.telegram_groups;
  v_base jsonb := jsonb_build_object('kind', null, 'workspaceId', null, 'userId', null, 'role', null,
    'clientId', null, 'proposalId', null, 'draftId', null);
begin
  if p_token is null or p_token !~ '^[0-9a-f]{32}$' then
    return v_base || jsonb_build_object('status', 'not_found');
  end if;
  select * into a from public.telegram_actions where token = p_token for update;
  if not found then
    return v_base || jsonb_build_object('status', 'not_found');
  end if;
  v_base := v_base || jsonb_build_object('kind', a.kind, 'workspaceId', a.workspace_id, 'proposalId', a.proposal_id,
    'draftId', a.draft_id);
  if a.chat_id <> p_chat_id or a.message_thread_id is distinct from p_thread_id then
    return v_base || jsonb_build_object('status', 'wrong_chat');
  end if;
  -- il pulsante vale solo finché la chat/topic è ancora legata (nello stesso workspace)
  g := private.telegram_group_for(a.chat_id, a.message_thread_id);
  if g.id is null or g.workspace_id <> a.workspace_id then
    return v_base || jsonb_build_object('status', 'expired');
  end if;
  if a.used_at is not null then
    return v_base || jsonb_build_object('status', 'used');
  end if;
  if a.expires_at <= now() then
    return v_base || jsonb_build_object('status', 'expired');
  end if;
  update public.telegram_user_links l set last_seen_at = now()
  where l.workspace_id = a.workspace_id and l.telegram_user_id = p_telegram_user_id
  returning l.user_id into v_user;
  if v_user is null then
    return v_base || jsonb_build_object('status', 'not_linked');
  end if;
  v_role := private.role_of(a.workspace_id, v_user);
  v_base := v_base || jsonb_build_object('userId', v_user, 'role', v_role);
  if v_role is null
     or (a.for_user_id is not null and a.for_user_id <> v_user and not (a.allow_capo and v_role = 'capo')) then
    return v_base || jsonb_build_object('status', 'not_allowed');
  end if;

  -- [Accendi Zeno] e la sua conferma: solo Capo o Manager assegnato al cliente, ricontrollato a ogni tocco
  if a.kind like 'zeno\_%' then
    select * into p from public.telegram_order_proposals where id = a.proposal_id for update;
    v_base := v_base || jsonb_build_object('clientId', p.client_id);
    -- la proposta è di QUESTO gruppo (un gruppo scollegato e rilegato non riusa pulsanti vecchi)
    if p.group_id is distinct from g.id then
      return v_base || jsonb_build_object('status', 'expired');
    end if;
    if not private.can_manage_as(p.workspace_id, p.client_id, v_user) then
      return v_base || jsonb_build_object('status', 'not_allowed');
    end if;
    -- un pulsante di un giro passato (la proposta è già tornata in attesa almeno una volta dopo) non vale più
    if p.status <> 'failed' or p.job_id is not null or p.text is null or p.reoffers >= 3
       or a.proposal_round is distinct from p.reoffers then
      return v_base || jsonb_build_object('status', 'stale');
    end if;
    if a.kind = 'zeno_enable' then
      if not private.telegram_zeno_off(p.workspace_id, p.client_id) then
        -- già acceso (dall'app o da un altro): niente da confermare, si ripropone subito l'ordine
        perform private.telegram_zeno_reoffer(p.id, v_user);
      elsif not exists (
        select 1 from public.telegram_actions x
        where x.proposal_id = p.id and x.for_user_id = v_user and x.kind = 'zeno_enable_confirm'
          and x.used_at is null and x.expires_at > now()
      ) then
        -- seconda conferma per chi ha premuto (una sola aperta alla volta per persona e proposta)
        v_exp := now() + interval '5 minutes';
        v_outbox := private.telegram_enqueue(a.workspace_id, a.chat_id, a.message_thread_id, 'send',
          jsonb_build_object('type', 'zeno_enable', 'proposalId', p.id, 'step', 'ask', 'forUserId', v_user),
          p.proposal_message_id);
        perform private.telegram_new_action(a.workspace_id, 'zeno_enable_confirm', p.id, null, a.chat_id,
          a.message_thread_id, v_outbox, v_user, false, v_exp);
        perform private.telegram_new_action(a.workspace_id, 'zeno_enable_cancel', p.id, null, a.chat_id,
          a.message_thread_id, v_outbox, v_user, false, v_exp);
        update public.telegram_actions set proposal_round = p.reoffers where outbox_id = v_outbox;
      end if;
      return v_base || jsonb_build_object('status', 'ok');
    end if;
    -- [Sì] / [No]: monouso, si consumano insieme. Dopo [Sì] il server accende Zeno come la persona e chiama
    -- finish_telegram_zeno_enable con questo token.
    update public.telegram_actions set used_at = now(), used_by = v_user
    where outbox_id = a.outbox_id and used_at is null;
    if a.kind = 'zeno_enable_cancel' and a.message_id is not null then
      perform private.telegram_enqueue(a.workspace_id, a.chat_id, a.message_thread_id, 'edit',
        jsonb_build_object('type', 'zeno_enable', 'proposalId', p.id, 'step', 'cancelled', 'forUserId', v_user),
        null, a.message_id, 'zeno_confirm_closed:' || a.outbox_id::text);
    end if;
    return v_base || jsonb_build_object('status', 'ok');
  end if;

  if a.proposal_id is not null then
    select * into p from public.telegram_order_proposals where id = a.proposal_id for update;
    v_base := v_base || jsonb_build_object('clientId', p.client_id);
    if p.status <> 'pending' or p.expires_at <= now() then
      return v_base || jsonb_build_object('status', 'stale');
    end if;
    if a.kind = 'order_go' and (v_role = 'viewer' or not private.can_operate_as(p.workspace_id, p.client_id, v_user)) then
      return v_base || jsonb_build_object('status', 'not_allowed');
    end if;
    -- Vai e Annulla si consumano insieme
    update public.telegram_actions set used_at = now(), used_by = v_user
    where proposal_id = p.id and used_at is null;
    if a.kind = 'order_go' then
      update public.telegram_order_proposals set status = 'launching', confirmed_by = v_user, updated_at = now()
      where id = p.id;
    else
      update public.telegram_order_proposals set status = 'cancelled', updated_at = now() where id = p.id
      returning * into p;
      perform private.telegram_proposal_outcome(p.id);
    end if;
    return v_base || jsonb_build_object('status', 'ok');
  end if;

  -- bozze
  select * into d from public.drafts where id = a.draft_id;
  v_client := d.client_id;
  v_base := v_base || jsonb_build_object('clientId', v_client);
  if d.status <> 'pending' then
    return v_base || jsonb_build_object('status', 'stale');
  end if;
  -- spese e pubblicazioni solo nell'app; per le altre la regola di canDecideDraft (Capo, o Manager assegnato)
  if d.requires_capo or not (
    v_role = 'capo'
    or (v_role = 'manager' and (v_client is null or exists (
      select 1 from public.client_assignments ca where ca.client_id = v_client and ca.user_id = v_user)))
  ) then
    return v_base || jsonb_build_object('status', 'not_allowed');
  end if;

  if a.kind in ('draft_approve', 'draft_reject') then
    -- seconda conferma per chi ha premuto (una sola aperta alla volta per persona e bozza)
    if not exists (
      select 1 from public.telegram_actions x
      where x.draft_id = d.id and x.for_user_id = v_user and x.used_at is null and x.expires_at > now()
        and x.kind in ('draft_approve_confirm', 'draft_reject_reason')
    ) then
      v_exp := now() + interval '5 minutes';
      v_outbox := private.telegram_enqueue(a.workspace_id, a.chat_id, a.message_thread_id, 'send',
        jsonb_build_object('type', 'draft_confirm', 'draftId', d.id,
          'decision', case when a.kind = 'draft_approve' then 'approve' else 'reject' end, 'forUserId', v_user),
        a.message_id);
      perform private.telegram_new_action(a.workspace_id,
        case when a.kind = 'draft_approve' then 'draft_approve_confirm' else 'draft_reject_reason' end,
        null, d.id, a.chat_id, a.message_thread_id, v_outbox, v_user, false, v_exp);
      perform private.telegram_new_action(a.workspace_id, 'draft_confirm_cancel', null, d.id, a.chat_id,
        a.message_thread_id, v_outbox, v_user, false, v_exp);
    end if;
    return v_base || jsonb_build_object('status', 'ok');
  end if;

  -- seconda conferma (monouso): si consumano tutti i pulsanti di quel messaggio
  update public.telegram_actions set used_at = now(), used_by = v_user
  where outbox_id = a.outbox_id and used_at is null;
  if a.kind = 'draft_confirm_cancel' then
    perform private.telegram_enqueue(a.workspace_id, a.chat_id, a.message_thread_id, 'edit',
      jsonb_build_object('type', 'draft_confirm', 'draftId', d.id,
        'decision', case when exists (select 1 from public.telegram_actions x where x.outbox_id = a.outbox_id
          and x.kind = 'draft_reject_reason') then 'reject' else 'approve' end, 'forUserId', v_user),
      null, a.message_id, 'draft_confirm_closed:' || a.outbox_id::text);
  end if;
  return v_base || jsonb_build_object('status', 'ok');
end;
$$;

-- -----------------------------------------------------------------------------
-- 5. Dopo [Sì]: Zeno acceso come la persona → la stessa proposta torna in attesa
-- -----------------------------------------------------------------------------

-- `p_token`: il [Sì] appena consumato da `claim_telegram_action` (lo conosce solo il server fidato). `p_error`: il
-- rifiuto dell'accensione (RLS, ruolo cambiato, produzione non ancora attiva…). Il DB non si fida dell'esito: ripropone
-- solo se Zeno risulta acceso per il cliente. Idempotente: una proposta già riproposta non si ripropone di nuovo.
create function public.finish_telegram_zeno_enable(p_token text, p_error text default null)
returns public.telegram_order_proposals
language plpgsql security definer
set search_path = ''
as $$
declare
  a public.telegram_actions;
  p public.telegram_order_proposals;
  g public.telegram_groups;
  v_failed boolean;
begin
  select * into a from public.telegram_actions where token = p_token for update;
  if not found or a.kind <> 'zeno_enable_confirm' or a.used_at is null or a.used_by is null
     or a.used_by is distinct from a.for_user_id then
    raise exception 'conferma di [Accendi Zeno] non valida' using errcode = '22023';
  end if;
  select * into p from public.telegram_order_proposals where id = a.proposal_id for update;
  g := private.telegram_group_for(p.chat_id, p.message_thread_id);
  -- gruppo scollegato nel frattempo: niente messaggi (la coda di quella chat è già stata scartata), niente proposta
  if g.id is null or g.id is distinct from p.group_id then
    return p;
  end if;
  -- [Sì] di un giro passato, arrivato in ritardo: la proposta è già stata riproposta (e magari è fallita di nuovo).
  -- Non si ripropone: la sua conferma l'ha già chiusa la riproposta, il giro nuovo ha il suo [Accendi Zeno].
  if a.proposal_round is distinct from p.reoffers then
    return p;
  end if;
  v_failed := nullif(btrim(coalesce(p_error, '')), '') is not null
    or private.telegram_zeno_off(p.workspace_id, p.client_id);
  if not v_failed and p.status = 'failed' and p.job_id is null then
    -- chiude anche questa conferma con "acceso"
    perform private.telegram_zeno_reoffer(p.id, a.used_by);
    select * into p from public.telegram_order_proposals where id = p.id;
  elsif a.message_id is not null then
    -- non acceso (resta valido [Accendi Zeno] per riprovare), oppure già riproposto da un altro
    perform private.telegram_enqueue(p.workspace_id, p.chat_id, p.message_thread_id, 'edit',
      jsonb_build_object('type', 'zeno_enable', 'proposalId', p.id,
        'step', case when v_failed then 'failed' else 'enabled' end, 'forUserId', a.used_by),
      null, a.message_id, 'zeno_confirm_closed:' || a.outbox_id::text);
  end if;
  return p;
end;
$$;

-- -----------------------------------------------------------------------------
-- 6. Privilegi: tutto solo del ruolo di servizio
-- -----------------------------------------------------------------------------
revoke all on function private.telegram_zeno_off(uuid, uuid) from public, anon, authenticated;
revoke all on function private.telegram_zeno_enablers_linked(uuid, uuid) from public, anon, authenticated;
revoke all on function private.telegram_zeno_reoffer(uuid, uuid) from public, anon, authenticated;
revoke all on function private.telegram_proposal_outcome(uuid) from public, anon, authenticated;
revoke all on function private.telegram_claim(text, bigint, bigint, bigint) from public, anon, authenticated;
revoke all on function public.finish_telegram_order_launch(uuid, uuid, text, text) from public, anon, authenticated;
revoke all on function public.finish_telegram_zeno_enable(text, text) from public, anon, authenticated;
grant execute on function public.finish_telegram_order_launch(uuid, uuid, text, text) to service_role;
grant execute on function public.finish_telegram_zeno_enable(text, text) to service_role;
