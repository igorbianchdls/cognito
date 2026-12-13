// Provedores fiscais: registro, contrato do simulador e recusa de notificações sem provedor real. Sem banco e sem rede.
import assert from 'node:assert/strict'
import {findFiscalProvider,getFiscalProvider,listFiscalProviders} from '../../src/products/erp/server/fiscal/providers/registry'
import {receiveFiscalWebhook} from '../../src/products/erp/server/fiscal/webhooks'
import {ErpDomainError} from '../../src/products/erp/shared/erpErrors'

const request=(payload:Record<string,unknown>={})=>({ambiente:'homologacao' as const,referencia_externa:'ref-1',payload,token_secret_ref:''})
const dps={infDPS:{nDPS:7,serie:'1'}}

async function main(){
 assert.deepEqual(listFiscalProviders(),[{id:'simulador_local',models:['nfse_nacional','nfse_municipal'],simulated:true},{id:'notaas',models:['nfse_nacional','nfse_municipal','nfe','nfce'],simulated:false},{id:'governo_nacional',models:['nfse_nacional'],simulated:false}])
 assert.equal(findFiscalProvider('nao_existe'),null)
 assert.throws(()=>getFiscalProvider('nao_existe'),(error:unknown)=>error instanceof ErpDomainError&&error.code==='PROVIDER_UNAVAILABLE')

 const simulator=getFiscalProvider('simulador_local')
 const ok=await simulator.emit(request({cenario:'sucesso',dps}))
 assert.equal(ok.status,'emitida');assert.equal(ok.codigo,'100');assert.equal(ok.protocolo,'SIM00001000000000000007')
 assert.equal(ok.resposta.codigo,'100')
 const rejected=await simulator.emit(request({cenario:'rejeicao',dps}))
 assert.equal(rejected.status,'falha');assert.equal(rejected.erros?.[0]?.campo,'serv.cServ.cTribNac')
 assert.equal((await simulator.emit(request({cenario:'demora',dps}))).status,'aguardando_retorno')
 assert.equal((await simulator.consult(request())).status,'emitida')
 const cancelled=await simulator.cancel(request({codigo_motivo:'2'}))
 assert.equal(cancelled.status,'cancelada');assert.match(String(cancelled.mensagem),/Motivo 2/)

 // Sem provedor real com notificações, o webhook recusa antes de tocar no banco.
 for(const provedor of ['simulador_local','nao_existe'])
  await assert.rejects(receiveFiscalWebhook({provedor,empresa:1,headers:new Headers(),body:'{}'}),(error:unknown)=>error instanceof ErpDomainError&&error.status===404)
 console.log('Provedores fiscais: registro, simulador e webhook ok.')
}
void main()
