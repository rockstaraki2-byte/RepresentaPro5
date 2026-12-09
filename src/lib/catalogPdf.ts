import { jsPDF } from 'jspdf';

export interface CatalogPdfColumn {
  label: string;
  weight: number;
}

export function buildCatalogPdfDocument(title: string, columns: CatalogPdfColumn[], rows: string[][]): jsPDF {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 12;
  const tableWidth = pageWidth - margin * 2;
  const headerHeight = 9;
  const rowLineHeight = 4.2;
  const cellPaddingX = 2.3;
  const cellPaddingY = 2.2;
  const bottomLimit = pageHeight - 12;
  const weightsTotal = columns.reduce((sum, column) => sum + column.weight, 0);
  const widths = columns.map((column) => tableWidth * (column.weight / weightsTotal));
  const xPositions = widths.map((_, index) => margin + widths.slice(0, index).reduce((sum, width) => sum + width, 0));

  const drawTableHeader = (pageTitle?: string) => {
    if (pageTitle) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(13);
      doc.setTextColor(15, 23, 42);
      doc.text(pageTitle, margin, 14);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(100, 116, 139);
      doc.text(`Registros exportados: ${rows.length} · ${new Date().toLocaleDateString('pt-BR')}`, margin, 20);
    }

    const top = pageTitle ? 24 : 14;
    doc.setFillColor(15, 23, 42);
    doc.rect(margin, top, tableWidth, headerHeight, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(255, 255, 255);
    columns.forEach((column, index) => {
      doc.text(column.label, xPositions[index] + cellPaddingX, top + 5.8, { maxWidth: widths[index] - cellPaddingX * 2 });
    });
    return top + headerHeight;
  };

  let y = drawTableHeader(title);
  rows.forEach((row, rowIndex) => {
    const wrapped = columns.map((_, columnIndex) => {
      const value = String(row[columnIndex] ?? '');
      return value ? doc.splitTextToSize(value, widths[columnIndex] - cellPaddingX * 2) as string[] : [''];
    });
    const lineCount = Math.max(1, ...wrapped.map((lines) => lines.length));
    let lineOffset = 0;

    while (lineOffset < lineCount) {
      const availableLines = Math.floor((bottomLimit - y - cellPaddingY * 2) / rowLineHeight);
      if (availableLines < 1) {
        doc.addPage();
        y = drawTableHeader();
        continue;
      }

      const linesInChunk = Math.min(lineCount - lineOffset, availableLines);
      const rowHeight = linesInChunk * rowLineHeight + cellPaddingY * 2;
      columns.forEach((_, columnIndex) => {
        doc.setFillColor(rowIndex % 2 === 0 ? 248 : 255, rowIndex % 2 === 0 ? 250 : 255, rowIndex % 2 === 0 ? 252 : 255);
        doc.setDrawColor(226, 232, 240);
        doc.rect(xPositions[columnIndex], y, widths[columnIndex], rowHeight, 'FD');
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8);
        doc.setTextColor(30, 41, 59);
        const chunk = wrapped[columnIndex].slice(lineOffset, lineOffset + linesInChunk);
        chunk.forEach((line, index) => {
          if (line) doc.text(line, xPositions[columnIndex] + cellPaddingX, y + cellPaddingY + rowLineHeight * (index + 0.8));
        });
      });
      y += rowHeight;
      lineOffset += linesInChunk;

      if (lineOffset < lineCount) {
        doc.addPage();
        y = drawTableHeader();
      }
    }
  });

  const pageCount = doc.getNumberOfPages();
  for (let page = 1; page <= pageCount; page += 1) {
    doc.setPage(page);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text(`Página ${page} de ${pageCount}`, pageWidth - margin, pageHeight - 5, { align: 'right' });
  }
  return doc;
}

export function saveCatalogPdf(title: string, filename: string, columns: CatalogPdfColumn[], rows: string[][]): void {
  buildCatalogPdfDocument(title, columns, rows).save(filename);
}
