// Os canais que o Otto conhece.
import type { Plataforma } from '@/products/erp/shared/ecommerce'
import { amazon } from './amazon'
import { mercadoLivre } from './mercadoLivre'
import { nuvemshop } from './nuvemshop'
import { shopee } from './shopee'
import type { Conector } from './tipos'

const CONECTORES: Record<Plataforma, Conector> = { nuvemshop, mercado_livre: mercadoLivre, shopee, amazon }
export const conectorDe = (p: Plataforma) => CONECTORES[p]
