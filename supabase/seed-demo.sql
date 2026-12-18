-- File generato da packages/db/src/seed (pnpm db:seed:gen). Non modificare a mano.
-- SOLO LOCALE/TEST: utenti finti. Non applicare al progetto Supabase di produzione.

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at) values
  ('00000000-0000-0000-0000-000000000000', '00000000-0000-4000-8000-0000000000a1', 'authenticated', 'authenticated', 'giovanni@example.com', '', now(), '{"provider":"email","providers":["email"]}'::jsonb, '{"display_name":"Giovanni"}'::jsonb, now(), now()),
  ('00000000-0000-0000-0000-000000000000', '00000000-0000-4000-8000-0000000000a2', 'authenticated', 'authenticated', 'socio.demo@example.com', '', now(), '{"provider":"email","providers":["email"]}'::jsonb, '{"display_name":"Socio Demo"}'::jsonb, now(), now()),
  ('00000000-0000-0000-0000-000000000000', '00000000-0000-4000-8000-0000000000a3', 'authenticated', 'authenticated', 'operatore.demo@example.com', '', now(), '{"provider":"email","providers":["email"]}'::jsonb, '{"display_name":"Operatore Demo"}'::jsonb, now(), now()),
  ('00000000-0000-0000-0000-000000000000', '00000000-0000-4000-8000-0000000000a4', 'authenticated', 'authenticated', 'ospite.demo@example.com', '', now(), '{"provider":"email","providers":["email"]}'::jsonb, '{"display_name":"Ospite Demo"}'::jsonb, now(), now())
on conflict do nothing;
insert into public.members (id, workspace_id, user_id, role, display_name, email, avatar_color) values
  ('274723e8-e1d5-4089-9123-e487cd64d03b', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000a1', 'capo', 'Giovanni', 'giovanni@example.com', '#F1B855'),
  ('7b02224b-4fdb-4300-b16b-fa70075835d8', '00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-0000000000a1', 'capo', 'Giovanni', 'giovanni@example.com', '#F1B855'),
  ('344798ad-d25c-46ef-a522-3066bc6c4ee5', '00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-0000000000a2', 'manager', 'Socio Demo', 'socio.demo@example.com', '#86BBEA'),
  ('8950b65f-6112-4fc2-8d25-ea4ae9a6d0ab', '00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-0000000000a3', 'operatore', 'Operatore Demo', 'operatore.demo@example.com', '#86EADB'),
  ('82688d58-9615-4918-b1bf-5e99b2a14b63', '00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-0000000000a4', 'viewer', 'Ospite Demo', 'ospite.demo@example.com', '#CF86EA')
on conflict do nothing;
insert into public.client_assignments (workspace_id, client_id, user_id) values
  ('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000a1'),
  ('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000a2'),
  ('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000a3')
on conflict do nothing;
insert into public.devices (id, workspace_id, user_id, machine_id, name, platform, app_version, capabilities) values
  ('bf65b672-4ebf-4077-833d-eddbcd49ab67', '00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-0000000000a1', 'machine-pc-ufficio', 'PC Ufficio', 'windows', '0.1.0', array['claude', 'google-drive', 'meta-ads', 'ghl', 'hq-memory']::text[]),
  ('46196f7d-31c6-4871-8937-7e2cb01bdb48', '00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-0000000000a2', 'machine-portatile-socio', 'Portatile di Socio Demo', 'macos', '0.1.0', array['claude', 'google-drive', 'hq-memory']::text[]),
  ('373f7256-8e94-4bf3-8728-c629073ef53a', '00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-0000000000a3', 'machine-portatile-operatore', 'Portatile di Operatore Demo', 'windows', '0.1.0', array['claude', 'google-drive', 'ghl', 'hq-memory']::text[])
on conflict do nothing;
