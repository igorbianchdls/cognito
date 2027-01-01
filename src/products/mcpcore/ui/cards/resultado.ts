// Resultado depois da execução: o que foi salvo e o próximo passo. Só saved com registro confirma.
export const resultCardScript=String.raw`
const registrationModules={cliente:'clientes',fornecedor:'fornecedores',vendedor:'vendedores',produto:'produtos',servico:'servicos',categoria:'categorias',conta_financeira:'contas-financeiras'};
function nextSteps(tipo,id,dados){
  const view=(tool,args)=>({label:'Ver registro',run:()=>(open(tool,withCompany(args)))});
  if(tipo==='gerar_orcamento_os'||tipo==='gerar_venda_os')return [view('obter_venda',{venda_id:id})];
  if(tipo.includes('ordem_servico'))return [view('obter_ordem_servico',{registro_id:id})];
  if(['enviar_orcamento','aprovar_orcamento','recusar_orcamento','cancelar_orcamento','arquivar_pdf_orcamento'].includes(tipo))return [view('obter_venda',{venda_id:id})];
  if(tipo==='venda')return [{label:'Confirmar venda',primary:true,run:()=>preview('confirmar_venda',{dados:{registro_id:id}})},view('obter_venda',{venda_id:id})];
  if(tipo==='orcamento'||tipo==='editar_venda'||tipo==='editar_orcamento')return [view('obter_venda',{venda_id:id})];
  if(tipo==='converter_orcamento')return [{label:'Confirmar venda',primary:true,run:()=>preview('confirmar_venda',{dados:{registro_id:id}})},{label:'Ver venda',run:()=>(open('obter_venda',withCompany({venda_id:id})))}];
  if(tipo==='confirmar_venda')return [dados.entregar_depois?{label:'Registrar entrega',primary:true,run:()=>preview('atender_venda',{dados:{registro_id:id}})}:null,view('obter_venda',{venda_id:id})].filter(Boolean);
  if(tipo==='atender_venda'||tipo==='cancelar_venda')return [view('obter_venda',{venda_id:id})];
  if(/nota_servico$/.test(tipo)&&tipo!=='excluir_nota_servico'){const note=tipo==='nota_servico'?id:Number(dados.registro_id)||id;
    return [tipo==='nota_servico'||tipo==='editar_nota_servico'?{label:'Emitir',primary:true,run:()=>preview('emitir_nota_servico',{dados:{registro_id:note}})}:null,view('obter_nota_servico',{nota_id:note})].filter(Boolean)}
  if(tipo==='compra')return [{label:'Confirmar compra',primary:true,run:()=>preview('confirmar_compra',{dados:{registro_id:id}})},view('obter_compra',{compra_id:id})];
  if(/_compra$/.test(tipo))return [view('obter_compra',{compra_id:id})];
  if(/_contrato$/.test(tipo))return [view('obter_contrato',{registro_id:id})];
  if(/conta_(pagar|receber)$/.test(tipo)&&!/^excluir_/.test(tipo))return [view('obter_titulo_financeiro',{tipo:tipo.endsWith('pagar')?'pagar':'receber',conta_id:id})];
  if(tipo==='pagar_parcela'||tipo==='receber_parcela')return [view('obter_parcela_financeira',{tipo:tipo==='pagar_parcela'?'pagar':'receber',parcela_id:Number(dados.registro_id)})];
  const kind=tipo.replace(/^(editar)_/,'');if(registrationModules[kind]&&!/^excluir_/.test(tipo))return [view('obter_cadastro',{tipo:registrationModules[kind],registro_id:id})];
  return []}
const noteDone={nota_servico:'Rascunho de NFS-e criado.',editar_nota_servico:'Rascunho de NFS-e atualizado.',simular_nota_servico:'Emissão enviada.',
  consultar_resultado_nota_servico:'Retorno da emissão consultado.',cancelar_nota_servico:'NFS-e cancelada.',excluir_nota_servico:'Rascunho de NFS-e excluído.'};
// Resultado de NFS-e: confirma o que aconteceu e busca a nota atualizada (número, situação e PDF).
function contextNotice(target){if(state.contextWarning)target.append(element('p','O '+(HOST==='claude'?'Claude':'ChatGPT')+' pode não ter sido avisado desta confirmação; mencione-a na conversa se for continuar.','notice slim'))}
function renderNoteResult(target,data){const proposal=data.proposta||{},tipo=proposal.tipo,saved=data.status==='saved',id=tipo==='nota_servico'?Number(data.registro_id):Number((proposal.dados||{}).registro_id||data.registro_id);
  hero(target,{eyebrow:operationLabels[tipo]||'Nota de serviço',title:saved?noteDone[tipo]:'Situação: '+(states[data.status]||data.status)});contextNotice(target);
  if(!saved||!id||tipo==='excluir_nota_servico')return;
  const slot=element('div');slot.append(skeleton());target.append(slot);
  callTool('obter_nota_servico',withCompany({nota_id:id})).then(content=>{const r=(content.data||{}).record||{};if(!slot.isConnected)return;slot.replaceChildren();
    const box=element('div',undefined,'section');box.append(kv([['nota',noteTitle(r),{label:'Nota',raw:true}],['cliente',r.cliente,{raw:true}],['valor_total',r.valor_total],['status',chip(r.status),{label:'Situação'}]]));slot.append(box);
    const view={label:'Ver nota',run:()=>open('obter_nota_servico',withCompany({nota_id:id}))};
    const pdf=r.pdf_url&&{label:'Abrir PDF',run:()=>openNoteFile(id,'pdf',r.pdf_url,'DANFSe da '+noteTitle(r))};
    const next=r.status==='rascunho'?[{label:'Emitir',primary:true,run:()=>preview('emitir_nota_servico',{dados:{registro_id:id}})},view]
      :r.status==='aguardando_retorno'?[{label:'Consultar retorno',primary:true,run:()=>preview('consultar_nota_servico',{dados:{registro_id:id}})},view]
      :r.status==='emitida'?[pdf&&{...pdf,primary:true},view]:[view];
    slot.append(actionsBar(next));notify('ui/notifications/size-changed',{height:contentHeight()})})
  .catch(()=>{if(slot.isConnected)slot.replaceChildren(actionsBar(nextSteps(tipo,id,proposal.dados||{})))})}
// Resultado concluído: mesmo topo do card de criação (ícone, título no passado, registro) e resumo em bloco.
const doneTitles={confirmar_venda:'Venda confirmada',atender_venda:'Venda atendida',cancelar_venda:'Venda cancelada',converter_orcamento:'Orçamento convertido em venda',devolucao_venda:'Devolução registrada',
  confirmar_compra:'Compra confirmada',cancelar_compra:'Compra cancelada',receber_compra:'Compra recebida',devolver_compra:'Compra devolvida',
  pagar_parcela:'Pagamento registrado',receber_parcela:'Recebimento registrado',estornar_pagamento:'Pagamento estornado',transferencia_financeira:'Transferência registrada',
  efetivar_conta_pagar:'Previsão efetivada',efetivar_conta_receber:'Previsão efetivada',movimento_estoque:'Estoque atualizado',
  contrato:'Contrato criado',suspender_contrato:'Contrato suspenso',retomar_contrato:'Contrato retomado',encerrar_contrato:'Contrato encerrado',
  enviar_orcamento:'Orçamento enviado',aprovar_orcamento:'Orçamento aprovado',recusar_orcamento:'Orçamento recusado',cancelar_orcamento:'Orçamento cancelado',
  aprovar_ordem_servico:'Ordem de serviço aprovada',iniciar_ordem_servico:'Ordem de serviço iniciada',concluir_ordem_servico:'Ordem de serviço concluída',cancelar_ordem_servico:'Ordem de serviço cancelada',
  gerar_orcamento_os:'Orçamento gerado',gerar_venda_os:'Venda gerada',arquivar_pdf_orcamento:'PDF arquivado',arquivar_pdf_ordem_servico:'PDF arquivado'};
function doneHead(target,{title,sub,warn}){const head=element('header',undefined,'done-head'+(warn?' warn':'')),icon=element('span',undefined,'done-icon');
  icon.append(creationIcon(warn?'warning':'success'));head.append(icon,element('h1',title));if(sub)head.append(element('p',sub));target.append(head);return head}
function doneSummary(entries){const list=element('dl',undefined,'creation-summary');for(const [name,value] of entries){if(value===undefined||value===null||value==='')continue;const row=element('div');row.append(element('dt',name),element('dd',String(value)));list.append(row)}return list.children.length?list:null}
function renderResult(target,data){if(editSpec(data))return renderEditResult(target,data);if(deletionSpec(data))return renderDeletionResult(target,data);if(creationSpec(data))return renderCreationResult(target,data);if(/nota_servico$/.test((data.proposta||{}).tipo||''))return renderNoteResult(target,data);const proposal=data.proposta||{},dados=proposal.dados||{},saved=data.status==='saved',alvo=data.alvo;
  const doc=(data.referencias||{}).documento,subject=doc?[doc.rotulo+(doc.numero?' '+doc.numero:''),doc.participante].filter(Boolean).join(' · '):alvo&&alvo.nome||((data.referencias||{}).cliente||(data.referencias||{}).fornecedor||{}).nome||dados.nome||dados.descricao||'';
  const op=operationLabels[proposal.tipo]||'Operação',id=Number(data.registro_id);
  if(!saved){doneHead(target,{title:op+(subject?' · '+subject:''),sub:'Situação: '+(states[data.status]||data.status),warn:true});contextNotice(target);return}
  doneHead(target,{title:(proposal.dados||{}).somente_restante?'Restante cancelado':doneTitles[proposal.tipo]||(/^excluir_/.test(proposal.tipo||'')?'Excluído no ERP':'Concluído: '+op),sub:[subject,id?'Registro #'+id:'',/^excluir_/.test(proposal.tipo||'')?'':'Salvo no ERP'].filter(Boolean).join(' · ')});
  const amount=proposal.total!==undefined?proposal.total:alvo&&alvo.valor!=null&&alvo.valor!==''?Number(alvo.valor):undefined;
  const summary=doneSummary([['Valor',dados.valor!==undefined?money(dados.valor):amount!==undefined?money(amount):undefined],
    ...['data_pagamento','data_venda','data_compra','data_vencimento','data'].filter(key=>dados[key]!==undefined).map(key=>[label(key),formatted('data',dados[key])]),
    // Contas, produtos e locais com o nome; situação atual do documento depois da operação.
    ...Object.keys(dados).filter(key=>/_id$/.test(key)&&key!=='registro_id'&&((data.referencias||{}).nomes||{})[key]).slice(0,3).map(key=>[operationLabel(key),operationValue(data,key,dados[key])]),
    ...(dados.movimento?[[operationLabel('movimento'),operationValue(data,'movimento',dados.movimento)],['Quantidade',formatted('quantidade',dados.quantidade)]]:[]),
    ...(doc&&doc.status?[['Situação do documento',formatted('status',doc.status)]]:[])]);
  if(summary)target.append(summary);contextNotice(target);
  if(id){const bar=actionsBar(nextSteps(proposal.tipo||'',id,dados));bar.classList.add('done-actions');if(bar.children.length)target.append(bar)}}
// Operações da API v1 (tabela de preço, comissões, inventário, fechamento…): prévia com os dados enviados e resultado.
function apiValue(value){if(Array.isArray(value))return value.length===1?'1 item':value.length+' itens';if(value&&typeof value==='object')return Object.keys(value).length+' campos';return value}
function apiFields(dados){return section(null,kv(Object.entries(dados||{}).slice(0,8).map(([key,value])=>{const name=label(key);return [key,apiValue(value),{label:name.charAt(0).toUpperCase()+name.slice(1)}]})))}
async function confirmApiOperation(data){const result=await callTool(data.confirmar.tool,data.confirmar.argumentos);if(!result.data||typeof result.data!=='object')throw new Error('O ERP não retornou a confirmação.');
  state.error=null;state.stack=[];state.tool=data.confirmar.tool;state.data={operacao:data.operacao,dados:data.dados,...result.data};state.contextWarning=false;absorb(result);render();
  const saved=result.data.status==='saved';
  tellModel('O usuário confirmou no card: '+data.operacao+'.'+(saved?' Já foi salvo no ERP'+(result.data.registro_id?' (registro_id '+result.data.registro_id+')':'')+'; não repita a operação.':' A execução ainda não tem confirmação válida; verifique antes de repetir.'),
    {confirmado_no_card:true,execucao_confirmada:saved,operacao:data.operacao,status:result.data.status,registro_id:result.data.registro_id||null})
    .then(ok=>{if(!ok&&state.data&&state.data.status===result.data.status){state.contextWarning=true;render()}})}
function renderApiOperation(target,data){const pending=data.status==='preview';
  if(!pending){doneHead(target,{title:data.operacao,sub:[data.registro_id?'Registro #'+data.registro_id:'',data.repetido?'Já estava salvo; nada foi gravado de novo':'Salvo no ERP'].filter(Boolean).join(' · ')});
    const fields=doneSummary(Object.entries(data.dados||{}).slice(0,8).map(([key,value])=>{const name=label(key);return [name.charAt(0).toUpperCase()+name.slice(1),typeof value==='object'&&value!==null?apiValue(value):formatted(key,value)]}));
    if(fields)target.append(fields);contextNotice(target);return}
  hero(target,{eyebrow:'Prévia',title:data.operacao});
  const banner=notice('Prévia — nada foi salvo ainda.','info');banner.classList.add('slim');target.append(banner);contextNotice(target);
  const fields=apiFields(data.dados);if(fields)target.append(fields);
  if(data.confirmar)target.append(actionsBar([{label:'Confirmar',primary:true,run:()=>confirmApiOperation(data)},{label:'Ajustar',run:()=>say('Quero ajustar esta operação antes de confirmar: '+data.operacao+'.')}]))}
`
