import type { SQLClient } from '@/lib/postgres'
import { parseRegistrationRelations } from '@/products/erp/shared/registrationContracts'
import { ErpDomainError } from '@/products/erp/shared/erpErrors'

// Parent version and lock protect the entire registration, including its children.
export async function saveRegistrationRelations(client: SQLClient, tenantId: number, entityId: number, actorId: number, values: Record<string, unknown>) {
  const normalized = { ...values }
  await mergeMainFields(client, tenantId, entityId, values, normalized)
  const parsed = parseRegistrationRelations(normalized)
  const snapshots: Record<string, unknown> = {}
  for (const key of ['contatos','enderecos'] as const) {
    const rows = parsed[key]
    if (rows === undefined) continue // An omitted collection is preserved.
    const table = key === 'contatos' ? 'entidades_contatos' : 'entidades_enderecos'
    const before = await client.query(`SELECT * FROM erp.${table} WHERE empresa_id=$1 AND entidade_id=$2 AND ativo FOR UPDATE`, [tenantId,entityId])
    const owned = new Set(before.rows.map(r => String(r.id)))
    for (const row of rows) if (row.id && !owned.has(row.id)) throw new ErpDomainError('INVALID_REFERENCE', 'Contato ou endereço não pertence a este cadastro.', 422)
    // Release principal assignments before applying swaps; retain removed rows for history.
    await client.query(`UPDATE erp.${table} SET ativo=false, principais='{}' WHERE empresa_id=$1 AND entidade_id=$2 AND ativo`, [tenantId,entityId])
    for (const row of rows) {
      const { id, ...fields } = row
      const names = Object.keys(fields)
      const parameters: unknown[] = [tenantId,entityId,...Object.entries(fields).map(([name,value]) =>
        key === 'enderecos' && (name === 'logradouro' || name === 'cidade') && value === '' ? null : value)]
      if (id) {
        parameters.push(id)
        await client.query(`UPDATE erp.${table} SET ${names.map((name,i)=>`${name}=$${i+3}`).join(',')}, ativo=true WHERE empresa_id=$1 AND entidade_id=$2 AND id=$${parameters.length}`,parameters)
      } else {
        parameters.push(actorId)
        await client.query(`INSERT INTO erp.${table} (empresa_id,entidade_id,${names.join(',')},criado_por) VALUES (${parameters.map((_,i)=>`$${i+1}`).join(',')})`,parameters)
      }
    }
    const after = await client.query(`SELECT * FROM erp.${table} WHERE empresa_id=$1 AND entidade_id=$2 AND ativo ORDER BY id`, [tenantId,entityId])
    snapshots[key] = { antes: before.rows, depois: after.rows }
  }
  return snapshots
}

type Row = Record<string, unknown> & { finalidades: string[]; principais: string[] }
const has = (values: Record<string, unknown>, key: string) => Object.prototype.hasOwnProperty.call(values, key)
const text = (value: unknown) => String(value ?? '').trim()

// Campos principais do formulário (e da API antiga): e-mail, telefone, celular, cobrança e endereço principal.
// Viram linhas das tabelas de contatos e endereços, sem apagar os demais contatos e endereços do cadastro.
async function mergeMainFields(client: SQLClient, tenantId: number, entityId: number, values: Record<string, unknown>, normalized: Record<string, unknown>) {
  const contactKeys = ['email', 'telefone', 'celular', 'contato_cobranca_emails', 'contato_cobranca_whatsapp'].filter(key => has(values, key))
  const addressKeys = ['logradouro', 'numero', 'complemento', 'bairro', 'cidade', 'uf', 'cep', 'pais'].filter(key => has(values, key))
  const name = text(values.nome) || 'Contato principal'
  if (contactKeys.length) {
    let rows: Row[] = Array.isArray(values.contatos) ? (values.contatos as Row[]).map(row => ({ ...row })) : (await client.query(`SELECT id::text,nome,coalesce(cargo,'') cargo,coalesce(email,'') email,
      coalesce(telefone,'') telefone,whatsapp,finalidades,principais FROM erp.entidades_contatos
      WHERE empresa_id=$1 AND entidade_id=$2 AND ativo ORDER BY ('comercial'=ANY(principais)) DESC,id FOR UPDATE`, [tenantId, entityId])).rows as Row[]
    const freePrincipal = (purpose: string) => !rows.some(row => row.principais?.includes(purpose))
    const upsert = (find: (row: Row) => boolean, fields: Record<string, unknown>, purpose: string) => {
      const found = rows.find(find)
      if (found) { Object.assign(found, fields); return }
      rows.push({ nome: name, cargo: '', email: '', telefone: '', whatsapp: false, ...fields, finalidades: [purpose], principais: freePrincipal(purpose) ? [purpose] : [] })
    }
    const commercial = (row: Row) => row.finalidades?.includes('comercial') && !row.whatsapp
    if (has(values, 'email') || has(values, 'telefone')) {
      const fields = { ...(has(values, 'email') ? { email: text(values.email).toLowerCase() } : {}), ...(has(values, 'telefone') ? { telefone: text(values.telefone) } : {}) }
      const current = rows.find(row => commercial(row) && row.principais?.includes('comercial')) ?? rows.find(commercial)
      if (current) Object.assign(current, fields)
      else if (text(values.email) || text(values.telefone)) upsert(() => false, fields, 'comercial')
    }
    if (has(values, 'celular')) {
      const mobile = text(values.celular)
      const current = rows.find(row => row.whatsapp && row.finalidades?.includes('comercial'))
      if (current) { if (mobile) current.telefone = mobile; else rows = rows.filter(row => row !== current) }
      else if (mobile) upsert(() => false, { telefone: mobile, whatsapp: true }, 'comercial')
    }
    const billingOnly = (row: Row) => row.finalidades?.length === 1 && row.finalidades[0] === 'financeiro'
    if (has(values, 'contato_cobranca_emails')) {
      const raw = Array.isArray(values.contato_cobranca_emails) ? values.contato_cobranca_emails : String(values.contato_cobranca_emails ?? '').split(/[,;\s]+/)
      const emails = [...new Set(raw.map(item => text(item).toLowerCase()).filter(Boolean))]
      const kept = rows.filter(row => billingOnly(row) && !row.whatsapp && text(row.email) && emails.includes(text(row.email).toLowerCase()))
      rows = rows.filter(row => !(billingOnly(row) && !row.whatsapp && text(row.email) && !text(row.telefone)) || kept.includes(row))
      for (const email of emails) if (!rows.some(row => row.finalidades?.includes('financeiro') && text(row.email).toLowerCase() === email)) upsert(() => false, { email }, 'financeiro')
    }
    if (has(values, 'contato_cobranca_whatsapp')) {
      const phone = text(values.contato_cobranca_whatsapp)
      const current = rows.find(row => row.whatsapp && billingOnly(row))
      if (current) { if (phone) current.telefone = phone; else rows = rows.filter(row => row !== current) }
      else if (phone) upsert(() => false, { telefone: phone, whatsapp: true }, 'financeiro')
    }
    // Contato que ficou sem e-mail e sem telefone deixa de existir.
    normalized.contatos = rows.filter(row => text(row.email) || text(row.telefone))
  }
  if (addressKeys.length) {
    const rows: Row[] = Array.isArray(values.enderecos) ? (values.enderecos as Row[]).map(row => ({ ...row })) : (await client.query(`SELECT id::text,identificacao,coalesce(logradouro,'') logradouro,coalesce(numero,'') numero,
      coalesce(complemento,'') complemento,coalesce(bairro,'') bairro,coalesce(cidade,'') cidade,coalesce(uf,'') uf,coalesce(cep,'') cep,codigo_municipio,coalesce(pais,'Brasil') pais,finalidades,principais
      FROM erp.entidades_enderecos WHERE empresa_id=$1 AND entidade_id=$2 AND ativo ORDER BY id FOR UPDATE`, [tenantId, entityId])).rows as Row[]
    const fields = Object.fromEntries(addressKeys.map(key => [key, key === 'uf' ? text(values[key]).toUpperCase() : key === 'pais' ? (text(values[key]) || 'Brasil') : text(values[key])]))
    const filled = ['logradouro', 'numero', 'complemento', 'bairro', 'cidade', 'uf', 'cep'].some(key => text(fields[key]))
    const current = rows.find(row => row.principais?.includes('comercial')) ?? rows.find(row => row.finalidades?.includes('comercial'))
    if (current) {
      Object.assign(current, fields)
      if (!['logradouro', 'numero', 'complemento', 'bairro', 'cidade', 'uf', 'cep'].some(key => text(current[key]))) rows.splice(rows.indexOf(current), 1)
    } else if (filled) {
      rows.unshift({ identificacao: 'Principal', logradouro: '', numero: '', complemento: '', bairro: '', cidade: '', uf: '', cep: '', pais: 'Brasil', ...fields,
        finalidades: ['comercial', 'cobranca'], principais: ['comercial', ...(rows.some(row => row.principais?.includes('cobranca')) ? [] : ['cobranca'])] })
    }
    normalized.enderecos = rows
  }
}
