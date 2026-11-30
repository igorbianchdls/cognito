-- Marketing sem "Postar" e "Agendados" (saíram em novembro de 2026): apaga as tabelas de posts e contas sociais, que
-- estavam vazias, e os tipos que só elas usavam. Notificações, ferramentas do conector, sound effects e vídeos ficam.
BEGIN;
DROP TABLE marketing.post_accounts;
DROP TABLE marketing.post_files;
DROP TABLE marketing.posts;
DROP TABLE marketing.social_accounts;
DROP TYPE marketing.post_status;
DROP TYPE marketing.post_format;
DROP TYPE marketing.account_status;
DROP TYPE marketing.network;
COMMIT;
