// Indicador da operação do IBS/CBS (cIndOp) aceito na NFS-e: diz onde a operação é consumida, e portanto o município
// que recebe o IBS. Fonte: Anexo VII, IndOp_IBSCBS v1.03.00 (NT 009), linhas com indNFSe = S. Ao sair versão nova em
// gov.br/nfse, confira esta lista.
export type LocalOperacao = 'prestador' | 'prestacao' | 'cliente' | 'imovel' | 'evento'
export const INDICADORES_NFSE: ReadonlyArray<{ codigo: string; nome: string; local: LocalOperacao }> = [
  { codigo: '100301', nome: 'Demais serviços, cobrados (domicílio do cliente)', local: 'cliente' },
  { codigo: '100302', nome: 'Demais serviços, cobrados de cliente no exterior (domicílio do destinatário)', local: 'cliente' },
  { codigo: '100401', nome: 'Demais serviços, sem cobrança (domicílio do destinatário)', local: 'cliente' },
  { codigo: '030101', nome: 'Serviço presencial à pessoa, no seu estabelecimento', local: 'prestador' },
  { codigo: '030102', nome: 'Serviço presencial à pessoa, fora do seu estabelecimento', local: 'prestacao' },
  { codigo: '050101', nome: 'Serviço em bem móvel (conserto, manutenção), no seu estabelecimento', local: 'prestador' },
  { codigo: '050102', nome: 'Serviço em bem móvel (conserto, manutenção), fora do seu estabelecimento', local: 'prestacao' },
  { codigo: '050201', nome: 'Serviços portuários', local: 'prestacao' },
  { codigo: '020201', nome: 'Serviço feito em imóvel', local: 'imovel' },
  { codigo: '020202', nome: 'Serviço feito em imóvel de características especiais (BICE)', local: 'imovel' },
  { codigo: '020301', nome: 'Administração ou intermediação de imóvel', local: 'imovel' },
  { codigo: '020101', nome: 'Operação com imóvel ou direito ligado a imóvel', local: 'imovel' },
  { codigo: '020102', nome: 'Operação com imóvel de características especiais (BICE)', local: 'imovel' },
  { codigo: '020401', nome: 'Locação ou direito de passagem em ferrovia, rodovia, postes, cabos e dutos', local: 'imovel' },
  { codigo: '040101', nome: 'Feiras, congressos, espetáculos e outros eventos', local: 'evento' },
  { codigo: '060101', nome: 'Transporte de passageiros', local: 'prestacao' },
  { codigo: '070101', nome: 'Transporte de carga, com entrega em endereço informado', local: 'prestacao' },
  { codigo: '070102', nome: 'Transporte de carga, com retirada do bem pelo cliente', local: 'prestacao' },
  { codigo: '100101', nome: 'Espaço publicitário, cobrado', local: 'cliente' },
  { codigo: '100102', nome: 'Espaço publicitário, cobrado de cliente no exterior', local: 'cliente' },
  { codigo: '100201', nome: 'Espaço publicitário, sem cobrança', local: 'cliente' },
  { codigo: '010101', nome: 'Locação de bem móvel, retirado no seu estabelecimento', local: 'prestador' },
  { codigo: '010102', nome: 'Locação de bem móvel, retirado fora do seu estabelecimento', local: 'prestacao' },
  { codigo: '010103', nome: 'Locação de bem móvel, entregue em endereço informado', local: 'cliente' },
  { codigo: '010106', nome: 'Locação de bem móvel, compra centralizada na matriz do cliente', local: 'cliente' },
  { codigo: '100501', nome: 'Demais bens, cobrados (domicílio do cliente)', local: 'cliente' },
  { codigo: '100502', nome: 'Demais bens, cobrados de cliente no exterior', local: 'cliente' },
  { codigo: '100601', nome: 'Demais bens, sem cobrança', local: 'cliente' },
]
const porCodigo = new Map(INDICADORES_NFSE.map(item => [item.codigo, item]))
export const indicadorNfse = (codigo: unknown) => porCodigo.get(String(codigo ?? '').trim())
/** CST do IBS/CBS em que o indicador não vai na nota (regra E0859). */
export const CST_SEM_INDICADOR = ['400', '410', '820']
