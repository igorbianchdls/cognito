-- Shopify, WooCommerce e VTEX entre as lojas do e-commerce. Aplicar antes de o código ir ao ar: só amplia a lista aceita.
BEGIN;
ALTER TABLE erp.canais_venda DROP CONSTRAINT canais_venda_plataforma_check;
ALTER TABLE erp.canais_venda ADD CONSTRAINT canais_venda_plataforma_check CHECK (plataforma IN ('nuvemshop', 'mercado_livre', 'shopee', 'amazon', 'magalu', 'tiktok_shop', 'shopify', 'woocommerce', 'vtex'));
COMMIT;
