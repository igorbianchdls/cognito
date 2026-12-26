import {ErpDomainError} from '../../../shared/erpErrors'
import type {FiscalProviderAdapter} from '../../../shared/fiscalContracts'
import {simuladorLocalProvider} from './simuladorLocal'
import {governoNacionalProvider} from './governoNacional'

// Provedores de emissão disponíveis, pelo valor da coluna `provedor` (configuração fiscal e nota).
// Para integrar um provedor real, crie o adapter nesta pasta e registre aqui; o resto do ERP não muda.
// governo_nacional é a emissão real, sem custo: NFS-e pela API do governo (../governo) e NF-e/NFC-e pela SEFAZ (../sefaz).
const providers:ReadonlyMap<string,FiscalProviderAdapter>=new Map([simuladorLocalProvider,governoNacionalProvider].map(provider=>[provider.id,provider]))

export function getFiscalProvider(id:string):FiscalProviderAdapter{
 const provider=providers.get(id)
 if(!provider)throw new ErpDomainError('PROVIDER_UNAVAILABLE',`O provedor fiscal "${id}" não está disponível.`,503)
 return provider
}
export function findFiscalProvider(id:string):FiscalProviderAdapter|null{return providers.get(id)??null}
export function listFiscalProviders(){return [...providers.values()].map(({id,models,simulated})=>({id,models,simulated}))}
