export function domainForTool(name:string):'erp'|'whatsapp'|'workspace' { return name.startsWith('whatsapp_')?'whatsapp':/^(drive|analytics|crm|notas|video)_/.test(name)?'workspace':'erp' }
