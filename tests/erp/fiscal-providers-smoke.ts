// Provedores fiscais: registro, contrato do simulador e quem emite nota de produto. Sem banco e sem rede.
import assert from 'node:assert/strict'
import {findFiscalProvider,getFiscalProvider,listFiscalProviders} from '../../src/products/erp/server/fiscal/providers/registry'
import {ErpDomainError} from '../../src/products/erp/shared/erpErrors'

const request=(payload:Record<string,unknown>={})=>({ambiente:'homologacao' as const,referencia_externa:'ref-1',payload})
const dps={infDPS:{nDPS:7,serie:'1'}}

async function main(){
 assert.deepEqual(listFiscalProviders(),[{id:'simulador_local',models:['nfse_nacional','nfse_municipal'],simulated:true},{id:'governo_nacional',models:['nfse_nacional','nfe','nfce'],simulated:false}])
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

 assert.equal(simulator.productInvoices,undefined);assert.ok(getFiscalProvider('governo_nacional').productInvoices)
 console.log('Provedores fiscais: registro e simulador ok.')
}
void main()
