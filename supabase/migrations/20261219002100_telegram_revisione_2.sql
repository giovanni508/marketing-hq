-- =============================================================================
-- HQ Lab · Bot Telegram: residui della riverifica (decisione 162)
--
-- * testo dell'ordine: l'insieme vietato nel DB è IDENTICO a quello del bot (`hasHiddenChars`, render.ts): controlli,
--   formato Unicode, uso privato, e in più i selettori di variante FE00–FE0D ed E0100–E01EF (Mn, ma portano byte
--   nascosti) e due o più selettori di fila (un solo FE0E/FE0F dopo un'emoji resta ammesso);
-- * telegram_sweep: se il lancio non si recupera ma il job di quell'ordine esiste, la proposta è "lanciata" (non
--   "rimanda l'ordine": partirebbe due volte); se anche il gestore dell'errore fallisce, la riga si salta.
-- =============================================================================
create or replace function private.telegram_text_is_clean(p_text text) returns boolean
language sql immutable security definer
set search_path = ''
as $$
  select p_text is not null
    and p_text !~ '[\u0001-\u0008\u000B-\u001F\u007F-\u009F\u00AD\u0600-\u0605\u061C\u06DD\u070F\u0890-\u0891\u08E2\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\uE000-\uF8FF\uFE00-\uFE0D\uFEFF\uFFF9-\uFFFB\U000110BD\U000110CD\U00013430-\U0001343F\U0001BCA0-\U0001BCA3\U0001D173-\U0001D17A\U000E0001\U000E0020-\U000E007F\U000E0100-\U000E01EF\U000F0000-\U000FFFFD\U00100000-\U0010FFFD]'
    and p_text !~ '[\uFE0E\uFE0F]{2}';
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
      -- il gestore dell'errore non deve mai fermare gli altri: se fallisce anche lui, la riga si salta
      begin
        if v_job.id is not null and v_job.created_by is not distinct from p.confirmed_by
           and v_job.client_id is not distinct from p.client_id then
          -- il job di questo ordine esiste (e gira): non si dice "rimanda" (partirebbe due volte)
          update public.telegram_order_proposals
          set status = 'launched', job_id = v_job.id, updated_at = now(),
              failure_reason = 'lanciato, ma non riesco a seguirlo: guardalo in Live'
          where id = p.id and status = 'launching';
        else
          update public.telegram_order_proposals
          set status = 'failed', failure_reason = 'lancio non recuperato: rimanda l''ordine', updated_at = now()
          where id = p.id and status = 'launching';
        end if;
        perform private.telegram_proposal_outcome(p.id);
      exception when others then
        raise warning 'telegram: lancio % saltato (%)', p.id, sqlerrm;
      end;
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
