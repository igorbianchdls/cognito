-- O Editor de vídeo passa a fazer parte do produto Marketing (dezembro de 2026), e o schema "editor" deixa de existir:
--   editor.projects          → marketing.video_projects
--   editor.project_versions  → marketing.video_project_versions
--   editor.comentarios       → marketing.video_comments
--   editor.podar_versoes()   → marketing.podar_versoes_video()
--   editor.file_kind         → drive.file_kind (é o tipo da coluna drive.files.kind)
-- Políticas, permissões, índices, gatilho e chaves estrangeiras seguem com as tabelas (guardam o objeto, não o nome).
-- Só o corpo da função de poda cita a tabela pelo nome, então ela é recriada.
-- Antes desta migração, tire "editor" dos schemas expostos da API do Supabase.
BEGIN;

ALTER TYPE editor.file_kind SET SCHEMA drive;

ALTER TABLE editor.projects SET SCHEMA marketing;
ALTER TABLE marketing.projects RENAME TO video_projects;
ALTER TABLE editor.project_versions SET SCHEMA marketing;
ALTER TABLE marketing.project_versions RENAME TO video_project_versions;
ALTER TABLE editor.comentarios SET SCHEMA marketing;
ALTER TABLE marketing.comentarios RENAME TO video_comments;

ALTER POLICY "projects: read" ON marketing.video_projects RENAME TO "video_projects: read";
ALTER POLICY "projects: insert" ON marketing.video_projects RENAME TO "video_projects: insert";
ALTER POLICY "projects: update" ON marketing.video_projects RENAME TO "video_projects: update";
ALTER POLICY "projects: delete" ON marketing.video_projects RENAME TO "video_projects: delete";
ALTER POLICY "project_versions: read" ON marketing.video_project_versions RENAME TO "video_project_versions: read";
ALTER POLICY "project_versions: insert" ON marketing.video_project_versions RENAME TO "video_project_versions: insert";
ALTER POLICY "project_versions: update" ON marketing.video_project_versions RENAME TO "video_project_versions: update";
ALTER POLICY "project_versions: delete" ON marketing.video_project_versions RENAME TO "video_project_versions: delete";
ALTER POLICY "comentarios: read" ON marketing.video_comments RENAME TO "video_comments: read";
ALTER POLICY "comentarios: insert" ON marketing.video_comments RENAME TO "video_comments: insert";
ALTER POLICY "comentarios: update" ON marketing.video_comments RENAME TO "video_comments: update";
ALTER POLICY "comentarios: delete" ON marketing.video_comments RENAME TO "video_comments: delete";

DROP FUNCTION editor.podar_versoes(uuid);
-- Poda das versões automáticas de um projeto: todas das últimas 24 h, uma por hora até 7 dias e uma por dia até
-- 90 dias. Roda como quem chama (as regras de acesso valem para o DELETE).
CREATE FUNCTION marketing.podar_versoes_video(p_projeto uuid) RETURNS integer LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  WITH candidatas AS (
    SELECT v.id, v.created_at,
      row_number() OVER (PARTITION BY date_trunc('hour', v.created_at) ORDER BY v.created_at DESC) AS na_hora,
      row_number() OVER (PARTITION BY date_trunc('day', v.created_at) ORDER BY v.created_at DESC) AS no_dia
    FROM marketing.video_project_versions v
    WHERE v.project_id = p_projeto AND v.tipo IN ('auto', 'antes') AND NOT v.nomeada
  ), apagadas AS (
    DELETE FROM marketing.video_project_versions v USING candidatas c
    WHERE v.id = c.id AND (
      c.created_at < now() - interval '90 days'
      OR (c.created_at < now() - interval '7 days' AND c.no_dia > 1)
      OR (c.created_at < now() - interval '24 hours' AND c.na_hora > 1))
    RETURNING 1)
  SELECT count(*)::int FROM apagadas
$$;
REVOKE ALL ON FUNCTION marketing.podar_versoes_video(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION marketing.podar_versoes_video(uuid) TO authenticated, service_role;

-- Sem nada dentro, o schema sai (RESTRICT: falha se ainda sobrar algum objeto).
DROP SCHEMA editor RESTRICT;

COMMIT;
