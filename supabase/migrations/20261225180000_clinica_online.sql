-- Clínica, etapa 4: página pública de agendamento, teleconsulta e importação de pacientes (3 tabelas).
BEGIN;
SET LOCAL lock_timeout = '10s';

CREATE TABLE clinica.paginas_agendamento (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES shared.empresas (id) ON DELETE RESTRICT,
  -- O endereço /agendar/<slug> é único no Otto todo.
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]([a-z0-9-]{1,58}[a-z0-9])$'),
  unidade_id uuid NOT NULL,
  titulo text NOT NULL CHECK (char_length(btrim(titulo)) BETWEEN 2 AND 120),
  descricao text CHECK (char_length(descricao) <= 1000),
  antecedencia_min_horas int NOT NULL DEFAULT 4 CHECK (antecedencia_min_horas BETWEEN 0 AND 720),
  antecedencia_max_dias int NOT NULL DEFAULT 45 CHECK (antecedencia_max_dias BETWEEN 1 AND 180),
  ativo boolean NOT NULL DEFAULT false,
  UNIQUE (empresa_id, id),
  FOREIGN KEY (empresa_id, unidade_id) REFERENCES clinica.unidades (empresa_id, id) ON DELETE RESTRICT
);
CREATE INDEX ON clinica.paginas_agendamento (empresa_id, unidade_id);
CALL clinica.preparar('paginas_agendamento');

CREATE TABLE clinica.teleconsultas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES shared.empresas (id) ON DELETE RESTRICT,
  agendamento_id uuid NOT NULL,
  link text NOT NULL CHECK (link ~ '^https://' AND char_length(link) <= 500),
  consentimento_id uuid,
  iniciada_em timestamptz,
  encerrada_em timestamptz CHECK (encerrada_em >= iniciada_em),
  -- Pela regra do CFM a teleconsulta só acontece com o consentimento do paciente registrado.
  CHECK (iniciada_em IS NULL OR consentimento_id IS NOT NULL),
  UNIQUE (empresa_id, agendamento_id), UNIQUE (empresa_id, id),
  FOREIGN KEY (empresa_id, agendamento_id) REFERENCES clinica.agendamentos (empresa_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (empresa_id, consentimento_id) REFERENCES clinica.consentimentos (empresa_id, id) ON DELETE RESTRICT
);
CREATE INDEX ON clinica.teleconsultas (empresa_id, consentimento_id);
CALL clinica.preparar('teleconsultas');

CREATE TABLE clinica.importacoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES shared.empresas (id) ON DELETE RESTRICT,
  arquivo text NOT NULL CHECK (char_length(arquivo) <= 200),
  total int NOT NULL CHECK (total >= 0),
  importados int NOT NULL CHECK (importados >= 0),
  ignorados int NOT NULL CHECK (ignorados >= 0),
  -- [{linha, motivo}], sem os dados da pessoa.
  erros jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(erros) = 'array'),
  CHECK (importados + ignorados = total),
  UNIQUE (empresa_id, id)
);
CALL clinica.preparar('importacoes', 'evento');

COMMIT;
