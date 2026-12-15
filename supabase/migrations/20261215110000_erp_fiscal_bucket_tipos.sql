-- O bucket erp-fiscal só aceitava PDF, mas também guarda o certificado A1 cifrado (application/octet-stream)
-- e o XML oficial das notas (application/xml): o envio era recusado e a tela dizia que não conseguiu conferir o arquivo.
BEGIN;
DO $$
BEGIN
  IF to_regclass('storage.buckets') IS NOT NULL THEN
    UPDATE storage.buckets
       SET allowed_mime_types = ARRAY['application/pdf','application/xml','application/octet-stream']
     WHERE id = 'erp-fiscal';
  END IF;
END $$;
COMMIT;
