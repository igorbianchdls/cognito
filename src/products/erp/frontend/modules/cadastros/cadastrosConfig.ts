import { categoriesConfig } from '@/products/erp/frontend/modules/cadastros/categoriesConfig'
import { accountingAccountsConfig } from './accountingAccountsConfig'
import { registrationCategoriesConfig } from '@/products/erp/frontend/modules/cadastros/registrationCategoriesConfig'
import { customersConfig } from '@/products/erp/frontend/modules/cadastros/customersConfig'
import { productsConfig } from '@/products/erp/frontend/modules/cadastros/productsConfig'
import { servicesConfig } from '@/products/erp/frontend/modules/cadastros/servicesConfig'
import { suppliersConfig } from '@/products/erp/frontend/modules/cadastros/suppliersConfig'
import { sellersConfig } from '@/products/erp/frontend/modules/cadastros/sellersConfig'
import { carriersConfig } from '@/products/erp/frontend/modules/cadastros/carriersConfig'

export const cadastrosEntityConfigs = [
  customersConfig,
  suppliersConfig,
  sellersConfig,
  carriersConfig,
  productsConfig,
  servicesConfig,
  categoriesConfig,
  accountingAccountsConfig,
  registrationCategoriesConfig,
]
