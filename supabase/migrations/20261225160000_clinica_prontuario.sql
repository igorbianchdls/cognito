-- Clínica, etapa 2: prontuário (13 tabelas). Tudo que é clínico exige app.clinica_prontuario na transação. O que foi
-- assinado não muda nem se apaga (correção é adendo) e cada abertura do prontuário fica registrada. Ninguém tem DELETE:
-- a guarda é de 20 anos a partir do último registro (Lei 13.787/2018).
BEGIN;
SET LOCAL lock_timeout = '10s';

-- O atendimento em si (quem, quando) não tem conteúdo clínico: a recepção o vê para cobrar.
CREATE TABLE clinica.atendimentos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES shared.empresas (id) ON DELETE RESTRICT,
  agendamento_id uuid,
  paciente_id uuid NOT NULL,
  profissional_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'em_andamento' CHECK (status IN ('em_andamento', 'finalizado', 'cancelado')),
  iniciado_em timestamptz NOT NULL DEFAULT now(),
  finalizado_em timestamptz CHECK (finalizado_em >= iniciado_em),
  CHECK ((status = 'finalizado') = (finalizado_em IS NOT NULL)),
  UNIQUE (empresa_id, id),
  FOREIGN KEY (empresa_id, agendamento_id) REFERENCES clinica.agendamentos (empresa_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (empresa_id, paciente_id) REFERENCES clinica.pacientes (empresa_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (empresa_id, profissional_id) REFERENCES clinica.profissionais (empresa_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX atendimentos_agendamento ON clinica.atendimentos (empresa_id, agendamento_id) WHERE status <> 'cancelado';
CREATE INDEX ON clinica.atendimentos (empresa_id, paciente_id, iniciado_em DESC);
CREATE INDEX ON clinica.atendimentos (empresa_id, profissional_id, iniciado_em DESC);
CALL clinica.preparar('atendimentos');

-- Registro assinado (assinada_em preenchido) é imutável, inclusive para o servidor.
CREATE FUNCTION clinica.proteger_assinado() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF OLD.assinada_em IS NOT NULL THEN RAISE EXCEPTION 'Registro assinado não pode ser alterado nem apagado. Faça um adendo.' USING ERRCODE = '23514', CONSTRAINT = 'registro_assinado'; END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;

CREATE TABLE clinica.evolucoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES shared.empresas (id) ON DELETE RESTRICT,
  paciente_id uuid NOT NULL,
  atendimento_id uuid,
  profissional_id uuid NOT NULL,
  adendo_de uuid,
  queixa text CHECK (char_length(queixa) <= 5000),
  historia text CHECK (char_length(historia) <= 20000),
  exame_fisico text CHECK (char_length(exame_fisico) <= 20000),
  hipotese text CHECK (char_length(hipotese) <= 5000),
  cid text[] NOT NULL DEFAULT '{}' CHECK (cardinality(cid) <= 20),
  conduta text CHECK (char_length(conduta) <= 20000),
  assinada_em timestamptz,
  hash text CHECK (hash ~ '^[0-9a-f]{64}$'),
  CHECK ((assinada_em IS NULL) = (hash IS NULL)),
  UNIQUE (empresa_id, id),
  FOREIGN KEY (empresa_id, paciente_id) REFERENCES clinica.pacientes (empresa_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (empresa_id, atendimento_id) REFERENCES clinica.atendimentos (empresa_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (empresa_id, profissional_id) REFERENCES clinica.profissionais (empresa_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (empresa_id, adendo_de) REFERENCES clinica.evolucoes (empresa_id, id) ON DELETE RESTRICT
);
CREATE INDEX ON clinica.evolucoes (empresa_id, paciente_id);
CREATE INDEX ON clinica.evolucoes (empresa_id, atendimento_id);
CREATE INDEX ON clinica.evolucoes (empresa_id, profissional_id);
CREATE INDEX ON clinica.evolucoes (empresa_id, adendo_de) WHERE adendo_de IS NOT NULL;
CALL clinica.preparar('evolucoes', 'clinica');
CREATE TRIGGER assinado BEFORE UPDATE OR DELETE ON clinica.evolucoes FOR EACH ROW EXECUTE FUNCTION clinica.proteger_assinado();

CREATE TABLE clinica.alergias (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES shared.empresas (id) ON DELETE RESTRICT,
  paciente_id uuid NOT NULL,
  substancia text NOT NULL CHECK (char_length(btrim(substancia)) BETWEEN 1 AND 160),
  reacao text CHECK (char_length(reacao) <= 500),
  gravidade text NOT NULL DEFAULT 'desconhecida' CHECK (gravidade IN ('leve', 'moderada', 'grave', 'desconhecida')),
  ativo boolean NOT NULL DEFAULT true,
  UNIQUE (empresa_id, id),
  FOREIGN KEY (empresa_id, paciente_id) REFERENCES clinica.pacientes (empresa_id, id) ON DELETE RESTRICT
);
CREATE INDEX ON clinica.alergias (empresa_id, paciente_id);
CALL clinica.preparar('alergias', 'clinica');

CREATE TABLE clinica.medicamentos_em_uso (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES shared.empresas (id) ON DELETE RESTRICT,
  paciente_id uuid NOT NULL,
  nome text NOT NULL CHECK (char_length(btrim(nome)) BETWEEN 1 AND 200),
  posologia text CHECK (char_length(posologia) <= 500),
  desde date, ate date,
  ativo boolean NOT NULL DEFAULT true,
  UNIQUE (empresa_id, id),
  FOREIGN KEY (empresa_id, paciente_id) REFERENCES clinica.pacientes (empresa_id, id) ON DELETE RESTRICT
);
CREATE INDEX ON clinica.medicamentos_em_uso (empresa_id, paciente_id);
CALL clinica.preparar('medicamentos_em_uso', 'clinica');

CREATE TABLE clinica.problemas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES shared.empresas (id) ON DELETE RESTRICT,
  paciente_id uuid NOT NULL,
  cid text CHECK (cid ~ '^[A-Z][0-9]{2}(\.?[0-9A-Z]{1,2})?$'),
  descricao text NOT NULL CHECK (char_length(btrim(descricao)) BETWEEN 1 AND 300),
  desde date,
  ativo boolean NOT NULL DEFAULT true,
  UNIQUE (empresa_id, id),
  FOREIGN KEY (empresa_id, paciente_id) REFERENCES clinica.pacientes (empresa_id, id) ON DELETE RESTRICT
);
CREATE INDEX ON clinica.problemas (empresa_id, paciente_id);
CALL clinica.preparar('problemas', 'clinica');

CREATE TABLE clinica.medidas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES shared.empresas (id) ON DELETE RESTRICT,
  paciente_id uuid NOT NULL,
  atendimento_id uuid,
  medida_em timestamptz NOT NULL DEFAULT now(),
  peso_kg numeric(6,3) CHECK (peso_kg > 0 AND peso_kg < 700),
  altura_cm numeric(5,1) CHECK (altura_cm > 10 AND altura_cm < 280),
  imc numeric(5,1) GENERATED ALWAYS AS (CASE WHEN peso_kg / ((altura_cm / 100) * (altura_cm / 100)) < 1000 THEN round(peso_kg / ((altura_cm / 100) * (altura_cm / 100)), 1) END) STORED,
  pressao_sistolica int CHECK (pressao_sistolica BETWEEN 30 AND 350),
  pressao_diastolica int CHECK (pressao_diastolica BETWEEN 10 AND 250),
  freq_cardiaca int CHECK (freq_cardiaca BETWEEN 10 AND 350),
  freq_respiratoria int CHECK (freq_respiratoria BETWEEN 1 AND 150),
  temperatura numeric(4,1) CHECK (temperatura BETWEEN 25 AND 46),
  saturacao int CHECK (saturacao BETWEEN 20 AND 100),
  glicemia int CHECK (glicemia BETWEEN 5 AND 1500),
  CHECK (num_nonnulls(peso_kg, altura_cm, pressao_sistolica, pressao_diastolica, freq_cardiaca, freq_respiratoria, temperatura, saturacao, glicemia) > 0),
  UNIQUE (empresa_id, id),
  FOREIGN KEY (empresa_id, paciente_id) REFERENCES clinica.pacientes (empresa_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (empresa_id, atendimento_id) REFERENCES clinica.atendimentos (empresa_id, id) ON DELETE RESTRICT
);
CREATE INDEX ON clinica.medidas (empresa_id, paciente_id, medida_em DESC);
CREATE INDEX ON clinica.medidas (empresa_id, atendimento_id);
CALL clinica.preparar('medidas', 'clinica');

CREATE TABLE clinica.ficha_modelos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES shared.empresas (id) ON DELETE RESTRICT,
  nome text NOT NULL CHECK (char_length(btrim(nome)) BETWEEN 2 AND 120),
  especialidade text CHECK (char_length(especialidade) <= 80),
  campos jsonb NOT NULL CHECK (jsonb_typeof(campos) = 'array' AND jsonb_array_length(campos) BETWEEN 1 AND 100),
  ativo boolean NOT NULL DEFAULT true,
  UNIQUE (empresa_id, id)
);
CALL clinica.preparar('ficha_modelos');

-- A ficha guarda os campos do modelo como eram: mudar o modelo não muda o que já foi preenchido.
CREATE TABLE clinica.fichas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES shared.empresas (id) ON DELETE RESTRICT,
  modelo_id uuid NOT NULL,
  paciente_id uuid NOT NULL,
  atendimento_id uuid,
  profissional_id uuid NOT NULL,
  nome text NOT NULL,
  campos jsonb NOT NULL CHECK (jsonb_typeof(campos) = 'array'),
  respostas jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(respostas) = 'object'),
  assinada_em timestamptz,
  hash text CHECK (hash ~ '^[0-9a-f]{64}$'),
  CHECK ((assinada_em IS NULL) = (hash IS NULL)),
  UNIQUE (empresa_id, id),
  FOREIGN KEY (empresa_id, modelo_id) REFERENCES clinica.ficha_modelos (empresa_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (empresa_id, paciente_id) REFERENCES clinica.pacientes (empresa_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (empresa_id, atendimento_id) REFERENCES clinica.atendimentos (empresa_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (empresa_id, profissional_id) REFERENCES clinica.profissionais (empresa_id, id) ON DELETE RESTRICT
);
CREATE INDEX ON clinica.fichas (empresa_id, paciente_id);
CREATE INDEX ON clinica.fichas (empresa_id, modelo_id);
CREATE INDEX ON clinica.fichas (empresa_id, atendimento_id);
CREATE INDEX ON clinica.fichas (empresa_id, profissional_id);
CALL clinica.preparar('fichas', 'clinica');
CREATE TRIGGER assinado BEFORE UPDATE OR DELETE ON clinica.fichas FOR EACH ROW EXECUTE FUNCTION clinica.proteger_assinado();

CREATE TABLE clinica.documento_modelos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES shared.empresas (id) ON DELETE RESTRICT,
  tipo text NOT NULL CHECK (tipo IN ('atestado', 'declaracao', 'pedido_exame', 'encaminhamento', 'laudo', 'termo', 'orientacao')),
  nome text NOT NULL CHECK (char_length(btrim(nome)) BETWEEN 2 AND 120),
  conteudo text NOT NULL CHECK (char_length(conteudo) BETWEEN 1 AND 20000),
  ativo boolean NOT NULL DEFAULT true,
  UNIQUE (empresa_id, id)
);
CALL clinica.preparar('documento_modelos');

CREATE TABLE clinica.documentos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES shared.empresas (id) ON DELETE RESTRICT,
  paciente_id uuid NOT NULL,
  atendimento_id uuid,
  profissional_id uuid NOT NULL,
  tipo text NOT NULL CHECK (tipo IN ('atestado', 'declaracao', 'pedido_exame', 'encaminhamento', 'laudo', 'termo', 'orientacao')),
  titulo text NOT NULL CHECK (char_length(btrim(titulo)) BETWEEN 2 AND 160),
  conteudo text NOT NULL CHECK (char_length(conteudo) BETWEEN 1 AND 20000),
  assinada_em timestamptz,
  hash text CHECK (hash ~ '^[0-9a-f]{64}$'),
  CHECK ((assinada_em IS NULL) = (hash IS NULL)),
  UNIQUE (empresa_id, id),
  FOREIGN KEY (empresa_id, paciente_id) REFERENCES clinica.pacientes (empresa_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (empresa_id, atendimento_id) REFERENCES clinica.atendimentos (empresa_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (empresa_id, profissional_id) REFERENCES clinica.profissionais (empresa_id, id) ON DELETE RESTRICT
);
CREATE INDEX ON clinica.documentos (empresa_id, paciente_id);
CREATE INDEX ON clinica.documentos (empresa_id, atendimento_id);
CREATE INDEX ON clinica.documentos (empresa_id, profissional_id);
CALL clinica.preparar('documentos', 'clinica');
CREATE TRIGGER assinado BEFORE UPDATE OR DELETE ON clinica.documentos FOR EACH ROW EXECUTE FUNCTION clinica.proteger_assinado();

CREATE TABLE clinica.anexos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES shared.empresas (id) ON DELETE RESTRICT,
  paciente_id uuid NOT NULL,
  atendimento_id uuid,
  -- Via assinada fora do Otto (certificado ICP-Brasil do profissional) de um documento emitido aqui.
  documento_id uuid,
  nome text NOT NULL CHECK (char_length(btrim(nome)) BETWEEN 1 AND 200),
  categoria text NOT NULL DEFAULT 'exame' CHECK (categoria IN ('exame', 'imagem', 'documento_assinado', 'outro')),
  mime text NOT NULL CHECK (char_length(mime) <= 100),
  tamanho bigint NOT NULL CHECK (tamanho BETWEEN 1 AND 52428800),
  caminho text NOT NULL UNIQUE CHECK (char_length(caminho) <= 500),
  ativo boolean NOT NULL DEFAULT true,
  UNIQUE (empresa_id, id),
  FOREIGN KEY (empresa_id, paciente_id) REFERENCES clinica.pacientes (empresa_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (empresa_id, atendimento_id) REFERENCES clinica.atendimentos (empresa_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (empresa_id, documento_id) REFERENCES clinica.documentos (empresa_id, id) ON DELETE RESTRICT
);
CREATE INDEX ON clinica.anexos (empresa_id, paciente_id);
CREATE INDEX ON clinica.anexos (empresa_id, atendimento_id);
CREATE INDEX ON clinica.anexos (empresa_id, documento_id) WHERE documento_id IS NOT NULL;
CALL clinica.preparar('anexos', 'clinica');

CREATE TABLE clinica.assinaturas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES shared.empresas (id) ON DELETE RESTRICT,
  alvo_tipo text NOT NULL CHECK (alvo_tipo IN ('evolucao', 'ficha', 'documento', 'prescricao')),
  alvo_id uuid NOT NULL,
  profissional_id uuid NOT NULL,
  metodo text NOT NULL CHECK (metodo IN ('interna', 'icp_brasil')),
  provedor text CHECK (char_length(provedor) <= 60),
  hash text NOT NULL CHECK (hash ~ '^[0-9a-f]{64}$'),
  dados jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(dados) = 'object'),
  UNIQUE (empresa_id, alvo_tipo, alvo_id),
  FOREIGN KEY (empresa_id, profissional_id) REFERENCES clinica.profissionais (empresa_id, id) ON DELETE RESTRICT
);
CREATE INDEX ON clinica.assinaturas (empresa_id, profissional_id);
CALL clinica.preparar('assinaturas', 'evento_clinico');

-- Quem abriu ou mexeu em qual prontuário. O gestor lê sem precisar do prontuário; não há conteúdo clínico aqui.
CREATE TABLE clinica.acessos_prontuario (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  empresa_id bigint NOT NULL REFERENCES shared.empresas (id) ON DELETE RESTRICT,
  paciente_id uuid NOT NULL,
  acao text NOT NULL CHECK (acao IN ('abriu', 'criou', 'alterou', 'assinou', 'baixou', 'imprimiu')),
  recurso text NOT NULL CHECK (char_length(recurso) <= 60),
  recurso_id text CHECK (char_length(recurso_id) <= 60),
  FOREIGN KEY (empresa_id, paciente_id) REFERENCES clinica.pacientes (empresa_id, id) ON DELETE RESTRICT
);
CREATE INDEX ON clinica.acessos_prontuario (empresa_id, id DESC);
CREATE INDEX ON clinica.acessos_prontuario (empresa_id, paciente_id, id DESC);
CALL clinica.preparar('acessos_prontuario', 'evento');

-- Anexos: bucket privado; só o servidor assina os links.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('clinica', 'clinica', false, 52428800, ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/dicom', 'text/plain'])
ON CONFLICT (id) DO NOTHING;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA clinica FROM PUBLIC, anon, authenticated;
COMMIT;
