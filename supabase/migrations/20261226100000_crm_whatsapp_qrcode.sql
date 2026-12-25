-- WhatsApp por QR Code (Evolution API), ao lado da conexão oficial da Meta. O canal diz por qual provedor conecta; as
-- conversas, os contatos e as mensagens continuam nas mesmas tabelas. Conectar por QR Code não é oficial e o WhatsApp
-- pode bloquear o número: fica guardado quem aceitou esse risco e quando.
ALTER TYPE crm.channel_status ADD VALUE IF NOT EXISTS 'conectando';

ALTER TABLE crm.channels
  ADD COLUMN IF NOT EXISTS provider text NOT NULL DEFAULT 'meta' CHECK (provider IN ('meta', 'evolution')),
  ADD COLUMN IF NOT EXISTS risk_accepted_at timestamptz,
  ADD COLUMN IF NOT EXISTS risk_accepted_by text;
ALTER TABLE crm.channels DROP CONSTRAINT IF EXISTS channels_risco_aceito;
ALTER TABLE crm.channels ADD CONSTRAINT channels_risco_aceito
  CHECK (provider = 'meta' OR (kind = 'whatsapp' AND risk_accepted_at IS NOT NULL AND risk_accepted_by IS NOT NULL));

COMMENT ON COLUMN crm.channels.provider IS 'Por onde o canal conecta: meta (oficial) ou evolution (WhatsApp por QR Code). O canal de teste não usa.';
COMMENT ON COLUMN crm.channels.risk_accepted_at IS 'Quando a pessoa aceitou o risco de bloqueio da conexão por QR Code.';
COMMENT ON COLUMN crm.channels.risk_accepted_by IS 'Quem aceitou o risco (id do Clerk).';
