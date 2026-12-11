import { Download, FileText } from 'lucide-react';
import type { ListExportColumn, ListExportRow } from '../lib/listExport';
import { downloadListXlsx } from '../lib/listExport';

interface ListExportButtonsProps {
  tab: string;
  title: string;
  sheetName: string;
  columns: ListExportColumn[];
  rows: ListExportRow[];
}

export default function ListExportButtons({ tab, title, sheetName, columns, rows }: ListExportButtonsProps) {
  const disabled = rows.length === 0;
  const exportPdf = async () => {
    try {
      const { downloadListPdf } = await import('../lib/listExportPdf');
      downloadListPdf(tab, title, columns, rows);
    } catch (error) {
      console.error('Falha ao preparar exportação PDF da lista.', error);
      window.alert('Não foi possível gerar o PDF desta lista. Tente novamente.');
    }
  };

  return (
    <div className="flex items-center gap-1.5">
      <button
        type="button"
        onClick={() => downloadListXlsx(tab, sheetName, columns, rows)}
        disabled={disabled}
        aria-label={`Exportar ${title} para Excel`}
        title={`Baixar ${tab}.xlsx com os registros filtrados`}
        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-bold text-slate-700 shadow-xs transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
      >
        <Download className="h-3.5 w-3.5" /> Excel (.xlsx)
      </button>
      <button
        type="button"
        onClick={exportPdf}
        disabled={disabled}
        aria-label={`Exportar ${title} para PDF`}
        title={`Baixar ${tab}.pdf com os registros filtrados`}
        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-bold text-slate-700 shadow-xs transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
      >
        <FileText className="h-3.5 w-3.5" /> PDF
      </button>
    </div>
  );
}
