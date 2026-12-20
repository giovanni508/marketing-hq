-- =============================================================================
-- Telegram: un ordine il cui job non è stato preso da nessun computer idoneo (scaduto in coda con
-- `expire_unclaimed_jobs`, last_error `needs_device: ...`) dice al gruppo PERCHÉ non è partito.
-- Prima il gruppo riceveva solo "Non riuscito: ... guarda i dettagli in Live" (senza run, senza dettagli).
-- Cambia solo `private.telegram_on_job_status`: stessa logica di 20261219001900, più la ragione leggibile nella proposta
-- (`failure_reason`, che l'avviso finale mostra tra parentesi). Nessuna tabella nuova, nessun nuovo tipo di pulsante.
-- =============================================================================

create or replace function private.telegram_on_job_status() returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_id uuid;
  p public.telegram_order_proposals;
begin
  if new.status is not distinct from old.status then
    return null;
  end if;
  begin
    if new.kind::text = 'transcription' then
      if new.status in ('failed', 'cancelled') then
        for p in
          update public.telegram_order_proposals
          set status = 'failed', updated_at = now(),
              failure_reason = left('transcription_failed: ' || coalesce(new.last_error, new.status::text), 500)
          where transcription_job_id = new.id and status = 'transcribing' returning *
        loop
          perform private.telegram_notice(p.workspace_id, p.chat_id, p.message_thread_id, 'transcription_failed',
            p.source_message_id, p.client_id, 'transcript_failed:' || p.id::text);
        end loop;
      end if;
      return null;
    end if;
    -- nessun computer idoneo lo ha preso in tempo: il gruppo lo sa e sa cosa fare (frase fissa, mai testo del job)
    if new.status = 'failed' and new.last_error like 'needs\_device:%' then
      update public.telegram_order_proposals x
      set failure_reason = case when new.last_error like '%connettori%'
            then 'nessun computer con i collegamenti giusti lo ha preso: collega i connettori e rilancia'
            else 'nessun computer acceso di chi può lavorare su questo cliente: accendilo e rilancia' end,
          updated_at = now()
      where x.job_id = new.id;
    end if;
    for v_id in
      select s.id from public.telegram_status_messages s
      join public.telegram_order_proposals x on x.id = s.proposal_id
      where x.job_id = new.id and s.state = 'live'
    loop
      if new.status in ('succeeded', 'failed', 'cancelled') then
        perform private.telegram_finish_status(v_id);
      else
        perform private.telegram_refresh_status(v_id);
      end if;
    end loop;
  exception when others then
    raise warning 'telegram: stato del job non riportato (%)', sqlerrm;
  end;
  return null;
end;
$$;

revoke all on function private.telegram_on_job_status() from public, anon, authenticated;
