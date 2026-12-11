import { executeWorkspace, type WorkspaceDependencies } from '../domains/workspace/executeTool'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { executeTool as executeErpTool, executionDependencies as erpDependencies, type ExecutionDependencies as ErpDependencies } from '../domains/erp/executeTool'
import { domainForTool } from './domainRegistry'
import { exigirEscopoDaChave } from '../auth/escoposChave'
import { isWriteTool } from '../hosts/shared/writeTools'
import { PluginError } from '../shared/contracts'
import type { PluginPrincipal } from '../shared/contracts'
import type { PluginConfig } from '../shared/config'

export type ExecutionDependencies=ErpDependencies & {workspace?:WorkspaceDependencies}
export const executionDependencies:ExecutionDependencies={...erpDependencies}
export {accessTools} from '../domains/erp/executeTool'

export async function executeTool(principal:PluginPrincipal,name:string,raw:unknown,config:PluginConfig,deps:ExecutionDependencies=executionDependencies):Promise<CallToolResult> {
 if(principal.chave){
  try{exigirEscopoDaChave(principal,name,isWriteTool(name))}
  catch(error){const e=error as PluginError;const text=JSON.stringify({ok:false,code:e.code,message:e.message});return{isError:true,content:[{type:'text',text}],structuredContent:JSON.parse(text)}}
 }
 if(domainForTool(name)==='workspace')return executeWorkspace(principal,name,raw,config,deps.workspace,{reserve:deps.reserve,finish:deps.finish})
 return executeErpTool(principal,name,raw,config,deps)
}
