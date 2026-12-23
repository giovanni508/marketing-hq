-- File generato da packages/db/src/seed (pnpm db:seed:gen). Non modificare a mano.
-- Workspace
insert into public.workspaces (id, slug, name) values
  ('00000000-0000-4000-8000-000000000001', 'giovanni', 'Giovanni'),
  ('00000000-0000-4000-8000-000000000002', 'sales-process', 'Sales Process')
on conflict do nothing;

-- Impostazioni: tetto di spesa 0 €, template cartelle Drive, briefing alle 08:00
insert into public.workspace_settings (workspace_id, monthly_spend_cap_eur, folder_template, expected_agency_accounts, timezone, briefing_time) values
  ('00000000-0000-4000-8000-000000000001', 0, '{"version":1,"folders":[{"name":"01_Materiali cliente","description":"Logo, foto, video, documenti caricati dal cliente o dal team"},{"name":"02_Brand","description":"Brand book, palette, font, tono di voce"},{"name":"03_Marketing","children":[{"name":"Strategie"},{"name":"Ads Meta","description":"Copy, brief, creatività per campagna e data"},{"name":"Analisi concorrenza"}]},{"name":"04_Social","description":"Piani editoriali, post, visual","children":[{"name":"Piani editoriali","description":"Una sottocartella AAAA-MM per piano"},{"name":"Contenuti","description":"Immagini e foto pronte dei post, una sottocartella AAAA-MM"},{"name":"Reel","description":"Clip e reel montati, una sottocartella AAAA-MM"}]},{"name":"05_Sito e SEO"},{"name":"06_Report","description":"Report mensili e briefing, AAAA-MM","children":[{"name":"Briefing"}]},{"name":"07_Preventivi e fatture"},{"name":"08_Audio e voce"},{"name":"99_Archivio"}]}'::jsonb, '{}'::jsonb, 'Europe/Rome', '08:00'),
  ('00000000-0000-4000-8000-000000000002', 0, '{"version":1,"folders":[{"name":"01_Materiali cliente","description":"Logo, foto, video, documenti caricati dal cliente o dal team"},{"name":"02_Brand","description":"Brand book, palette, font, tono di voce"},{"name":"03_Marketing","children":[{"name":"Strategie"},{"name":"Ads Meta","description":"Copy, brief, creatività per campagna e data"},{"name":"Analisi concorrenza"}]},{"name":"04_Social","description":"Piani editoriali, post, visual","children":[{"name":"Piani editoriali","description":"Una sottocartella AAAA-MM per piano"},{"name":"Contenuti","description":"Immagini e foto pronte dei post, una sottocartella AAAA-MM"},{"name":"Reel","description":"Clip e reel montati, una sottocartella AAAA-MM"}]},{"name":"05_Sito e SEO"},{"name":"06_Report","description":"Report mensili e briefing, AAAA-MM","children":[{"name":"Briefing"}]},{"name":"07_Preventivi e fatture"},{"name":"08_Audio e voce"},{"name":"99_Archivio"}]}'::jsonb, '{}'::jsonb, 'Europe/Rome', '08:00')
on conflict do nothing;

-- Tassonomia dei settori (per workspace)
insert into public.sectors (id, workspace_id, slug, name, parent_id) values
  ('c64d5a4e-8a36-4265-85a7-1cfb1c143b91', '00000000-0000-4000-8000-000000000001', 'ristorazione-e-locali', 'Ristorazione e locali', null),
  ('7ac42126-f409-4232-bf9f-11d38cec08ec', '00000000-0000-4000-8000-000000000001', 'salute-e-benessere', 'Salute e benessere', null),
  ('30a7ef83-d21d-44f5-9fef-7c88b9cacd10', '00000000-0000-4000-8000-000000000001', 'e-commerce', 'E-commerce', null),
  ('a307eeb8-fb44-4653-87c2-d8ba14b44342', '00000000-0000-4000-8000-000000000001', 'servizi-b2b', 'Servizi B2B', null),
  ('2ca410a6-932b-4f12-8e81-151240641a69', '00000000-0000-4000-8000-000000000001', 'automotive', 'Automotive', null)
on conflict do nothing;
insert into public.sectors (id, workspace_id, slug, name, parent_id) values
  ('b397d472-aa22-4163-a17d-2781e4a3ff1b', '00000000-0000-4000-8000-000000000001', 'bar', 'Bar', 'c64d5a4e-8a36-4265-85a7-1cfb1c143b91'),
  ('ff5be490-e7c2-42a2-9522-2b3f26f08840', '00000000-0000-4000-8000-000000000001', 'ristoranti', 'Ristoranti', 'c64d5a4e-8a36-4265-85a7-1cfb1c143b91'),
  ('848027a5-7ac3-4753-93bd-6bac902046ab', '00000000-0000-4000-8000-000000000001', 'pizzerie', 'Pizzerie', 'c64d5a4e-8a36-4265-85a7-1cfb1c143b91'),
  ('6d3f7e9b-eb6a-4d5f-b2e4-0caea9939ce8', '00000000-0000-4000-8000-000000000001', 'fitness', 'Fitness', '7ac42126-f409-4232-bf9f-11d38cec08ec'),
  ('9d425f65-0b8f-43fd-9ddb-15dee14d4e6c', '00000000-0000-4000-8000-000000000001', 'osteopatia', 'Osteopatia', '7ac42126-f409-4232-bf9f-11d38cec08ec'),
  ('42179932-6b11-4ffe-a849-d863facff487', '00000000-0000-4000-8000-000000000001', 'estetica', 'Estetica', '7ac42126-f409-4232-bf9f-11d38cec08ec'),
  ('b6d55fd7-3249-41ac-b9b2-46bb091c67b0', '00000000-0000-4000-8000-000000000001', 'moda-e-accessori', 'Moda e accessori', '30a7ef83-d21d-44f5-9fef-7c88b9cacd10'),
  ('e0592216-82ee-46f7-a15b-26521f642701', '00000000-0000-4000-8000-000000000001', 'orologi', 'Orologi', '30a7ef83-d21d-44f5-9fef-7c88b9cacd10'),
  ('0760f40f-dfd4-471d-ac65-e89f3617a1c6', '00000000-0000-4000-8000-000000000001', 'energia-e-fotovoltaico', 'Energia e fotovoltaico', 'a307eeb8-fb44-4653-87c2-d8ba14b44342'),
  ('34247498-f977-4251-971e-1792a6584fa0', '00000000-0000-4000-8000-000000000001', 'finanza', 'Finanza', 'a307eeb8-fb44-4653-87c2-d8ba14b44342'),
  ('bf0e1b1c-f1cc-454c-ad97-5979d2ff97aa', '00000000-0000-4000-8000-000000000001', 'formazione', 'Formazione', 'a307eeb8-fb44-4653-87c2-d8ba14b44342'),
  ('f0374241-5a2e-4305-ae40-b5779798fbd6', '00000000-0000-4000-8000-000000000001', 'riparazioni', 'Riparazioni', '2ca410a6-932b-4f12-8e81-151240641a69'),
  ('a2e02228-10b0-452f-a727-788890ff5ccb', '00000000-0000-4000-8000-000000000001', 'carrozzerie', 'Carrozzerie', '2ca410a6-932b-4f12-8e81-151240641a69')
on conflict do nothing;
insert into public.sectors (id, workspace_id, slug, name, parent_id) values
  ('272b7f14-9baa-439f-9129-864dcc65fa37', '00000000-0000-4000-8000-000000000002', 'ristorazione-e-locali', 'Ristorazione e locali', null),
  ('21582ecb-e54c-4c3b-aaf4-8044377c01f9', '00000000-0000-4000-8000-000000000002', 'salute-e-benessere', 'Salute e benessere', null),
  ('80333f76-eceb-4381-ba25-656f7ba5232b', '00000000-0000-4000-8000-000000000002', 'e-commerce', 'E-commerce', null),
  ('45610d6d-7a57-4b73-bb68-906b4e0f2e50', '00000000-0000-4000-8000-000000000002', 'servizi-b2b', 'Servizi B2B', null),
  ('7098d33c-5749-43c2-a04d-d9ed8182a51d', '00000000-0000-4000-8000-000000000002', 'automotive', 'Automotive', null)
on conflict do nothing;
insert into public.sectors (id, workspace_id, slug, name, parent_id) values
  ('2ffc97dd-a8eb-4890-96de-2964b67b7d79', '00000000-0000-4000-8000-000000000002', 'bar', 'Bar', '272b7f14-9baa-439f-9129-864dcc65fa37'),
  ('be88f19e-2067-4120-86d0-36bfcb6b451f', '00000000-0000-4000-8000-000000000002', 'ristoranti', 'Ristoranti', '272b7f14-9baa-439f-9129-864dcc65fa37'),
  ('fe332875-e15d-4654-86c0-ae418ef04df4', '00000000-0000-4000-8000-000000000002', 'pizzerie', 'Pizzerie', '272b7f14-9baa-439f-9129-864dcc65fa37'),
  ('787fabde-556d-44cd-b3c9-a774cd82bc21', '00000000-0000-4000-8000-000000000002', 'fitness', 'Fitness', '21582ecb-e54c-4c3b-aaf4-8044377c01f9'),
  ('72928229-c4d8-4aa3-a082-c1dabb83f024', '00000000-0000-4000-8000-000000000002', 'osteopatia', 'Osteopatia', '21582ecb-e54c-4c3b-aaf4-8044377c01f9'),
  ('59632f84-4891-484f-8bca-9467758116e3', '00000000-0000-4000-8000-000000000002', 'estetica', 'Estetica', '21582ecb-e54c-4c3b-aaf4-8044377c01f9'),
  ('d29f8d08-0549-47b9-a76c-488772da49f1', '00000000-0000-4000-8000-000000000002', 'moda-e-accessori', 'Moda e accessori', '80333f76-eceb-4381-ba25-656f7ba5232b'),
  ('cb715434-467a-46b7-9d9f-31906b64146a', '00000000-0000-4000-8000-000000000002', 'orologi', 'Orologi', '80333f76-eceb-4381-ba25-656f7ba5232b'),
  ('134589a5-6322-4592-a7be-b31e4c807145', '00000000-0000-4000-8000-000000000002', 'energia-e-fotovoltaico', 'Energia e fotovoltaico', '45610d6d-7a57-4b73-bb68-906b4e0f2e50'),
  ('bcaa0e8c-4ff9-46d9-84e2-86340b5cdbd4', '00000000-0000-4000-8000-000000000002', 'finanza', 'Finanza', '45610d6d-7a57-4b73-bb68-906b4e0f2e50'),
  ('e08fbf18-3916-4425-b00f-acfdbe7772f8', '00000000-0000-4000-8000-000000000002', 'formazione', 'Formazione', '45610d6d-7a57-4b73-bb68-906b4e0f2e50'),
  ('3cdae9df-1469-483b-853c-3e16a1659f0f', '00000000-0000-4000-8000-000000000002', 'riparazioni', 'Riparazioni', '7098d33c-5749-43c2-a04d-d9ed8182a51d'),
  ('70d1483f-8797-42b0-8224-863f5885bd8f', '00000000-0000-4000-8000-000000000002', 'carrozzerie', 'Carrozzerie', '7098d33c-5749-43c2-a04d-d9ed8182a51d')
on conflict do nothing;

-- Agenti dal catalogo (packages/core/src/catalog/agents.ts)
insert into public.agents (workspace_id, slug, name, role, color, station, version, phase1, enabled) values
  ('00000000-0000-4000-8000-000000000001', 'bruce-wayne', 'Bruce Wayne', 'Analisi concorrenza', '#A8B3C2', 'osservatorio', '0.0.0', 'active', true),
  ('00000000-0000-4000-8000-000000000001', 'tony-stark', 'Tony Stark', 'Annunci e creatività', '#E63946', 'officina', '0.0.0', 'active', true),
  ('00000000-0000-4000-8000-000000000001', 'clark-kent', 'Clark Kent', 'Recensioni', '#5577F1', 'redazione', '0.0.0', 'active', true),
  ('00000000-0000-4000-8000-000000000001', 'peter-parker', 'Peter Parker', 'Sito e SEO', '#86EADB', 'laboratorio-web', '0.0.0', 'active', true),
  ('00000000-0000-4000-8000-000000000001', 'wanda-maximoff', 'Wanda Maximoff', 'Social e piano editoriale', '#F155E9', 'studio-social', '0.0.0', 'active', true),
  ('00000000-0000-4000-8000-000000000001', 'kara-danvers', 'Kara Danvers', 'Community e reel', '#EA86C5', 'piazza', '0.0.0', 'active', true),
  ('00000000-0000-4000-8000-000000000001', 'bruce-banner', 'Bruce Banner', 'KPI e redditività', '#65F155', 'sala-numeri', '0.0.0', 'active', true),
  ('00000000-0000-4000-8000-000000000001', 'steve-rogers', 'Steve Rogers', 'Assistenza clienti', '#86BBEA', 'sportello', '0.0.0', 'active', true),
  ('00000000-0000-4000-8000-000000000001', 'natasha-romanoff', 'Natasha Romanoff', 'Preventivi e fatture', '#F15587', 'cassaforte', '0.0.0', 'active', true),
  ('00000000-0000-4000-8000-000000000001', 'dinah-lance', 'Dinah Lance', 'Voce', '#A66FF4', 'studio-voce', '0.0.0', 'active', true),
  ('00000000-0000-4000-8000-000000000001', 'charles-xavier', 'Charles Xavier', 'Briefing', '#EAE586', 'sala-briefing', '0.0.0', 'active', true),
  ('00000000-0000-4000-8000-000000000001', 'oliver-queen', 'Oliver Queen', 'Budget annunci', '#C8F155', 'plancia-budget', '0.0.0', 'active', true),
  ('00000000-0000-4000-8000-000000000001', 'barry-allen', 'Barry Allen', 'Lavori d’ufficio', '#F1B855', 'ufficio', '0.0.0', 'active', true),
  ('00000000-0000-4000-8000-000000000001', 'diana-prince', 'Diana Prince', 'Traduzioni', '#9086EA', 'biblioteca-lingue', '0.0.0', 'active', true),
  ('00000000-0000-4000-8000-000000000001', 'victor-stone', 'Victor Stone', 'Connessioni', '#55DAF1', 'sala-macchine', '0.0.0', 'active', true),
  ('00000000-0000-4000-8000-000000000001', 'stephen-strange', 'Stephen Strange', 'Landing, funnel ed email', '#CF86EA', 'atelier-funnel', '0.0.0', 'active', true),
  ('00000000-0000-4000-8000-000000000001', 'giovanni', 'Giovanni', 'Costruttore GHL', '#EAA586', 'cantiere-ghl', '0.0.0', 'active', true),
  ('00000000-0000-4000-8000-000000000001', 'nick-fury', 'Nick Fury', 'Orchestratore', '#DDE3EA', 'ponte-di-comando', '0.0.0', 'active', true),
  ('00000000-0000-4000-8000-000000000001', 'alfred', 'Alfred', 'Apprendimento e classificazione', '#55F1A8', 'archivio', '0.0.0', 'active', true),
  ('00000000-0000-4000-8000-000000000002', 'bruce-wayne', 'Bruce Wayne', 'Analisi concorrenza', '#A8B3C2', 'osservatorio', '0.0.0', 'active', true),
  ('00000000-0000-4000-8000-000000000002', 'tony-stark', 'Tony Stark', 'Annunci e creatività', '#E63946', 'officina', '0.0.0', 'active', true),
  ('00000000-0000-4000-8000-000000000002', 'clark-kent', 'Clark Kent', 'Recensioni', '#5577F1', 'redazione', '0.0.0', 'active', true),
  ('00000000-0000-4000-8000-000000000002', 'peter-parker', 'Peter Parker', 'Sito e SEO', '#86EADB', 'laboratorio-web', '0.0.0', 'active', true),
  ('00000000-0000-4000-8000-000000000002', 'wanda-maximoff', 'Wanda Maximoff', 'Social e piano editoriale', '#F155E9', 'studio-social', '0.0.0', 'active', true),
  ('00000000-0000-4000-8000-000000000002', 'kara-danvers', 'Kara Danvers', 'Community e reel', '#EA86C5', 'piazza', '0.0.0', 'active', true),
  ('00000000-0000-4000-8000-000000000002', 'bruce-banner', 'Bruce Banner', 'KPI e redditività', '#65F155', 'sala-numeri', '0.0.0', 'active', true),
  ('00000000-0000-4000-8000-000000000002', 'steve-rogers', 'Steve Rogers', 'Assistenza clienti', '#86BBEA', 'sportello', '0.0.0', 'active', true),
  ('00000000-0000-4000-8000-000000000002', 'natasha-romanoff', 'Natasha Romanoff', 'Preventivi e fatture', '#F15587', 'cassaforte', '0.0.0', 'active', true),
  ('00000000-0000-4000-8000-000000000002', 'dinah-lance', 'Dinah Lance', 'Voce', '#A66FF4', 'studio-voce', '0.0.0', 'active', true),
  ('00000000-0000-4000-8000-000000000002', 'charles-xavier', 'Charles Xavier', 'Briefing', '#EAE586', 'sala-briefing', '0.0.0', 'active', true),
  ('00000000-0000-4000-8000-000000000002', 'oliver-queen', 'Oliver Queen', 'Budget annunci', '#C8F155', 'plancia-budget', '0.0.0', 'active', true),
  ('00000000-0000-4000-8000-000000000002', 'barry-allen', 'Barry Allen', 'Lavori d’ufficio', '#F1B855', 'ufficio', '0.0.0', 'active', true),
  ('00000000-0000-4000-8000-000000000002', 'diana-prince', 'Diana Prince', 'Traduzioni', '#9086EA', 'biblioteca-lingue', '0.0.0', 'active', true),
  ('00000000-0000-4000-8000-000000000002', 'victor-stone', 'Victor Stone', 'Connessioni', '#55DAF1', 'sala-macchine', '0.0.0', 'active', true),
  ('00000000-0000-4000-8000-000000000002', 'stephen-strange', 'Stephen Strange', 'Landing, funnel ed email', '#CF86EA', 'atelier-funnel', '0.0.0', 'active', true),
  ('00000000-0000-4000-8000-000000000002', 'giovanni', 'Giovanni', 'Costruttore GHL', '#EAA586', 'cantiere-ghl', '0.0.0', 'active', true),
  ('00000000-0000-4000-8000-000000000002', 'nick-fury', 'Nick Fury', 'Orchestratore', '#DDE3EA', 'ponte-di-comando', '0.0.0', 'active', true),
  ('00000000-0000-4000-8000-000000000002', 'alfred', 'Alfred', 'Apprendimento e classificazione', '#55F1A8', 'archivio', '0.0.0', 'active', true)
on conflict do nothing;

-- Cliente pilota finto (docs/DOMANDE.md, punto 4)
insert into public.clients (id, workspace_id, slug, name, status, website, description, brand_voice, services, price_list, competitors, monthly_spend_cap_eur) values
  ('00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-000000000002', 'palestra-demo-pilota', 'Palestra Demo Pilota', 'active', 'https://example.com', 'Palestra di quartiere con sala pesi, corsi di gruppo e personal training.', 'Diretto, motivante, mai aggressivo. Dai del tu. Niente promesse di risultati garantiti.', array['Abbonamento sala pesi', 'Corsi di gruppo', 'Personal training']::text[], '{"mensile":49,"trimestrale":129,"annuale":449,"personal_10_sedute":350}'::jsonb, '[{"name":"Palestra Concorrente Demo","website":"https://example.org"}]'::jsonb, null)
on conflict do nothing;
insert into public.client_accounts (id, workspace_id, client_id, service, kind, external_id, label) values
  ('5c1af39e-e23a-4f63-bd8e-193e67680749', '00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-0000000000c1', 'ghl', 'location', 'loc_demo_001', 'Location demo'),
  ('7d02111a-b589-47a2-a7c6-3767312e4629', '00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-0000000000c1', 'meta-ads', 'ad_account', 'act_demo_001', 'Ad account demo')
on conflict do nothing;
insert into public.client_sectors (workspace_id, client_id, sector_id, confidence, source, confirmed, is_primary) values
  ('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-0000000000c1', '787fabde-556d-44cd-b3c9-a774cd82bc21', 0.94, 'agent', true, true)
on conflict do nothing;
