-- =============================================================================
-- HQ Lab · Bot Telegram: correzioni della revisione (decisione 161)
--
-- * telegram_sweep: ogni proposta in un blocco con eccezione; la chiave del lancio deriva dal token del Vai (non
--   leggibile con una sessione); un job che non è il lancio di quell'ordine fa fallire la proposta, mai la pulizia;
--   la trascrizione mai presa dice "no_transcriber" (prima la proposta e l'avviso, poi il job);
-- * testo dell'ordine: normalizzato (NFC) e senza caratteri nascosti o di controllo, in un solo punto (creazione
--   della proposta e consegna della trascrizione): il testo salvato è quello mostrato e quello che parte;
-- * pulsanti: scadono allo scollegamento e valgono solo con un gruppo ancora legato;
-- * migrate_telegram_chat: chat di arrivo già legata = -1, non un errore;
-- * 403 a un topic scollega quel topic, non tutto il supergruppo;
-- * forget_telegram_update: un update che ha fallito si può riprovare;
-- * revoca esplicita delle funzioni di ruolo ad authenticated e anon.
-- =============================================================================

-- Il testo è "pulito" se non contiene controlli (tranne a capo e tabulazione), C1, formato Unicode (Cf: bidi, zero
-- width, tag…), uso privato o non assegnati ai piani alti.
create function private.telegram_text_is_clean(p_text text) returns boolean
language sql immutable security definer
set search_path = ''
as $$
  select p_text is not null and p_text !~ '[\u0001-\u0008\u000B-\u001F\u007F-\u009F\u00AD\u061C\u06DD\u070F\u180E\u200B-\u200F\u2028-\u202E\u2060-\u206F\uFEFF\uFFF9-\uFFFB\uE000-\uF8FF\U000E0000-\U000E01EF\U000F0000-\U0010FFFF]';
$$;
revoke all on function private.telegram_text_is_clean(text) from public, anon, authenticated;

create or replace function private.telegram_after_unlink(p_group_id uuid) returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  g public.telegram_groups;
begin
  select * into g from public.telegram_groups where id = p_group_id;
  update public.telegram_status_messages set state = 'finished', finished_at = now()
  where group_id = g.id and state = 'live';
  update public.telegram_order_proposals set status = 'cancelled', updated_at = now()
  where group_id = g.id and status in ('transcribing', 'pending');
  -- i pulsanti di quella chat/topic (anche Approva e Rifiuta delle bozze, 72 ore) smettono di valere subito
  update public.telegram_actions a set expires_at = now()
  where a.chat_id = g.chat_id and a.message_thread_id is not distinct from g.message_thread_id
    and a.used_at is null and a.expires_at > now();
  update public.telegram_outbox set status = 'dropped', error = 'gruppo scollegato'
  where chat_id = g.chat_id and message_thread_id is not distinct from g.message_thread_id and status = 'queued';
end;
$$;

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

create or replace function public.create_telegram_order(
  p_chat_id bigint,
  p_thread_id bigint,
  p_telegram_user_id bigint,
  p_source_message_id bigint,
  p_source text,
  p_text text default null,
  p_voice_duration_seconds integer default null
) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  g public.telegram_groups;
  v_user uuid;
  v_text text := nullif(btrim(normalize(replace(replace(coalesce(p_text, ''), E'\r\n', E'\n'), E'\r', E'\n'), NFC)), '');
  p public.telegram_order_proposals;
begin
  if p_source not in ('text', 'voice') then
    raise exception 'origine non valida' using errcode = '22023';
  end if;
  g := private.telegram_group_for(p_chat_id, p_thread_id);
  if g.id is null then
    return jsonb_build_object('status', 'not_linked', 'proposalId', null);
  end if;
  select l.user_id into v_user from public.telegram_user_links l
  where l.workspace_id = g.workspace_id and l.telegram_user_id = p_telegram_user_id;
  if v_user is null then
    return jsonb_build_object('status', 'not_linked', 'proposalId', null);
  end if;
  if private.role_of(g.workspace_id, v_user) = 'viewer'
     or not private.can_operate_as(g.workspace_id, g.client_id, v_user) then
    return jsonb_build_object('status', 'not_allowed', 'proposalId', null);
  end if;
  if exists (
    select 1 from public.telegram_order_proposals x
    where x.chat_id = p_chat_id and x.source_message_id = p_source_message_id
  ) then
    return jsonb_build_object('status', 'duplicate', 'proposalId', null);
  end if;
  if p_source = 'text' and v_text is null then
    return jsonb_build_object('status', 'empty', 'proposalId', null);
  end if;
  -- niente caratteri nascosti o di controllo: il testo salvato è quello mostrato e quello che parte
  if p_source = 'text' and not private.telegram_text_is_clean(v_text) then
    return jsonb_build_object('status', 'invalid_text', 'proposalId', null);
  end if;
  if p_source = 'text' and char_length(v_text) > 1000 then
    return jsonb_build_object('status', 'too_long', 'proposalId', null);
  end if;
  if p_source = 'voice' and coalesce(p_voice_duration_seconds, 0) > 120 then
    return jsonb_build_object('status', 'voice_too_long', 'proposalId', null);
  end if;

  perform pg_advisory_xact_lock(hashtextextended('hq:telegram_orders:' || g.id::text, 0));
  if (select count(*) from public.telegram_order_proposals x
      where x.group_id = g.id and x.created_at > now() - interval '1 hour') >= g.orders_per_hour then
    return jsonb_build_object('status', 'rate_limited', 'proposalId', null);
  end if;

  insert into public.telegram_order_proposals (
    workspace_id, client_id, group_id, chat_id, message_thread_id, source_message_id, source, requested_by,
    telegram_user_id, text, voice_duration_seconds, status, expires_at
  )
  values (
    g.workspace_id, g.client_id, g.id, p_chat_id, g.message_thread_id, p_source_message_id, p_source, v_user,
    p_telegram_user_id, case when p_source = 'text' then v_text end, p_voice_duration_seconds,
    case when p_source = 'text' then 'pending' else 'transcribing' end, now() + interval '30 minutes'
  )
  returning * into p;
  if p.status = 'pending' then
    perform private.telegram_offer_proposal(p.id);
  end if;
  return jsonb_build_object('status', 'ok', 'proposalId', p.id);
end;
$$;

create or replace function public.submit_telegram_transcript(p_job_id uuid, p_device_id uuid, p_result jsonb)
returns public.telegram_order_proposals
language plpgsql security definer
set search_path = ''
as $$
declare
  v_job public.job_queue;
  p public.telegram_order_proposals;
  v_ok boolean := coalesce((p_result ->> 'ok')::boolean, false);
  v_text text := btrim(normalize(replace(replace(coalesce(p_result ->> 'text', ''), E'\r\n', E'\n'), E'\r', E'\n'), NFC));
  v_error text := left(coalesce(p_result ->> 'error', 'trascrizione non riuscita'), 300);
begin
  v_job := private.owned_job(p_job_id, p_device_id);
  if v_job.kind::text <> 'transcription' then
    raise exception 'il job non è una trascrizione' using errcode = '22023';
  end if;
  select * into p from public.telegram_order_proposals
  where transcription_job_id = v_job.id and workspace_id = v_job.workspace_id for update;
  if not found or p.status <> 'transcribing' then
    raise exception 'la proposta non attende più questa trascrizione' using errcode = '55000';
  end if;

  if v_ok and char_length(v_text) between 1 and 1000 and private.telegram_text_is_clean(v_text) then
    update public.telegram_order_proposals
    set text = v_text, status = 'pending', expires_at = now() + interval '30 minutes', updated_at = now()
    where id = p.id returning * into p;
    perform private.telegram_offer_proposal(p.id);
  else
    update public.telegram_order_proposals
    set status = 'failed', updated_at = now(),
        failure_reason = case when v_ok and char_length(v_text) > 1000 then 'too_long'
                              when v_ok and char_length(v_text) = 0 then 'empty'
                              when v_ok then 'invalid_text' else 'transcription_failed: ' || v_error end
    where id = p.id returning * into p;
    perform private.telegram_notice(p.workspace_id, p.chat_id, p.message_thread_id,
      case when v_ok and char_length(v_text) > 1000 then 'order_too_long'
           when v_ok and char_length(v_text) = 0 then 'order_empty'
           when v_ok then 'order_invalid_text' else 'transcription_failed' end,
      p.source_message_id, p.client_id, 'transcript_failed:' || p.id::text);
  end if;

  update public.job_queue
  set status = case when v_ok then 'succeeded'::public.job_status else 'failed'::public.job_status end,
      result = jsonb_build_object('proposalId', p.id, 'ok', v_ok),
      last_error = case when v_ok then null else v_error end,
      completed_at = now(), lease_until = null
  where id = v_job.id;
  return p;
end;
$$;

create or replace function public.telegram_sweep() returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  p public.telegram_order_proposals;
  v_job public.job_queue;
  v_expired integer := 0;
  v_finished integer := 0;
  v_recovered integer := 0;
  v_deleted integer := 0;
  v_n integer;
  v_id uuid;
  v_token text;
  v_never boolean;
begin
  -- proposte non confermate entro 30 minuti
  for p in
    update public.telegram_order_proposals set status = 'expired', updated_at = now()
    where status = 'pending' and expires_at <= now() returning *
  loop
    perform private.telegram_proposal_outcome(p.id);
    v_expired := v_expired + 1;
  end loop;

  -- lanci interrotti (server caduto tra Vai e il job): il job si cerca per la chiave legata al token del Vai (non
  -- leggibile con una sessione). Un job che non è il lancio di questo ordine (altra persona o altro cliente) non
  -- vale: la proposta fallisce. Ogni proposta ha il suo blocco: una riga storta non ferma la pulizia di tutti.
  for p in
    select * from public.telegram_order_proposals
    where status = 'launching' and updated_at < now() - interval '2 minutes' for update
  loop
    begin
      select a.token into v_token from public.telegram_actions a
      where a.proposal_id = p.id and a.kind = 'order_go' order by a.created_at limit 1;
      v_job := null;
      if v_token is not null then
        select * into v_job from public.job_queue j
        where j.workspace_id = p.workspace_id and j.dedupe_key = 'telegram:order:' || v_token;
      end if;
      if v_job.id is not null and v_job.created_by is not distinct from p.confirmed_by
         and v_job.client_id is not distinct from p.client_id then
        perform public.finish_telegram_order_launch(p.id, v_job.id, null);
      elsif v_job.id is not null then
        perform public.finish_telegram_order_launch(p.id, null, 'lancio non corrispondente: rimanda l''ordine');
      else
        perform public.finish_telegram_order_launch(p.id, null, 'lancio interrotto: rimanda l''ordine');
      end if;
      v_recovered := v_recovered + 1;
    exception when others then
      raise warning 'telegram: lancio % non recuperato (%)', p.id, sqlerrm;
      update public.telegram_order_proposals
      set status = 'failed', failure_reason = 'lancio non recuperato: rimanda l''ordine', updated_at = now()
      where id = p.id and status = 'launching';
      perform private.telegram_proposal_outcome(p.id);
    end;
  end loop;

  -- trascrizioni ferme da 10 minuti: prima la proposta e l'avviso giusto, poi il job (annullarlo per primo farebbe
  -- scattare il trigger del job, che metterebbe in coda "transcription_failed" con la stessa chiave e farebbe
  -- scartare "no_transcriber")
  for p in
    select * from public.telegram_order_proposals
    where status = 'transcribing' and created_at < now() - interval '10 minutes' for update
  loop
    select * into v_job from public.job_queue where id = p.transcription_job_id;
    v_never := v_job.id is null or v_job.claimed_by is null;
    update public.telegram_order_proposals
    set status = 'failed', updated_at = now(),
        failure_reason = case when v_never then 'no_transcriber' else 'transcription_failed: tempo scaduto' end
    where id = p.id;
    perform private.telegram_notice(p.workspace_id, p.chat_id, p.message_thread_id,
      case when v_never then 'no_transcriber' else 'transcription_failed' end,
      p.source_message_id, p.client_id, 'transcript_failed:' || p.id::text);
    update public.job_queue set status = 'cancelled', completed_at = now(), lease_until = null
    where id = p.transcription_job_id and status in ('queued', 'claimed', 'running');
  end loop;

  -- dirette oltre il tempo massimo
  for v_id in select s.id from public.telegram_status_messages s where s.state = 'live' and s.live_until <= now()
  loop
    perform private.telegram_finish_status(v_id);
    v_finished := v_finished + 1;
  end loop;

  -- pulizia
  delete from private.telegram_updates where received_at < now() - interval '7 days';
  delete from public.telegram_link_codes where expires_at < now() - interval '1 day';
  get diagnostics v_n = row_count;
  v_deleted := v_deleted + v_n;
  delete from public.telegram_actions where expires_at < now() - interval '7 days'
    or (used_at is not null and used_at < now() - interval '7 days');
  get diagnostics v_n = row_count;
  v_deleted := v_deleted + v_n;
  delete from public.telegram_outbox
  where status in ('sent', 'failed', 'dropped') and created_at < now() - interval '7 days'
    and not exists (select 1 from public.telegram_actions a where a.outbox_id = telegram_outbox.id);
  get diagnostics v_n = row_count;
  v_deleted := v_deleted + v_n;

  return jsonb_build_object('expiredProposals', v_expired, 'finishedStatus', v_finished,
    'recoveredLaunches', v_recovered, 'deleted', v_deleted);
end;
$$;

create or replace function public.migrate_telegram_chat(p_from_chat_id bigint, p_to_chat_id bigint) returns integer
language plpgsql security definer
set search_path = ''
as $$
declare
  v_n integer;
begin
  -- la chat di arrivo è già legata (altro cliente): niente eccezione, uno stato (-1) e nulla si sposta
  if exists (select 1 from public.telegram_groups x where x.chat_id = p_to_chat_id and x.unlinked_at is null) then
    return -1;
  end if;
  update public.telegram_status_messages set state = 'finished', finished_at = now()
  where chat_id = p_from_chat_id and state = 'live';
  update public.telegram_outbox set status = 'dropped', error = 'chat migrata'
  where chat_id = p_from_chat_id and status = 'queued';
  update public.telegram_groups set chat_id = p_to_chat_id, chat_type = 'supergroup'
  where chat_id = p_from_chat_id and unlinked_at is null;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

create or replace function public.complete_telegram_outbox(p_outbox_id uuid, p_result jsonb, p_text_hash text default null)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  o public.telegram_outbox;
  v_outcome text := p_result ->> 'outcome';
  v_msg bigint := nullif(p_result ->> 'telegramMessageId', '')::bigint;
  v_error text := left(p_result ->> 'error', 500);
  g public.telegram_groups;
begin
  select * into o from public.telegram_outbox where id = p_outbox_id for update;
  if not found or o.status <> 'sending' then
    return;
  end if;
  if v_outcome = 'sent' then
    update public.telegram_outbox
    set status = 'sent', sent_at = now(), lease_until = null, error = null,
        telegram_message_id = coalesce(v_msg, o.target_message_id)
    where id = o.id;
    if o.method = 'send' and v_msg is not null then
      update public.telegram_actions set message_id = v_msg where outbox_id = o.id;
      if o.intent ->> 'type' = 'order_proposal' then
        update public.telegram_order_proposals set proposal_message_id = v_msg
        where id = (o.intent ->> 'proposalId')::uuid;
      end if;
    end if;
    if o.intent ->> 'type' = 'status' then
      update public.telegram_status_messages
      set telegram_message_id = coalesce(telegram_message_id, case when o.method = 'send' then v_msg end),
          text_hash = coalesce(left(p_text_hash, 128), text_hash), last_edit_at = now()
      where id = (o.intent ->> 'statusMessageId')::uuid;
    end if;
  elsif v_outcome = 'retry' and o.attempts < 5 then
    update public.telegram_outbox
    set status = 'queued', lease_until = null, error = v_error,
        not_before = now() + make_interval(secs => least(greatest(coalesce((p_result ->> 'retryAfterSeconds')::integer, 5), 1), 3600))
    where id = o.id;
  elsif v_outcome = 'dropped' then
    update public.telegram_outbox set status = 'dropped', lease_until = null, error = v_error where id = o.id;
  else
    update public.telegram_outbox
    set status = 'failed', lease_until = null,
        error = left(coalesce(v_error, 'errore') || case when coalesce((p_result ->> 'forbidden')::boolean, false)
          then case when o.message_thread_id is null then ' [403: chat intera]' else ' [403: topic ' || o.message_thread_id::text || ']' end
          else '' end, 500)
    where id = o.id;
    -- bot tolto dal gruppo o bloccato: il gruppo si scollega
    if coalesce((p_result ->> 'forbidden')::boolean, false) and o.chat_id < 0 then
      for g in
        update public.telegram_groups set unlinked_at = now(), unlink_reason = 'bot_removed'
        where chat_id = o.chat_id and unlinked_at is null
          and (o.message_thread_id is null or message_thread_id is not distinct from o.message_thread_id)
        returning *
      loop
        perform private.telegram_after_unlink(g.id);
      end loop;
    end if;
  end if;
end;
$$;

-- Un update che ha fallito a metà si può riprovare (Telegram lo rimanda): il server lo "dimentica".
create function public.forget_telegram_update(p_update_id bigint) returns void
language sql security definer
set search_path = ''
as $$
  delete from private.telegram_updates where update_id = p_update_id;
$$;
revoke all on function public.forget_telegram_update(bigint) from public, anon, authenticated;
grant execute on function public.forget_telegram_update(bigint) to service_role;

revoke all on function private.role_of(uuid, uuid) from public, anon, authenticated;
revoke all on function private.can_operate_as(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function private.can_manage_as(uuid, uuid, uuid) from public, anon, authenticated;
