import mammoth from 'mammoth';

/**
 * Importa arquivo .txt ou .docx 100% no navegador (offline),
 * preservando integralmente o texto literal sem alterações.
 */
export async function readTextOrDocxFile(file: File): Promise<string> {
  const lowerName = file.name.toLowerCase();

  if (lowerName.endsWith('.docx')) {
    const arrayBuffer = await file.arrayBuffer();
    const result = await mammoth.extractRawText({ arrayBuffer });
    return result.value.replace(/\r\n/g, '\n').trim();
  }

  if (lowerName.endsWith('.txt') || lowerName.endsWith('.md') || file.type.startsWith('text/')) {
    const text = await file.text();
    return text.replace(/\r\n/g, '\n').trim();
  }

  throw new Error('Formato não suportado. Utilize arquivos .txt ou .docx.');
}
