/**
 * Texto de um arquivo do banco. Muitos bancos ainda exportam em Windows-1252 (ISO-8859-1); lido como UTF-8, "Histórico"
 * sai com letras trocadas e a coluna não é encontrada. Se o conteúdo não é UTF-8 válido, usa Windows-1252.
 */
export function decodeBankText(bytes: ArrayBuffer | Uint8Array) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
  catch { return new TextDecoder('windows-1252').decode(bytes) }
}
export const readTextFile = async (file: File) => decodeBankText(await file.arrayBuffer())
