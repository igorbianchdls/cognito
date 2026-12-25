-- Clínica, etapa 1: base, pacientes e agenda (15 tabelas), no schema próprio "clinica".
-- Quem lê e grava é só o servidor, com o papel clinica_runtime. As regras de acesso (RLS) conferem, em cada linha, a
-- empresa da transação (app.clinica_empresa_id); as tabelas do prontuário (etapa 2) conferem também
-- app.clinica_prontuario. O navegador (anon, authenticated) não tem acesso, e o schema não vai para a API do Supabase.
-- A clínica usa o ERP (cliente que paga, serviço, venda); o ERP não conhece a clínica.
BEGIN;
SET LOCAL lock_timeout = '10s';

CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;

CREATE SCHEMA clinica;
REVOKE ALL ON SCHEMA clinica FROM PUBLIC, anon, authenticated;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'clinica_runtime') THEN
    CREATE ROLE clinica_runtime NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
  END IF;
END $$;
GRANT clinica_runtime TO postgres;
GRANT USAGE ON SCHEMA clinica TO clinica_runtime, service_role;

-- A empresa, a pessoa e o acesso ao prontuário da transação atual.
CREATE FUNCTION clinica.empresa_atual() RETURNS bigint LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT nullif(current_setting('app.clinica_empresa_id', true), '')::bigint $$;
CREATE FUNCTION clinica.usuario_atual() RETURNS bigint LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT nullif(current_setting('app.clinica_usuario_id', true), '')::bigint $$;
CREATE FUNCTION clinica.ve_prontuario() RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT coalesce(current_setting('app.clinica_prontuario', true), '') = 'sim' $$;

CREATE FUNCTION clinica.tocar() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.empresa_id IS DISTINCT FROM OLD.empresa_id THEN RAISE EXCEPTION 'O registro não muda de empresa.' USING ERRCODE = '23514'; END IF;
  NEW.atualizado_em := now(); RETURN NEW;
END $$;
CREATE FUNCTION clinica.imutavel() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN RAISE EXCEPTION 'Este registro é histórico e não pode ser alterado nem apagado.' USING ERRCODE = '23514'; END $$;

-- Colunas de controle, regras de acesso e permissões de cada tabela. Tipos: comum, clinica (exige o prontuário),
-- evento (só inclusão e leitura) e evento_clinico.
CREATE PROCEDURE clinica.preparar(tabela text, tipo text DEFAULT 'comum') LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE regra text := 'empresa_id = (SELECT clinica.empresa_atual())';
BEGIN
  IF tipo NOT IN ('comum', 'clinica', 'evento', 'evento_clinico') THEN RAISE EXCEPTION 'tipo %', tipo; END IF;
  IF tipo IN ('clinica', 'evento_clinico') THEN regra := regra || ' AND (SELECT clinica.ve_prontuario())'; END IF;
  EXECUTE format('ALTER TABLE clinica.%I ADD COLUMN criado_em timestamptz NOT NULL DEFAULT now(), ADD COLUMN criado_por bigint DEFAULT clinica.usuario_atual() REFERENCES shared.usuarios (id) ON DELETE SET NULL', tabela);
  EXECUTE format('ALTER TABLE clinica.%I ENABLE ROW LEVEL SECURITY', tabela);
  EXECUTE format('CREATE POLICY empresa ON clinica.%I TO clinica_runtime USING (%s) WITH CHECK (%s)', tabela, regra, regra);
  EXECUTE format('REVOKE ALL ON clinica.%I FROM PUBLIC, anon, authenticated', tabela);
  EXECUTE format('GRANT ALL ON clinica.%I TO service_role', tabela);
  IF tipo IN ('evento', 'evento_clinico') THEN
    EXECUTE format('GRANT SELECT, INSERT ON clinica.%I TO clinica_runtime', tabela);
    EXECUTE format('CREATE TRIGGER imutavel BEFORE UPDATE OR DELETE ON clinica.%I FOR EACH ROW EXECUTE FUNCTION clinica.imutavel()', tabela);
  ELSE
    EXECUTE format('ALTER TABLE clinica.%I ADD COLUMN atualizado_em timestamptz NOT NULL DEFAULT now()', tabela);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON clinica.%I TO clinica_runtime', tabela);
    EXECUTE format('CREATE TRIGGER tocar BEFORE UPDATE ON clinica.%I FOR EACH ROW EXECUTE FUNCTION clinica.tocar()', tabela);
  END IF;
END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA clinica FROM PUBLIC;
REVOKE ALL ON PROCEDURE clinica.preparar(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION clinica.empresa_atual(), clinica.usuario_atual(), clinica.ve_prontuario() TO clinica_runtime, service_role;

-- ---------- Base ----------
CREATE TABLE clinica.configuracoes (
  empresa_id bigint PRIMARY KEY REFERENCES shared.empresas (id) ON DELETE RESTRICT,
  duracao_padrao_min int NOT NULL DEFAULT 30 CHECK (duracao_padrao_min BETWEEN 5 AND 480),
  permite_encaixe boolean NOT NULL DEFAULT true,
  lembrete_ativo boolean NOT NULL DEFAULT false,
  lembrete_horas int NOT NULL DEFAULT 24 CHECK (lembrete_horas BETWEEN 1 AND 168),
  -- Modelo aprovado do WhatsApp (crm.wa_templates). Sem chave estrangeira: o CRM é outro produto.
  lembrete_modelo_id uuid,
  -- O texto que vai para a venda e a nota no lugar do nome do procedimento (sigilo).
  descricao_venda text NOT NULL DEFAULT 'Serviços de saúde' CHECK (char_length(btrim(descricao_venda)) BETWEEN 3 AND 120)
);
CALL clinica.preparar('configuracoes');

CREATE TABLE clinica.unidades (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES shared.empresas (id) ON DELETE RESTRICT,
  nome text NOT NULL CHECK (char_length(btrim(nome)) BETWEEN 1 AND 120),
  telefone text CHECK (char_length(telefone) <= 30),
  cnes text CHECK (cnes ~ '^[0-9]{7}$'),
  cep text, logradouro text, numero text, complemento text, bairro text, cidade text,
  uf text CHECK (uf ~ '^[A-Z]{2}$'),
  fuso text NOT NULL DEFAULT 'America/Sao_Paulo',
  ativo boolean NOT NULL DEFAULT true,
  UNIQUE (empresa_id, id)
);
CALL clinica.preparar('unidades');

-- Quem usa a clínica e o que vê. A recepção nunca tem prontuário; o dono da empresa só tem se for marcado aqui.
CREATE TABLE clinica.membros (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES shared.empresas (id) ON DELETE RESTRICT,
  usuario_id bigint NOT NULL REFERENCES shared.usuarios (id) ON DELETE CASCADE,
  papel text NOT NULL CHECK (papel IN ('recepcao', 'profissional', 'gestor')),
  acesso_prontuario boolean NOT NULL DEFAULT false,
  -- Quem deu (ou tirou) este acesso por último.
  alterado_por bigint REFERENCES shared.usuarios (id) ON DELETE SET NULL,
  ativo boolean NOT NULL DEFAULT true,
  CHECK (papel <> 'recepcao' OR NOT acesso_prontuario),
  UNIQUE (empresa_id, usuario_id), UNIQUE (empresa_id, id)
);
CALL clinica.preparar('membros');

CREATE TABLE clinica.profissionais (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES shared.empresas (id) ON DELETE RESTRICT,
  usuario_id bigint REFERENCES shared.usuarios (id) ON DELETE SET NULL,
  nome text NOT NULL CHECK (char_length(btrim(nome)) BETWEEN 2 AND 120),
  conselho text CHECK (conselho IN ('CRM', 'CRO', 'CRP', 'CRN', 'CREFITO', 'COREN', 'CRFa', 'CRBM', 'CREF', 'CRESS', 'OUTRO')),
  registro text CHECK (char_length(registro) <= 20),
  registro_uf text CHECK (registro_uf ~ '^[A-Z]{2}$'),
  especialidade text CHECK (char_length(especialidade) <= 80),
  rqe text CHECK (char_length(rqe) <= 20),
  cbo text CHECK (cbo ~ '^[0-9]{6}$'),
  cor text NOT NULL DEFAULT '#2563eb' CHECK (cor ~ '^#[0-9a-fA-F]{6}$'),
  -- Vendedor do ERP, para a comissão.
  vendedor_id bigint,
  link_video text CHECK (link_video ~ '^https://' AND char_length(link_video) <= 500),
  ativo boolean NOT NULL DEFAULT true,
  UNIQUE (empresa_id, id),
  FOREIGN KEY (empresa_id, vendedor_id) REFERENCES erp.entidades (empresa_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX profissionais_usuario ON clinica.profissionais (empresa_id, usuario_id) WHERE usuario_id IS NOT NULL;
CREATE INDEX ON clinica.profissionais (empresa_id, vendedor_id) WHERE vendedor_id IS NOT NULL;
CALL clinica.preparar('profissionais');

CREATE TABLE clinica.salas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES shared.empresas (id) ON DELETE RESTRICT,
  unidade_id uuid NOT NULL,
  nome text NOT NULL CHECK (char_length(btrim(nome)) BETWEEN 1 AND 80),
  ativo boolean NOT NULL DEFAULT true,
  UNIQUE (empresa_id, id),
  FOREIGN KEY (empresa_id, unidade_id) REFERENCES clinica.unidades (empresa_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX salas_nome ON clinica.salas (empresa_id, unidade_id, lower(btrim(nome))) WHERE ativo;
CALL clinica.preparar('salas');

CREATE TABLE clinica.procedimentos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES shared.empresas (id) ON DELETE RESTRICT,
  nome text NOT NULL CHECK (char_length(btrim(nome)) BETWEEN 2 AND 160),
  tipo text NOT NULL DEFAULT 'consulta' CHECK (tipo IN ('consulta', 'retorno', 'exame', 'procedimento', 'sessao')),
  duracao_min int NOT NULL DEFAULT 30 CHECK (duracao_min BETWEEN 5 AND 480),
  preco numeric(18,2) NOT NULL DEFAULT 0 CHECK (preco >= 0),
  preparo text CHECK (char_length(preparo) <= 2000),
  retorno_dias int CHECK (retorno_dias BETWEEN 0 AND 365),
  codigo_tuss text CHECK (codigo_tuss ~ '^[0-9]{8}$'),
  servico_id bigint,
  agenda_online boolean NOT NULL DEFAULT false,
  ativo boolean NOT NULL DEFAULT true,
  UNIQUE (empresa_id, id),
  FOREIGN KEY (empresa_id, servico_id) REFERENCES erp.servicos (empresa_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX procedimentos_nome ON clinica.procedimentos (empresa_id, lower(btrim(nome))) WHERE ativo;
CREATE INDEX ON clinica.procedimentos (empresa_id, servico_id) WHERE servico_id IS NOT NULL;
CALL clinica.preparar('procedimentos');

CREATE TABLE clinica.profissional_procedimentos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES shared.empresas (id) ON DELETE RESTRICT,
  profissional_id uuid NOT NULL,
  procedimento_id uuid NOT NULL,
  duracao_min int CHECK (duracao_min BETWEEN 5 AND 480),
  preco numeric(18,2) CHECK (preco >= 0),
  ativo boolean NOT NULL DEFAULT true,
  UNIQUE (empresa_id, profissional_id, procedimento_id), UNIQUE (empresa_id, id),
  FOREIGN KEY (empresa_id, profissional_id) REFERENCES clinica.profissionais (empresa_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (empresa_id, procedimento_id) REFERENCES clinica.procedimentos (empresa_id, id) ON DELETE RESTRICT
);
CREATE INDEX ON clinica.profissional_procedimentos (empresa_id, procedimento_id);
CALL clinica.preparar('profissional_procedimentos');

-- ---------- Pacientes ----------
CREATE TABLE clinica.pacientes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES shared.empresas (id) ON DELETE RESTRICT,
  numero int NOT NULL,
  nome text NOT NULL CHECK (char_length(btrim(nome)) BETWEEN 2 AND 160),
  nome_social text CHECK (char_length(nome_social) <= 160),
  nascimento date CHECK (nascimento > '1880-01-01'),
  sexo text CHECK (sexo IN ('feminino', 'masculino', 'intersexo')),
  genero text CHECK (char_length(genero) <= 60),
  cpf text CHECK (cpf ~ '^[0-9]{11}$'),
  rg text CHECK (char_length(rg) <= 30),
  cns text CHECK (cns ~ '^[0-9]{15}$'),
  nome_mae text CHECK (char_length(nome_mae) <= 160),
  telefone text CHECK (telefone ~ '^[0-9]{10,15}$'),
  telefone2 text CHECK (telefone2 ~ '^[0-9]{10,15}$'),
  email text CHECK (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' AND char_length(email) <= 200),
  cep text, logradouro text, numero_endereco text, complemento text, bairro text, cidade text,
  uf text CHECK (uf ~ '^[A-Z]{2}$'),
  profissao text CHECK (char_length(profissao) <= 80),
  como_conheceu text CHECK (char_length(como_conheceu) <= 80),
  -- Anotação da recepção: nada clínico aqui.
  observacoes text CHECK (char_length(observacoes) <= 2000),
  aceita_mensagens boolean NOT NULL DEFAULT false,
  origem text NOT NULL DEFAULT 'recepcao' CHECK (origem IN ('recepcao', 'online', 'importacao')),
  -- Cliente do ERP (quem paga, quando é o próprio paciente) e contato do CRM (outro produto, sem chave estrangeira).
  cliente_id bigint,
  contato_id uuid,
  ativo boolean NOT NULL DEFAULT true,
  UNIQUE (empresa_id, id), UNIQUE (empresa_id, numero),
  FOREIGN KEY (empresa_id, cliente_id) REFERENCES erp.entidades (empresa_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX pacientes_cpf ON clinica.pacientes (empresa_id, cpf) WHERE cpf IS NOT NULL;
CREATE INDEX pacientes_nome ON clinica.pacientes (empresa_id, lower(nome));
CREATE INDEX pacientes_telefone ON clinica.pacientes (empresa_id, telefone);
CREATE INDEX ON clinica.pacientes (empresa_id, cliente_id) WHERE cliente_id IS NOT NULL;
CALL clinica.preparar('pacientes');
CREATE FUNCTION clinica.numerar_paciente() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('clinica:paciente:' || NEW.empresa_id, 0));
  SELECT coalesce(max(numero), 0) + 1 INTO NEW.numero FROM clinica.pacientes WHERE empresa_id = NEW.empresa_id;
  RETURN NEW;
END $$;
CREATE TRIGGER numerar BEFORE INSERT ON clinica.pacientes FOR EACH ROW EXECUTE FUNCTION clinica.numerar_paciente();

CREATE TABLE clinica.paciente_responsaveis (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES shared.empresas (id) ON DELETE RESTRICT,
  paciente_id uuid NOT NULL,
  nome text NOT NULL CHECK (char_length(btrim(nome)) BETWEEN 2 AND 160),
  parentesco text CHECK (char_length(parentesco) <= 40),
  cpf text CHECK (cpf ~ '^[0-9]{11}$'),
  telefone text CHECK (telefone ~ '^[0-9]{10,15}$'),
  email text CHECK (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' AND char_length(email) <= 200),
  financeiro boolean NOT NULL DEFAULT false,
  cliente_id bigint,
  ativo boolean NOT NULL DEFAULT true,
  UNIQUE (empresa_id, id),
  FOREIGN KEY (empresa_id, paciente_id) REFERENCES clinica.pacientes (empresa_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (empresa_id, cliente_id) REFERENCES erp.entidades (empresa_id, id) ON DELETE RESTRICT
);
-- Um responsável financeiro por paciente.
CREATE UNIQUE INDEX responsavel_financeiro ON clinica.paciente_responsaveis (empresa_id, paciente_id) WHERE financeiro AND ativo;
CREATE INDEX ON clinica.paciente_responsaveis (empresa_id, paciente_id);
CREATE INDEX ON clinica.paciente_responsaveis (empresa_id, cliente_id) WHERE cliente_id IS NOT NULL;
CALL clinica.preparar('paciente_responsaveis');

CREATE TABLE clinica.consentimentos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES shared.empresas (id) ON DELETE RESTRICT,
  paciente_id uuid NOT NULL,
  tipo text NOT NULL CHECK (tipo IN ('dados', 'tratamento', 'imagem', 'teleconsulta', 'mensagens')),
  versao text NOT NULL DEFAULT '1' CHECK (char_length(versao) <= 40),
  texto text NOT NULL CHECK (char_length(texto) BETWEEN 1 AND 20000),
  aceito_por text CHECK (char_length(aceito_por) <= 160),
  origem text NOT NULL DEFAULT 'recepcao' CHECK (origem IN ('recepcao', 'online')),
  aceito_em timestamptz NOT NULL DEFAULT now(),
  revogado_em timestamptz CHECK (revogado_em >= aceito_em),
  UNIQUE (empresa_id, id),
  FOREIGN KEY (empresa_id, paciente_id) REFERENCES clinica.pacientes (empresa_id, id) ON DELETE RESTRICT
);
CREATE INDEX ON clinica.consentimentos (empresa_id, paciente_id, tipo);
CALL clinica.preparar('consentimentos');
-- O que foi aceito não muda: só pode ser revogado, uma vez.
CREATE FUNCTION clinica.proteger_consentimento() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF OLD.revogado_em IS NOT NULL OR (to_jsonb(NEW) - 'revogado_em' - 'atualizado_em') IS DISTINCT FROM (to_jsonb(OLD) - 'revogado_em' - 'atualizado_em') THEN
    RAISE EXCEPTION 'Consentimento registrado não muda; só pode ser revogado.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER proteger BEFORE UPDATE ON clinica.consentimentos FOR EACH ROW EXECUTE FUNCTION clinica.proteger_consentimento();

-- ---------- Agenda ----------
CREATE TABLE clinica.horarios (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES shared.empresas (id) ON DELETE RESTRICT,
  profissional_id uuid NOT NULL,
  unidade_id uuid NOT NULL,
  sala_id uuid,
  dia_semana int NOT NULL CHECK (dia_semana BETWEEN 0 AND 6),
  inicio time NOT NULL,
  fim time NOT NULL,
  vale_de date,
  vale_ate date,
  ativo boolean NOT NULL DEFAULT true,
  CHECK (fim > inicio), CHECK (vale_ate >= vale_de),
  UNIQUE (empresa_id, id),
  FOREIGN KEY (empresa_id, profissional_id) REFERENCES clinica.profissionais (empresa_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (empresa_id, unidade_id) REFERENCES clinica.unidades (empresa_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (empresa_id, sala_id) REFERENCES clinica.salas (empresa_id, id) ON DELETE RESTRICT
);
CREATE INDEX ON clinica.horarios (empresa_id, profissional_id, dia_semana);
CREATE INDEX ON clinica.horarios (empresa_id, unidade_id);
CREATE INDEX ON clinica.horarios (empresa_id, sala_id);
CALL clinica.preparar('horarios');
COMMENT ON COLUMN clinica.horarios.dia_semana IS '0 = domingo … 6 = sábado, no fuso da unidade.';

CREATE TABLE clinica.bloqueios (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES shared.empresas (id) ON DELETE RESTRICT,
  profissional_id uuid,
  sala_id uuid,
  inicio timestamptz NOT NULL,
  fim timestamptz NOT NULL,
  motivo text CHECK (char_length(motivo) <= 200),
  ativo boolean NOT NULL DEFAULT true,
  CHECK (fim > inicio), CHECK (profissional_id IS NOT NULL OR sala_id IS NOT NULL),
  UNIQUE (empresa_id, id),
  FOREIGN KEY (empresa_id, profissional_id) REFERENCES clinica.profissionais (empresa_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (empresa_id, sala_id) REFERENCES clinica.salas (empresa_id, id) ON DELETE RESTRICT
);
CREATE INDEX ON clinica.bloqueios (empresa_id, profissional_id, inicio);
CREATE INDEX ON clinica.bloqueios (empresa_id, sala_id, inicio);
CALL clinica.preparar('bloqueios');

CREATE TABLE clinica.agendamentos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES shared.empresas (id) ON DELETE RESTRICT,
  unidade_id uuid NOT NULL,
  paciente_id uuid NOT NULL,
  profissional_id uuid NOT NULL,
  sala_id uuid,
  procedimento_id uuid,
  inicio timestamptz NOT NULL,
  fim timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'agendado' CHECK (status IN ('agendado', 'confirmado', 'chegou', 'em_atendimento', 'concluido', 'faltou', 'cancelado')),
  encaixe boolean NOT NULL DEFAULT false,
  teleconsulta boolean NOT NULL DEFAULT false,
  origem text NOT NULL DEFAULT 'recepcao' CHECK (origem IN ('recepcao', 'online', 'espera')),
  observacoes text CHECK (char_length(observacoes) <= 1000),
  motivo_cancelamento text CHECK (char_length(motivo_cancelamento) <= 300),
  -- Credencial do link em que o paciente confirma ou cancela.
  token uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  lembrete_em timestamptz,
  lembrete_erro text CHECK (char_length(lembrete_erro) <= 300),
  versao int NOT NULL DEFAULT 1,
  CHECK (fim > inicio AND fim <= inicio + interval '12 hours'),
  UNIQUE (empresa_id, id),
  FOREIGN KEY (empresa_id, unidade_id) REFERENCES clinica.unidades (empresa_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (empresa_id, paciente_id) REFERENCES clinica.pacientes (empresa_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (empresa_id, profissional_id) REFERENCES clinica.profissionais (empresa_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (empresa_id, sala_id) REFERENCES clinica.salas (empresa_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (empresa_id, procedimento_id) REFERENCES clinica.procedimentos (empresa_id, id) ON DELETE RESTRICT,
  -- Dois agendamentos no mesmo horário só com encaixe marcado.
  CONSTRAINT agenda_profissional_livre EXCLUDE USING gist (empresa_id WITH =, profissional_id WITH =, tstzrange(inicio, fim) WITH &&)
    WHERE (NOT encaixe AND status NOT IN ('cancelado', 'faltou')),
  CONSTRAINT agenda_sala_livre EXCLUDE USING gist (empresa_id WITH =, sala_id WITH =, tstzrange(inicio, fim) WITH &&)
    WHERE (NOT encaixe AND sala_id IS NOT NULL AND status NOT IN ('cancelado', 'faltou'))
);
CREATE INDEX agendamentos_periodo ON clinica.agendamentos (empresa_id, inicio);
CREATE INDEX ON clinica.agendamentos (empresa_id, paciente_id, inicio);
CREATE INDEX ON clinica.agendamentos (empresa_id, unidade_id);
CREATE INDEX ON clinica.agendamentos (empresa_id, procedimento_id);
CREATE INDEX agendamentos_lembrete ON clinica.agendamentos (inicio) WHERE lembrete_em IS NULL AND status = 'agendado';
CALL clinica.preparar('agendamentos');

CREATE TABLE clinica.agendamento_eventos (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  empresa_id bigint NOT NULL REFERENCES shared.empresas (id) ON DELETE RESTRICT,
  agendamento_id uuid NOT NULL,
  evento text NOT NULL CHECK (evento IN ('criado', 'status', 'remarcado')),
  de text, para text,
  inicio_de timestamptz, inicio_para timestamptz,
  motivo text,
  FOREIGN KEY (empresa_id, agendamento_id) REFERENCES clinica.agendamentos (empresa_id, id) ON DELETE RESTRICT
);
CREATE INDEX ON clinica.agendamento_eventos (empresa_id, agendamento_id, id);
CALL clinica.preparar('agendamento_eventos', 'evento');

-- Bloqueio de agenda e histórico: valem por qualquer caminho.
CREATE FUNCTION clinica.conferir_agendamento() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  -- O lembrete automático não conta como alteração (não derruba quem está editando).
  IF TG_OP = 'UPDATE' THEN
    NEW.versao := OLD.versao + CASE WHEN (to_jsonb(NEW) - 'lembrete_em' - 'lembrete_erro' - 'atualizado_em') IS DISTINCT FROM (to_jsonb(OLD) - 'lembrete_em' - 'lembrete_erro' - 'atualizado_em') THEN 1 ELSE 0 END;
  END IF;
  -- A mesma trava que a inclusão de bloqueio usa: os dois não passam um pelo outro.
  PERFORM pg_advisory_xact_lock_shared(hashtextextended('clinica:bloqueio:' || NEW.empresa_id, 0));
  IF NOT NEW.encaixe AND NEW.status NOT IN ('cancelado', 'faltou')
    AND (TG_OP = 'INSERT' OR (NEW.inicio, NEW.fim, NEW.profissional_id, NEW.sala_id, NEW.encaixe) IS DISTINCT FROM (OLD.inicio, OLD.fim, OLD.profissional_id, OLD.sala_id, OLD.encaixe))
    AND EXISTS (SELECT 1 FROM clinica.bloqueios b WHERE b.empresa_id = NEW.empresa_id AND b.ativo AND b.inicio < NEW.fim AND b.fim > NEW.inicio
      AND (b.profissional_id IS NULL OR b.profissional_id = NEW.profissional_id) AND (b.sala_id IS NULL OR b.sala_id = NEW.sala_id)) THEN
    RAISE EXCEPTION 'A agenda está bloqueada neste horário.' USING ERRCODE = '23P01', CONSTRAINT = 'agenda_bloqueada';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER conferir BEFORE INSERT OR UPDATE ON clinica.agendamentos FOR EACH ROW EXECUTE FUNCTION clinica.conferir_agendamento();
CREATE FUNCTION clinica.travar_bloqueio() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN PERFORM pg_advisory_xact_lock(hashtextextended('clinica:bloqueio:' || NEW.empresa_id, 0)); RETURN NEW; END $$;
CREATE TRIGGER travar BEFORE INSERT OR UPDATE ON clinica.bloqueios FOR EACH ROW EXECUTE FUNCTION clinica.travar_bloqueio();

CREATE FUNCTION clinica.registrar_agendamento() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO clinica.agendamento_eventos (empresa_id, agendamento_id, evento, para, inicio_para) VALUES (NEW.empresa_id, NEW.id, 'criado', NEW.status, NEW.inicio);
    RETURN NEW;
  END IF;
  IF NEW.status <> OLD.status THEN
    INSERT INTO clinica.agendamento_eventos (empresa_id, agendamento_id, evento, de, para, motivo) VALUES (NEW.empresa_id, NEW.id, 'status', OLD.status, NEW.status, CASE WHEN NEW.status = 'cancelado' THEN NEW.motivo_cancelamento END);
  END IF;
  IF (NEW.inicio, NEW.fim, NEW.profissional_id) IS DISTINCT FROM (OLD.inicio, OLD.fim, OLD.profissional_id) THEN
    INSERT INTO clinica.agendamento_eventos (empresa_id, agendamento_id, evento, inicio_de, inicio_para) VALUES (NEW.empresa_id, NEW.id, 'remarcado', OLD.inicio, NEW.inicio);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER registrar AFTER INSERT OR UPDATE ON clinica.agendamentos FOR EACH ROW EXECUTE FUNCTION clinica.registrar_agendamento();

CREATE TABLE clinica.lista_espera (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES shared.empresas (id) ON DELETE RESTRICT,
  paciente_id uuid NOT NULL,
  profissional_id uuid,
  procedimento_id uuid,
  periodo text NOT NULL DEFAULT 'qualquer' CHECK (periodo IN ('qualquer', 'manha', 'tarde', 'noite')),
  observacoes text CHECK (char_length(observacoes) <= 500),
  situacao text NOT NULL DEFAULT 'aguardando' CHECK (situacao IN ('aguardando', 'avisado', 'agendado', 'desistiu')),
  agendamento_id uuid,
  UNIQUE (empresa_id, id),
  FOREIGN KEY (empresa_id, paciente_id) REFERENCES clinica.pacientes (empresa_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (empresa_id, profissional_id) REFERENCES clinica.profissionais (empresa_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (empresa_id, procedimento_id) REFERENCES clinica.procedimentos (empresa_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (empresa_id, agendamento_id) REFERENCES clinica.agendamentos (empresa_id, id) ON DELETE RESTRICT
);
CREATE INDEX ON clinica.lista_espera (empresa_id, situacao);
CREATE INDEX ON clinica.lista_espera (empresa_id, paciente_id);
CALL clinica.preparar('lista_espera');

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA clinica FROM PUBLIC, anon, authenticated;

-- A categoria da empresa que liga o produto Clínica no menu.
ALTER TABLE shared.empresas DROP CONSTRAINT empresas_categoria_valida;
ALTER TABLE shared.empresas ADD CONSTRAINT empresas_categoria_valida CHECK (categoria IN ('marketing', 'gestao', 'atendimento', 'clinica', 'completo'));

COMMIT;
