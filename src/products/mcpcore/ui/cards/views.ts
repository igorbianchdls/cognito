// Escolhe o card pela tool que produziu o resultado; escritas usam revisão ou resultado.
export const viewsScript=String.raw`
const titles={listar_contratos:'Contratos',obter_contrato:'Contrato',listar_ordens_servico:'Ordens de serviço',obter_ordem_servico:'Ordem de serviço',obter_documento_comercial:'Documento comercial',buscar_cadastros:'Cadastros',obter_cadastro:'Cadastro',listar_vendas:'Vendas',obter_venda:'Venda',listar_compras:'Compras',obter_compra:'Compra',listar_notas_servico:'Notas de serviço',obter_nota_servico:'Nota de serviço',
  consultar_financeiro:'Contas',obter_titulo_financeiro:'Título financeiro',obter_parcela_financeira:'Parcela',listar_pagamentos:'Pagamentos',
  consultar_estoque:'Estoque',analisar_periodo:'Indicadores por mês',consultar_relatorio:'Relatório',resumo_erp:'Resumo da empresa',meu_acesso:'Suas empresas'};
const registrationTitles={clientes:'Clientes',fornecedores:'Fornecedores',vendedores:'Vendedores',produtos:'Produtos',servicos:'Serviços',categorias:'Categorias','contas-financeiras':'Contas financeiras',pagar:'Contas a pagar',receber:'Contas a receber'};
// Gravado sem prévia porque a pessoa escolheu assim (Configurações › IA e chat): o card diz isso no fim.
function directNote(render,data){if(!data||!data.sem_previa)return render;return (target,value)=>{render(target,value);
  const note=element('p',undefined,'direct-note'),icon=creationIcon('bolt');note.append(icon,document.createTextNode('Feito direto, sem prévia · Configurações › IA e chat'));
  const head=target.querySelector('.done-head,.creation-success,.edit-card header,.deletion-card header,.hero');if(head)head.after(note);else target.append(note)}}
function heading(target,title,subtitle){const header=element('header',undefined,'commercial-header'),intro=element('div');intro.append(element('h1',title));if(subtitle)intro.append(element('p',subtitle,'sub'));header.append(intro);target.append(header)}
function viewFor(tool,data){if(data?.workflow&&data.tela)return renderWorkflows;
  // Ferramentas que nascem da API v1: prévia (status preview) e resultado trazem operacao, sem proposta.
  if(data&&data.operacao&&!data.proposta&&(data.status==='preview'||data.status==='saved'))return directNote(renderApiOperation,data);
  if(data&&typeof data.etapa==='string')return data.etapa==='executado'?directNote(renderResult,data):renderReview;
  if(tool==='consultar_dashboard')return renderDashboard;
  if(tool==='meu_acesso'||Array.isArray(data.empresas))return renderAccess;if(tool==='resumo_erp')return renderOverview;
  if(tool==='analisar_periodo'||tool==='consultar_relatorio')return renderAnalysis;if(Array.isArray(data.records))return renderList;return renderDetails}
`
