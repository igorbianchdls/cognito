-- Empresa nova recebe as unidades de medida comuns (as existentes já receberam na migração anterior).
CREATE OR REPLACE FUNCTION erp.semear_unidades_medida()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  INSERT INTO erp.unidades_medida (empresa_id, nome, abreviacao)
  SELECT NEW.id, u.nome, u.abreviacao
  FROM (VALUES ('Unidade', 'UN'), ('Peça', 'PC'), ('Caixa', 'CX'), ('Pacote', 'PCT'), ('Kit', 'KIT'), ('Quilograma', 'KG'),
    ('Grama', 'G'), ('Litro', 'L'), ('Mililitro', 'ML'), ('Metro', 'M'), ('Metro quadrado', 'M2'), ('Metro cúbico', 'M3'), ('Hora', 'H')) AS u(nome, abreviacao)
  ON CONFLICT DO NOTHING;
  RETURN NEW;
END
$function$;
REVOKE ALL ON FUNCTION erp.semear_unidades_medida() FROM PUBLIC;

CREATE TRIGGER semear_unidades_medida AFTER INSERT ON shared.empresas FOR EACH ROW EXECUTE FUNCTION erp.semear_unidades_medida();
