'use client'
// Formulário do bloco selecionado no editor de jornadas, com as regras de condição.
import Link from 'next/link'
import { NODE_LABEL, PRIORIDADE_LABEL, type FlowNode, type Rule } from '../../shared/fluxos'
import { CHANNEL_LABEL } from '@/products/crm/shared/rules'
import { type Tag } from '@/products/crm/frontend/data'
import { type Ctx, COLOR, newId, input } from './editorComum'

export function NodeForm({ node, ctx, isStart, onChange, onStart, onRemove }: { node: FlowNode; ctx: Ctx; isStart: boolean; onChange: (n: FlowNode) => void; onStart: () => void; onRemove: () => void }) {
  const set = (patch: Record<string, unknown>) => onChange({ ...node, ...patch } as FlowNode)
  return (
    <div className="grid gap-3 text-[13px]">
      <p className="flex items-center gap-2 font-semibold"><span className="size-2.5 rounded-full" style={{ background: COLOR[node.type] }} />{NODE_LABEL[node.type]}</p>
      {node.type === 'mensagem' || node.type === 'pergunta' || node.type === 'humano' ? (
        <label className="text-[#555]">Texto<textarea value={node.texto ?? ''} onChange={e => set({ texto: e.target.value })} rows={5} className={input} /></label>
      ) : null}
      {node.type === 'mensagem' ? (
        <div>
          <p className="text-[#555]">Botões ({node.botoes?.length ?? 0}/10)</p>
          {(node.botoes ?? []).map((b, i) => (
            <div key={b.id} className="mt-1 flex gap-1">
              <input value={b.label} maxLength={20} onChange={e => set({ botoes: node.botoes!.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })} className={input + ' mt-0'} aria-label={`Botão ${i + 1}`} />
              <button type="button" onClick={() => set({ botoes: node.botoes!.filter((_, j) => j !== i) })} className="px-2 text-[#a33]" aria-label="Remover botão">✕</button>
            </div>
          ))}
          {(node.botoes?.length ?? 0) < 10 ? <button type="button" onClick={() => set({ botoes: [...(node.botoes ?? []), { id: newId(), label: 'Opção', next: null }], next: undefined })} className="mt-1.5 text-[#2563eb] underline">+ botão</button> : null}
        </div>
      ) : null}
      {node.type === 'pergunta' ? (<>
        <label className="text-[#555]">Guardar a resposta no campo<input value={node.campo} onChange={e => set({ campo: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_') })} className={input} /></label>
        <label className="text-[#555]">Conferir resposta<select value={node.validar ?? 'texto'} onChange={e => set({ validar: e.target.value })} className={input}>
          <option value="texto">Qualquer texto</option><option value="email">E-mail</option><option value="telefone">Telefone</option><option value="numero">Número</option></select></label>
      </>) : null}
      {node.type === 'condicao' ? <RuleForm rule={node.regra} tags={ctx.tags} onChange={regra => set({ regra })} /> : null}
      {node.type === 'etiqueta' ? (<>
        <label className="text-[#555]">Ação<select value={node.acao} onChange={e => set({ acao: e.target.value })} className={input}><option value="colocar">Colocar etiqueta</option><option value="tirar">Tirar etiqueta</option></select></label>
        <label className="text-[#555]">Etiqueta<select value={node.etiqueta} onChange={e => set({ etiqueta: e.target.value })} className={input}><option value="">Escolha…</option>{ctx.tags.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
        {!ctx.tags.length ? <p className="text-[12px] text-[#8e8e93]">Crie etiquetas em <Link href="/crm/configuracoes" className="underline">Configurações</Link>.</p> : null}
      </>) : null}
      {node.type === 'prioridade' ? (<>
        <label className="text-[#555]">Prioridade da conversa<select value={node.prioridade} onChange={e => set({ prioridade: e.target.value })} className={input}>
          {Object.entries(PRIORIDADE_LABEL).map(([id, nome]) => <option key={id} value={id}>{nome}</option>)}</select></label>
        <p className="text-[12px] text-[#8e8e93]">Muda a prioridade da conversa em que a jornada está. Sem conversa (jornada de e-mail ou SMS), o bloco só passa adiante.</p>
      </>) : null}
      {node.type === 'campo' ? (<>
        <label className="text-[#555]">Campo<input value={node.campo} onChange={e => set({ campo: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_') })} className={input} /></label>
        <label className="text-[#555]">Valor<input value={node.valor} onChange={e => set({ valor: e.target.value })} className={input} placeholder="ex.: anúncio verão" /></label>
      </>) : null}
      {node.type === 'esperar' ? (
        <div className="flex gap-2">
          <label className="flex-1 text-[#555]">Quanto<input type="number" min={1} value={node.minutos >= 1440 && node.minutos % 1440 === 0 ? node.minutos / 1440 : node.minutos >= 60 && node.minutos % 60 === 0 ? node.minutos / 60 : node.minutos}
            onChange={e => { const unit = node.minutos >= 1440 && node.minutos % 1440 === 0 ? 1440 : node.minutos >= 60 && node.minutos % 60 === 0 ? 60 : 1; set({ minutos: Math.max(1, Number(e.target.value) || 1) * unit }) }} className={input} /></label>
          <label className="flex-1 text-[#555]">Unidade<select value={node.minutos >= 1440 && node.minutos % 1440 === 0 ? 1440 : node.minutos >= 60 && node.minutos % 60 === 0 ? 60 : 1}
            onChange={e => { const cur = node.minutos >= 1440 && node.minutos % 1440 === 0 ? node.minutos / 1440 : node.minutos >= 60 && node.minutos % 60 === 0 ? node.minutos / 60 : node.minutos; set({ minutos: cur * Number(e.target.value) }) }} className={input}>
            <option value={1}>minutos</option><option value={60}>horas</option><option value={1440}>dias</option></select></label>
        </div>
      ) : null}
      {node.type === 'email' ? (<>
        <label className="text-[#555]">Modelo de e-mail<select value={node.modelo} onChange={e => set({ modelo: e.target.value })} className={input}><option value="">Escolha…</option>{ctx.emails.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
        <label className="text-[#555]">Assunto (opcional, troca o do modelo)<input value={node.assunto ?? ''} onChange={e => set({ assunto: e.target.value || undefined })} className={input} placeholder={ctx.emails.find(t => t.id === node.modelo)?.subject ?? ''} /></label>
        <Link href="/automacoes/email?aba=modelos" className="text-[12px] text-[#2563eb] underline">Criar ou editar modelos de e-mail</Link>
      </>) : null}
      {node.type === 'sms' ? (<>
        <label className="text-[#555]">Texto do SMS<textarea value={node.texto} maxLength={280} onChange={e => set({ texto: e.target.value })} rows={4} className={input} /></label>
        <p className="text-[12px] text-[#8e8e93]">{node.texto.length}/280. O fim “Resp. SAIR p/ nao receber.” é colocado sozinho.</p>
      </>) : null}
      {node.type === 'whatsapp' ? (<>
        <label className="text-[#555]">Número<select value={node.canal} onChange={e => set({ canal: e.target.value, modelo: '' })} className={input}><option value="">Escolha…</option>{ctx.channels.filter(c => c.kind === 'whatsapp' || c.kind === 'teste').map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <label className="text-[#555]">Modelo aprovado<select value={node.modelo} onChange={e => set({ modelo: e.target.value })} className={input}><option value="">Escolha…</option>{ctx.waTemplates.filter(t => t.channel_id === node.canal && t.status === 'aprovado').map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
        <p className="text-[12px] text-[#8e8e93]">Fora da janela de 24 h, o WhatsApp só aceita modelos aprovados pela Meta.</p>
      </>) : null}
      {node.type === 'ab' ? (<>
        <label className="text-[#555]">Caminho A recebe (%)<input type="number" min={1} max={99} value={node.percentual} onChange={e => set({ percentual: Math.max(1, Math.min(99, Number(e.target.value) || 50)) })} className={input} /></label>
        <p className="text-[12px] text-[#8e8e93]">O caminho B recebe {100 - node.percentual}%. Ligue as saídas A e B a blocos diferentes.</p>
      </>) : null}
      {node.type === 'esperar_ate' ? (<>
        <label className="text-[#555]">Esperar até<select value={node.modo} onChange={e => set({ modo: e.target.value })} className={input}>
          <option value="hora">O próximo horário</option><option value="data">Uma data</option><option value="campo">Uma data do contato (campo)</option></select></label>
        {node.modo === 'data' ? <label className="text-[#555]">Data<input type="date" value={node.data ?? ''} onChange={e => set({ data: e.target.value })} className={input} /></label> : null}
        {node.modo === 'campo' ? (<>
          <label className="text-[#555]">Campo com a data<input value={node.campo ?? ''} onChange={e => set({ campo: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_') })} className={input} placeholder="aniversario" /></label>
          <label className="text-[#555]">Dias antes (−) ou depois (+)<input type="number" min={-60} max={60} value={node.dias ?? 0} onChange={e => set({ dias: Number(e.target.value) || 0 })} className={input} /></label>
        </>) : null}
        <label className="text-[#555]">Hora<input type="time" value={node.hora} onChange={e => set({ hora: e.target.value })} className={input} /></label>
        <p className="text-[12px] text-[#8e8e93]">No fuso da empresa (Brasília, por padrão). Se a data já passou, segue na hora.</p>
      </>) : null}
      {node.type === 'webhook' ? <label className="text-[#555]">Link (recebe os dados do contato em JSON)<input value={node.url} onChange={e => set({ url: e.target.value })} className={input} /></label> : null}
      {node.type === 'ir_para' ? <label className="text-[#555]">Automação<select value={node.fluxo} onChange={e => set({ fluxo: e.target.value })} className={input}><option value="">Escolha…</option>{ctx.flows.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}</select></label> : null}
      {node.type === 'ia' ? <p className="text-[#555]">A IA conversa com o cliente usando a base de conhecimento (Configurações → IA), respondendo cada nova mensagem. Quando não souber, o cliente pedir uma pessoa ou passar de 15 respostas, ela passa a conversa para a equipe e a automação segue para o próximo bloco (se houver).</p> : null}
      {node.type === 'negocio' ? (<>
        <label className="text-[#555]">Funil<select value={node.funil} onChange={e => set({ funil: e.target.value, etapa: ctx.pipelines.find(p => p.id === e.target.value)?.stages[0]?.id ?? '' })} className={input}><option value="">Escolha…</option>{ctx.pipelines.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <label className="text-[#555]">Etapa<select value={node.etapa} onChange={e => set({ etapa: e.target.value })} className={input}>{(ctx.pipelines.find(p => p.id === node.funil)?.stages ?? []).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        <label className="text-[#555]">Título<input value={node.titulo ?? ''} onChange={e => set({ titulo: e.target.value })} className={input} /></label>
        {!ctx.pipelines.length ? <p className="text-[12px] text-[#8e8e93]">Crie um funil em <Link href="/crm/negocios" className="underline">Negócios</Link>.</p> : null}
      </>) : null}
      <div className="flex flex-wrap gap-2 border-t border-[#f2f2f4] pt-3">
        {!isStart ? <button type="button" onClick={onStart} className="h-8 rounded-lg border border-[#e2e2e2] px-3">Definir como início</button> : <span className="text-[12px] text-[#16a34a]">Este é o bloco inicial</span>}
        <button type="button" onClick={onRemove} className="ml-auto text-[#a33] underline">Excluir bloco</button>
      </div>
    </div>
  )
}

function RuleForm({ rule, tags, onChange }: { rule: Rule; tags: Tag[]; onChange: (r: Rule) => void }) {
  return (
    <div className="grid gap-2">
      <label className="text-[#555]">Verificar<select value={rule.tipo} onChange={e => {
        const t = e.target.value as Rule['tipo']
        onChange(t === 'etiqueta' ? { tipo: t, etiqueta: tags[0]?.id ?? '', tem: true } : t === 'campo' ? { tipo: t, campo: 'email', operador: 'existe' } : t === 'horario' ? { tipo: t, dentro: true } : { tipo: t, canal: 'whatsapp' })
      }} className={input}><option value="etiqueta">Etiqueta</option><option value="campo">Campo do contato</option><option value="horario">Horário de atendimento</option><option value="canal">Canal</option></select></label>
      {rule.tipo === 'etiqueta' ? (<>
        <select value={String(rule.tem)} onChange={e => onChange({ ...rule, tem: e.target.value === 'true' })} className={input} aria-label="Tem ou não"><option value="true">Tem a etiqueta</option><option value="false">Não tem a etiqueta</option></select>
        <select value={rule.etiqueta} onChange={e => onChange({ ...rule, etiqueta: e.target.value })} className={input} aria-label="Etiqueta"><option value="">Escolha…</option>{tags.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
      </>) : null}
      {rule.tipo === 'campo' ? (<>
        <input value={rule.campo} onChange={e => onChange({ ...rule, campo: e.target.value })} className={input} aria-label="Campo" placeholder="campo" />
        <select value={rule.operador} onChange={e => onChange({ ...rule, operador: e.target.value as 'igual' })} className={input} aria-label="Operador"><option value="existe">está preenchido</option><option value="nao_existe">está vazio</option><option value="igual">é igual a</option><option value="contem">contém</option></select>
        {rule.operador === 'igual' || rule.operador === 'contem' ? <input value={rule.valor ?? ''} onChange={e => onChange({ ...rule, valor: e.target.value })} className={input} aria-label="Valor" /> : null}
      </>) : null}
      {rule.tipo === 'horario' ? <select value={String(rule.dentro)} onChange={e => onChange({ tipo: 'horario', dentro: e.target.value === 'true' })} className={input} aria-label="Horário"><option value="true">Dentro do horário</option><option value="false">Fora do horário</option></select> : null}
      {rule.tipo === 'canal' ? <select value={rule.canal} onChange={e => onChange({ tipo: 'canal', canal: e.target.value as 'whatsapp' })} className={input} aria-label="Canal">{Object.entries(CHANNEL_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select> : null}
      <p className="text-[12px] text-[#8e8e93]">Ligue a saída “Sim” e a “Não” a blocos diferentes.</p>
    </div>
  )
}
