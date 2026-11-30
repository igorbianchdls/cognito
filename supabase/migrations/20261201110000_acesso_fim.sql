-- Fim da troca para o schema "acesso": o aplicativo no ar já chama acesso.*; saem as funções de passagem em "editor".
BEGIN;
DROP FUNCTION editor.uid(), editor.org(), editor.member_role(text), editor.can_read(text), editor.can_write(text);
COMMIT;
