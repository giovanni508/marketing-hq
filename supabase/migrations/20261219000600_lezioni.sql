-- =============================================================================
-- HQ Lab · Integrazione · Decisioni sulle lezioni
-- proposed → active | retired; active → retired; retired non torna indietro (LESSON_TRANSITIONS).
-- =============================================================================

create function private.lessons_guard() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if new.status is distinct from old.status and not (
    (old.status = 'proposed' and new.status in ('active', 'retired'))
    or (old.status = 'active' and new.status = 'retired')
  ) then
    raise exception 'passaggio di stato della lezione non ammesso: % → %', old.status, new.status
      using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger lessons_guard before update on public.lessons
  for each row execute function private.lessons_guard();
