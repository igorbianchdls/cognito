export function domainForTool(name:string):'erp'|'workspace' { return /^crm_/.test(name)?'workspace':'erp' }
