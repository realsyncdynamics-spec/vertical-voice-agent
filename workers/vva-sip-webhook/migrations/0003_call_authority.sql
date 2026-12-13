-- Voice-Schicht Phase 2: Autorität je Anruf (TENANT_SOURCE=supabase).
-- Additiv. Hält die bei der Zulassung aus Supabase gelesene Freigabe fest
-- (Mandant, Bot, angebotene Werkzeuge, Minutenkontingent), damit Werkzeugaufrufe
-- während des Gesprächs dieselbe Grenze sehen. NULL = D1-Modus (bisheriges Verhalten).
ALTER TABLE calls ADD COLUMN authority TEXT;
