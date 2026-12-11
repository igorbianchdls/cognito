import { actionTools } from '../../actions/catalog'
import { workspaceWrites } from '../../domains/workspace/executeTool'
import { tools } from '../../tools/catalog'

// Tools that change data in any domain: a token without erp:write is challenged before the call.
const writes = new Set([...actionTools.map(t => t.name), ...tools.filter(t => t.write).map(t => t.name)])
export const isWriteTool = (name: unknown) => typeof name === 'string' && (writes.has(name) || workspaceWrites(name))
