// Prévia das operações sem card próprio (confirmar venda, baixa, transferência, estoque, contrato, ordem de serviço…):
// mesmo visual dos cards de criação, nomes no lugar de IDs, o documento afetado e o que acontece ao confirmar.
export const operationCardScript=String.raw`
const operationChoices={movimento:{entrada:'Entrada',saida:'Saída',ajuste_entrada:'Ajuste de entrada',ajuste_saida:'Ajuste de saída'},
  tratamento:{abater:'Abater na conta a receber',credito:'Crédito para o cliente',reembolso:'Reembolso ao cliente'},
  controla_estoque:{sim:'Sim',nao:'Não'},periodicidade:{semanal:'Semanal',quinzenal:'Quinzenal',mensal:'Mensal',bimestral:'Bimestral',trimestral:'Trimestral',semestral:'Semestral',anual:'Anual'}};
function operationValue(data,key,value){const names=(data.referencias||{}).nomes||{};
  if(names[key])return names[key];if(operationChoices[key]&&operationChoices[key][value])return operationChoices[key][value];
  if(/_id$/.test(key)){const name=referenceName(data,key,value);return name||'#'+value}
  if(/^(custo_unitario|valor_estimado)$/.test(key))return money(value);if(key==='dia_vencimento')return 'Todo dia '+value;return formatted(key,value)}
function operationLabel(key){return label(key).replace(/ \(ID\)$/,'')}
// O que muda no ERP ao confirmar, em uma frase; operações de risco aparecem em vermelho.
function operationOutcome(data){const tipo=(data.proposta||{}).tipo,dados=(data.proposta||{}).dados||{},names=(data.referencias||{}).nomes||{},doc=(data.referencias||{}).documento||{};
  const conta=names.conta_financeira_id?' '+names.conta_financeira_id:'';
  const texts={confirmar_venda:dados.entregar_depois?'A venda sai de rascunho: as parcelas viram contas a receber e os produtos ficam reservados até a entrega.':'A venda sai de rascunho: as parcelas viram contas a receber e os produtos saem do estoque.',
    atender_venda:'Os produtos da venda saem do estoque e a venda fica atendida.',
    converter_orcamento:'O orçamento vira uma venda em rascunho com os mesmos itens e condições. Depois é só confirmar a venda.',
    devolucao_venda:'Os itens devolvidos voltam ao estoque. Valor: '+((operationChoices.tratamento[dados.tratamento]||'conforme o tratamento escolhido').toLowerCase())+'.',
    confirmar_compra:'A compra sai de rascunho e fica confirmada com o fornecedor.',receber_compra:'Os itens recebidos entram no estoque.',
    pagar_parcela:'O valor sai da conta'+(conta||' escolhida')+' e a parcela fica paga (ou parcial, se o valor for menor que o saldo).',
    receber_parcela:'O valor entra na conta'+(conta||' escolhida')+' e a parcela fica recebida (ou parcial, se o valor for menor que o saldo).',
    transferencia_financeira:'O valor sai de '+(names.conta_origem_id||'uma conta')+' e entra em '+(names.conta_destino_id||'outra')+'. Nada é movimentado no banco; é só o registro no ERP.',
    movimento_estoque:/saida$/.test(dados.movimento||'')?'A quantidade sai do estoque do produto.':'A quantidade entra no estoque do produto.',
    contrato:'O contrato gera uma venda a cada período'+(dados.periodicidade?' ('+(operationChoices.periodicidade[dados.periodicidade]||dados.periodicidade).toLowerCase()+')':'')+(dados.data_inicio?', a partir de '+formatted('data',dados.data_inicio):'')+'.',
    efetivar_conta_pagar:'A despesa prevista vira uma conta a pagar efetiva.',efetivar_conta_receber:'A receita prevista vira uma conta a receber efetiva.',
    aprovar_ordem_servico:'A ordem fica aprovada e pronta para começar.',iniciar_ordem_servico:'A ordem passa para em execução.',concluir_ordem_servico:'A ordem fica concluída.',
    gerar_orcamento_os:'Cria um orçamento com os itens da ordem.',gerar_venda_os:'Cria uma venda em rascunho com os itens da ordem.',
    enviar_orcamento:'O orçamento fica marcado como enviado ao cliente.',aprovar_orcamento:'O orçamento fica aprovado e pode ser convertido em venda.',
    recusar_orcamento:'O orçamento fica recusado.',cancelar_orcamento:'O orçamento é cancelado e deixa de valer.',cancelar_ordem_servico:'A ordem de serviço é cancelada.',
    arquivar_pdf_orcamento:'Guarda uma cópia em PDF da proposta no ERP.',arquivar_pdf_ordem_servico:'Guarda uma cópia em PDF da ordem no ERP.'};
  if(risky.test(tipo||'')){const text=texts[tipo]&&!/^(excluir|cancelar|estornar|devolver|suspender|retomar|encerrar)_/.test(tipo)?texts[tipo]:consequence(tipo,dados).replace(/^Atenção: /,'');return {text:text.charAt(0).toUpperCase()+text.slice(1),risky:true}}
  return texts[tipo]?{text:texts[tipo],risky:false}:null}
function operationSubtitle(data){const doc=(data.referencias||{}).documento,alvo=data.alvo;
  if(doc)return [doc.rotulo+(doc.numero?' '+doc.numero:''),doc.participante].filter(Boolean).join(' · ');
  return alvo&&alvo.nome||'Confira antes de confirmar'}
function operationDocument(card,data,compact){const doc=(data.referencias||{}).documento;if(!doc)return;const block=element('section',undefined,'creation-block');
  if(doc.participante){const person=element('div',undefined,'creation-person'),icon=element('span',undefined,'creation-avatar'),identity=element('div');icon.append(creationIcon('person'));
    identity.append(element('strong',doc.participante),element('span',[doc.descricao,doc.status&&formatted('status',doc.status)].filter(Boolean).join(' · ')||label(doc.participante_tipo||'cliente'),'creation-label'));person.append(icon,identity);block.append(person)}
  else if(doc.descricao)block.append(element('p',doc.descricao,'creation-label'));
  const items=Array.isArray(doc.itens)?doc.itens:[];
  if(items.length){const list=element('ul',undefined,'creation-items operation-items');for(const item of items.slice(0,compact?3:5)){const row=element('li'),top=element('div',undefined,'creation-item-top');
      top.append(element('strong',item.descricao),element('strong',item.total===null?'—':money(item.total),'creation-item-total'));row.append(top,element('p',formatted('quantidade',item.quantidade)+(Number(item.quantidade)===1?' unidade':' unidades'),'creation-label'));list.append(row)}
    block.append(list);const more=Number(doc.itens_total||items.length)-Math.min(items.length,compact?3:5);if(more>0)block.append(element('p','+'+more+(more===1?' item':' itens')+' no documento','creation-label'))}
  const facts=element('dl',undefined,'creation-fields'),fact=(name,value)=>{if(value===undefined||value===null||value==='')return;const row=element('div');row.append(element('dt',name),element('dd',value));facts.append(row)};
  if(doc.data)fact('Data',formatted('data',doc.data));if(doc.vencimento)fact(doc.parcelas>1?'Primeiro vencimento':'Vencimento',formatted('data',doc.vencimento));if(doc.parcelas>1)fact('Parcelas',String(doc.parcelas));
  if(doc.saldo!==undefined&&doc.saldo!==null&&doc.total!==null&&Number(doc.saldo)!==Number(doc.total))fact('Valor da parcela',money(doc.total));
  if(Number(doc.desconto)>0){fact('Subtotal',money(doc.subtotal));fact('Desconto',money(doc.desconto))}
  if(facts.children.length)block.append(facts);card.append(block)}
function operationAmount(data){const proposal=data.proposta||{},dados=proposal.dados||{},doc=(data.referencias||{}).documento,tipo=proposal.tipo;
  if(dados.valor!==undefined)return {label:tipo==='pagar_parcela'?'Valor do pagamento':tipo==='receber_parcela'?'Valor recebido':tipo==='transferencia_financeira'?'Valor transferido':'Valor',value:dados.valor};
  if(proposal.total!==undefined)return {label:tipo==='contrato'?'Valor por período':tipo==='devolucao_venda'?'Valor estimado da devolução':'Total calculado pelo ERP',value:proposal.total};
  if(doc&&doc.saldo!==undefined&&doc.saldo!==null)return {label:'Saldo da parcela',value:doc.saldo};
  if(doc&&doc.total!==null&&doc.total!==undefined)return {label:'Total '+(doc.rotulo==='Ordem de serviço'?'da ordem':doc.rotulo==='Compra'?'da compra':doc.rotulo==='Orçamento'?'do orçamento':doc.rotulo==='Venda'?'da venda':''),value:doc.total};
  const alvo=data.alvo;if(alvo&&alvo.valor!=null&&alvo.valor!=='')return {label:'Valor',value:Number(alvo.valor)};return null}
function renderOperationReview(target,data){const proposal=data.proposta||{},dados=proposal.dados||{},alvo=data.alvo,pending=data.status==='pending',card=element('section',undefined,'creation-card operation-card');
  const compact=strict&&state.displayMode!=='fullscreen',items=Array.isArray(dados.itens)?dados.itens:[],installments=Array.isArray(dados.parcelas)?dados.parcelas:[];
  const head=element('header',undefined,'creation-header'),text=element('div');text.append(element('h1',operationLabels[proposal.tipo]||'Operação'),element('p',operationSubtitle(data)));
  const status=!(data.referencias||{}).documento&&alvo&&alvo.status;if(status)text.append(commercialBadge(status));head.append(text,creationIcon('receipt'));card.append(head);
  operationDocument(card,data,compact);
  const amountKeys=new Set(['valor']),allKeys=Object.keys(dados).filter(key=>!['itens','parcelas','registro_id'].includes(key)&&!amountKeys.has(key)&&dados[key]!==undefined&&dados[key]!==null&&dados[key]!==''&&typeof dados[key]!=='object');
  const keys=compact?allKeys.slice(0,4):allKeys,partial=compact&&(allKeys.length>4||items.length>3||installments.length>0);
  if(keys.length){const list=element('dl',undefined,'creation-fields');for(const key of keys){const row=element('div');row.append(element('dt',operationLabel(key)),element('dd',operationValue(data,key,dados[key])));list.append(row)}card.append(list)}
  if(items.length)card.append(itemsTable(data,compact?items.slice(0,3):items));
  if(installments.length&&!compact)card.append(table(installments,['data_vencimento','valor'],'Parcelas'));
  if(partial)card.append(element('p',[allKeys.length>4&&(allKeys.length-4)+' campos',items.length>3&&(items.length-3)+' itens',installments.length&&installments.length+' parcelas'].filter(Boolean).join(', ')+' na prévia completa.','creation-label'));
  const amount=operationAmount(data);if(amount){const total=element('div',undefined,'creation-total');total.append(element('strong',amount.label),element('strong',money(amount.value)));card.append(total)}
  const outcome=operationOutcome(data);if(outcome){const box=element('div',undefined,'operation-outcome'+(outcome.risky?' risky':''));box.append(element('strong','O que acontece'),element('p',outcome.text));card.append(box)}
  if(!pending)card.append(notice('Situação: '+(states[data.status]||data.status),'warning'));
  if(pending&&data.confirmar){const actions=element('div',undefined,'creation-actions');
    if(state.edit)actions.append(button('Atualizar prévia',()=>updatePreview(data),true),button('Cancelar',()=>{state.edit=false;render()}));
    else{const confirm=button(risky.test(proposal.tipo||'')?'Confirmar mesmo assim':'Confirmar',()=>{confirm.textContent='Confirmando…';return confirmDraft(data)},true);if(risky.test(proposal.tipo||''))confirm.classList.add('danger');
      actions.append(confirm,partial?button('Ver prévia completa',fullscreen):button('Ajustar',()=>items.length?(state.edit=true,compact?fullscreen():render()):say('Quero ajustar esta proposta antes de confirmar.')))}
    card.append(actions)}
  card.append(element('p',pending?'Prévia — nada foi salvo ainda.':'Nada foi alterado por esta prévia.','creation-footnote'));target.append(card)}
`
