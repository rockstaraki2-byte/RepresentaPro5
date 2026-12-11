import { jsPDF } from 'jspdf';
import type { ListExportColumn, ListExportRow } from './listExport';
import { createListExportFilename, triggerDownload } from './listExport';

export function buildListPdfBytes(title: string, columns: ListExportColumn[], rows: ListExportRow[]) {
  const pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4', compress: false });
  const margin = 10;
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const contentWidth = pageWidth - margin * 2;
  const cellWidth = contentWidth / Math.max(columns.length, 1);
  const bottom = pageHeight - 12;
  const maxLinesPerChunk = 7;
  let y = 0;

  const drawHeader = () => {
    pdf.setFont('helvetica', 'bold'); pdf.setFontSize(11); pdf.setTextColor(15, 23, 42);
    pdf.text(title, margin, 11);
    pdf.setFont('helvetica', 'normal'); pdf.setFontSize(7); pdf.setTextColor(100, 116, 139);
    pdf.text(`${rows.length} registro(s)`, margin, 16);
    y = 20;
    pdf.setFillColor(15, 50, 89); pdf.rect(margin, y, contentWidth, 9, 'F');
    pdf.setFont('helvetica', 'bold'); pdf.setFontSize(6.5); pdf.setTextColor(255, 255, 255);
    columns.forEach((column, index) => {
      const lines = pdf.splitTextToSize(column.header, Math.max(cellWidth - 2, 6));
      pdf.text(lines.slice(0, 2), margin + index * cellWidth + 1, y + 3.5);
    });
    y += 9;
  };

  drawHeader();
  rows.forEach((row, rowIndex) => {
    const cells = columns.map((column) => {
      const value = row[column.key];
      const text = value === null || value === undefined ? '' : String(value);
      return text ? pdf.splitTextToSize(text, Math.max(cellWidth - 2.5, 5)) : [''];
    });
    const chunks = Math.max(1, ...cells.map((lines) => Math.ceil(lines.length / maxLinesPerChunk)));
    for (let chunkIndex = 0; chunkIndex < chunks; chunkIndex++) {
      const segment = cells.map((lines) => lines.slice(chunkIndex * maxLinesPerChunk, (chunkIndex + 1) * maxLinesPerChunk));
      const lineCount = Math.max(1, ...segment.map((lines) => lines.length));
      const rowHeight = lineCount * 3.1 + 3;
      if (y + rowHeight > bottom) { pdf.addPage(); drawHeader(); }
      if (rowIndex % 2 === 0) { pdf.setFillColor(248, 250, 252); pdf.rect(margin, y, contentWidth, rowHeight, 'F'); }
      pdf.setFont('helvetica', 'normal'); pdf.setFontSize(6.5); pdf.setTextColor(30, 41, 59);
      segment.forEach((lines, index) => { if (lines.length) pdf.text(lines, margin + index * cellWidth + 1, y + 3.5); });
      pdf.setDrawColor(226, 232, 240); pdf.line(margin, y + rowHeight, margin + contentWidth, y + rowHeight);
      y += rowHeight;
    }
  });

  const totalPages = pdf.getNumberOfPages();
  for (let page = 1; page <= totalPages; page++) {
    pdf.setPage(page); pdf.setFont('helvetica', 'normal'); pdf.setFontSize(7); pdf.setTextColor(100, 116, 139);
    pdf.text(`${page} / ${totalPages}`, pageWidth - margin, pageHeight - 5, { align: 'right' });
  }
  return new Uint8Array(pdf.output('arraybuffer'));
}

export function downloadListPdf(tab: string, title: string, columns: ListExportColumn[], rows: ListExportRow[]) {
  const bytes = buildListPdfBytes(title, columns, rows);
  triggerDownload(new Blob([bytes], { type: 'application/pdf' }), createListExportFilename(tab, 'pdf'));
}
