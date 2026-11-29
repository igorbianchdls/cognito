export function domainForTool(name:string):'erp'|'workspace' { return /^(drive|analytics|crm|notas|video)_/.test(name)?'workspace':'erp' }
