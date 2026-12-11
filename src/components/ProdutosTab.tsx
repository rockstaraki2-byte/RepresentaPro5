import React, { useState } from 'react';
import { Produto, Representada, VariantPackageDimensions } from '../types';
import { formatarMoeda, getUserPermissions } from '../utils';
import { parseBrazilianDecimal } from '../orderCubageLogic.mjs';
import ListExportButtons from './ListExportButtons';
import { mapProductListExportRows, productListExportColumns } from '../lib/catalogListExport';
import { 
  Plus, 
  Edit3, 
  Trash2, 
  Search, 
  Tag, 
  Package, 
  ChevronDown, 
  ChevronUp, 
  AlertCircle, 
  Building2,
  ImagePlus,
  Loader2,
  Download
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { buildProductPdfRows, scopeRecordsForSelectedCompany } from '../catalogExportLogic.mjs';

const normalizeProductSearch = (value: string) =>
  value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const normalizeVariantPackageIdentity = (value: string) => normalizeProductSearch(value).replace(/\s+/g, ' ');

const parseProductAliases = (value: string): string[] => {
  const seen = new Set<string>();
  return value
    .split(/[\n;]+/)
    .map(alias => alias.trim())
    .filter(alias => {
      const normalized = normalizeProductSearch(alias);
      if (!normalized || seen.has(normalized)) return false;
      seen.add(normalized);
      return true;
    });
};

const createProductPhotoDataUrl = (file: File): Promise<string> => new Promise((resolve, reject) => {
  const objectUrl = URL.createObjectURL(file);
  const image = new Image();

  image.onload = () => {
    URL.revokeObjectURL(objectUrl);
    const maxSizes = [720, 640, 480];

    for (const maxSize of maxSizes) {
      const scale = Math.min(1, maxSize / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const context = canvas.getContext('2d');
      if (!context) {
        reject(new Error('Não foi possível processar a imagem neste navegador.'));
        return;
      }

      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const quality = maxSize === 720 ? 0.78 : maxSize === 640 ? 0.68 : 0.58;
      const dataUrl = canvas.toDataURL('image/jpeg', quality);
      if (dataUrl.length <= 350000) {
        resolve(dataUrl);
        return;
      }
    }

    reject(new Error('A foto ficou grande demais mesmo após a compactação. Escolha uma imagem mais simples.'));
  };

  image.onerror = () => {
    URL.revokeObjectURL(objectUrl);
    reject(new Error('Não foi possível abrir essa imagem. Use um arquivo JPG, PNG ou WebP.'));
  };
  image.src = objectUrl;
});

interface ProdutosTabProps {
  produtos: Produto[];
  representadas: Representada[];
  onAdd: (prod: Produto) => void | Promise<void>;
  onEdit: (prod: Produto) => void | Promise<void>;
  onDelete: (id: string) => void;
  currentUser?: any;
  activeEmpresaId?: string;
}

interface VariantPackageDraft {
  key: string;
  cor: string;
  variacao: string;
  comprimento: string;
  largura: string;
  altura: string;
  unidade: 'mm' | 'cm' | 'm' | '';
}

const emptyVariantPackage = (key: string): VariantPackageDraft => ({
  key, cor: '', variacao: '', comprimento: '', largura: '', altura: '', unidade: 'cm',
});

export default function ProdutosTab({
  produtos,
  representadas,
  onAdd,
  onEdit,
  onDelete,
  currentUser,
  activeEmpresaId,
}: ProdutosTabProps) {
  const userPermissions = getUserPermissions(currentUser);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedRepFilter, setSelectedRepFilter] = useState('all');
  const [isFiltersExpanded, setIsFiltersExpanded] = useState(false);
  const [isFormExpanded, setIsFormExpanded] = useState(false);

  const [form, setForm] = useState<Partial<Produto>>({
    codigo: '',
    nome: '',
    representadaId: '',
    precoVenda: undefined,
    unidade: 'Un',
    descricao: '',
    ativo: true,
  });
  const [apelidosText, setApelidosText] = useState('');
  const [packageDimensionsDraft, setPackageDimensionsDraft] = useState({ comprimento: '', largura: '', altura: '' });
  const [packageDimensionUnit, setPackageDimensionUnit] = useState<'mm' | 'cm' | 'm' | ''>('cm');
  const [variantPackageDrafts, setVariantPackageDrafts] = useState<VariantPackageDraft[]>([]);
  const [isProcessingPhoto, setIsProcessingPhoto] = useState(false);
  const [isSavingProduct, setIsSavingProduct] = useState(false);

  const [validationError, setValidationError] = useState<string | null>(null);

  const resetForm = () => {
    setForm({
      codigo: '',
      nome: '',
      representadaId: representadas[0]?.id || '',
      precoVenda: undefined,
      unidade: 'Un',
      descricao: '',
      ativo: true,
    });
    setEditingId(null);
    setApelidosText('');
    setPackageDimensionsDraft({ comprimento: '', largura: '', altura: '' });
    setPackageDimensionUnit('cm');
    setVariantPackageDrafts([]);
    setValidationError(null);
  };

  const handleEditClick = (prod: Produto) => {
    setForm(prod);
    setApelidosText((prod.apelidos || []).join('\n'));
    setPackageDimensionsDraft({
      comprimento: prod.dimensoesEmbalagem ? String(prod.dimensoesEmbalagem.comprimento) : '',
      largura: prod.dimensoesEmbalagem ? String(prod.dimensoesEmbalagem.largura) : '',
      altura: prod.dimensoesEmbalagem ? String(prod.dimensoesEmbalagem.altura) : '',
    });
    setPackageDimensionUnit(prod.dimensoesEmbalagem?.unidade || '');
    setVariantPackageDrafts((prod.embalagensPorVariacao || []).map((entry, index) => ({
      key: `variant-${index}`,
      cor: entry.cor || '',
      variacao: entry.variacao || '',
      comprimento: String(entry.comprimento),
      largura: String(entry.largura),
      altura: String(entry.altura),
      unidade: entry.unidade,
    })));
    setEditingId(prod.id);
    setValidationError(null);
    setIsFormExpanded(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (isProcessingPhoto || isSavingProduct) return;

    if (!form.codigo?.trim() || !form.nome?.trim()) {
      setValidationError('Por favor, preencha os campos obrigatórios (Código e Nome do Produto).');
      return;
    }

    const dimensionValues = [packageDimensionsDraft.comprimento, packageDimensionsDraft.largura, packageDimensionsDraft.altura];
    const hasAnyDimension = dimensionValues.some((value) => value.trim() !== '');
    let dimensoesEmbalagem: Produto['dimensoesEmbalagem'];
    if (hasAnyDimension) {
      const parsedDimensions = {
        comprimento: parseBrazilianDecimal(packageDimensionsDraft.comprimento),
        largura: parseBrazilianDecimal(packageDimensionsDraft.largura),
        altura: parseBrazilianDecimal(packageDimensionsDraft.altura),
      };
      if (!packageDimensionUnit || Object.values(parsedDimensions).some((value) => value === null || value <= 0)) {
        setValidationError('Informe comprimento, largura e altura maiores que zero e selecione a unidade da embalagem.');
        return;
      }
      dimensoesEmbalagem = {
        comprimento: parsedDimensions.comprimento!,
        largura: parsedDimensions.largura!,
        altura: parsedDimensions.altura!,
        unidade: packageDimensionUnit,
      };
    }

    const populatedVariantRows = variantPackageDrafts.filter((entry) =>
      [entry.cor, entry.variacao, entry.comprimento, entry.largura, entry.altura].some((value) => String(value).trim() !== '')
    );
    let embalagensPorVariacao: VariantPackageDimensions[] | undefined;
    if (populatedVariantRows.length > 0) {
      const parsedVariantRows = populatedVariantRows.map((entry) => ({
        entry,
        comprimento: parseBrazilianDecimal(entry.comprimento),
        largura: parseBrazilianDecimal(entry.largura),
        altura: parseBrazilianDecimal(entry.altura),
      }));
      const invalidVariantRow = parsedVariantRows.find(({ entry, comprimento, largura, altura }) =>
        (!entry.cor.trim() && !entry.variacao.trim())
          || !entry.unidade
          || comprimento === null || comprimento <= 0
          || largura === null || largura <= 0
          || altura === null || altura <= 0
      );
      if (invalidVariantRow) {
        setValidationError('Em cada embalagem por variante, informe cor ou variação, as três dimensões maiores que zero e a unidade.');
        return;
      }
      const variantKeys = parsedVariantRows.map(({ entry }) => `${normalizeVariantPackageIdentity(entry.cor)}|${normalizeVariantPackageIdentity(entry.variacao)}`);
      if (new Set(variantKeys).size !== variantKeys.length) {
        setValidationError('Há embalagens repetidas para a mesma combinação de cor e variação.');
        return;
      }
      embalagensPorVariacao = parsedVariantRows.map(({ entry, comprimento, largura, altura }) => ({
        cor: entry.cor.trim() || undefined,
        variacao: entry.variacao.trim() || undefined,
        comprimento: comprimento!,
        largura: largura!,
        altura: altura!,
        unidade: entry.unidade as 'mm' | 'cm' | 'm',
      }));
    }

    const finalForm: Produto = {
      id: editingId || `prod-${Date.now()}`,
      codigo: form.codigo.trim().toUpperCase(),
      nome: form.nome.trim(),
      representadaId: form.representadaId || undefined,
      precoVenda: form.precoVenda !== undefined && form.precoVenda !== null ? Number(form.precoVenda) : 0,
      unidade: form.unidade?.trim() || 'Un',
      descricao: form.descricao?.trim() || '',
      apelidos: parseProductAliases(apelidosText),
      ativo: form.ativo !== false,
      cor: form.cor?.trim(),
      variacao: form.variacao?.trim(),
      dimensoesEmbalagem,
      embalagensPorVariacao,
      fotoUrl: form.fotoUrl || undefined,
    };

    setIsSavingProduct(true);
    setValidationError(null);
    try {
      if (editingId) {
        await onEdit(finalForm);
      } else {
        await onAdd(finalForm);
      }

      resetForm();
      setIsFormExpanded(false);
    } catch (error) {
      setValidationError(error instanceof Error ? error.message : 'Não foi possível salvar o produto. Seus dados foram mantidos; tente novamente.');
    } finally {
      setIsSavingProduct(false);
    }
  };

  const handlePhotoSelected = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      setValidationError('Selecione um arquivo de imagem.');
      return;
    }
    if (file.size > 12 * 1024 * 1024) {
      setValidationError('A imagem deve ter no máximo 12 MB antes do envio.');
      return;
    }

    setIsProcessingPhoto(true);
    try {
      const fotoUrl = await createProductPhotoDataUrl(file);
      setForm(current => ({ ...current, fotoUrl }));
      setValidationError(null);
    } catch (error) {
      setValidationError(error instanceof Error ? error.message : 'Não foi possível processar a foto.');
    } finally {
      setIsProcessingPhoto(false);
    }
  };

  const handleDeleteClick = (id: string, name: string) => {
    if (confirm(`Tem certeza que deseja remover o produto "${name}" do catálogo?`)) {
      onDelete(id);
    }
  };

  // Filter products by name, code, aliases, description, and represented company
  const produtosFiltrados = produtos.filter(p => {
    const query = normalizeProductSearch(searchQuery);
    const repMatch = selectedRepFilter === 'all' || p.representadaId === selectedRepFilter;
    const repName = representadas.find(r => r.id === p.representadaId)?.nomeFantasia || '';
    const searchableValues = [
      p.nome,
      p.codigo,
      p.descricao || '',
      repName,
      ...(p.apelidos || []),
    ];
    const textMatch = searchableValues.some(value => normalizeProductSearch(value).includes(query));

    return repMatch && textMatch;
  });
  const produtosExportaveis = scopeRecordsForSelectedCompany(produtosFiltrados, activeEmpresaId);

  const handleExportPdf = async () => {
    if (!produtosExportaveis.length) return;
    try {
      const { saveCatalogPdf } = await import('../lib/catalogPdf');
      saveCatalogPdf('Cadastro de Produtos', 'Produtos.pdf', [
        { label: 'Código', weight: 0.2 },
        { label: 'Descrição', weight: 0.55 },
        { label: 'Tamanho', weight: 0.25 },
      ], buildProductPdfRows(produtosExportaveis));
    } catch {
      alert('Não foi possível gerar o PDF dos produtos. Tente novamente.');
    }
  };

  const handleExportXlsx = async () => {
    if (!produtosExportaveis.length) return;
    try {
      const { saveCatalogXlsx } = await import('../lib/catalogXlsx.mjs');
      saveCatalogXlsx('Produtos', 'Produtos.xlsx', ['Código', 'Descrição', 'Tamanho'], buildProductPdfRows(produtosExportaveis));
    } catch {
      alert('Não foi possível gerar a planilha dos produtos. Tente novamente.');
    }
  };

  return (
    <div className="space-y-6">
      
      {/* Top action bar to trigger new product modal */}
      <div className="flex justify-between items-center bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
        <div className="flex items-center gap-2.5">
          <div className="p-2.5 bg-emerald-50 text-emerald-700 rounded-lg shrink-0">
            <Package className="w-5 h-5" />
          </div>
          <div>
            <h3 className="font-serif font-bold text-sm text-slate-800">Catálogo de Produtos</h3>
            <p className="text-[11px] text-slate-400">Cadastre e gerencie os itens e preços para todas as suas representadas.</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
        {userPermissions.verProdutos && (
          <>
          <button
            type="button"
            onClick={handleExportPdf}
            disabled={produtosExportaveis.length === 0}
            title={activeEmpresaId === 'all' ? 'Selecione uma empresa para exportar sem misturar cadastros.' : undefined}
            aria-label={`Exportar ${produtosExportaveis.length} produtos filtrados em PDF`}
            className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800 hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Download className="h-4 w-4" />
            Exportar PDF
          </button>
          <button
            type="button"
            onClick={handleExportXlsx}
            disabled={produtosExportaveis.length === 0}
            title={activeEmpresaId === 'all' ? 'Selecione uma empresa para exportar sem misturar cadastros.' : undefined}
            aria-label={`Exportar ${produtosExportaveis.length} produtos filtrados em Excel`}
            className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-xl border border-sky-200 bg-sky-50 px-3 py-2 text-xs font-bold text-sky-800 hover:bg-sky-100 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Download className="h-4 w-4" />
            Exportar XLSX
          </button>
          </>
        )}
        {userPermissions.editarProdutos && (
          <button
            onClick={() => { resetForm(); setIsFormExpanded(true); }}
            className="bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer shadow-sm shadow-emerald-100"
          >
            <Plus className="w-4 h-4" />
            <span>Novo Produto</span>
          </button>
        )}
        </div>
      </div>

      <AnimatePresence>
        {isFormExpanded && (
          <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-2xl shadow-xl border border-slate-200 max-w-4xl w-full overflow-hidden flex flex-col max-h-[90vh]"
            >
              {/* Modal Header */}
              <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50 shrink-0">
                <div className="flex items-center gap-2 text-emerald-800">
                  <Package className="w-5 h-5 text-emerald-600" />
                  <h3 className="font-serif font-bold text-base text-slate-800">
                    {editingId ? 'Editar Dados do Produto' : 'Cadastrar Novo Produto Comercial'}
                  </h3>
                </div>
                <button 
                  onClick={() => setIsFormExpanded(false)}
                  className="p-1 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600 cursor-pointer transition-colors"
                >
                  <span className="font-bold text-lg">&times;</span>
                </button>
              </div>

              {/* Modal Body (Scrollable) */}
              <div className="p-6 overflow-y-auto space-y-4 text-xs">
                {validationError && (
                  <div className="p-3 bg-red-50 text-red-700 rounded-lg text-xs font-medium border border-red-100">
                    {validationError}
                  </div>
                )}

                <form onSubmit={handleSubmit} id="prod-form-elem" className="space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                    
                    {/* Código / SKU */}
                    <div className="space-y-1">
                      <label className="block text-xs font-mono uppercase text-slate-500">Código do Produto (SKU) <span className="text-red-500">*</span></label>
                      <input 
                        type="text"
                        placeholder="Ex: ALF-021"
                        value={form.codigo || ''}
                        onChange={(e) => setForm({ ...form, codigo: e.target.value })}
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2 text-xs focus:outline-none focus:border-emerald-600 focus:bg-white text-slate-800 font-mono font-bold uppercase"
                      />
                    </div>

                    {/* Nome do Produto */}
                    <div className="space-y-1 md:col-span-2">
                      <label className="block text-xs font-mono uppercase text-slate-500">Nome Comercial <span className="text-red-500">*</span></label>
                      <input 
                        type="text"
                        placeholder="Ex: Parafuso Rosca Fina Galvanizado"
                        value={form.nome || ''}
                        onChange={(e) => setForm({ ...form, nome: e.target.value })}
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2 text-xs focus:outline-none focus:border-emerald-600 focus:bg-white text-slate-800 font-bold"
                      />
                    </div>

                    {/* Fábrica / Representada */}
                    <div className="space-y-1">
                      <label className="block text-xs font-mono uppercase text-slate-500">Fábrica Representada (Opcional)</label>
                      <select
                        value={form.representadaId || ''}
                        onChange={(e) => setForm({ ...form, representadaId: e.target.value })}
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2 text-xs focus:outline-none focus:border-emerald-600 focus:bg-white text-slate-800"
                      >
                        <option value="">Selecione uma Fábrica (Opcional)</option>
                        {representadas.map(rep => (
                          <option key={rep.id} value={rep.id}>{rep.nomeFantasia}</option>
                        ))}
                      </select>
                    </div>

                    {/* Apelidos / outras denominações */}
                    <div className="space-y-1 md:col-span-4">
                      <label className="block text-xs font-mono uppercase text-slate-500">Apelidos / outras denominações (Opcional)</label>
                      <textarea
                        rows={2}
                        placeholder="Ex.: nome usado pelo cliente; referência alternativa"
                        value={apelidosText}
                        onChange={(e) => setApelidosText(e.target.value)}
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2 text-xs focus:outline-none focus:border-emerald-600 focus:bg-white text-slate-800"
                      />
                      <p className="text-[10px] text-slate-400">Separe cada denominação por linha ou ponto e vírgula.</p>
                    </div>

                    {/* Foto do Produto */}
                    <div className="space-y-2 md:col-span-4">
                      <label className="block text-xs font-mono uppercase text-slate-500">Foto do Produto (Opcional)</label>
                      <div className="flex flex-col sm:flex-row sm:items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
                        {form.fotoUrl ? (
                          <img
                            src={form.fotoUrl}
                            alt={`Foto de ${form.nome || 'produto'}`}
                            className="h-24 w-24 rounded-lg border border-slate-200 bg-white object-contain"
                          />
                        ) : (
                          <div className="h-24 w-24 rounded-lg border border-dashed border-slate-300 bg-white flex items-center justify-center text-slate-300">
                            <ImagePlus className="h-7 w-7" />
                          </div>
                        )}
                        <div className="flex flex-wrap items-center gap-2">
                          <label
                            htmlFor="produto-foto"
                            className={`inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white transition-colors ${isProcessingPhoto ? 'cursor-wait opacity-70' : 'cursor-pointer hover:bg-emerald-700'}`}
                          >
                            {isProcessingPhoto ? <Loader2 className="h-4 w-4 animate-spin" /> : <ImagePlus className="h-4 w-4" />}
                            {isProcessingPhoto ? 'Processando foto…' : form.fotoUrl ? 'Trocar foto' : 'Adicionar foto'}
                          </label>
                          <input
                            id="produto-foto"
                            type="file"
                            accept="image/jpeg,image/png,image/webp"
                            onChange={handlePhotoSelected}
                            disabled={isProcessingPhoto}
                            className="sr-only"
                          />
                          {form.fotoUrl && (
                            <button
                              type="button"
                              onClick={() => setForm(current => ({ ...current, fotoUrl: undefined }))}
                              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-600 hover:border-red-200 hover:text-red-600"
                            >
                              Remover foto
                            </button>
                          )}
                          <p className="w-full text-[10px] text-slate-500">JPG, PNG ou WebP. A imagem é compactada para aparecer na cópia do pedido e no PDF.</p>
                        </div>
                      </div>
                    </div>

                    {/* Cor */}
                    <div className="space-y-1">
                      <label className="block text-xs font-mono uppercase text-slate-500">Cores Disponíveis (Opcional)</label>
                      <input 
                        type="text"
                        placeholder="Ex: Azul, Verde, Preto"
                        value={form.cor || ''}
                        onChange={(e) => setForm({ ...form, cor: e.target.value })}
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2 text-xs focus:outline-none focus:border-emerald-600 focus:bg-white text-slate-800"
                      />
                    </div>

                    {/* Variação/Tamanho */}
                    <div className="space-y-1">
                      <label className="block text-xs font-mono uppercase text-slate-500">Tamanhos/Variações (Opcional)</label>
                      <input 
                        type="text"
                        placeholder="Ex: P, M, G, GG ou 38, 40, 42"
                        value={form.variacao || ''}
                        onChange={(e) => setForm({ ...form, variacao: e.target.value })}
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2 text-xs focus:outline-none focus:border-emerald-600 focus:bg-white text-slate-800"
                      />
                    </div>

                    {/* Preço de Venda */}
                    <div className="space-y-1">
                      <label className="block text-xs font-mono uppercase text-slate-500">
                        Preço de Venda (R$) <span className="text-slate-400 font-normal lowercase">(opcional)</span>
                      </label>
                      <input 
                        type="number"
                        step="0.01"
                        placeholder="0.00 (opcional)"
                        value={form.precoVenda !== undefined && form.precoVenda !== null ? form.precoVenda : ''}
                        onChange={(e) => setForm({ ...form, precoVenda: e.target.value === '' ? undefined : Number(e.target.value) })}
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2 text-xs focus:outline-none focus:border-emerald-600 focus:bg-white text-slate-800 font-mono"
                      />
                    </div>

                    {/* Unidade */}
                    <div className="space-y-1">
                      <label className="block text-xs font-mono uppercase text-slate-500">Unidade de Medida</label>
                      <input 
                        type="text"
                        placeholder="Ex: Un, Cx, FD, Rolo, Kg"
                        value={form.unidade || ''}
                        onChange={(e) => setForm({ ...form, unidade: e.target.value })}
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2 text-xs focus:outline-none focus:border-emerald-600 focus:bg-white text-slate-800"
                      />
                    </div>

                    {/* Dimensões explícitas da embalagem */}
                    <div className="md:col-span-4 rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2">
                      <div>
                        <label className="block text-xs font-mono uppercase text-slate-700 font-bold">Dimensões da embalagem (opcional)</label>
                        <p className="mt-1 text-[10px] text-slate-500">A unidade começa em centímetros (cm); ajuste se necessário. Essas medidas explícitas da embalagem valem para todas as variantes sem uma substituição específica abaixo. Nunca inferimos medidas ou unidade da descrição comercial.</p>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                        {(['comprimento', 'largura', 'altura'] as const).map((dimension) => (
                          <div key={dimension} className="space-y-1">
                            <label className="block text-[10px] font-mono uppercase text-slate-500">{dimension} *</label>
                            <input
                              type="text"
                              inputMode="decimal"
                              placeholder="Ex.: 120,5"
                              value={packageDimensionsDraft[dimension]}
                              onChange={(event) => setPackageDimensionsDraft((current) => ({ ...current, [dimension]: event.target.value }))}
                              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-mono text-slate-800 focus:border-emerald-600 focus:outline-none"
                            />
                          </div>
                        ))}
                        <div className="space-y-1">
                          <label className="block text-[10px] font-mono uppercase text-slate-500">Unidade *</label>
                          <select
                            value={packageDimensionUnit}
                            onChange={(event) => setPackageDimensionUnit(event.target.value as 'mm' | 'cm' | 'm' | '')}
                            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-800 focus:border-emerald-600 focus:outline-none"
                          >
                            <option value="">Selecione</option>
                            <option value="mm">Milímetros (mm)</option>
                            <option value="cm">Centímetros (cm)</option>
                            <option value="m">Metros (m)</option>
                          </select>
                        </div>
                      </div>
                      <div className="space-y-2 border-t border-slate-200 pt-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <span className="block text-[10px] font-mono font-bold uppercase text-slate-700">Embalagens por variante (opcional)</span>
                            <span className="text-[10px] text-slate-500">Informe a combinação exata do pedido para variantes com embalagens diferentes; sem correspondência, vale a dimensão geral acima.</span>
                          </div>
                          <button
                            type="button"
                            onClick={() => setVariantPackageDrafts((current) => [...current, emptyVariantPackage(`variant-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`)])}
                            className="rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-[10px] font-bold text-emerald-800 hover:bg-emerald-100"
                          >
                            Adicionar variante
                          </button>
                        </div>
                        {variantPackageDrafts.map((entry) => (
                          <div key={entry.key} className="grid grid-cols-1 sm:grid-cols-4 xl:grid-cols-7 gap-2 rounded-lg border border-slate-200 bg-white p-2">
                            {(['cor', 'variacao'] as const).map((variantField) => (
                              <div key={variantField} className="space-y-1">
                                <label className="block text-[10px] font-mono uppercase text-slate-500">{variantField === 'cor' ? 'Cor (opcional)' : 'Variação (opcional)'}</label>
                                <input
                                  type="text"
                                  value={entry[variantField]}
                                  onChange={(event) => setVariantPackageDrafts((current) => current.map((row) => row.key === entry.key ? { ...row, [variantField]: event.target.value } : row))}
                                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2 py-2 text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
                                />
                              </div>
                            ))}
                            {(['comprimento', 'largura', 'altura'] as const).map((dimension) => (
                              <div key={dimension} className="space-y-1">
                                <label className="block text-[10px] font-mono uppercase text-slate-500">{dimension}</label>
                                <input
                                  type="text"
                                  inputMode="decimal"
                                  placeholder="0,0"
                                  value={entry[dimension]}
                                  onChange={(event) => setVariantPackageDrafts((current) => current.map((row) => row.key === entry.key ? { ...row, [dimension]: event.target.value } : row))}
                                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2 py-2 text-xs font-mono text-slate-800 focus:border-emerald-600 focus:outline-none"
                                />
                              </div>
                            ))}
                            <div className="space-y-1">
                              <label className="block text-[10px] font-mono uppercase text-slate-500">Unidade</label>
                              <select
                                value={entry.unidade}
                                onChange={(event) => setVariantPackageDrafts((current) => current.map((row) => row.key === entry.key ? { ...row, unidade: event.target.value as 'mm' | 'cm' | 'm' | '' } : row))}
                                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2 py-2 text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
                              >
                                <option value="">Selecione</option><option value="mm">mm</option><option value="cm">cm</option><option value="m">m</option>
                              </select>
                            </div>
                            <div className="flex items-end">
                              <button type="button" onClick={() => setVariantPackageDrafts((current) => current.filter((row) => row.key !== entry.key))} className="w-full rounded-md border border-red-200 px-2 py-2 text-[10px] font-bold text-red-600 hover:bg-red-50">Remover</button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Descrição / Observações */}
                    <div className="space-y-1 md:col-span-2">
                      <label className="block text-xs font-mono uppercase text-slate-500">Especificações Técnicas / Descrição</label>
                      <input 
                        type="text"
                        placeholder="Ex: Medida 1/2 polegada, embalagem de papelão..."
                        value={form.descricao || ''}
                        onChange={(e) => setForm({ ...form, descricao: e.target.value })}
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2 text-xs focus:outline-none focus:border-emerald-600 focus:bg-white text-slate-800"
                      />
                    </div>

                    {/* Ativo */}
                    <div className="flex items-center gap-2 pt-6 pl-2">
                      <input 
                        type="checkbox"
                        id="ativo"
                        checked={form.ativo !== false}
                        onChange={(e) => setForm({ ...form, ativo: e.target.checked })}
                        className="w-4 h-4 text-emerald-600 focus:ring-emerald-500 border-slate-300 rounded cursor-pointer"
                      />
                      <label htmlFor="ativo" className="text-xs font-mono uppercase text-slate-600 cursor-pointer select-none">Disponível para venda (Ativo)</label>
                    </div>

                  </div>
                </form>
              </div>

              {/* Modal Footer */}
              <div className="px-6 py-4 border-t border-slate-100 bg-slate-50 flex justify-end gap-3 shrink-0">
                <button 
                  type="button"
                  onClick={() => { resetForm(); setIsFormExpanded(false); }}
                  disabled={isSavingProduct}
                  className="px-4 py-2 border border-slate-200 text-slate-600 rounded-lg text-xs font-medium hover:bg-slate-50 cursor-pointer disabled:cursor-wait disabled:opacity-60"
                >
                  Cancelar
                </button>
                <button 
                  type="button"
                  onClick={() => {
                    const formElem = document.getElementById('prod-form-elem') as HTMLFormElement;
                    if (formElem) formElem.requestSubmit();
                  }}
                  disabled={isProcessingPhoto || isSavingProduct}
                  className="bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 text-white px-5 py-2 rounded-lg text-xs font-bold transition-all shadow-sm cursor-pointer disabled:cursor-wait"
                >
                  {isSavingProduct ? 'Salvando…' : editingId ? 'Salvar Alterações' : 'Cadastrar Produto'}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Busca e Lista de Produtos */}
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h4 className="font-serif font-bold text-base text-slate-700">Catálogo de Produtos ({produtosFiltrados.length})</h4>
          
          <div className="flex items-center gap-2 flex-wrap">
            {userPermissions.verProdutos && <ListExportButtons
              tab="produtos"
              title="Produtos"
              sheetName="Produtos"
              columns={productListExportColumns}
              rows={mapProductListExportRows(produtosFiltrados, representadas)}
            />}
            {/* Toggle de Filtros */}
            <button
              onClick={() => setIsFiltersExpanded(!isFiltersExpanded)}
              className={`bg-white border text-slate-700 px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer shadow-xs ${
                isFiltersExpanded ? 'border-emerald-500 text-emerald-700 bg-emerald-50/20' : 'border-slate-200 hover:bg-slate-50'
              }`}
            >
              <span>Filtros e Busca</span>
              {isFiltersExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>

        {/* Filtros Colapsáveis */}
        <AnimatePresence>
          {isFiltersExpanded && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.2 }}
              className="overflow-hidden"
            >
              <div className="bg-white rounded-xl border border-slate-200 p-4 grid grid-cols-1 sm:grid-cols-2 gap-3 shadow-xs">
                {/* Filtro por Representada */}
                <div>
                  <label className="block text-[10px] font-extrabold text-slate-400 uppercase tracking-wider mb-1">Filtrar por Fábrica</label>
                  <select
                    value={selectedRepFilter}
                    onChange={(e) => setSelectedRepFilter(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 text-xs text-slate-600 focus:outline-none focus:border-emerald-600 focus:bg-white font-bold"
                  >
                    <option value="all">Todas as Representadas</option>
                    {representadas.map(rep => (
                      <option key={rep.id} value={rep.id}>{rep.nomeFantasia}</option>
                    ))}
                  </select>
                </div>

                {/* Caixa de Busca */}
                <div>
                  <label className="block text-[10px] font-extrabold text-slate-400 uppercase tracking-wider mb-1">Pesquisar por Código/Nome</label>
                  <div className="relative w-full">
                    <span className="absolute inset-y-0 left-0 flex items-center pl-3 pointer-events-none text-slate-400">
                      <Search className="w-3.5 h-3.5" />
                    </span>
                    <input 
                      type="text"
                      placeholder="Buscar por código, nome..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg pl-9 pr-3 py-1.5 text-xs focus:outline-none focus:border-emerald-600 focus:bg-white text-slate-800 font-bold"
                    />
                  </div>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {produtosFiltrados.length === 0 ? (
          <div className="bg-white border border-slate-200/60 rounded-xl p-8 text-center text-slate-500 shadow-xs flex flex-col items-center justify-center gap-2">
            <AlertCircle className="w-8 h-8 text-slate-300" />
            <p className="text-xs">Nenhum produto encontrado com os filtros selecionados.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {produtosFiltrados.map((prod) => {
              const rep = representadas.find(r => r.id === prod.representadaId);
              return (
                <div 
                  key={prod.id}
                  className={`bg-white rounded-xl border p-4 shadow-xs transition-all flex flex-col justify-between hover:shadow-md ${
                    prod.ativo ? 'border-slate-200' : 'border-slate-200 opacity-60 bg-slate-50/50'
                  }`}
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-mono font-bold bg-slate-100 text-slate-600 px-2 py-0.5 rounded uppercase">
                        {prod.codigo}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <span className={`text-[9px] font-bold font-mono uppercase px-1.5 py-0.5 rounded ${
                          prod.ativo 
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-150' 
                            : 'bg-slate-150 text-slate-500 border border-slate-200'
                        }`}>
                          {prod.ativo ? 'Ativo' : 'Inativo'}
                        </span>
                      </div>
                    </div>

                    <div>
                      {prod.fotoUrl && (
                        <img
                          src={prod.fotoUrl}
                          alt={`Foto de ${prod.nome}`}
                          className="mb-2 h-20 w-20 rounded-lg border border-slate-200 bg-white object-contain"
                        />
                      )}
                      <h5 className="font-serif font-bold text-sm text-slate-900 leading-snug">{prod.nome}</h5>
                      <div className="flex items-center gap-1 mt-1 text-slate-500 text-xs">
                        <Building2 className="w-3 h-3 text-slate-400 shrink-0" />
                        <span className="truncate">Fábrica: <strong>{rep ? rep.nomeFantasia : 'N/A'}</strong></span>
                      </div>
                      
                      {(prod.cor || prod.variacao) && (
                        <div className="flex gap-2 mt-1.5 text-[10px] font-mono text-slate-500">
                          {prod.cor && <span className="bg-slate-100 px-1.5 py-0.5 rounded">Cores: {prod.cor}</span>}
                          {prod.variacao && <span className="bg-slate-100 px-1.5 py-0.5 rounded">Vars: {prod.variacao}</span>}
                        </div>
                      )}
                      
                      {prod.descricao && (
                        <p className="text-slate-400 text-[11px] mt-1 line-clamp-2 italic leading-relaxed">
                          "{prod.descricao}"
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center justify-between border-t border-slate-100 pt-3 mt-3">
                    <div className="text-left">
                      <span className="text-[10px] text-slate-400 font-mono block uppercase">Preço / Unid</span>
                      <div className="flex items-baseline gap-1">
                        <strong className="text-slate-900 text-sm font-extrabold">{formatarMoeda(prod.precoVenda)}</strong>
                        <span className="text-slate-400 text-[10px] font-mono">/ {prod.unidade}</span>
                      </div>
                    </div>

                    {userPermissions.editarProdutos && <div className="flex gap-1">
                      <button 
                        onClick={() => handleEditClick(prod)}
                        className="p-1.5 text-slate-500 hover:text-emerald-700 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer"
                        title="Editar Produto"
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>
                      <button 
                        onClick={() => handleDeleteClick(prod.id, prod.nome)}
                        className="p-1.5 text-slate-500 hover:text-red-700 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer"
                        title="Remover Produto"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

