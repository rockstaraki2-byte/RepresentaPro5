import { strToU8, zipSync } from 'fflate';

export type ExportCell = string | number | boolean | null | undefined;
export interface ListExportColumn { key: string; header: string; }
export type ListExportRow = Record<string, ExportCell>;

const escapeXml = (value: string) => value
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/\"/g, '&quot;').replace(/'/g, '&apos;');

const columnName = (index: number) => {
  let remaining = index + 1;
  let name = '';
  while (remaining > 0) {
    name = String.fromCharCode(65 + ((remaining - 1) % 26)) + name;
    remaining = Math.floor((remaining - 1) / 26);
  }
  return name;
};

const safeSheetName = (name: string) => name.replace(/[\\/?*:[\]]/g, ' ').trim().slice(0, 31) || 'Dados';

function worksheetCell(reference: string, value: ExportCell) {
  if (typeof value === 'number' && Number.isFinite(value)) return `<c r="${reference}"><v>${value}</v></c>`;
  if (typeof value === 'boolean') return `<c r="${reference}" t="b"><v>${value ? 1 : 0}</v></c>`;
  return `<c r="${reference}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(String(value ?? ''))}</t></is></c>`;
}

/** Builds a minimal OpenXML workbook. All text uses inline strings to preserve
 * leading zeros and prevent spreadsheet formula execution. */
export function buildListXlsxBytes(sheetName: string, columns: ListExportColumn[], rows: ListExportRow[]): Uint8Array {
  const effectiveColumns = columns.length ? columns : [{ key: 'vazio', header: 'Dados' }];
  const maxColumn = columnName(effectiveColumns.length - 1);
  const allRows = [Object.fromEntries(effectiveColumns.map((column) => [column.key, column.header])), ...rows];
  const rowXml = allRows.map((row, rowIndex) => {
    const rowNumber = rowIndex + 1;
    const cells = effectiveColumns.map((column, columnIndex) => worksheetCell(`${columnName(columnIndex)}${rowNumber}`, row[column.key])).join('');
    return `<row r="${rowNumber}">${cells}</row>`;
  }).join('');
  const lastRow = Math.max(1, allRows.length);
  const worksheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<dimension ref="A1:${maxColumn}${lastRow}"/><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` +
    `<sheetFormatPr defaultRowHeight="18"/><sheetData>${rowXml}</sheetData><autoFilter ref="A1:${maxColumn}${lastRow}"/></worksheet>`;
  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`),
    '_rels/.rels': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    'xl/workbook.xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${escapeXml(safeSheetName(sheetName))}" sheetId="1" r:id="rId1"/></sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`),
    'xl/worksheets/sheet1.xml': strToU8(worksheet),
  };
  return zipSync(files, { level: 6 });
}

export function createListExportFilename(tab: string, extension: 'xlsx' | 'pdf', date = new Date()) {
  const datePart = [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
  return `${tab.toLowerCase()}-${datePart}.${extension}`;
}

export function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadListXlsx(tab: string, sheetName: string, columns: ListExportColumn[], rows: ListExportRow[]) {
  const bytes = buildListXlsxBytes(sheetName, columns, rows);
  const blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  triggerDownload(blob, createListExportFilename(tab, 'xlsx'));
}
