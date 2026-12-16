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
  if(tipo==='confirmar_venda')return [{label:'Atender venda',primary:true,run:()=>preview('atender_venda',{dados:{registro_id:id}})},view('obter_venda',{venda_id:id})];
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
function renderResult(target,data){if(editSpec(data))return renderEditResult(target,data);if(deletionSpec(data))return renderDeletionResult(target,data);if(creationSpec(data))return renderCreationResult(target,data);if(/nota_servico$/.test((data.proposta||{}).tipo||''))return renderNoteResult(target,data);const proposal=data.proposta||{},dados=proposal.dados||{},saved=data.status==='saved',alvo=data.alvo;
  const subject=alvo&&alvo.nome||((data.referencias||{}).cliente||(data.referencias||{}).fornecedor||{}).nome||dados.nome||dados.descricao||'';
  hero(target,{eyebrow:saved?'Concluído':'Situação',title:(operationLabels[proposal.tipo]||'Operação')+(subject?' · '+subject:''),amount:proposal.total});
  target.append(notice(saved?(/^excluir_/.test(proposal.tipo||'')?'Excluído no ERP.':'Salvo no ERP.'):'Situação: '+(states[data.status]||data.status),saved?'success':'info'));contextNotice(target);
  const fields=section(null,kv(['valor','data_pagamento','data_venda','data_compra','data_vencimento'].filter(key=>dados[key]!==undefined).map(key=>[key,dados[key]])));if(fields)target.append(fields);
  const id=Number(data.registro_id);if(saved&&id)target.append(actionsBar(nextSteps(proposal.tipo||'',id,dados)))}
// Operações da API v1 (tabela de preço, comissões, inventário, fechamento…): prévia com os dados enviados e resultado.
function apiValue(value){if(Array.isArray(value))return value.length===1?'1 item':value.length+' itens';if(value&&typeof value==='object')return Object.keys(value).length+' campos';return value}
function apiFields(dados){return section(null,kv(Object.entries(dados||{}).slice(0,8).map(([key,value])=>{const name=label(key);return [key,apiValue(value),{label:name.charAt(0).toUpperCase()+name.slice(1)}]})))}
async function confirmApiOperation(data){const result=await callTool(data.confirmar.tool,data.confirmar.argumentos);if(!result.data||typeof result.data!=='object')throw new Error('O ERP não retornou a confirmação.');
  state.error=null;state.stack=[];state.tool=data.confirmar.tool;state.data={operacao:data.operacao,dados:data.dados,...result.data};state.contextWarning=false;absorb(result);render();
  const saved=result.data.status==='saved';
  tellModel('O usuário confirmou no card: '+data.operacao+'.'+(saved?' Já foi salvo no ERP'+(result.data.registro_id?' (registro_id '+result.data.registro_id+')':'')+'; não repita a operação.':' A execução ainda não tem confirmação válida; verifique antes de repetir.'),
    {confirmado_no_card:true,execucao_confirmada:saved,operacao:data.operacao,status:result.data.status,registro_id:result.data.registro_id||null})
    .then(ok=>{if(!ok&&state.data&&state.data.status===result.data.status){state.contextWarning=true;render()}})}
function renderApiOperation(target,data){const pending=data.status==='preview',saved=data.status==='saved';
  hero(target,{eyebrow:pending?'Prévia':'Concluído',title:data.operacao,meta:saved&&data.registro_id?'Registro #'+data.registro_id:''});
  const banner=notice(pending?'Prévia — nada foi salvo ainda.':data.repetido?'Já estava salvo no ERP; nada foi gravado de novo.':'Salvo no ERP.',pending?'info':'success');banner.classList.add('slim');target.append(banner);contextNotice(target);
  const fields=apiFields(data.dados);if(fields)target.append(fields);
  if(pending&&data.confirmar)target.append(actionsBar([{label:'Confirmar',primary:true,run:()=>confirmApiOperation(data)},{label:'Ajustar',run:()=>say('Quero ajustar esta operação antes de confirmar: '+data.operacao+'.')}]))}
`
