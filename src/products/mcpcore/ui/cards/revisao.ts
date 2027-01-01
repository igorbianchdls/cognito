// Prévia de uma escrita: antes/depois, itens com nomes, total do ERP e no máximo duas ações
// (Confirmar e Ajustar). Ajustar edita quantidade, preço e desconto e gera uma nova prévia.
export const reviewCardScript=String.raw`
const risky=/^(excluir|cancelar|estornar|devolver|suspender|retomar|encerrar)_/;
// Consequência em linguagem simples para operações que removem ou desfazem dados.
function consequence(tipo,dados){dados=dados||{};if(/^excluir_/.test(tipo))return 'Atenção: o registro sai das consultas. O histórico é preservado, mas a exclusão não pode ser desfeita pelo chat.';
  if(tipo==='devolver_compra')return (dados.itens?'Devolve só as quantidades informadas: saem do estoque e o valor a pagar diminui. O que falta receber continua pendente.':'Devolve tudo o que foi recebido: sai do estoque e o valor a pagar é reduzido ou cancelado.')+' Exige reversão prévia de pagamentos e créditos. Preserva a nota de entrada; não emite nota fiscal de devolução nem transfere dinheiro.';
  if(tipo==='cancelar_venda'&&dados.somente_restante)return 'Atenção: o que falta entregar sai da venda, a reserva é liberada e o valor a receber diminui. O que já foi entregue continua.';
  if(tipo==='cancelar_compra'&&dados.somente_restante)return 'Atenção: o que falta chegar sai da compra e o valor a pagar diminui. O que já foi recebido continua.';
  if(tipo==='suspender_contrato')return 'Suspende novas gerações. Vendas, títulos e ciclos anteriores são preservados.';
  if(tipo==='retomar_contrato')return 'Retoma o calendário original a partir de hoje, ignorando ciclos vencidos durante a suspensão.';
  if(tipo==='encerrar_contrato')return 'Encerra definitivamente novas gerações. Vendas, títulos e ciclos anteriores são preservados.';
  if(tipo==='cancelar_venda')return 'Atenção: a venda é cancelada, liberando reservas de estoque e cancelando contas a receber conforme as regras do ERP.';
  if(tipo==='cancelar_compra')return 'Atenção: a compra é cancelada, revertendo estoque e contas a pagar conforme as regras do ERP.';
  if(tipo==='estornar_pagamento')return 'Atenção: o pagamento é desfeito e o saldo da parcela volta a ficar em aberto.';return 'Atenção: esta operação desfaz dados no ERP.'}
function referenceName(data,key,value){const refs=data.referencias||{};if(refs.nomes&&refs.nomes[key])return refs.nomes[key];if(key==='cliente_id'&&refs.cliente)return refs.cliente.nome;if(key==='fornecedor_id'&&refs.fornecedor)return refs.fornecedor.nome;return null}
function itemName(data,item){const refs=(data.referencias&&data.referencias.itens)||[];const found=refs.find(r=>String(r.id)===String(item.item_id)&&r.tipo===item.tipo);return found?found.nome:(item.descricao||label(item.tipo)+' #'+item.item_id)}
// Avisos da prévia (CR-03, CB-10): não impedem a confirmação; aparecem logo abaixo do título, em qualquer formato de card.
function renderReview(target,data){renderReviewBody(target,data);if(data.status!=='pending'||!Array.isArray(data.avisos))return;
  // Nos cards com cabeçalho próprio, os avisos entram logo abaixo dele, dentro do card.
  const header=target.querySelector(':scope > section > header'),parent=header?header.parentElement:target,anchor=header?header.nextSibling:target.children[1]||null;
  for(const aviso of data.avisos){const node=notice(aviso,'warning');if(anchor)parent.insertBefore(node,anchor);else parent.append(node)}}
function renderReviewBody(target,data){if(editSpec(data))return data.status==='saved'?renderEditResult(target,data):renderEditReview(target,data);if(deletionSpec(data))return data.status==='saved'?renderDeletionResult(target,data):renderDeletionReview(target,data);if(creationSpec(data))return data.status==='saved'?renderCreationResult(target,data):renderCreationReview(target,data);if(/nota_servico$/.test((data.proposta||{}).tipo||''))return renderNoteReview(target,data);return renderOperationReview(target,data)}
// Confirmar e Ajustar (ou Ver prévia completa); em edição, Atualizar prévia e Cancelar.
function reviewActions(target,data,{items,partial,compact}){const proposal=data.proposta||{};if(data.status!=='pending'||!data.confirmar)return;
  const actions=element('div',undefined,'actions');
  if(state.edit)actions.append(button('Atualizar prévia',()=>updatePreview(data),true),button('Cancelar',()=>{state.edit=false;render()}));
  else actions.append(button(risky.test(proposal.tipo||'')?'Confirmar mesmo assim':'Confirmar',()=>confirmDraft(data),true),
    partial?button('Ver prévia completa',fullscreen)
    :button('Ajustar',()=>items.length?(state.edit=true,compact?fullscreen():render()):say('Quero ajustar esta proposta antes de confirmar.')));
  target.append(actions)}
const scenarios={sucesso:'Autorização imediata',rejeicao:'Rejeição pelo provedor',demora:'Retorno demorado',timeout:'Sem resposta (timeout)'};
// Tabela dos itens da própria operação (recebimento de compra, devolução); em ajuste, as células viram campos.
function renderNoteReview(target,data){const proposal=data.proposta||{},dados=proposal.dados||{},alvo=data.alvo,tipo=proposal.tipo,pending=data.status==='pending',card=element('section',undefined,'creation-card operation-card note-card');
  const compact=strict&&state.displayMode!=='fullscreen',items=Array.isArray(dados.itens)?dados.itens:[],client=((data.referencias||{}).cliente||{}).nome,draft=tipo==='nota_servico'||tipo==='editar_nota_servico';
  const current=alvo?noteTitle({numero:alvo.nome,status:alvo.status,chave_acesso:alvo.campos&&alvo.campos.chave_acesso}):null;
  const head=element('header',undefined,'creation-header'),text=element('div');
  text.append(element('h1',operationLabels[tipo]||'Nota de serviço'),element('p',[client||current,draft&&dados.data_competencia&&'Competência '+formatted('data_competencia',dados.data_competencia),!draft&&client&&current].filter(Boolean).join(' · ')||'Confira antes de confirmar'));
  if(alvo&&alvo.status)text.append(commercialBadge(alvo.status));head.append(text,creationIcon('receipt'));card.append(head);
  const real=Array.isArray(data.avisos)&&data.avisos.some(aviso=>/^NOTA REAL/.test(String(aviso)));
  const facts=element('dl',undefined,'creation-fields'),fact=(name,value)=>{if(value===undefined||value===null||value==='')return;const row=element('div');row.append(element('dt',name),element('dd',String(value)));facts.append(row)};
  let amount=null,outcome=null,risk=false;
  if(draft){
    if(items.length){const list=element('ul',undefined,'creation-items operation-items');for(const item of items.slice(0,compact?3:5)){const row=element('li'),top=element('div',undefined,'creation-item-top'),gross=Number(item.quantidade||0)*Number(item.valor_unitario||0)-Number(item.desconto||0);
        top.append(element('strong',itemName(data,item)),element('strong',money(gross),'creation-item-total'));row.append(top,element('p',formatted('quantidade',item.quantidade)+' × '+money(item.valor_unitario)+(Number(item.desconto)>0?' · desconto '+money(item.desconto):''),'creation-label'));list.append(row)}
      card.append(list);if(items.length>(compact?3:5))card.append(element('p','+'+(items.length-(compact?3:5))+' itens na prévia completa.','creation-label'))}
    const gross=proposal.total!==undefined?proposal.total:items.reduce((sum,item)=>sum+Number(item.quantidade||0)*Number(item.valor_unitario||0)-Number(item.desconto||0),0);
    const rate=Number(dados.aliquota_iss||0).toLocaleString('pt-BR',{maximumFractionDigits:4})+'%';
    fact('Valor dos serviços',money(gross));if(proposal.valor_iss!==undefined)fact('ISS ('+rate+')',money(proposal.valor_iss));if(dados.iss_retido&&proposal.valor_iss!==undefined)fact('ISS retido pelo tomador',money(proposal.valor_iss));
    fact('Modelo',formatted('modelo_emissao',dados.modelo_emissao));if(dados.codigo_municipio_prestacao)fact('Local da prestação (IBGE)',dados.codigo_municipio_prestacao);
    if(dados.observacoes&&!compact)fact('Observações',dados.observacoes);
    amount={label:'Valor líquido a receber',value:proposal.valor_liquido!==undefined?proposal.valor_liquido:gross};
    outcome=tipo==='nota_servico'?'Cria um rascunho de NFS-e. Nada vai para a prefeitura até você emitir a nota.':'Atualiza o rascunho da NFS-e. Nada vai para a prefeitura até você emitir a nota.'}
  if(tipo==='simular_nota_servico'){outcome=real?'A nota é enviada à prefeitura pelo provedor fiscal e tem validade fiscal. A resposta pode demorar: até lá ela fica aguardando retorno. Não reenvie; consulte o retorno depois.':'O simulador valida os dados como o provedor real e, se aprovar, gera número, chave de acesso e código de verificação de homologação. Nada é enviado à prefeitura.';
    if(!real)fact('Cenário',scenarios[dados.cenario||'sucesso']||dados.cenario)}
  if(tipo==='consultar_resultado_nota_servico')outcome=real?'Consulta no provedor o retorno da prefeitura. Se ainda não houver resposta, a nota continua aguardando.':'Consulta no simulador o resultado da emissão que ficou aguardando retorno.';
  if(tipo==='cancelar_nota_servico'){risk=true;outcome=real?'O cancelamento é pedido à prefeitura pelo provedor. Pode ficar pendente até a resposta; o PDF original continua guardado.':'A nota é cancelada na simulação e deixa de produzir efeitos. O PDF original continua guardado.';
    fact('Motivo',cancelReasons[dados.codigo_motivo]||dados.codigo_motivo);fact('Justificativa',dados.motivo)}
  if(tipo==='excluir_nota_servico'){risk=true;outcome='O rascunho sai das consultas. O histórico é preservado.';fact('Justificativa',dados.motivo)}
  if(!amount&&alvo&&alvo.valor!=null&&alvo.valor!=='')amount={label:'Valor da nota',value:Number(alvo.valor)};
  if(facts.children.length)card.append(facts);
  if(amount){const total=element('div',undefined,'creation-total');total.append(element('strong',amount.label),element('strong',money(amount.value)));card.append(total)}
  if(outcome){const box=element('div',undefined,'operation-outcome'+(risk?' risky':''));box.append(element('strong','O que acontece'),element('p',outcome));card.append(box)}
  if(!pending)card.append(notice('Situação: '+(states[data.status]||data.status),'warning'));
  if(pending&&data.confirmar){const actions=element('div',undefined,'creation-actions'),partial=compact&&items.length>3;
    if(state.edit)actions.append(button('Atualizar prévia',()=>updatePreview(data),true),button('Cancelar',()=>{state.edit=false;render()}));
    else{const confirm=button(risky.test(tipo||'')?'Confirmar mesmo assim':'Confirmar',()=>{confirm.textContent='Confirmando…';return confirmDraft(data)},true);if(risky.test(tipo||''))confirm.classList.add('danger');
      actions.append(confirm,partial?button('Ver prévia completa',fullscreen):button('Ajustar',()=>say('Quero ajustar esta proposta antes de confirmar.')))}
    card.append(actions)}
  card.append(element('p',pending?'Prévia — nada foi salvo ainda.':'Nada foi alterado por esta prévia.','creation-footnote'));target.append(card)}

function itemsTable(data,items){const t=element('table');t.append(element('caption','Itens'));const head=element('tr');
  for(const [text,num] of [['Item'],['Qtd.',1],['Preço',1],['Desconto',1],['Total',1]]){const th=element('th',text);if(num)th.className='num';head.append(th)}
  const thead=element('thead');thead.append(head);const body=element('tbody');
  items.forEach((item,index)=>{const tr=element('tr');tr.append(element('td',itemName(data,item)));
    for(const key of ['quantidade','valor_unitario','desconto']){const td=element('td',undefined,'num');
      if(state.edit){const input=element('input');input.className='cell';input.type='number';input.min='0';input.step=key==='quantidade'?'0.0001':'0.01';input.value=String(item[key]??0);input.dataset.index=String(index);input.dataset.key=key;input.setAttribute('aria-label',label(key)+' de '+itemName(data,item));td.append(input)}
      else td.textContent=formatted(key,item[key]??0);tr.append(td)}
    tr.append(element('td',item.total!==undefined?money(item.total):'—','num'));body.append(tr)});
  t.append(thead,body);return t}
async function confirmDraft(data){if(editSpec(data))return confirmEdit(data);if(deletionSpec(data))return confirmDeletion(data);if(creationSpec(data)&&(creationExpired(data)||creationIssues.get(data)?.kind==='uncertain')){render();return}
  let result;try{result=await callTool(data.confirmar.tool,data.confirmar.argumentos);if(!result.data||typeof result.data!=='object')throw new Error('O ERP não retornou a confirmação do registro.')}catch(error){if(creationSpec(data)){const refresh=['DRAFT_EXPIRED','STALE_PROPOSAL','STALE_VERSION','VERSION_CONFLICT'].includes(error.code),rejected=['INVALID_INPUT','VALIDATION_ERROR','INVALID_REFERENCE','INVALID_STATE','INVALID_VALUE','ACCESS_DENIED','INSUFFICIENT_SCOPE','PERIOD_CLOSED'].includes(error.code);creationIssues.set(data,{kind:refresh?'refresh':rejected?'adjust':'uncertain'})}throw error}
  state.error=null;state.edit=false;state.stack=[];state.tool=data.confirmar.tool;state.data=result.data;state.contextWarning=false;absorb(result);render();
  const tipo=(data.proposta||{}).tipo,op=operationLabels[tipo]||tipo;
  const saved=registered(result.data);
  tellModel('O usuário confirmou no card: '+op+'. Situação: '+(states[result.data.status]||result.data.status)+(result.data.registro_id?' (registro_id '+result.data.registro_id+')':'')+(saved?'. O registro já foi salvo no ERP; não repita a operação. Consulte a situação do documento antes de afirmar que foi confirmado ou finalizado.':'. A execução ainda não tem confirmação válida. Verifique o ERP antes de repetir qualquer operação.'),
    {confirmado_no_card:true,execucao_confirmada:saved,tipo,rascunho_id:result.data.rascunho_id,status:result.data.status,registro_id:result.data.registro_id})
    // Se o host recusar o aviso, o usuário sabe que precisa mencionar a confirmação na conversa.
    .then(ok=>{if(!ok&&state.data===result.data){state.contextWarning=true;render()}})}
async function updatePreview(data){const proposal=data.proposta,dados=JSON.parse(JSON.stringify(proposal.dados));
  if(creationSpec(data)&&creationView(data).edits)dados.itens=JSON.parse(JSON.stringify(creationView(data).edits));
  for(const input of root.querySelectorAll('input.cell')){const value=Number(input.value);if(input.value===''||!Number.isFinite(value)||value<0)throw new Error('Informe números válidos nos itens.');dados.itens[Number(input.dataset.index)][input.dataset.key]=value}
  if(Array.isArray(dados.itens))for(const item of dados.itens){for(const key of ['quantidade','valor_unitario','desconto'])if(item[key]!==undefined){if(item[key]===''||!Number.isFinite(Number(item[key]))||Number(item[key])<0||key==='quantidade'&&Number(item[key])===0)throw new Error('Informe números válidos nos itens.');item[key]=Number(item[key])}delete item.total}
  const call=toolFor[proposal.tipo];if(!call)throw new Error('Esta operação não pode ser ajustada aqui.');
  const result=await callTool(call.tool,{empresa_id:data.empresa_id,...(call.tipo?{tipo:call.tipo}:{}),chave_operacao:crypto.randomUUID(),dados});
  state.edit=false;state.error=null;state.data=result.data;render();
  tellModel('O usuário ajustou os itens no card. A nova prévia '+result.data.rascunho_id+' substitui a anterior '+data.rascunho_id+'.',{rascunho_id:result.data.rascunho_id,substitui:data.rascunho_id})}
`
