-- As quatro funções de gatilho do CRM são SECURITY DEFINER e, como toda função nova, nasceram executáveis por PUBLIC
-- (o que inclui anon e authenticated pela API do Supabase). Gatilho não precisa dessa permissão para disparar: o
-- Postgres só confere EXECUTE quando a função é chamada direto. Tirar a permissão fecha a chamada pela API.
BEGIN;
REVOKE EXECUTE ON FUNCTION crm.enqueue_contact_event() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION crm.enqueue_tag_event() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION crm.message_clock() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION crm.team_same_workspace() FROM PUBLIC, anon, authenticated;
COMMIT;
