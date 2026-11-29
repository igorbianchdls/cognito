-- API v1 das Notas.
-- 1. As chaves de API também valem para as Notas (escopos notas:leitura e notas:escrita).
-- 2. Regras de acesso das páginas calculadas uma vez por consulta, não uma vez por página: `notas.pode_ver` e
--    `notas.pode_editar` tinham SET search_path (o Postgres não as embute na consulta) e chamavam editor.can_read(ws)
--    para cada linha. Como can_read(ws) só é verdadeiro quando ws é a empresa da sessão e a pessoa é membro dela, a
--    regra equivalente compara ws com (SELECT editor.org()) e calcula (SELECT editor.can_read(editor.org())) uma vez.
--    Mesmo resultado: outra empresa, quem não é membro, o espaço Particular de outra pessoa e as páginas restritas sem
--    convite continuam invisíveis. Os nomes usados são todos completos (schema.objeto), então sem SET search_path a
--    função não depende do caminho de quem chama.
BEGIN;

ALTER TABLE chaves.chaves_api DROP CONSTRAINT chaves_api_escopos_check;
ALTER TABLE chaves.chaves_api ADD CONSTRAINT chaves_api_escopos_check
  CHECK (escopos <@ ARRAY['analytics:leitura', 'analytics:escrita', 'erp:leitura', 'erp:escrita', 'notas:leitura', 'notas:escrita']::text[] AND cardinality(escopos) >= 1);

CREATE OR REPLACE FUNCTION notas.pode_ver(ws text, esp notas.espaco, dono text, restricao uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT ws = (SELECT editor.org()) AND (SELECT editor.can_read(editor.org())) AND CASE
    WHEN restricao IS NOT NULL THEN notas.permitido(restricao, 'ver')
    WHEN esp = 'particular' THEN dono = (SELECT editor.uid())
    ELSE true END
$$;
CREATE OR REPLACE FUNCTION notas.pode_editar(ws text, esp notas.espaco, dono text, restricao uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT ws = (SELECT editor.org()) AND CASE
    WHEN restricao IS NOT NULL THEN (SELECT editor.can_read(editor.org())) AND notas.permitido(restricao, 'editar') AND (esp = 'particular' OR (SELECT editor.can_write(editor.org())))
    WHEN esp = 'particular' THEN (SELECT editor.can_read(editor.org())) AND dono = (SELECT editor.uid())
    ELSE (SELECT editor.can_write(editor.org())) END
$$;

COMMIT;
