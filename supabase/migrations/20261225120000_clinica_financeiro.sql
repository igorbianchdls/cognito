-- Clínica, etapa 3: o que foi feito em cada atendimento, a ligação com a venda do ERP, os pacotes de sessões e as
-- prescrições (6 tabelas). O dinheiro continua no ERP.
BEGIN;
SET LOCAL lock_timeout = '10s';

CREATE TABLE clinica.pacotes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES shared.empresas (id) ON DELETE RESTRICT,
  nome text NOT NULL CHECK (char_length(btrim(nome)) BETWEEN 2 AND 160),
  preco numeric(18,2) NOT NULL CHECK (preco >= 0),
  validade_dias int CHECK (validade_dias BETWEEN 1 AND 3650),
  ativo boolean NOT NULL DEFAULT true,
  UNIQUE (empresa_id, id)
);
CALL clinica.preparar('pacotes');

CREATE TABLE clinica.pacote_itens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES shared.empresas (id) ON DELETE RESTRICT,
  pacote_id uuid NOT NULL,
  procedimento_id uuid NOT NULL,
  sessoes int NOT NULL CHECK (sessoes BETWEEN 1 AND 500),
  ativo boolean NOT NULL DEFAULT true,
  UNIQUE (empresa_id, pacote_id, procedimento_id), UNIQUE (empresa_id, id),
  FOREIGN KEY (empresa_id, pacote_id) REFERENCES clinica.pacotes (empresa_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (empresa_id, procedimento_id) REFERENCES clinica.procedimentos (empresa_id, id) ON DELETE RESTRICT
);
CREATE INDEX ON clinica.pacote_itens (empresa_id, procedimento_id);
CALL clinica.preparar('pacote_itens');

-- O pacote do paciente guarda as sessões como foram vendidas: [{procedimento_id, nome, sessoes}].
CREATE TABLE clinica.paciente_pacotes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES shared.empresas (id) ON DELETE RESTRICT,
  paciente_id uuid NOT NULL,
  pacote_id uuid NOT NULL,
  nome text NOT NULL,
  preco numeric(18,2) NOT NULL CHECK (preco >= 0),
  itens jsonb NOT NULL CHECK (jsonb_typeof(itens) = 'array' AND jsonb_array_length(itens) > 0),
  valido_ate date,
  status text NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo', 'cancelado')),
  venda_id bigint,
  UNIQUE (empresa_id, id),
  FOREIGN KEY (empresa_id, paciente_id) REFERENCES clinica.pacientes (empresa_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (empresa_id, pacote_id) REFERENCES clinica.pacotes (empresa_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (empresa_id, venda_id) REFERENCES erp.vendas (empresa_id, id) ON DELETE RESTRICT
);
CREATE INDEX ON clinica.paciente_pacotes (empresa_id, paciente_id);
CREATE INDEX ON clinica.paciente_pacotes (empresa_id, pacote_id);
CREATE INDEX ON clinica.paciente_pacotes (empresa_id, venda_id) WHERE venda_id IS NOT NULL;
CALL clinica.preparar('paciente_pacotes');

CREATE TABLE clinica.atendimento_itens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES shared.empresas (id) ON DELETE RESTRICT,
  atendimento_id uuid NOT NULL,
  procedimento_id uuid NOT NULL,
  descricao text NOT NULL,
  quantidade int NOT NULL DEFAULT 1 CHECK (quantidade BETWEEN 1 AND 100),
  valor_unitario numeric(18,2) NOT NULL CHECK (valor_unitario >= 0),
  desconto numeric(18,2) NOT NULL DEFAULT 0 CHECK (desconto >= 0),
  total numeric(18,2) GENERATED ALWAYS AS (quantidade * valor_unitario - desconto) STORED,
  cobranca text NOT NULL DEFAULT 'particular' CHECK (cobranca IN ('particular', 'pacote', 'convenio', 'cortesia')),
  venda_id bigint,
  ativo boolean NOT NULL DEFAULT true,
  CHECK (desconto <= quantidade * valor_unitario),
  CHECK (venda_id IS NULL OR cobranca = 'particular'),
  UNIQUE (empresa_id, id),
  FOREIGN KEY (empresa_id, atendimento_id) REFERENCES clinica.atendimentos (empresa_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (empresa_id, procedimento_id) REFERENCES clinica.procedimentos (empresa_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (empresa_id, venda_id) REFERENCES erp.vendas (empresa_id, id) ON DELETE RESTRICT
);
CREATE INDEX ON clinica.atendimento_itens (empresa_id, atendimento_id);
CREATE INDEX ON clinica.atendimento_itens (empresa_id, procedimento_id);
CREATE INDEX ON clinica.atendimento_itens (empresa_id, venda_id) WHERE venda_id IS NOT NULL;
CREATE INDEX atendimento_itens_a_cobrar ON clinica.atendimento_itens (empresa_id, atendimento_id) WHERE venda_id IS NULL AND ativo AND cobranca = 'particular';
CALL clinica.preparar('atendimento_itens');

CREATE TABLE clinica.pacote_sessoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES shared.empresas (id) ON DELETE RESTRICT,
  paciente_pacote_id uuid NOT NULL,
  procedimento_id uuid NOT NULL,
  atendimento_item_id uuid NOT NULL,
  quantidade int NOT NULL DEFAULT 1 CHECK (quantidade > 0),
  estornada_em timestamptz,
  UNIQUE (empresa_id, id),
  FOREIGN KEY (empresa_id, paciente_pacote_id) REFERENCES clinica.paciente_pacotes (empresa_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (empresa_id, procedimento_id) REFERENCES clinica.procedimentos (empresa_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (empresa_id, atendimento_item_id) REFERENCES clinica.atendimento_itens (empresa_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX pacote_sessoes_item ON clinica.pacote_sessoes (empresa_id, atendimento_item_id) WHERE estornada_em IS NULL;
CREATE INDEX ON clinica.pacote_sessoes (empresa_id, paciente_pacote_id, procedimento_id);
CREATE INDEX ON clinica.pacote_sessoes (empresa_id, procedimento_id);
CALL clinica.preparar('pacote_sessoes');
-- Nunca se usam mais sessões do que as vendidas, nem de pacote cancelado, vencido ou de outro paciente.
CREATE FUNCTION clinica.conferir_sessao() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE p record; vendidas int; usadas int;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF (to_jsonb(NEW) - 'estornada_em' - 'atualizado_em') IS DISTINCT FROM (to_jsonb(OLD) - 'estornada_em' - 'atualizado_em') OR OLD.estornada_em IS NOT NULL THEN
      RAISE EXCEPTION 'Sessão usada só pode ser estornada.' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  SELECT * INTO p FROM clinica.paciente_pacotes WHERE empresa_id = NEW.empresa_id AND id = NEW.paciente_pacote_id FOR UPDATE;
  IF p.status IS DISTINCT FROM 'ativo' THEN RAISE EXCEPTION 'O pacote está cancelado.' USING ERRCODE = '23514', CONSTRAINT = 'pacote_sessao'; END IF;
  IF p.valido_ate < (now() AT TIME ZONE 'America/Sao_Paulo')::date THEN RAISE EXCEPTION 'O pacote venceu.' USING ERRCODE = '23514', CONSTRAINT = 'pacote_sessao'; END IF;
  IF NOT EXISTS (SELECT 1 FROM clinica.atendimento_itens i JOIN clinica.atendimentos a ON a.empresa_id = i.empresa_id AND a.id = i.atendimento_id
    WHERE i.empresa_id = NEW.empresa_id AND i.id = NEW.atendimento_item_id AND a.paciente_id = p.paciente_id AND i.procedimento_id = NEW.procedimento_id) THEN
    RAISE EXCEPTION 'O pacote é de outro paciente ou procedimento.' USING ERRCODE = '23514', CONSTRAINT = 'pacote_sessao';
  END IF;
  SELECT coalesce(sum((i ->> 'sessoes')::int), 0) INTO vendidas FROM jsonb_array_elements(p.itens) i WHERE i ->> 'procedimento_id' = NEW.procedimento_id::text;
  SELECT coalesce(sum(quantidade), 0) INTO usadas FROM clinica.pacote_sessoes WHERE empresa_id = NEW.empresa_id AND paciente_pacote_id = NEW.paciente_pacote_id AND procedimento_id = NEW.procedimento_id AND estornada_em IS NULL;
  IF usadas + NEW.quantidade > vendidas THEN RAISE EXCEPTION 'O pacote não tem mais sessões deste procedimento.' USING ERRCODE = '23514', CONSTRAINT = 'pacote_sessao'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER conferir BEFORE INSERT OR UPDATE ON clinica.pacote_sessoes FOR EACH ROW EXECUTE FUNCTION clinica.conferir_sessao();

CREATE TABLE clinica.prescricoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES shared.empresas (id) ON DELETE RESTRICT,
  paciente_id uuid NOT NULL,
  atendimento_id uuid,
  profissional_id uuid NOT NULL,
  tipo text NOT NULL DEFAULT 'simples' CHECK (tipo IN ('simples', 'antimicrobiano', 'controle_especial')),
  -- [{medicamento, posologia, quantidade}]
  itens jsonb NOT NULL CHECK (jsonb_typeof(itens) = 'array' AND jsonb_array_length(itens) BETWEEN 1 AND 30),
  orientacoes text CHECK (char_length(orientacoes) <= 5000),
  -- interno: impressa e assinada à mão. Outros valores: parceiro de prescrição digital.
  provedor text NOT NULL DEFAULT 'interno' CHECK (char_length(provedor) <= 40),
  externo_id text CHECK (char_length(externo_id) <= 120),
  assinada_em timestamptz,
  hash text CHECK (hash ~ '^[0-9a-f]{64}$'),
  CHECK ((assinada_em IS NULL) = (hash IS NULL)),
  UNIQUE (empresa_id, id),
  FOREIGN KEY (empresa_id, paciente_id) REFERENCES clinica.pacientes (empresa_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (empresa_id, atendimento_id) REFERENCES clinica.atendimentos (empresa_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (empresa_id, profissional_id) REFERENCES clinica.profissionais (empresa_id, id) ON DELETE RESTRICT
);
CREATE INDEX ON clinica.prescricoes (empresa_id, paciente_id);
CREATE INDEX ON clinica.prescricoes (empresa_id, atendimento_id);
CREATE INDEX ON clinica.prescricoes (empresa_id, profissional_id);
CALL clinica.preparar('prescricoes', 'clinica');
CREATE TRIGGER assinado BEFORE UPDATE OR DELETE ON clinica.prescricoes FOR EACH ROW EXECUTE FUNCTION clinica.proteger_assinado();

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA clinica FROM PUBLIC, anon, authenticated;
COMMIT;
