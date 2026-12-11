export function domainForTool(name:string):'erp'|'workspace' { return /^(drive|analytics|crm|anuncios|notas|video)_/.test(name)?'workspace':'erp' }
