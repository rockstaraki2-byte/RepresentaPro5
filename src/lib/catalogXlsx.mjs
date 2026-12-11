import { strToU8, zipSync } from 'fflate';

export const CATALOG_XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const MAX_CELL_TEXT_LENGTH = 32_767;

function escapeXml(value) {
  return String(value ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeXmlAttribute(value) {
  return escapeXml(value).replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

function columnName(index) {
  let value = index + 1;
  let label = '';
  while (value > 0) {
    const remainder = (value - 1) % 26;
    label = String.fromCharCode(65 + remainder) + label;
    value = Math.floor((value - 1) / 26);
  }
  return label;
}

function normalizeSheetName(value) {
  const safeName = String(value || 'Dados').replace(/[\\/:*?\[\]]/g, ' ').trim().slice(0, 31);
  return safeName || 'Dados';
}

function inlineTextCell(reference, value) {
  const content = String(value ?? '');
  if (content.length > MAX_CELL_TEXT_LENGTH) {
    throw new RangeError('Uma célula excede o limite de 32.767 caracteres do Excel.');
  }
  return `<c r="${reference}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(content)}</t></is></c>`;
}

function worksheetXml(headers, rows) {
  const allRows = [headers, ...rows];
  const sheetRows = allRows.map((row, rowIndex) => {
    const cells = headers.map((_, columnIndex) => inlineTextCell(
      `${columnName(columnIndex)}${rowIndex + 1}`,
      row[columnIndex] ?? '',
    )).join('');
    return `<row r="${rowIndex + 1}">${cells}</row>`;
  }).join('');

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="15"/><sheetData>${sheetRows}</sheetData></worksheet>`;
}

export function buildCatalogXlsx(sheetName, headers, rows) {
  if (!Array.isArray(headers) || headers.length === 0 || headers.length > 16
    || headers.some((header) => typeof header !== 'string' || !header.trim())) {
    throw new TypeError('A planilha precisa de cabeçalhos textuais válidos.');
  }
  if (!Array.isArray(rows) || rows.length > 1_048_575) {
    throw new RangeError('A quantidade de registros excede o limite de uma planilha Excel.');
  }

  const normalizedHeaders = headers.map((header) => String(header));
  const normalizedRows = rows.map((row) => {
    if (!Array.isArray(row)) throw new TypeError('Cada registro exportado precisa ser uma linha.');
    return normalizedHeaders.map((_, index) => String(row[index] ?? ''));
  });
  const worksheetName = normalizeSheetName(sheetName);
  const files = {
    '[Content_Types].xml': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'),
    '_rels/.rels': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'),
    'xl/workbook.xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${escapeXmlAttribute(worksheetName)}" sheetId="1" r:id="rId1"/></sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'),
    'xl/worksheets/sheet1.xml': strToU8(worksheetXml(normalizedHeaders, normalizedRows)),
  };
  return zipSync(files, { level: 6 });
}

export function saveCatalogXlsx(sheetName, filename, headers, rows) {
  if (!Array.isArray(rows) || rows.length === 0) return false;
  const bytes = buildCatalogXlsx(sheetName, headers, rows);
  const blob = new Blob([bytes], { type: CATALOG_XLSX_MIME });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename.toLowerCase().endsWith('.xlsx') ? filename : `${filename}.xlsx`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}
