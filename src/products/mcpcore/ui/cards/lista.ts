// Listas: colunas por tipo de lista, tabela quando o card é largo e duas linhas por item quando é
// estreito (troca por CSS conforme a largura). Inline: resumo, até 5 itens e no máximo 2 ações.
// Tela cheia: filtros, ordenação no servidor, paginação e clique na linha para abrir os detalhes.
export const listCardScript=String.raw`
const commercialPages=new WeakMap();
const registrationNouns={clientes:['cliente','clientes'],fornecedores:['fornecedor','fornecedores'],vendedores:['vendedor','vendedores'],produtos:['produto','produtos'],servicos:['serviço','serviços'],categorias:['categoria','categorias'],'contas-financeiras':['conta financeira','contas financeiras']};
const financialStatuses=[['aberto','Em aberto'],['vencido','Vencidas'],['parcial','Parciais'],['pago','Pagas'],['cancelado','Canceladas']];
function party(args){return args.tipo==='receber'?'cliente':'fornecedor'}
const listSpecs={
  listar_ordens_servico:{columns:()=>['numero','cliente','equipamento','previsao_entrega','total','status'],primary:'numero',secondary:()=>'cliente',amount:'total',date:'previsao_entrega',noun:['ordem de serviço','ordens de serviço'],metrics:['valor_total'],statuses:[['rascunho','Rascunho'],['orcamento_pendente','Orçamento pendente'],['aprovada','Aprovadas'],['em_execucao','Em execução'],['concluida','Concluídas'],['cancelada','Canceladas']],detail:row=>({tool:'obter_ordem_servico',args:{registro_id:Number(row.id)}})},
  consultar_financeiro:{columns:args=>['vencimento','descricao',party(args),'saldo','status'],primary:'descricao',secondary:args=>party(args),amount:'saldo',date:'vencimento',due:true,metrics:['em_aberto','vencidas','vence_em_7_dias','previsoes'],
    noun:['conta','contas'],period:['vencimento_inicio','vencimento_fim'],statuses:financialStatuses,
    sorts:[['vencimento','Vencimento mais próximo'],['-vencimento','Vencimento mais distante'],['-saldo','Maior saldo']],
    detail:(row,args)=>({tool:'obter_parcela_financeira',args:{tipo:args.tipo||'pagar',parcela_id:Number(row.id)}})},
  listar_vendas:{columns:args=>['numero','cliente','data','total',args.tipo_documento==='orcamento'?'situacao':'status'],primary:'numero',secondary:()=>'cliente',amount:'total',date:'data',metrics:['valor_total','valor_confirmado'],
    noun:args=>args.tipo_documento==='orcamento'?['orçamento','orçamentos']:['venda','vendas'],period:['inicio','fim'],
    statuses:[['rascunho','Rascunho'],['confirmada','Confirmadas'],['faturada','Faturadas'],['cancelada','Canceladas']],
    sorts:[['-data','Mais recentes'],['data','Mais antigas'],['-total','Maior valor']],
    detail:row=>({tool:'obter_venda',args:{venda_id:Number(row.id)}})},
  listar_compras:{columns:()=>['numero','fornecedor','data','total','status'],primary:'numero',secondary:()=>'fornecedor',amount:'total',date:'data',metrics:['valor_total','valor_confirmado'],
    noun:['compra','compras'],period:['inicio','fim'],
    statuses:[['rascunho','Rascunho'],['confirmada','Confirmadas'],['parcialmente_recebida','Parcialmente recebidas'],['recebida','Recebidas'],['cancelada','Canceladas']],
    sorts:[['-data','Mais recentes'],['data','Mais antigas'],['-total','Maior valor']],
    detail:row=>({tool:'obter_compra',args:{compra_id:Number(row.id)}})},
  listar_notas_servico:{columns:()=>['nota','cliente','data_competencia','valor_total','status'],primary:'nota',title:row=>noteTitle(row),secondary:()=>'cliente',amount:'valor_total',date:'data_competencia',
    noun:['nota','notas'],period:['inicio','fim'],
    statuses:[['rascunho','Rascunho'],['aguardando_retorno','Aguardando retorno'],['emitida','Emitidas'],['falha','Com falha'],['cancelada','Canceladas']],
    detail:row=>({tool:'obter_nota_servico',args:{nota_id:Number(row.id)}})},
  consultar_estoque:{columns:()=>['produto','local','quantidade_disponivel','quantidade_reservada','quantidade_fisica'],primary:'produto',secondary:()=>'local',amount:'quantidade_disponivel',noun:['item','itens']},
  listar_pagamentos:{columns:()=>['data_pagamento','contraparte','descricao_titulo','valor_liquido','estornado_em'],primary:'contraparte',secondary:()=>'descricao_titulo',amount:'valor_liquido',date:'data_pagamento',noun:['pagamento','pagamentos'],period:['inicio','fim']},
  listar_contratos:{columns:()=>['numero','cliente','periodicidade','proxima_geracao_em','status'],primary:'numero',secondary:()=>'cliente',date:'proxima_geracao_em',noun:['contrato','contratos'],
    statuses:[['ativo','Ativos'],['pausado','Pausados'],['vencido','Vencidos'],['rascunho','Rascunho'],['encerrado','Encerrados'],['cancelado','Cancelados']],
    detail:row=>({tool:'obter_contrato',args:{registro_id:Number(row.id)}})},
  buscar_cadastros:{columns:(args,rows)=>['nome','documento','sku','preco','cidade','email','telefone','status'].filter(k=>rows.some(r=>r[k]!==undefined&&r[k]!==null&&r[k]!=='')).slice(0,4),
    primary:'nome',secondary:(args,row)=>['documento','sku','cidade','email'].find(k=>row&&row[k]),amount:'preco',noun:args=>registrationNouns[args.tipo]||['cadastro','cadastros'],
    detail:(row,args)=>({tool:'obter_cadastro',args:{tipo:args.tipo||'clientes',registro_id:Number(row.id)}})},
};
function listIconKind(tool,args){if(tool==='consultar_financeiro'||tool==='listar_pagamentos')return 'money';if(tool==='consultar_estoque')return 'box';
  if(tool==='buscar_cadastros')return ['produtos','servicos'].includes(args.tipo)?'box':['categorias','contas-financeiras'].includes(args.tipo)?'money':'person';return 'receipt'}
function listHeader(target,subject,text,kind){const header=element('header',undefined,'commercial-header'),intro=element('div');intro.append(element('h1',subject));if(text)intro.append(element('p',text));header.append(intro,commercialIcon(kind));target.append(header)}
function specFor(tool){return listSpecs[tool]||{columns:(args,rows)=>columns(rows,5),primary:null,noun:['registro','registros']}}
function nounOf(spec,args,count){const noun=typeof spec.noun==='function'?spec.noun(args):spec.noun;return count===1?noun[0]:noun[1]}
function subtitle(spec,args,data,count){
  const parts=[(data.total!==undefined&&data.total!==null?Number(data.total):count).toLocaleString('pt-BR')+' '+nounOf(spec,args,Number(data.total??count))];
  const status=(spec.statuses||[]).find(([v])=>v===args.status);if(status)parts.push(status[1].toLowerCase());
  if(spec.period&&(args[spec.period[0]]||args[spec.period[1]]))parts.push((args[spec.period[0]]?'de '+formatted('data',args[spec.period[0]])+' ':'')+(args[spec.period[1]]?'até '+formatted('data',args[spec.period[1]]):''));
  const sort=(spec.sorts||[]).find(([v])=>v===args.ordenar)||(spec.sorts||[])[0];if(sort)parts.push(sort[1].toLowerCase());
  if(args.busca)parts.push('busca "'+args.busca+'"');return parts.join(' · ')}
function rowTone(spec,row){return row.status==='vencido'||(spec.due&&row.status!=='pago'&&Number(row.saldo||0)>0&&row.vencimento&&daysBetween(today(),String(row.vencimento).slice(0,10))<0)?'overdue':''}
function cell(key,row){const td=element('td');if(key==='status'||key==='situacao'){td.append(chip(row[key]))}else if(key==='nota'){td.textContent=noteTitle(row);td.className='strong-cell'}else{td.textContent=formatted(key,row[key]);if(moneyKeys.has(key)||/quantidade/.test(key))td.className='num'}
  if(key==='vencimento'){const due=dueText(row.vencimento,row.status);if(due)td.append(element('small',' · '+due,due.startsWith('venceu')?'due':'soon'))}return td}
function listView(spec,args,rows,clickable){
  // No Claude o card inline usa sempre a lista de duas linhas (nome, valor, data e situação).
  const keys=spec.columns(args,rows),wrap=element('div',undefined,'list'+(!clickable?' compact':''));
  const t=element('table',undefined,'wide'),head=element('tr');for(const key of keys){const th=element('th',label(key));if(moneyKeys.has(key)||/quantidade/.test(key))th.className='num';head.append(th)}
  const thead=element('thead');thead.append(head);const body=element('tbody');
  const stack=element('ul',undefined,'narrow');
  for(const row of rows){const tone=rowTone(spec,row),tr=element('tr',undefined,tone);for(const key of keys)tr.append(cell(key,row));
    // Mesmo desenho dos cards de vendas e compras: ícone, nome, quem/onde e data; à direita valor e situação.
    const li=element('li',undefined,'item '+tone),icon=element('span',undefined,'commercial-icon item-icon'),main=element('span',undefined,'item-main'),side=element('span',undefined,'item-side');
    const title=spec.title?spec.title(row):spec.primary?formatted(spec.primary,row[spec.primary]):formatted(keys[0],row[keys[0]]);
    icon.append(commercialIcon(listIconKind(state.tool,args)));main.append(element('strong',title,'item-title'));
    const second=spec.secondary&&spec.secondary(args,row);if(second&&row[second])main.append(element('span',formatted(second,row[second]),'item-sub'));
    const meta=[];if(spec.date&&row[spec.date])meta.push((spec.due?'vence ':'')+formatted('data',row[spec.date]));const due=spec.due?dueText(row.vencimento,row.status):'';
    const when=element('span',meta.join(' · '),'item-meta');if(due)when.append(element('span',(meta.length?' · ':'')+due,due.startsWith('venceu')?'due':'soon'));if(meta.length||due)main.append(when);
    if(spec.amount&&row[spec.amount]!==undefined)side.append(element('strong',formatted(spec.amount,row[spec.amount]),'item-amount'));
    const status=state.tool==='listar_vendas'&&args.tipo_documento==='orcamento'?(row.situacao||row.status):row.status;if(status)side.append(commercialBadge(status));
    li.append(icon,main,side);if(clickable&&spec.detail){const arrow=element('span',undefined,'commercial-chevron');arrow.append(commercialIcon('next'));li.append(arrow)}
    if(clickable&&spec.detail){const go=()=>run(()=>{const d=spec.detail(row,args);return open(d.tool,withCompany(d.args))});
      for(const node of [tr,li]){node.classList.add('clickable');node.tabIndex=0;node.setAttribute('role','button');node.setAttribute('aria-label','Abrir '+title);node.onclick=go;node.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();go()}}}}
    body.append(tr);stack.append(li)}
  t.append(thead,body);wrap.append(t,stack);return wrap}
// Escolha entre poucos cadastros parecidos: cada opção envia a escolha para a conversa.
function choiceView(args,rows){const box=element('div',undefined,'choices');for(const row of rows){const item=element('div',undefined,'choice'),text=element('div');
  text.append(element('strong',row.nome||('#'+row.id)),element('div',[row.documento,row.cidade,row.email,row.sku].filter(Boolean).join(' · ')||'—','muted'));
  item.append(text,button('Usar este',()=>say('Usar '+(registrationNouns[args.tipo]||['cadastro'])[0]+': '+(row.nome||'')+' (ID '+row.id+').')));box.append(item)}return box}
function renderList(target,data){const full=state.displayMode==='fullscreen',rows=data.records||[],args=state.args||{},spec=specFor(state.tool),selected=Boolean(data.selecao);
  const subject=(state.tool==='buscar_cadastros'||state.tool==='consultar_financeiro')&&registrationTitles[args.tipo]?registrationTitles[args.tipo]:state.tool==='listar_vendas'&&args.tipo_documento==='orcamento'?'Orçamentos':titles[state.tool]||'Resultados';
  if(data.paginacao){if(full&&!selected)target.append(filtersBar(spec,args));return renderCommercialPage(target,data,spec,args,subject)}
  listHeader(target,subject,subtitle(spec,args,data,rows.length),listIconKind(state.tool,args));
  if(data.summary){const keys=(spec.metrics||Object.keys(data.summary)).filter(k=>!['referencia','quantidade'].includes(k)&&data.summary[k]!==undefined&&data.summary[k]!==null&&typeof data.summary[k]!=='object');
    const items=keys.slice(0,full?8:strict?2:3).map(k=>({label:label(k),value:formatted(k,data.summary[k])}));if(items.length)target.append(metrics(items))}
  if(full&&!selected)target.append(filtersBar(spec,args));
  if(!rows.length){target.append(notice(args.status||args.situacao?'Nada encontrado com esse filtro.':'Nenhum registro encontrado.'));
    if(args.status||args.situacao||args.busca)target.append(actionsBar([{label:'Limpar filtros',run:()=>load({...args,status:undefined,situacao:undefined,busca:undefined,pagina:1})}]));return}
  if(!full&&state.tool==='buscar_cadastros'&&args.busca&&rows.length>=2&&rows.length<=8&&!data.hasMore){target.append(choiceView(args,rows));return}
  const inlineRows=strict?3:5;
  target.append(listView(spec,args,full?rows:rows.slice(0,inlineRows),full));
  if(selected){
    const allLabel=state.tool==='listar_vendas'?(args.tipo_documento==='orcamento'?'Ver todos os orçamentos':'Ver todas as vendas'):'Ver todas as compras';
    target.append(actionsBar([!full&&rows.length>inlineRows&&{label:'Ver seleção',run:fullscreen},Number(data.selecao.total_disponivel)>rows.length&&{label:allLabel,run:async()=>{
      await load({...args,limite:undefined,pagina:1});if(state.displayMode!=='fullscreen')await fullscreen()
    }}]));return
  }
  if(!full){const more=rows.length>inlineRows||data.hasMore===true||Number(data.total||0)>rows.length;
    const overdue=state.tool==='consultar_financeiro'&&args.status!=='vencido'&&Number(data.summary&&data.summary.vencidas||0)>0;
    target.append(actionsBar([overdue&&{label:'Ver vencidas',primary:true,run:async()=>{await load({...args,status:'vencido',pagina:1});await fullscreen()}},(more||rows.length)&&{label:'Ver tudo',run:fullscreen}]));return}
  const page=Number(args.pagina||data.page||1),pager=element('div',undefined,'pager'),prev=button('Anterior',()=>load({...args,pagina:page-1})),next=button('Próxima',()=>load({...args,pagina:page+1}));
  prev.disabled=page<=1;next.disabled=!(data.hasMore===true||page*Number(data.pageSize||args.por_pagina||20)<Number(data.total||0));
  pager.append(prev,element('span','Página '+page,'muted'),next);target.append(pager)}
function commercialIcon(kind){const svg=document.createElementNS('http://www.w3.org/2000/svg','svg'),path=document.createElementNS(svg.namespaceURI,'path');
  for(const [key,value] of Object.entries({viewBox:'0 0 24 24',fill:'none',stroke:'currentColor','stroke-width':'1.7','stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true',focusable:'false'}))svg.setAttribute(key,value);
  path.setAttribute('d',kind==='previous'?'m14 6-6 6 6 6':kind==='next'?'m10 6 6 6-6 6':kind==='back'?'M19 12H5 m6-6-6 6 6 6':kind==='calendar'?'M8 2v4 M16 2v4 M3 10h18 M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2 M7 14h2 M13 14h2 M7 18h2 M13 18h2':kind==='person'?'M20 21v-2a7 7 0 0 0-14 0v2 M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0':kind==='money'?'M3 6h18v12H3z M12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5 M6.5 9v6 M17.5 9v6':kind==='box'?'m12 3 9 5v9l-9 5-9-5V8l9-5Z M3 8l9 5 9-5 M12 13v9 M7 6l9 5':'M6 3h12a2 2 0 0 1 2 2v16l-4-2-4 2-4-2-4 2V5a2 2 0 0 1 2-2Z M9 8h6 M9 12h4');svg.append(path);return svg}
function commercialBadge(status){const tone=['cancelada','cancelado','cancelled'].includes(status)?'danger':toneOf[status]||'muted';return element('span',status?formatted('status',status):'Não informada','commercial-status commercial-status-'+tone)}
function renderCommercialPage(target,data,spec,args,subject){
  const rows=data.records||[],total=Number(data.total||0),remote=data.paginacao.modo==='servidor',pages=Math.max(1,Math.ceil(total/5));
  const page=remote?Number(data.page||1):Math.max(1,Math.min(commercialPages.get(data)||1,pages));
  const visible=remote?rows.slice(0,5):rows.slice((page-1)*5,page*5),start=visible.length?(page-1)*5+1:0,end=visible.length?start+visible.length-1:0;
  const card=element('section',undefined,'commercial-card'),header=element('header',undefined,'commercial-header'),intro=element('div'),noun=nounOf(spec,args,1),title=noun[0].toUpperCase()+noun.slice(1);
  intro.append(element('h1',subject),element('p',total.toLocaleString('pt-BR')+' '+nounOf(spec,args,total)+' '+(noun==='orçamento'?(total===1?'encontrado':'encontrados'):(total===1?'encontrada':'encontradas'))));
  header.append(intro,commercialIcon());card.append(header);
  const list=element('ul',undefined,'commercial-list');
  for(const row of visible){const name=title+' #'+row.id,item=element('li'),control=button('',()=>{const detail=spec.detail(row,args);return open(detail.tool,withCompany(detail.args))}),icon=element('span',undefined,'commercial-icon'),identity=element('span',undefined,'commercial-identity'),amount=element('span',undefined,'commercial-amount');
    const status=state.tool==='listar_vendas'&&args.tipo_documento==='orcamento'?(row.situacao||row.status):row.status,person=row.cliente||row.cliente_nome||row.fornecedor||row.fornecedor_nome;
    control.className='commercial-row';control.setAttribute('aria-label','Abrir '+name);control.title=[row.numero,person].filter(Boolean).join(' · ');
    icon.append(commercialIcon());identity.append(element('strong',name));if(person){const customer=element('span',person,'commercial-party');customer.title=String(person);identity.append(customer)}identity.append(element('span',formatted('data',row.data),'commercial-date'));
    amount.append(element('strong',formatted('total',row.total)),commercialBadge(status));
    const arrow=element('span',undefined,'commercial-chevron');arrow.append(commercialIcon('next'));control.append(icon,identity,amount,arrow);item.append(control);list.append(item)}
  card.append(visible.length?list:notice('Nenhum registro encontrado.'));
  const queryArgs={...withCompany(args),...(data.selecao?{limite:data.selecao.limite}:{})};
  const change=nextPage=>remote?load({...queryArgs,pagina:nextPage,por_pagina:5}):(commercialPages.set(data,nextPage),render());
  const footer=element('footer',undefined,'commercial-footer'),pager=element('nav',undefined,'commercial-pager'),prev=button('',()=>change(page-1)),next=button('',()=>change(page+1)),position=element('span',page+' / '+pages,'commercial-position');
  pager.setAttribute('aria-label','Paginação de '+subject.toLowerCase());position.setAttribute('aria-label','Página '+page+' de '+pages);
  prev.setAttribute('aria-label','Anterior');next.setAttribute('aria-label','Próxima');prev.append(commercialIcon('previous'));next.append(commercialIcon('next'));
  prev.disabled=page<=1;next.disabled=page>=pages;pager.append(prev,position,next);
  footer.append(element('span',start+'–'+end+' de '+total.toLocaleString('pt-BR')+' '+nounOf(spec,args,total),'commercial-range'),pager);card.append(footer);target.append(card)}
function activeFilters(spec,args){const quote=state.tool==='listar_vendas'&&args.tipo_documento==='orcamento',statusKey=quote?'situacao':'status',out=[];
  const status=(spec.statuses||[]).find(([v])=>v===args[statusKey]);if(status||args[statusKey])out.push([[statusKey],status?status[1]:formatted('status',args[statusKey])]);
  if(spec.period&&(args[spec.period[0]]||args[spec.period[1]]))out.push([spec.period,(args[spec.period[0]]?formatted('data',args[spec.period[0]]):'…')+' – '+(args[spec.period[1]]?formatted('data',args[spec.period[1]]):'…')]);
  if(args.busca)out.push([['busca'],'“'+args.busca+'”']);const sort=(spec.sorts||[]).find(([v])=>v===args.ordenar);if(sort&&args.ordenar!==(spec.sorts||[])[0]?.[0])out.push([['ordenar'],sort[1]]);return out}
// Tela cheia: os filtros ficam atrás de "Filtrar"; os ativos aparecem como etiquetas que se removem com um clique.
function filtersBar(spec,args){const box=element('div',undefined,'filters'),row=element('div',undefined,'filters-row'),active=activeFilters(spec,args);
  const toggle=button(state.filtersOpen?'Fechar filtros':'Filtrar'+(active.length?' ('+active.length+')':''),()=>{state.filtersOpen=!state.filtersOpen;render()});toggle.classList.add('filters-toggle');toggle.setAttribute('aria-expanded',String(Boolean(state.filtersOpen)));row.append(toggle);
  for(const [keys,text] of active){const tag=element('button',undefined,'filter-tag');tag.type='button';tag.setAttribute('aria-label','Remover filtro '+text);tag.append(element('span',text),element('span','×','filter-x'));
    tag.onclick=()=>run(()=>load({...args,...Object.fromEntries(keys.map(k=>[k,undefined])),pagina:1}));row.append(tag)}
  box.append(row);if(state.filtersOpen)box.append(filtersView(spec,args));return box}
function filtersView(spec,args){const bar=element('div',undefined,'toolbar');const values={};let apply;
  const field=(text,node)=>{const wrap=element('label',text);wrap.append(node);bar.append(wrap);return node};
  {const search=field('Buscar',element('input'));search.type='search';search.value=args.busca||'';search.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();apply.click()}};values.busca=()=>search.value.trim()||undefined}
  // No Claude não há listas suspensas: situação e ordem viram botões de escolha.
  const quote=state.tool==='listar_vendas'&&args.tipo_documento==='orcamento',statusKey=quote?'situacao':'status';
  const statuses=quote?[['em_andamento','Em andamento'],['enviada','Enviada'],['aprovado','Aprovada'],['recusado','Recusada'],['convertido','Convertida em venda'],['cancelado','Cancelada']]:spec.statuses;
  if(statuses){if(strict)values[statusKey]=segmented(field,'Situação',[['','Todas'],...statuses],args[statusKey]||'');else{const select=field('Situação',element('select'));select.append(new Option('Todas',''));for(const [value,text] of statuses)select.append(new Option(text,value));select.value=args[statusKey]||'';values[statusKey]=()=>select.value||undefined}}
  if(spec.period){for(const [index,text] of [[0,'De'],[1,'Até']]){const input=field(text,element('input'));input.type='date';input.value=args[spec.period[index]]||'';values[spec.period[index]]=()=>input.value||undefined}}
  if(spec.sorts){if(strict)values.ordenar=segmented(field,'Ordenar por',spec.sorts,args.ordenar||spec.sorts[0][0]);else{const select=field('Ordenar por',element('select'));for(const [value,text] of spec.sorts)select.append(new Option(text,value));select.value=args.ordenar||spec.sorts[0][0];values.ordenar=()=>select.value}}
  apply=button('Aplicar',()=>(state.filtersOpen=false,load({...args,...Object.fromEntries(Object.entries(values).map(([k,f])=>[k,f()])),pagina:1})),true);bar.append(apply);return bar}
// Grupo de botões com uma opção marcada (aria-pressed); devolve o leitor do valor escolhido.
function segmented(field,text,options,current){let value=current;const group=element('div',undefined,'segmented');group.setAttribute('role','group');group.setAttribute('aria-label',text);
  for(const [option,caption] of options){const b=element('button',caption);b.type='button';b.setAttribute('aria-pressed',String(option===value));
    b.onclick=()=>{value=option;for(const other of group.children)other.setAttribute('aria-pressed',String(other===b))};group.append(b)}
  field(text,group);return ()=>value||undefined}
async function load(args){const clean=Object.fromEntries(Object.entries(args).filter(([,v])=>v!==undefined&&v!==''));const content=await callTool(state.tool,clean);absorb(content);state.args=clean;state.error=null;state.data=content.data;render()}
`
