# Revisão do app da Meta: Anúncios e Formulários de lead

Material para pedir à Meta as permissões do gerenciador de anúncios. Usamos o mesmo app do CRM (WhatsApp, Instagram,
Messenger). Até a Meta aprovar, o Otto roda o gerenciador em **modo simulado**: ele mostra o aviso "Aguardando
liberação da Meta", nada é criado na Meta e nada é gasto.

## 1. Como ligar o modo real (depois da aprovação)

1. Na Vercel (Production), defina `META_ADS_MODO=real`. `INBOX_META_APP_ID` e `INBOX_META_APP_SECRET` já existem
   por causa do CRM. Sem as três variáveis, o servidor continua no modo simulado.
2. No app da Meta, em **Facebook Login → Settings → Valid OAuth Redirect URIs**, adicione
   `https://<domínio>/api/marketing/anuncios/conexao/retorno`.
3. Em **Webhooks → Page**, assine o campo `leadgen` com a URL `https://<domínio>/api/marketing/anuncios/webhook`.
   O token de verificação é o mesmo `INBOX_META_VERIFY_TOKEN` do CRM. Cada página também precisa estar inscrita no
   app para o campo `leadgen` (`POST /{page-id}/subscribed_apps?subscribed_fields=leadgen`). Hoje isso é feito à mão;
   automatizar na hora da conexão é o próximo passo, antes de ligar o modo real.
4. Peça a cada empresa que reconecte a conta em Marketing → Anúncios → Campanhas. As conexões simuladas continuam
   simuladas até a empresa desconectar e conectar de novo.

## 2. Permissões pedidas e para que servem

| Permissão | Uso no Otto | Onde aparece |
|---|---|---|
| `ads_management` | Criar campanha, conjunto, criativo e anúncio, sempre **pausados**. Ativar, pausar e mudar o orçamento só com confirmação de dono ou administrador e dentro do limite de gasto da empresa. Criar públicos personalizados e semelhantes. | Anúncios → Campanhas, Públicos de anúncio |
| `ads_read` | Ler os números diários (gasto, alcance, cliques, leads, compras) e a situação das campanhas. | Campanhas, Resultados, Regras |
| `business_management` | Listar as contas de anúncios e os pixels do negócio para a pessoa escolher. | Conexão (Campanhas) |
| `pages_show_list`, `pages_read_engagement` | Listar as páginas (e o Instagram ligado) para escolher onde o anúncio sai. | Conexão |
| `pages_manage_ads` | Publicar o anúncio em nome da página escolhida. | Criação de campanha |
| `leads_retrieval`, `pages_manage_metadata` | Receber os leads dos formulários (webhook `leadgen`) e listar os formulários da página. Cada lead vira contato no CRM da empresa. | Formulários de lead |
| `instagram_basic` | Mostrar o perfil do Instagram ligado à página e permitir os posicionamentos do Instagram. | Conexão, Posicionamentos |

API de Conversões: o pixel recebe os eventos `Lead` e `Purchase` (vendas confirmadas no ERP). E-mail e telefone vão
só em SHA-256, e cada evento é enviado uma vez.

## 3. Textos para o formulário de revisão

**ads_management**: "O Otto é um sistema de gestão (ERP, CRM e marketing) para pequenas empresas. Com esta permissão,
o dono da empresa cria campanhas no Facebook e no Instagram dentro do Otto. Toda campanha é criada pausada. Ativar ou
aumentar o orçamento passa por uma tela de confirmação que mostra o gasto máximo e respeita um limite diário definido
pela empresa. Também criamos públicos personalizados a partir dos clientes da própria empresa (e-mail e telefone em
hash, sem quem pediu para não receber marketing) e públicos semelhantes a eles."

**ads_read**: "Mostramos ao dono os resultados das campanhas que ele criou: gasto, alcance, cliques, leads, custo por
lead e retorno, junto com as vendas registradas no ERP. As regras automáticas da empresa usam esses números para
pausar campanhas caras. Elas nunca ativam campanhas nem aumentam o gasto."

**leads_retrieval**: "Quando alguém preenche o formulário de lead de um anúncio da empresa, recebemos o lead pelo
webhook e criamos o contato no CRM dela, com a etiqueta escolhida, para a equipe atender. A empresa escolhe quais
formulários ligar e pode desligá-los a qualquer momento."

## 4. Roteiro do vídeo de demonstração (cerca de 4 minutos, tela gravada em inglês ou com legendas)

1. Login no Otto com um usuário de teste dono da empresa. Abrir Marketing → Anúncios → Campanhas.
2. **Conexão**: clicar em "Conectar com a Meta", fazer login, mostrar a tela de permissões e escolher a conta de
   anúncios, a página (com o Instagram) e o pixel.
3. **Limite**: definir o limite de gasto por dia, por exemplo R$ 50.
4. **Criativos**: criar um criativo com uma imagem do Drive. Mostrar a exportação em 1:1, 4:5 e 9:16.
5. **Nova campanha**: percorrer as etapas Objetivo (Gerar leads), Público (cidade e interesse), Orçamento (R$ 20/dia,
   com o gasto máximo na tela), Posicionamentos, Criativo e formulário, e Revisar. Marcar "Revisei os valores" e
   criar. Mostrar no Gerenciador de Anúncios da Meta que ela foi criada **pausada**.
6. **Ativar**: clicar em Ativar, mostrar a prévia (gasto máximo e soma dentro do limite) e confirmar. Depois tentar
   um orçamento acima do limite e mostrar que é recusado.
7. **Lead**: em Formulários de lead, ligar o formulário. Com a ferramenta de teste de leads da Meta, enviar um lead e
   mostrar o contato criado no CRM com a etiqueta.
8. **Públicos**: criar um público de anúncio a partir de um público do CRM e mostrar que vai só o hash. Criar um
   semelhante de 1%.
9. **Resultados e Regras**: abrir Resultados e criar a regra "pausar se custo por lead > R$ 30 em 3 dias".
10. **Desconectar**: mostrar o botão que desconecta e apaga o token.

## 5. Checklist antes de enviar

- [ ] Verificação da empresa (Business Verification) concluída.
- [ ] App em modo Live, com a política de privacidade e os termos publicados e com links no app.
- [ ] Página de exclusão de dados (Data Deletion Instructions URL) no app.
- [ ] Redirect URI e webhook `leadgen` configurados (seção 1).
- [ ] Usuário de teste com conta de anúncios, página com Instagram, pixel e formulário de lead de teste.
- [ ] Vídeo gravado seguindo a seção 4, uma permissão por trecho.
- [ ] Textos da seção 3 colados em cada permissão.
- [ ] `META_ADS_MODO=real` só depois da aprovação. Até lá, o modo simulado deixa demonstrar tudo sem gastar nada.

## 6. Garantias que valem nos dois modos

- Criar, ativar e mudar orçamento: só dono ou administrador, com prévia e confirmação (chave assinada que só vale
  para exatamente os mesmos dados).
- Toda campanha nasce pausada. As regras automáticas só pausam ou avisam.
- Limite de gasto por dia da empresa: a soma dos orçamentos das campanhas ativas nunca passa dele.
- Custos (gasto, orçamento, custo por lead, retorno) aparecem só para dono e administrador, também no conector.
- O token da Meta fica selado no servidor, em uma tabela fora do alcance do navegador. Toda chamada leva
  `appsecret_proof`.
- O webhook de leads confere a assinatura `X-Hub-Signature-256` com o segredo do app.
