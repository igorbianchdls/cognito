-- Clínica, etapa 5: convênios, preços por convênio, guias, lotes e glosas (8 tabelas).
BEGIN;
SET LOCAL lock_timeout = '10s';

CREATE TABLE clinica.convenios (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES shared.empresas (id) ON DELETE RESTRICT,
  nome text NOT NULL CHECK (char_length(btrim(nome)) BETWEEN 2 AND 120),
  registro_ans text CHECK (registro_ans ~ '^[0-9]{6}$'),
  -- Código da clínica na operadora.
  codigo_prestador text CHECK (char_length(codigo_prestador) <= 14),
  prazo_pagamento_dias int CHECK (prazo_pagamento_dias BETWEEN 0 AND 365),
  ativo boolean NOT NULL DEFAULT true,
  UNIQUE (empresa_id, id)
);
CREATE UNIQUE INDEX convenios_nome ON clinica.convenios (empresa_id, lower(btrim(nome))) WHERE ativo;
CALL clinica.preparar('convenios');

CREATE TABLE clinica.convenio_planos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES shared.empresas (id) ON DELETE RESTRICT,
  convenio_id uuid NOT NULL,
  nome text NOT NULL CHECK (char_length(btrim(nome)) BETWEEN 1 AND 120),
  ativo boolean NOT NULL DEFAULT true,
  UNIQUE (empresa_id, id), UNIQUE (empresa_id, convenio_id, id),
  FOREIGN KEY (empresa_id, convenio_id) REFERENCES clinica.convenios (empresa_id, id) ON DELETE RESTRICT
);
CALL clinica.preparar('convenio_planos');

CREATE TABLE clinica.paciente_convenios (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES shared.empresas (id) ON DELETE RESTRICT,
  paciente_id uuid NOT NULL,
  convenio_id uuid NOT NULL,
  plano_id uuid,
  carteirinha text NOT NULL CHECK (char_length(btrim(carteirinha)) BETWEEN 1 AND 20),
  validade date,
  ativo boolean NOT NULL DEFAULT true,
  UNIQUE (empresa_id, id), UNIQUE (empresa_id, paciente_id, id),
  FOREIGN KEY (empresa_id, paciente_id) REFERENCES clinica.pacientes (empresa_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (empresa_id, convenio_id) REFERENCES clinica.convenios (empresa_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (empresa_id, convenio_id, plano_id) REFERENCES clinica.convenio_planos (empresa_id, convenio_id, id) ON DELETE RESTRICT
);
CREATE INDEX ON clinica.paciente_convenios (empresa_id, convenio_id, plano_id);
CALL clinica.preparar('paciente_convenios');

ALTER TABLE clinica.agendamentos ADD COLUMN paciente_convenio_id uuid,
  ADD FOREIGN KEY (empresa_id, paciente_id, paciente_convenio_id) REFERENCES clinica.paciente_convenios (empresa_id, paciente_id, id) ON DELETE RESTRICT;
CREATE INDEX ON clinica.agendamentos (empresa_id, paciente_convenio_id) WHERE paciente_convenio_id IS NOT NULL;

CREATE TABLE clinica.procedimento_precos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES shared.empresas (id) ON DELETE RESTRICT,
  convenio_id uuid NOT NULL,
  procedimento_id uuid NOT NULL,
  codigo_tuss text CHECK (codigo_tuss ~ '^[0-9]{8}$'),
  valor numeric(18,2) NOT NULL CHECK (valor >= 0),
  exige_autorizacao boolean NOT NULL DEFAULT false,
  ativo boolean NOT NULL DEFAULT true,
  UNIQUE (empresa_id, convenio_id, procedimento_id), UNIQUE (empresa_id, id),
  FOREIGN KEY (empresa_id, convenio_id) REFERENCES clinica.convenios (empresa_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (empresa_id, procedimento_id) REFERENCES clinica.procedimentos (empresa_id, id) ON DELETE RESTRICT
);
CREATE INDEX ON clinica.procedimento_precos (empresa_id, procedimento_id);
CALL clinica.preparar('procedimento_precos');

CREATE TABLE clinica.lotes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES shared.empresas (id) ON DELETE RESTRICT,
  convenio_id uuid NOT NULL,
  numero int NOT NULL,
  tipo text NOT NULL CHECK (tipo IN ('consulta', 'sp_sadt')),
  status text NOT NULL DEFAULT 'fechado' CHECK (status IN ('fechado', 'enviado', 'retornado', 'cancelado')),
  protocolo text CHECK (char_length(protocolo) <= 60),
  enviado_em timestamptz,
  UNIQUE (empresa_id, id), UNIQUE (empresa_id, numero), UNIQUE (empresa_id, convenio_id, id),
  FOREIGN KEY (empresa_id, convenio_id) REFERENCES clinica.convenios (empresa_id, id) ON DELETE RESTRICT
);
CALL clinica.preparar('lotes');

CREATE TABLE clinica.guias (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES shared.empresas (id) ON DELETE RESTRICT,
  numero int NOT NULL,
  tipo text NOT NULL CHECK (tipo IN ('consulta', 'sp_sadt')),
  convenio_id uuid NOT NULL,
  paciente_id uuid NOT NULL,
  profissional_id uuid NOT NULL,
  atendimento_id uuid NOT NULL,
  lote_id uuid,
  carteirinha text NOT NULL CHECK (char_length(btrim(carteirinha)) BETWEEN 1 AND 20),
  numero_operadora text CHECK (char_length(numero_operadora) <= 20),
  senha text CHECK (char_length(senha) <= 20),
  data_atendimento date NOT NULL,
  status text NOT NULL DEFAULT 'pronta' CHECK (status IN ('pronta', 'em_lote', 'enviada', 'paga', 'glosada', 'paga_parcial', 'cancelada')),
  UNIQUE (empresa_id, id), UNIQUE (empresa_id, numero),
  CHECK (status IN ('pronta', 'cancelada') OR lote_id IS NOT NULL),
  FOREIGN KEY (empresa_id, convenio_id) REFERENCES clinica.convenios (empresa_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (empresa_id, paciente_id) REFERENCES clinica.pacientes (empresa_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (empresa_id, profissional_id) REFERENCES clinica.profissionais (empresa_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (empresa_id, atendimento_id) REFERENCES clinica.atendimentos (empresa_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (empresa_id, convenio_id, lote_id) REFERENCES clinica.lotes (empresa_id, convenio_id, id) ON DELETE RESTRICT
);
CREATE INDEX ON clinica.guias (empresa_id, convenio_id, status);
CREATE INDEX ON clinica.guias (empresa_id, lote_id);
CREATE INDEX ON clinica.guias (empresa_id, paciente_id);
CREATE INDEX ON clinica.guias (empresa_id, profissional_id);
CREATE INDEX ON clinica.guias (empresa_id, atendimento_id);
CALL clinica.preparar('guias');

CREATE TABLE clinica.guia_itens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES shared.empresas (id) ON DELETE RESTRICT,
  guia_id uuid NOT NULL,
  atendimento_item_id uuid NOT NULL,
  procedimento_id uuid NOT NULL,
  codigo_tuss text NOT NULL CHECK (codigo_tuss ~ '^[0-9]{8}$'),
  descricao text NOT NULL CHECK (char_length(descricao) <= 160),
  quantidade int NOT NULL CHECK (quantidade BETWEEN 1 AND 100),
  valor_unitario numeric(18,2) NOT NULL CHECK (valor_unitario >= 0),
  total numeric(18,2) GENERATED ALWAYS AS (quantidade * valor_unitario) STORED,
  valor_pago numeric(18,2) CHECK (valor_pago >= 0),
  ativo boolean NOT NULL DEFAULT true,
  UNIQUE (empresa_id, id), UNIQUE (empresa_id, guia_id, id),
  FOREIGN KEY (empresa_id, guia_id) REFERENCES clinica.guias (empresa_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (empresa_id, atendimento_item_id) REFERENCES clinica.atendimento_itens (empresa_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (empresa_id, procedimento_id) REFERENCES clinica.procedimentos (empresa_id, id) ON DELETE RESTRICT
);
-- O mesmo item não vai em duas guias.
CREATE UNIQUE INDEX guia_itens_unico ON clinica.guia_itens (empresa_id, atendimento_item_id) WHERE ativo;
CREATE INDEX ON clinica.guia_itens (empresa_id, procedimento_id);
CALL clinica.preparar('guia_itens');

CREATE TABLE clinica.glosas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES shared.empresas (id) ON DELETE RESTRICT,
  guia_id uuid NOT NULL,
  guia_item_id uuid NOT NULL,
  codigo text CHECK (char_length(codigo) <= 10),
  motivo text NOT NULL CHECK (char_length(btrim(motivo)) BETWEEN 2 AND 500),
  valor numeric(18,2) NOT NULL CHECK (valor > 0),
  status text NOT NULL DEFAULT 'aberta' CHECK (status IN ('aberta', 'em_recurso', 'recuperada', 'aceita')),
  recurso text CHECK (char_length(recurso) <= 2000),
  UNIQUE (empresa_id, id),
  FOREIGN KEY (empresa_id, guia_id, guia_item_id) REFERENCES clinica.guia_itens (empresa_id, guia_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX glosas_item ON clinica.glosas (empresa_id, guia_item_id);
CREATE INDEX ON clinica.glosas (empresa_id, guia_id, guia_item_id);
CREATE INDEX ON clinica.glosas (empresa_id, status);
CALL clinica.preparar('glosas');

-- Numeração de guias e lotes por empresa, sem repetir.
CREATE FUNCTION clinica.numerar_guia() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('clinica:' || TG_TABLE_NAME || ':' || NEW.empresa_id, 0));
  EXECUTE format('SELECT coalesce(max(numero), 0) + 1 FROM clinica.%I WHERE empresa_id = $1', TG_TABLE_NAME) INTO NEW.numero USING NEW.empresa_id;
  RETURN NEW;
END $$;
CREATE TRIGGER numerar BEFORE INSERT ON clinica.guias FOR EACH ROW EXECUTE FUNCTION clinica.numerar_guia();
CREATE TRIGGER numerar BEFORE INSERT ON clinica.lotes FOR EACH ROW EXECUTE FUNCTION clinica.numerar_guia();

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA clinica FROM PUBLIC, anon, authenticated;
COMMIT;
