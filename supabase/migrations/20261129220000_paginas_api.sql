-- API v1 das Notas.
-- 1. As chaves de API também valem para as Notas (escopos notas:leitura e notas:escrita).
-- 2. Regras de acesso das páginas calculadas uma vez por consulta, não uma vez por página. As políticas chamavam
--    notas.pode_ver/pode_editar para cada linha (uma contagem de 50 mil páginas levava 11 s). Agora a regra está escrita
--    na própria política, com a empresa, a pessoa e o papel dela em (SELECT …), que o Postgres calcula uma vez.
--    Mesmo resultado que as funções (que continuam existindo para o resto do código): editor.can_read(ws) só é
--    verdadeiro quando ws é a empresa da sessão e a pessoa é membro dela; outra empresa, quem não é membro, o
--    Particular de outra pessoa e as páginas restritas sem convite continuam invisíveis.
BEGIN;

ALTER TABLE chaves.chaves_api DROP CONSTRAINT chaves_api_escopos_check;
ALTER TABLE chaves.chaves_api ADD CONSTRAINT chaves_api_escopos_check
  CHECK (escopos <@ ARRAY['analytics:leitura', 'analytics:escrita', 'erp:leitura', 'erp:escrita', 'notas:leitura', 'notas:escrita']::text[] AND cardinality(escopos) >= 1);

DROP POLICY "paginas: ler" ON notas.paginas;
DROP POLICY "paginas: editar" ON notas.paginas;
DROP POLICY "paginas: apagar" ON notas.paginas;

CREATE POLICY "paginas: ler" ON notas.paginas FOR SELECT TO authenticated USING (
  workspace_id = (SELECT editor.org()) AND (SELECT editor.can_read(editor.org())) AND CASE
    WHEN restricao_id IS NOT NULL THEN notas.permitido(restricao_id, 'ver')
    WHEN espaco = 'particular' THEN created_by = (SELECT editor.uid())
    ELSE true END);

CREATE POLICY "paginas: editar" ON notas.paginas FOR UPDATE TO authenticated
  USING (workspace_id = (SELECT editor.org()) AND CASE
    WHEN restricao_id IS NOT NULL THEN (SELECT editor.can_read(editor.org())) AND notas.permitido(restricao_id, 'editar') AND (espaco = 'particular' OR (SELECT editor.can_write(editor.org())))
    WHEN espaco = 'particular' THEN (SELECT editor.can_read(editor.org())) AND created_by = (SELECT editor.uid())
    ELSE (SELECT editor.can_write(editor.org())) END)
  WITH CHECK (workspace_id = (SELECT editor.org()) AND CASE
    WHEN restricao_id IS NOT NULL THEN (SELECT editor.can_read(editor.org())) AND notas.permitido(restricao_id, 'editar') AND (espaco = 'particular' OR (SELECT editor.can_write(editor.org())))
    WHEN espaco = 'particular' THEN (SELECT editor.can_read(editor.org())) AND created_by = (SELECT editor.uid())
    ELSE (SELECT editor.can_write(editor.org())) END);

CREATE POLICY "paginas: apagar" ON notas.paginas FOR DELETE TO authenticated USING (
  workspace_id = (SELECT editor.org()) AND CASE
    WHEN restricao_id IS NOT NULL THEN (SELECT editor.can_read(editor.org())) AND notas.permitido(restricao_id, 'editar') AND (espaco = 'particular' OR (SELECT editor.can_write(editor.org())))
    WHEN espaco = 'particular' THEN (SELECT editor.can_read(editor.org())) AND created_by = (SELECT editor.uid())
    ELSE (SELECT editor.can_write(editor.org())) END);

COMMIT;
