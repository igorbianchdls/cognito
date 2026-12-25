# Servidor da Clínica: onde fica cada coisa

Produto para clínicas e consultórios (dezembro de 2026): agenda, pacientes, prontuário, cobrança, agendamento online e convênios. O menu só o mostra para empresas da categoria `clinica`. Nenhum outro produto importa a Clínica (conferido em `tests/base/dependencias.test.ts`); só a plataforma chama os lembretes, no relógio de um minuto.

| Pasta | O que tem |
| --- | --- |
| `core/` | Conexão, contexto da pessoa e erros (`db.ts`), leitura dos campos (`campos.ts`), gravação e registro de acessos (`registro.ts`), cadastros simples numa tabela só (`cadastros.ts`), primeiros passos, opções, equipe e ligações com o ERP (`configuracao.ts`). |
| `agenda/` | Agendamentos, horários livres, atendimento e lista de espera (`agendamentos.ts`); lembretes por WhatsApp (`lembretes.ts`). |
| `pacientes/` | Cadastro, consentimentos (`pacientes.ts`) e importação de planilha (`importacao.ts`). |
| `prontuario/` | Evoluções, fichas, documentos, prescrições, assinatura e acessos (`prontuario.ts`); arquivos no bucket `clinica` (`anexos.ts`). |
| `financeiro/` | Itens do atendimento, venda no ERP e pacotes (`cobranca.ts`). |
| `online/` | O que abre sem login: página de agendamento e link de confirmação (`publico.ts`). |
| `convenios/` | Guias, lotes, retorno e glosas (`guias.ts`); XML TISS (`tiss.ts`). |
| `api/` | A tabela das rotas (`rotas.ts`) e a sessão das rotas (`http.ts`). |

## Regras que não podem quebrar

- **Acesso no banco**: `banco.em(sessao, …)` roda com o papel `clinica_runtime` e as regras (RLS) conferem empresa e papel em cada linha. `banco.servico` não passa pelas regras: só para ler `shared`, `erp` e `crm`, sempre com a empresa no filtro.
- **Prontuário**: a recepção nunca vê. Dono e admin da empresa também não, até alguém marcar o acesso na Equipe. Cada abertura, gravação, assinatura e impressão entra em `acessos_prontuario`, que não se apaga.
- **Registro assinado não muda** (gatilho no banco). Correção é adendo. A assinatura é interna (hash); não é ICP-Brasil.
- **ERP e WhatsApp não recebem dado clínico**: a venda leva o texto neutro das configurações, no nome de quem paga, e o CID não vai para guia nem cobrança.
- **Nada se apaga**: "excluir" é `ativo = false`.
- A venda é criada com o acesso da pessoa no ERP. Se o ERP recusar a confirmação (limite de crédito, período fechado, perfil), ela fica em rascunho, com o aviso, e pode ser confirmada depois em Cobranças.

## Tabelas (schema `clinica`, 45)

- Agenda e cadastros: `supabase/migrations/20261225150000_clinica_agenda.sql`. Prontuário: `…160000_clinica_prontuario.sql`. Cobrança: `…170000_clinica_financeiro.sql`. Online: `…180000_clinica_online.sql`. Convênios: `…190000_clinica_convenios.sql`.
- Tabela nova: criar, chamar `clinica.preparar(tabela, tipo)` (regras, gatilhos e permissões) e testar o isolamento em `tests/clinica/fluxo.test.ts`.

## Ainda não tem

Assinatura ICP-Brasil (dá para anexar a via assinada), receita digital (Memed ou similar), sala de vídeo própria (usa o link do profissional), homologação do XML TISS com operadora e lançamento automático do pagamento do convênio no ERP.

## Testes

`npm run clinica:regras` (sem banco), `npm run clinica:banco` e `npm run clinica:ui` (Postgres local).
