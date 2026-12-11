import React, { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Pedido, Cliente, Representada, OrderItem, PedidoStatus, Produto } from '../types';
import { formatarMoeda, formatarData, calcularParcelas, formatarTipoFaturamento, formatUserNameClean, getUserPermissions } from '../utils';
import { Plus, Trash2, Edit3, Eye, FileText, Check, Percent, AlertCircle, ShoppingCart, Mail, Send, Printer, Loader2, Download, MessageCircle, ChevronDown, SlidersHorizontal, ChevronUp, Sparkles, Calendar, Truck } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import CatalogViewerModal from './CatalogViewerModal';
import { getPdfFromIndexedDB } from '../lib/pdfStorage';
import { auth } from '../firebase';
import { fiscalDemoEnabled } from '../firebase-app';
import { RESALE } from '../fiscalSimulation';
import FiscalSimulationPanel from './FiscalSimulationPanel';
import type { OrderTextDraft } from '../orderTextDraft';
import { buildOrderEmailGreeting, buildOrderEmailMailtoUrl, createOrderEmailPayload, fetchAuthorizedOrderPdf, measureSerializedRequestBytes, MAX_ORDER_EMAIL_REQUEST_BYTES, orderEmailSendFailureMessage, safeOrderEmailPdfFilename } from '../orderEmailClientLogic.mjs';
import { buildOrderItemFromProduct, findEquivalentCatalogProduct, getCatalogSearchMatches, matchesSearch, suggestCatalogProductCode } from '../productCatalogLogic.mjs';
import { buildOrderFreightFields, calculateOrderFreightValue, calculateOrderTotal, formatOrderFreightCopyText, getOrderFreightInputValue, getOrderFreightModeLabel, type OrderFreightOption } from '../orderFreightLogic';
import { shouldShowRepresentadaEmailInOrderCopy } from '../orderCopyLogic';
import { buildOrderCubageFields, calculateOrderCubage, formatVolumeM3, MANUAL_CUBAGE_VALIDATION_MESSAGE, parseBrazilianDecimal } from '../orderCubageLogic.mjs';

const normalizeSearchText = (value: string) =>
  value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

function PrintPortal({ children }: { children: React.ReactNode }) {
  return createPortal(children, document.body);
}

interface SearchableSelectProps {
  options: { id: string; label: string; sublabel?: string; obs?: string; searchKeys?: string[] }[];
  value: string;
  onChange: (id: string) => void;
  placeholder: string;
  disabled?: boolean;
  renderSearchAction?: (query: string, filteredCount: number, closeSearch: (preserveQuery?: boolean) => void) => React.ReactNode;
}

function SearchableSelect({
  options,
  value,
  onChange,
  placeholder,
  disabled = false,
  renderSearchAction,
}: SearchableSelectProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [search, setSearch] = useState('');
  const preserveQueryOnClose = useRef(false);
  
  const selectedOption = options.find(o => o.id === value);
  const selectedLabel = selectedOption?.label;
  
  useEffect(() => {
    if (!isOpen) {
      if (preserveQueryOnClose.current) {
        preserveQueryOnClose.current = false;
        return;
      }
      setSearch(selectedLabel || '');
    }
  }, [isOpen, selectedLabel]);

  const closeSearch = (preserveQuery = false) => {
    preserveQueryOnClose.current = preserveQuery;
    setIsOpen(false);
  };

  const filtered = options.filter(o =>
    matchesSearch(search, [o.label, o.sublabel, o.obs, ...(o.searchKeys || [])])
  );

  return (
    <div className="relative w-full">
      <div className="relative flex items-center">
        <input
          type="text"
          placeholder={placeholder}
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            if (!isOpen) setIsOpen(true);
          }}
          onFocus={() => {
            if (!disabled) setIsOpen(true);
          }}
          disabled={disabled}
          className={`w-full bg-slate-50 border border-slate-200 rounded-lg pl-3 pr-8 py-2 text-xs focus:outline-none focus:border-emerald-600 focus:bg-white text-slate-800 font-bold ${
            disabled ? 'opacity-60 cursor-not-allowed' : 'cursor-text'
          }`}
        />
        <div className="absolute right-2.5 pointer-events-none text-slate-400">
          <ChevronDown className="w-3.5 h-3.5" />
        </div>
      </div>

      {isOpen && !disabled && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setIsOpen(false)} />
          <ul className="absolute left-0 right-0 mt-1 max-h-56 overflow-y-auto bg-white border border-slate-200 rounded-lg shadow-lg z-50 divide-y divide-slate-100">
            {filtered.length === 0 ? (
              <li className="p-3 text-xs text-slate-400 italic text-center">Nenhum resultado encontrado</li>
            ) : (
              filtered.map(opt => (
                <li
                  key={opt.id}
                  onClick={() => {
                    onChange(opt.id);
                    setIsOpen(false);
                  }}
                  className={`p-2.5 text-xs text-left cursor-pointer hover:bg-slate-50 transition-colors ${
                    opt.id === value ? 'bg-slate-50 text-emerald-700 font-extrabold' : 'text-slate-700'
                  }`}
                >
                  <div className="font-bold">{opt.label}</div>
                  {opt.sublabel && <div className="text-[10px] text-slate-400 font-normal mt-0.5">{opt.sublabel}</div>}
                  {opt.obs && <div className="text-[10px] text-emerald-600 font-medium font-mono mt-0.5">💡 {opt.obs}</div>}
                </li>
              ))
            )}
            {renderSearchAction?.(search, filtered.length, closeSearch)}
          </ul>
        </>
      )}
    </div>
  );
}

interface NewOrderProductDraft {
  nome: string;
  codigo: string;
  cor: string;
  variacao: string;
  preco: string;
  quantidade: string;
}

interface PedidosTabProps {
  pedidos: Pedido[];
  clientes: Cliente[];
  representadas: Representada[];
  produtos: Produto[];
  activePedidoToEdit: Pedido | null;
  onClearActiveEdit: () => void;
  onAdd: (pedido: Pedido) => void | Promise<void>;
  onEdit: (pedido: Pedido) => void | Promise<void>;
  onApproveFiscalResale: (id: string) => Promise<void>;
  onDelete: (id: string) => void;
  empresaRepresentacao?: any;
  currentUser?: any;
  onCreateProductForOrder?: (product: Omit<Produto, 'id' | 'empresaRepresentacaoId'>) => Promise<{ product: Produto; created: boolean }>;
}

export default function PedidosTab({
  pedidos,
  clientes,
  representadas,
  produtos,
  activePedidoToEdit,
  onClearActiveEdit,
  onAdd,
  onEdit,
  onApproveFiscalResale,
  onDelete,
  empresaRepresentacao,
  currentUser,
  onCreateProductForOrder,
}: PedidosTabProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const userPermissions = getUserPermissions(currentUser);
  const [activeCatalogViewer, setActiveCatalogViewer] = useState<{ url: string; title: string; filename?: string } | null>(null);
  const [isOrderTextDraftOpen, setIsOrderTextDraftOpen] = useState(false);
  const [orderText, setOrderText] = useState('');
  const [parsedOrderTextDraft, setParsedOrderTextDraft] = useState<OrderTextDraft | null>(null);
  const [isParsingOrderText, setIsParsingOrderText] = useState(false);
  const [orderTextDraftError, setOrderTextDraftError] = useState('');
  const [operationType, setOperationType] = useState<Pedido['operationType']>('representacao');
  const [fiscalOperatorAllowed, setFiscalOperatorAllowed] = useState(false);
  const [isApprovingResaleId, setIsApprovingResaleId] = useState<string | null>(null);
  const [fiscalAccessError, setFiscalAccessError] = useState('');
  const [activeFiscalPanelOrderId, setActiveFiscalPanelOrderId] = useState<string | null>(null);

  useEffect(() => {
    if (!fiscalDemoEnabled || !auth.currentUser) {
      setFiscalOperatorAllowed(false);
      return;
    }
    const controller = new AbortController();
    void auth.currentUser.getIdToken().then(async (token) => {
      const response = await fetch('/api/fiscal-demo/access', {
        signal: controller.signal,
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!response.ok) throw new Error('Não foi possível confirmar o acesso fiscal local.');
      const payload = await response.json() as { allowed?: boolean };
      if (!controller.signal.aborted) setFiscalOperatorAllowed(payload.allowed === true);
    }).catch(() => {
      if (!controller.signal.aborted) setFiscalOperatorAllowed(false);
    });
    return () => controller.abort();
  }, [currentUser?.id]);

  const handleOpenCatalog = async (rep: Representada) => {
    let url = rep.catalogoUrl;
    if (!url || url.startsWith('indexeddb:')) {
      const stored = await getPdfFromIndexedDB(rep.id);
      if (stored) url = stored;
    }
    if (url) {
      setActiveCatalogViewer({
        url,
        title: rep.nomeFantasia,
        filename: rep.catalogoNome || 'Catálogo.pdf'
      });
    } else {
      alert('Catálogo PDF não encontrado para esta fábrica.');
    }
  };
  
  // Collapsible Filters
  const [isFiltersExpanded, setIsFiltersExpanded] = useState(false);
  const [printPedido, setPrintPedido] = useState<Pedido | null>(null);
  
  // Search & Filter state
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('Todos');
  const [filterDataDe, setFilterDataDe] = useState<string>('');
  const [filterDataAte, setFilterDataAte] = useState<string>('');
  const [filterRepresentadaId, setFilterRepresentadaId] = useState<string>('Todos');

  // Form states
  const [numeroPedido, setNumeroPedido] = useState('');
  const [clienteId, setClienteId] = useState('');
  const [representadaId, setRepresentadaId] = useState('');
  const [dataPedido, setDataPedido] = useState(new Date().toISOString().split('T')[0]);
  const [itens, setItens] = useState<OrderItem[]>([]);
  const [comissaoPercentual, setComissaoPercentual] = useState<number>(5);
  const [status, setStatus] = useState<PedidoStatus>('Pendente');
  const [observacoes, setObservacoes] = useState('');
  const [condicoesPagamento, setCondicoesPagamento] = useState('');

  // Billing & Freight form states
  const [tipoFaturamento, setTipoFaturamento] = useState<string>('Nf 100%');
  const [percentualNfPauta, setPercentualNfPauta] = useState<number | ''>('');
  const [opcaoFrete, setOpcaoFrete] = useState<OrderFreightOption>('nenhum');
  const [tipoFrete, setTipoFrete] = useState<'FOB' | 'CIF' | 'Sem Frete'>('FOB');
  const [percentualFrete, setPercentualFrete] = useState<number | ''>('');
  const [valorFreteInput, setValorFreteInput] = useState<number | ''>('');
  const [freteSomarNoTotal, setFreteSomarNoTotal] = useState<boolean>(true);
  const [cubagemModo, setCubagemModo] = useState<'' | 'manual' | 'calculado'>('');
  const [volumeCubagemInput, setVolumeCubagemInput] = useState('');
  const [cubagemNeedsRecalculation, setCubagemNeedsRecalculation] = useState(false);
  const [cubagemError, setCubagemError] = useState('');
  const [cubagemMessage, setCubagemMessage] = useState('');

  // Item form states
  const [selectedProdutoId, setSelectedProdutoId] = useState('');
  const [itemCodigo, setItemCodigo] = useState('');
  const [itemDescricao, setItemDescricao] = useState('');
  const [itemCor, setItemCor] = useState('');
  const [itemVariacao, setItemVariacao] = useState('');
  const [itemQuantidade, setItemQuantidade] = useState<number | ''>('');
  const [itemPreco, setItemPreco] = useState<number>(0);
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [isProductCreateOpen, setIsProductCreateOpen] = useState(false);
  const [isCreatingOrderProduct, setIsCreatingOrderProduct] = useState(false);
  const [orderProductCreateError, setOrderProductCreateError] = useState('');
  const [newOrderProductDraft, setNewOrderProductDraft] = useState<NewOrderProductDraft | null>(null);

  const markCubageStaleAfterItemChange = () => {
    if (cubagemModo === 'calculado') {
      setCubagemNeedsRecalculation(true);
      setCubagemMessage('Os itens mudaram desde o último cálculo. Recalcule para atualizar o volume salvo.');
      setCubagemError('');
    }
  };

  // Recommendations logic based on client + represented purchase history
  const recomendacoes = useMemo(() => {
    if (!clienteId || !representadaId) return [];

    // Filter past orders for this customer and represented supplier
    const pedidosPassados = pedidos.filter(
      p => p.clienteId === clienteId && p.representadaId === representadaId && p.status !== 'Cancelado'
    );

    // Aggregate items bought to find popular ones
    const itemAgregado: { 
      [key: string]: { 
        count: number; 
        totalQty: number; 
        precoUnitario: number; 
        cor?: string; 
        variacao?: string; 
        produtoId?: string; 
        descricao: string;
      } 
    } = {};

    pedidosPassados.forEach(p => {
      p.itens.forEach(it => {
        const key = `${it.descricao.toLowerCase()}::${(it.cor || '').toLowerCase()}::${(it.variacao || '').toLowerCase()}`;
        if (!itemAgregado[key]) {
          // Find matching product in products list by description
          const matchingProd = produtos.find(
            prod => prod.nome.toLowerCase() === it.descricao.toLowerCase() && prod.representadaId === representadaId
          );
          itemAgregado[key] = {
            count: 0,
            totalQty: 0,
            precoUnitario: it.precoUnitario,
            cor: it.cor,
            variacao: it.variacao,
            produtoId: matchingProd?.id,
            descricao: it.descricao
          };
        }
        itemAgregado[key].count += 1;
        itemAgregado[key].totalQty += it.quantidade;
      });
    });

    return Object.values(itemAgregado)
      .sort((a, b) => b.count - a.count || b.totalQty - a.totalQty)
      .slice(0, 4); // Keep top 4 recommendations
  }, [clienteId, representadaId, pedidos, produtos]);

  // Find selected client inactivity info for order form warning
  const selectedClienteInfo = useMemo(() => {
    if (!clienteId) return null;
    const cli = clientes.find(c => c.id === clienteId);
    if (!cli) return null;

    const clientPedidos = pedidos.filter(p => p.clienteId === cli.id && p.status !== 'Cancelado');
    const sortedOrders = [...clientPedidos].sort((a, b) => a.dataPedido.localeCompare(b.dataPedido));
    let mediaDiasEntreCompras = 0;
    if (sortedOrders.length >= 2) {
      let totalDiffDays = 0;
      for (let i = 1; i < sortedOrders.length; i++) {
        const datePrev = new Date(sortedOrders[i - 1].dataPedido).getTime();
        const dateCurr = new Date(sortedOrders[i].dataPedido).getTime();
        const diffTime = Math.abs(dateCurr - datePrev);
        const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
        totalDiffDays += diffDays;
      }
      mediaDiasEntreCompras = Math.round(totalDiffDays / (sortedOrders.length - 1));
    } else if (sortedOrders.length === 1) {
      mediaDiasEntreCompras = 90; // Default threshold of 90 days if only 1 purchase
    }

    let daysSinceLast = 0;
    let isOverdue = false;
    if (sortedOrders.length > 0) {
      const lastOrderDateStr = sortedOrders[sortedOrders.length - 1].dataPedido;
      const lastPurchaseTime = new Date(lastOrderDateStr).getTime();
      const todayTime = new Date().getTime();
      daysSinceLast = Math.max(0, Math.ceil((todayTime - lastPurchaseTime) / (1000 * 60 * 60 * 24)));
      isOverdue = mediaDiasEntreCompras > 0 && daysSinceLast > mediaDiasEntreCompras;
    }

    return {
      isOverdue,
      daysSinceLast,
      mediaDiasEntreCompras,
      totalPedidos: clientPedidos.length
    };
  }, [clienteId, pedidos, clientes]);

  const [validationError, setValidationError] = useState<string | null>(null);

  // Modal and Email states
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [emailPedido, setEmailPedido] = useState<Pedido | null>(null);
  const [emailRecipient, setEmailRecipient] = useState('');
  const [emailSubject, setEmailSubject] = useState('');
  const [emailBody, setEmailBody] = useState('');
  const [isSendingEmail, setIsSendingEmail] = useState(false);
  const [emailSuccess, setEmailSuccess] = useState(false);
  const [emailFallbackOpened, setEmailFallbackOpened] = useState(false);
  const [emailFallbackLocked, setEmailFallbackLocked] = useState(false);
  const [emailFallbackDraftBlocked, setEmailFallbackDraftBlocked] = useState(false);
  const [emailFallbackMessage, setEmailFallbackMessage] = useState('');
  const [emailFallbackDownloadError, setEmailFallbackDownloadError] = useState('');
  const [isDownloadingEmailPdf, setIsDownloadingEmailPdf] = useState(false);
  const [downloadingOrderPdfId, setDownloadingOrderPdfId] = useState<string | null>(null);
  const [orderPdfDownloadError, setOrderPdfDownloadError] = useState<{ orderId: string; message: string } | null>(null);
  const [emailMarkWarning, setEmailMarkWarning] = useState('');
  const [recipientType, setRecipientType] = useState<'cliente' | 'fornecedor' | 'ambos'>('cliente');
  const [whatsappModalPedido, setWhatsappModalPedido] = useState<Pedido | null>(null);
  const [whatsappOpened, setWhatsappOpened] = useState(false);

  // Load order for editing if triggered from props
  useEffect(() => {
    if (activePedidoToEdit) {
      handleLoadForEdit(activePedidoToEdit);
      onClearActiveEdit(); // Clear parent trigger
    }
  }, [activePedidoToEdit]);

  // Helper to auto generate sequential order numbers in format: PED-CLIENTE-0001-YEAR
  const handleAutoGenerateOrderNumber = () => {
    const selectedCliente = clientes.find(c => c.id === clienteId);
    const clientName = selectedCliente?.nomeFantasia || selectedCliente?.razaoSocial || '';
    
    const suffixes = ['ltda', 'me', 'epp', 'sa', 's/a', 'eireli', 'comercial', 'representacoes', 'industria', 'e', 'de', 'para', 'do', 'da'];
    const words = clientName
      .toLowerCase()
      .split(/[^a-zA-Z0-9]+/)
      .filter(w => w && !suffixes.includes(w));
    
    let abr = words.slice(0, 2).join('-').toUpperCase();
    if (!abr && clientName) {
      abr = clientName.replace(/[^a-zA-Z0-9]/g, '').substring(0, 10).toUpperCase();
    }
    if (!abr) abr = 'CLIENTE';
    
    const year = dataPedido ? dataPedido.split('-')[0] : new Date().getFullYear().toString();
    
    // Find highest sequence among ALL orders in the system across ALL clients
    let maxSeq = 0;
    pedidos.forEach(p => {
      if (!p.numeroPedido) return;
      // Match pattern like PED-CLIENTE-001 or PED-CLIENTE-0001-2026 or PED-001
      const match = p.numeroPedido.match(/PED-(?:.+?-)?(\d+)(?:-\d{4})?$/i);
      if (match) {
        const pSeq = parseInt(match[1], 10);
        if (!isNaN(pSeq) && pSeq > maxSeq && pSeq < 100000) {
          maxSeq = pSeq;
        }
      } else {
        // Fallback for custom or legacy order numbers
        const digits = p.numeroPedido.match(/(\d+)/g);
        if (digits) {
          digits.forEach(dStr => {
            const val = parseInt(dStr, 10);
            if (!isNaN(val) && val > maxSeq && val < 90000 && dStr !== year) {
              maxSeq = val;
            }
          });
        }
      }
    });
    
    const nextSeq = maxSeq + 1;
    const seqStr = String(nextSeq).padStart(3, '0');
    
    setNumeroPedido(`PED-${abr}-${seqStr}`);
  };

  // Automatically trigger code generation for new orders if client is selected and number is empty or formatted
  useEffect(() => {
    if (!editingId && clienteId && (numeroPedido === '' || numeroPedido.startsWith('PEDIDO-') || numeroPedido.startsWith('PED-'))) {
      handleAutoGenerateOrderNumber();
    }
  }, [clienteId, dataPedido, editingId]);

  // Auto sync default client billing option (Nota Fiscal vs Notinha) when customer is selected
  const handleClienteChange = (id: string) => {
    setClienteId(id);
    if (!editingId) {
      const cliSelected = clientes.find(c => c.id === id);
      if (cliSelected?.tipoFaturamento) {
        setTipoFaturamento(cliSelected.tipoFaturamento);
      } else {
        setTipoFaturamento('Nf 100%');
      }
    }
  };

  const handleParseOrderText = async () => {
    setOrderTextDraftError('');
    setParsedOrderTextDraft(null);
    if (!orderText.trim()) {
      setOrderTextDraftError('Cole o texto do pedido recebido por WhatsApp.');
      return;
    }
    if (orderText.trim().length > 8000) {
      setOrderTextDraftError('O texto deve ter até 8.000 caracteres.');
      return;
    }
    const firebaseUser = auth.currentUser;
    if (!firebaseUser) {
      setOrderTextDraftError('Sua sessão expirou. Entre novamente para continuar.');
      return;
    }

    setIsParsingOrderText(true);
    try {
      const token = await firebaseUser.getIdToken();
      const response = await fetch('/api/orders/parse-text', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ text: orderText.trim() }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Não foi possível interpretar o texto.');
      setParsedOrderTextDraft(result.draft as OrderTextDraft);
    } catch (error) {
      setOrderTextDraftError(error instanceof Error ? error.message : 'Falha ao gerar rascunho.');
    } finally {
      setIsParsingOrderText(false);
    }
  };

  const handleApplyOrderTextDraft = () => {
    if (!parsedOrderTextDraft) return;
    const clean = (value: string) => normalizeSearchText(value);
    const digits = (value: string) => value.replace(/\D/g, '');
    const requestedDocument = digits(parsedOrderTextDraft.clienteDocumento || '');
    const clientCandidates = clientes.filter((client) => {
      if (requestedDocument) {
        return digits(client.cnpj) === requestedDocument;
      }
      const requestedName = clean(parsedOrderTextDraft.cliente || '');
      return requestedName && [client.nomeFantasia, client.razaoSocial].some((name) => clean(name) === requestedName);
    });
    const representedCandidates = representadas.filter((represented) => {
      const requestedName = clean(parsedOrderTextDraft.representada || '');
      return requestedName && [represented.nomeFantasia, represented.razaoSocial].some((name) => clean(name) === requestedName);
    });
    const matchedClient = clientCandidates.length === 1 ? clientCandidates[0] : undefined;
    const matchedRepresented = representedCandidates.length === 1 ? representedCandidates[0] : undefined;
    const matchedProducts = parsedOrderTextDraft.itens.map((draftItem) => {
      if (!matchedRepresented) return undefined;
      const requestedCode = clean(draftItem.codigo || '');
      const requestedName = clean(draftItem.produto);
      const candidates = produtos.filter((product) => product.ativo
        && (!matchedRepresented || product.representadaId === matchedRepresented.id)
        && (requestedCode
          ? clean(product.codigo) === requestedCode
          : [product.nome, ...(product.apelidos || [])].some((name) => clean(name) === requestedName)));
      return candidates.length === 1 ? candidates[0] : undefined;
    });

    resetForm();
    setEditingId(null);
    setNumeroPedido(parsedOrderTextDraft.numeroPedido || '');
    setClienteId(matchedClient?.id || '');
    setRepresentadaId(matchedRepresented?.id || '');
    setDataPedido(parsedOrderTextDraft.dataPedido || new Date().toISOString().slice(0, 10));
    setCondicoesPagamento(parsedOrderTextDraft.condicoesPagamento || '');
    setObservacoes(parsedOrderTextDraft.observacoes || '');
    setTipoFaturamento(matchedClient?.tipoFaturamento || 'Nf 100%');
    setComissaoPercentual(matchedRepresented?.comissaoPadrao ?? 5);
    setStatus('Rascunho');
    markCubageStaleAfterItemChange();
    setItens(parsedOrderTextDraft.itens.map((item, index) => {
      const product = matchedProducts[index];
      const price = item.precoUnitario ?? product?.precoVenda ?? 0;
      return {
        id: `item-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 7)}`,
        produtoId: product?.id,
        codigo: item.codigo || product?.codigo || undefined,
        descricao: item.produto,
        cor: item.cor || product?.cor || undefined,
        variacao: item.variacao || product?.variacao || undefined,
        quantidade: item.quantidade,
        precoUnitario: price,
        totalItem: item.quantidade * price,
        fotoUrl: product?.fotoUrl,
      };
    }));
    setValidationError(null);
    setIsFormOpen(true);
    setIsOrderTextDraftOpen(false);
  };

  // Sync default commission % and default freight rule when represented company is selected (only when creating)
  const handleRepresentadaChange = (id: string) => {
    setRepresentadaId(id);
    if (!editingId) {
      const repSelected = representadas.find(r => r.id === id);
      if (repSelected) {
        setComissaoPercentual(repSelected.comissaoPadrao);
        if (repSelected.fretePadraoTipo) {
          setOpcaoFrete(repSelected.fretePadraoTipo);
          if (repSelected.fretePadraoTipo === 'percentual') {
            setPercentualFrete(repSelected.fretePadraoValor || '');
            setValorFreteInput('');
          } else if (repSelected.fretePadraoTipo === 'fixo' || repSelected.fretePadraoTipo === 'manual') {
            setValorFreteInput(repSelected.fretePadraoValor || '');
            setPercentualFrete('');
          } else {
            setPercentualFrete('');
            setValorFreteInput('');
          }
          if (repSelected.freteModalidadePadrao) {
            setTipoFrete(repSelected.freteModalidadePadrao);
          }
        }
      }
    }
  };

  const handleAddItem = (e: React.FormEvent) => {
    e.preventDefault();
    if (!itemDescricao.trim()) {
      alert('Preencha a descrição do produto.');
      return;
    }
    const qty = typeof itemQuantidade === 'number' ? itemQuantidade : parseInt(itemQuantidade) || 0;
    if (qty <= 0) {
      alert('A quantidade do item deve ser maior que zero.');
      return;
    }
    if (itemPreco < 0) {
      alert('O preço unitário não pode ser negativo.');
      return;
    }

    if (editingItemId) {
      markCubageStaleAfterItemChange();
      setItens(itens.map(it => it.id === editingItemId ? {
        ...it,
        produtoId: selectedProdutoId || it.produtoId,
        codigo: itemCodigo.trim() || undefined,
        descricao: itemDescricao.trim(),
        cor: itemCor.trim() || undefined,
        variacao: itemVariacao.trim() || undefined,
        quantidade: qty,
        precoUnitario: itemPreco,
        totalItem: qty * itemPreco
      } : it));
    } else {
      markCubageStaleAfterItemChange();
      const novoItem: OrderItem = {
        id: `item-${Date.now()}-${Math.random().toString(36).substring(5)}`,
        produtoId: selectedProdutoId || undefined,
        codigo: itemCodigo.trim() || undefined,
        descricao: itemDescricao.trim(),
        cor: itemCor.trim() || undefined,
        variacao: itemVariacao.trim() || undefined,
        quantidade: qty,
        precoUnitario: itemPreco,
        totalItem: qty * itemPreco
      };
      setItens([...itens, novoItem]);
    }

    setSelectedProdutoId('');
    setItemCodigo('');
    setItemDescricao('');
    setItemCor('');
    setItemVariacao('');
    setItemQuantidade('');
    setItemPreco(0);
    setEditingItemId(null);
  };

  const handleOpenNewOrderProduct = (term: string) => {
    if (!onCreateProductForOrder || !userPermissions.editarProdutos || !representadaId) return;
    const description = term.trim();
    if (!description) return;

    const selectedRepresentada = representadas.find((item) => item.id === representadaId);
    const tenantId = selectedRepresentada?.empresaRepresentacaoId || empresaRepresentacao?.id || '';
    const suggestedCode = suggestCatalogProductCode(catalogProducts, tenantId, representadaId);
    setNewOrderProductDraft({
      nome: description,
      codigo: suggestedCode,
      cor: itemCor,
      variacao: itemVariacao,
      preco: itemPreco > 0 ? String(itemPreco) : '',
      quantidade: itemQuantidade === '' ? '' : String(itemQuantidade),
    });
    setOrderProductCreateError('');
    setIsProductCreateOpen(true);
  };

  const handleCancelNewOrderProduct = () => {
    setIsProductCreateOpen(false);
    setNewOrderProductDraft(null);
    setOrderProductCreateError('');
  };

  const handleCreateNewOrderProduct = async (event: React.FormEvent) => {
    event.preventDefault();
    if (isCreatingOrderProduct || !newOrderProductDraft || !onCreateProductForOrder) return;

    const description = newOrderProductDraft.nome.trim();
    const priceText = newOrderProductDraft.preco.trim().replace(',', '.');
    const price = Number(priceText);
    const quantity = Number(newOrderProductDraft.quantidade);
    if (!description) {
      setOrderProductCreateError('Informe a descrição do produto.');
      return;
    }
    if (!priceText || !Number.isFinite(price) || price < 0) {
      setOrderProductCreateError('Informe um preço unitário válido.');
      return;
    }
    if (!Number.isInteger(quantity) || quantity <= 0) {
      setOrderProductCreateError('Informe uma quantidade inteira maior que zero.');
      return;
    }
    if (!representadaId) {
      setOrderProductCreateError('Selecione uma representada antes de cadastrar o produto.');
      return;
    }

    setIsCreatingOrderProduct(true);
    setOrderProductCreateError('');
    try {
      const result = await onCreateProductForOrder({
        codigo: newOrderProductDraft.codigo.trim().toUpperCase(),
        nome: description,
        representadaId,
        precoVenda: price,
        unidade: 'Un',
        descricao: '',
        ativo: true,
        cor: newOrderProductDraft.cor.trim() || undefined,
        variacao: newOrderProductDraft.variacao.trim() || undefined,
      });
      const itemId = editingItemId || `item-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const orderItem = buildOrderItemFromProduct(result.product, {
        descricao: result.product.nome,
        cor: newOrderProductDraft.cor,
        variacao: newOrderProductDraft.variacao,
        quantidade: quantity,
        preco: price,
      }, itemId);

      markCubageStaleAfterItemChange();
      setItens((current) => {
        if (editingItemId && current.some((item) => item.id === editingItemId)) {
          return current.map((item) => item.id === editingItemId ? orderItem : item);
        }
        return [...current, orderItem];
      });
      setSelectedProdutoId('');
      setItemCodigo('');
      setItemDescricao('');
      setItemCor('');
      setItemVariacao('');
      setItemQuantidade('');
      setItemPreco(0);
      setEditingItemId(null);
      setIsProductCreateOpen(false);
      setNewOrderProductDraft(null);
      setOrderProductCreateError('');
    } catch (error) {
      setOrderProductCreateError(error instanceof Error
        ? error.message
        : 'Não foi possível cadastrar o produto. Seus dados foram mantidos; tente novamente.');
    } finally {
      setIsCreatingOrderProduct(false);
    }
  };

  const handleEditItemInit = (item: OrderItem) => {
    setEditingItemId(item.id);
    setSelectedProdutoId(item.produtoId || '');
    setItemCodigo(item.codigo || '');
    setItemDescricao(item.descricao);
    setItemCor(item.cor || '');
    setItemVariacao(item.variacao || '');
    setItemQuantidade(item.quantidade);
    setItemPreco(item.precoUnitario);
  };

  const handleRemoveItem = (id: string) => {
    markCubageStaleAfterItemChange();
    setItens(itens.filter(it => it.id !== id));
  };

  const resetForm = () => {
    setEditingId(null);
    setOperationType('representacao');
    setNumeroPedido('');
    setClienteId('');
    setRepresentadaId('');
    setDataPedido(new Date().toISOString().split('T')[0]);
    setItens([]);
    setComissaoPercentual(5);
    setStatus('Pendente');
    setObservacoes('');
    setCondicoesPagamento('');
    setSelectedProdutoId('');
    setItemCodigo('');
    setItemDescricao('');
    setItemCor('');
    setItemVariacao('');
    setItemQuantidade('');
    setItemPreco(0);
    setTipoFaturamento('Nf 100%');
    setPercentualNfPauta('');
    setOpcaoFrete('nenhum');
    setTipoFrete('FOB');
    setPercentualFrete('');
    setValorFreteInput('');
    setFreteSomarNoTotal(true);
    setCubagemModo('');
    setVolumeCubagemInput('');
    setCubagemNeedsRecalculation(false);
    setCubagemError('');
    setCubagemMessage('');
    setValidationError(null);
    setIsFormOpen(false);
  };

  const handleLoadForEdit = (p: Pedido) => {
    setEditingId(p.id);
    setOperationType(p.operationType || 'representacao');
    setNumeroPedido(p.numeroPedido);
    setClienteId(p.clienteId);
    setRepresentadaId(p.representadaId);
    setDataPedido(p.dataPedido);
    setItens(p.itens || []);
    setComissaoPercentual(p.comissaoPercentual);
    setStatus(p.status);
    setObservacoes(p.observacoes || '');
    setCondicoesPagamento(p.condicoesPagamento || '');
    const cliOfOrder = clientes.find(c => c.id === p.clienteId);
    setTipoFaturamento(p.tipoFaturamento || cliOfOrder?.tipoFaturamento || 'Nf 100%');
    setPercentualNfPauta(p.percentualNfPauta !== undefined && p.percentualNfPauta !== null ? p.percentualNfPauta : '');
    setOpcaoFrete(p.opcaoFrete || 'nenhum');
    setTipoFrete(p.tipoFrete || 'FOB');
    setPercentualFrete(p.percentualFrete !== undefined ? p.percentualFrete : '');
    setValorFreteInput(getOrderFreightInputValue(p));
    setFreteSomarNoTotal(p.freteSomarNoTotal !== undefined ? p.freteSomarNoTotal : true);
    setCubagemModo(p.cubagemModo || '');
    setVolumeCubagemInput(p.volumeTotalM3 !== undefined ? String(p.volumeTotalM3).replace('.', ',') : '');
    setCubagemNeedsRecalculation(false);
    setCubagemError('');
    setCubagemMessage(p.volumeTotalM3 !== undefined ? 'Volume salvo do pedido. Ele não muda com alterações no catálogo até um recálculo explícito.' : '');
    setValidationError(null);
    setIsFormOpen(true);
  };

  const buildOrderCopyItemsText = (items: OrderItem[]) => {
    return items.map(it => {
      let line = '- ';
      if (it.codigo) {
        line += `[${it.codigo}] `;
      }
      line += `${it.descricao}`;
      if (it.cor) {
        line += ` | Cor: ${it.cor}`;
      }
      if (it.variacao) {
        line += ` | Var: ${it.variacao}`;
      }
      line += `: ${it.quantidade}x ${formatarMoeda(it.precoUnitario)} = ${formatarMoeda(it.totalItem)}`;
      return line;
    }).join('\n');
  };

  const getOrderItemPhoto = (item: OrderItem) => {
    const productById = item.produtoId ? produtos.find(product => product.id === item.produtoId) : undefined;
    const normalizedCode = item.codigo ? normalizeSearchText(item.codigo) : '';
    const productByCode = normalizedCode
      ? produtos.find(product => normalizeSearchText(product.codigo) === normalizedCode)
      : undefined;
    const normalizedName = normalizeSearchText(item.descricao);
    const productByName = produtos.find(product => normalizeSearchText(product.nome) === normalizedName);
    return item.fotoUrl || productById?.fotoUrl || productByCode?.fotoUrl || productByName?.fotoUrl || '';
  };

  const getPedidoWithPhotos = (pedido: Pedido): Pedido => ({
    ...pedido,
    itens: pedido.itens.map(item => ({ ...item, fotoUrl: getOrderItemPhoto(item) || undefined }))
  });

  const markPedidoAsSent = async (pedido: Pedido, channel: 'E-mail' | 'WhatsApp') => {
    const currentPedido = pedidos.find(existing => existing.id === pedido.id) || pedido;
    await onEdit({
      ...currentPedido,
      foiEnviado: true,
      enviadoVia: channel,
      dataEnvio: new Date().toISOString()
    });
  };

  const getOrderFreightText = (p: Pedido) => {
    return formatOrderFreightCopyText(p, formatarMoeda);
  };

  const getOrderCubageText = (p: Pedido) => p.volumeTotalM3 !== undefined && Number.isFinite(p.volumeTotalM3)
    ? `${formatVolumeM3(p.volumeTotalM3)} m³`
    : '';

  const handleOpenEmailModal = (p: Pedido) => {
    if (fiscalDemoEnabled || p.operationType === RESALE) {
      setEmailMarkWarning('Envio de e-mail fica indisponível durante a simulação local.');
      return;
    }
    const cli = clientes.find(c => c.id === p.clienteId);
    const rep = representadas.find(r => r.id === p.representadaId);
    
    const itemsList = buildOrderCopyItemsText(p.itens);
    const fatType = p.tipoFaturamento || cli?.tipoFaturamento || 'Nota Fiscal';
    const freteTxt = getOrderFreightText(p);
    const cubageLine = getOrderCubageText(p) ? `\nVolume total: ${getOrderCubageText(p)}` : '';
    
    setEmailPedido(p);
    setRecipientType('cliente');
    setEmailRecipient(cli?.email || '');
    setEmailSubject(`Pedido de Venda #${p.numeroPedido} - ${rep?.nomeFantasia || 'Representada'}`);
    setEmailBody(`${buildOrderEmailGreeting('cliente', cli?.contato, rep?.contato)},\n\nSegue a cópia digital do Pedido de Venda #${p.numeroPedido}.\n\nTipo de Faturamento: ${fatType === 'Notinha' ? 'Notinha (Sem NF)' : 'Nota Fiscal'}\nFrete: ${freteTxt}${cubageLine}\nStatus: ${p.status}\n\n*Itens do Pedido:*\n${itemsList}\n\nResumo Financeiro:\nSubtotal Produtos: ${formatarMoeda(p.valorSubtotal || p.valorTotal)}\nValor Total: ${formatarMoeda(p.valorTotal)}\n\nQualquer dúvida, estamos à disposição.\n\nAtenciosamente,\nRepresentação Comercial`);
    setEmailSuccess(false);
    setEmailFallbackOpened(false);
    setEmailFallbackLocked(false);
    setEmailFallbackDraftBlocked(false);
    setEmailFallbackMessage('');
    setEmailFallbackDownloadError('');
    setEmailMarkWarning('');
  };

  const handleRecipientTypeChange = (type: 'cliente' | 'fornecedor' | 'ambos') => {
    setRecipientType(type);
    if (!emailPedido) return;
    const cli = clientes.find(c => c.id === emailPedido.clienteId);
    const rep = representadas.find(r => r.id === emailPedido.representadaId);
    
    let email = '';
    if (type === 'cliente') {
      email = cli?.email || '';
    } else if (type === 'fornecedor') {
      email = rep?.email || '';
    } else if (type === 'ambos') {
      const emails = [cli?.email, rep?.email].filter(Boolean);
      email = emails.join(', ');
    }
    setEmailRecipient(email);

    const itemsList = buildOrderCopyItemsText(emailPedido.itens);
    const fatType = emailPedido.tipoFaturamento || cli?.tipoFaturamento || 'Nota Fiscal';
    const freteTxt = getOrderFreightText(emailPedido);
    const cubageLine = getOrderCubageText(emailPedido) ? `\nVolume total: ${getOrderCubageText(emailPedido)}` : '';

    const greeting = buildOrderEmailGreeting(type, cli?.contato, rep?.contato);

    setEmailBody(`${greeting},\n\nSegue a cópia digital do Pedido de Venda #${emailPedido.numeroPedido}.\n\nTipo de Faturamento: ${fatType === 'Notinha' ? 'Notinha (Sem NF)' : 'Nota Fiscal'}\nFrete: ${freteTxt}${cubageLine}\nStatus: ${emailPedido.status}\n\n*Itens do Pedido:*\n${itemsList}\n\nResumo Financeiro:\nSubtotal Produtos: ${formatarMoeda(emailPedido.valorSubtotal || emailPedido.valorTotal)}\nValor Total: ${formatarMoeda(emailPedido.valorTotal)}\n\nQualquer dúvida, estamos à disposição.\n\nAtenciosamente,\nRepresentação Comercial`);
  };

  const buildWhatsAppMessageText = (p: Pedido) => {
    const itemsList = buildOrderCopyItemsText(p.itens);

    let freteValText = 'R$ 0,00';
    if (p.opcaoFrete && p.opcaoFrete !== 'nenhum' && p.valorFrete) {
      freteValText = `${formatarMoeda(p.valorFrete)} (${getOrderFreightModeLabel(p)})`;
    } else if (p.tipoFrete === 'Sem Frete') {
      freteValText = 'Sem Frete / Retirada';
    }

    const subtotalMercadorias = p.valorSubtotal || p.itens.reduce((sum, item) => sum + item.totalItem, 0);
    const cubageLine = getOrderCubageText(p) ? `\nVolume total: ${getOrderCubageText(p)}` : '';
    const userName = formatUserNameClean(currentUser);
    const empresaNome = empresaRepresentacao?.nomeFantasia || empresaRepresentacao?.razaoSocial || 'Representação Comercial';

    return `prezado, segue copia do pedido ${p.numeroPedido}

Itens do pedido
${itemsList}

Valor total: ${formatarMoeda(p.valorTotal)}
Valor frete: ${freteValText}${cubageLine}
Valor mercadorias: ${formatarMoeda(subtotalMercadorias)}

Att, ${userName}
${empresaNome}`;
  };

  const handleSendWhatsApp = (p: Pedido) => {
    if (fiscalDemoEnabled || p.operationType === RESALE) return;
    setWhatsappOpened(false);
    setWhatsappModalPedido(p);
  };

  const downloadOrderPdfFromServer = async (pedido: Pedido) => {
    const currentUser = auth.currentUser;
    if (!currentUser) throw new Error('Sua sessão expirou. Entre novamente para baixar o PDF.');
    const idToken = await currentUser.getIdToken();
    const blob = await fetchAuthorizedOrderPdf({ orderId: pedido.id, idToken });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = safeOrderEmailPdfFilename(pedido.numeroPedido);
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleDownloadOrderPdf = async (pedido: Pedido) => {
    setDownloadingOrderPdfId(pedido.id);
    setOrderPdfDownloadError(null);
    try {
      await downloadOrderPdfFromServer(pedido);
    } catch (error) {
      setOrderPdfDownloadError({
        orderId: pedido.id,
        message: error instanceof Error ? error.message : 'Não foi possível baixar o PDF autorizado do pedido.',
      });
    } finally {
      setDownloadingOrderPdfId(null);
    }
  };

  const handleSendEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!emailPedido) return;
    setIsSendingEmail(true);
    try {
      if (emailFallbackOpened) {
        const confirmedManualSend = confirm('Você concluiu o envio manual do e-mail e deseja registrar essa confirmação no pedido?');
        if (!confirmedManualSend) return;
        try {
          await markPedidoAsSent(emailPedido, 'E-mail');
          setEmailSuccess(true);
          setEmailFallbackOpened(false);
          setTimeout(() => setEmailPedido(null), 1800);
        } catch (error) {
          alert('Não foi possível registrar o envio. Confira sua conexão e tente novamente.');
        }
        return;
      }

      if (emailFallbackLocked) return;

      const currentUser = auth.currentUser;
      if (!currentUser) throw new Error('Sua sessão expirou. Entre novamente ou use o e-mail manual.');
      const idToken = await currentUser.getIdToken();
      const payload = createOrderEmailPayload({
        orderId: emailPedido.id,
        recipientType,
        subject: emailSubject,
        body: emailBody,
      });
      const payloadBytes = measureSerializedRequestBytes(payload);
      if (payloadBytes > MAX_ORDER_EMAIL_REQUEST_BYTES) {
        throw Object.assign(new Error('A mensagem excede o limite seguro. Reduza o texto e tente novamente ou use o rascunho manual.'), { status: 413 });
      }

      let response: Response;
      try {
        response = await fetch('/api/email/send', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify(payload),
        });
      } catch {
        throw Object.assign(new Error(orderEmailSendFailureMessage({ failureReason: 'transient', uncertain: true })), { uncertain: true });
      }

      if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        const message = orderEmailSendFailureMessage({
          failureReason: errData.failureReason,
          status: response.status,
          uncertain: errData.uncertain === true,
        });
        throw Object.assign(new Error(message), {
          status: response.status,
          uncertain: errData.uncertain === true,
          failureReason: errData.failureReason,
        });
      }

      try {
        await markPedidoAsSent(emailPedido, 'E-mail');
      } catch (error) {
        setEmailMarkWarning('O e-mail foi enviado, mas não foi possível salvar a etiqueta de envio.');
      }
      setEmailFallbackLocked(false);
      setEmailFallbackDraftBlocked(false);
      setEmailFallbackMessage('');
      setEmailFallbackDownloadError('');
      setEmailSuccess(true);
      setTimeout(() => {
        setEmailPedido(null);
      }, 1800);
    } catch (err: any) {
      setEmailFallbackLocked(true);
      setEmailFallbackDraftBlocked(err?.uncertain === true || err?.failureReason === 'partial-recipient');
      setEmailFallbackMessage(typeof err?.message === 'string' ? err.message : 'O envio automático não foi concluído. Use o rascunho manual e anexe o PDF.');
    } finally {
      setIsSendingEmail(false);
    }
  };

  const handleDownloadEmailPdf = async () => {
    if (!emailPedido) return;
    setIsDownloadingEmailPdf(true);
    setEmailFallbackDownloadError('');
    try {
      await downloadOrderPdfFromServer(emailPedido);
    } catch (error) {
      setEmailFallbackDownloadError(error instanceof Error ? error.message : 'Não foi possível baixar o PDF do pedido.');
    } finally {
      setIsDownloadingEmailPdf(false);
    }
  };

  const handleSubmitPedido = async (e: React.FormEvent) => {
    e.preventDefault();

    if (operationType === RESALE && (!fiscalDemoEnabled || !fiscalOperatorAllowed || !navigator.onLine)) {
      setValidationError('A revenda própria só pode ser salva por operador autorizado com o emulador local conectado.');
      return;
    }

    if (!numeroPedido.trim() || !clienteId || !representadaId) {
      setValidationError('Por favor, preencha o número do pedido, selecione o cliente e selecione a representada.');
      return;
    }

    if (itens.length === 0) {
      setValidationError('Adicione pelo menos um produto/item ao pedido.');
      return;
    }

    const cubageResult = buildOrderCubageFields(cubagemModo, volumeCubagemInput, cubagemNeedsRecalculation);
    if (cubageResult.error || !cubageResult.fields) {
      setCubagemError(cubageResult.error || 'Informe ou calcule a cubagem do pedido.');
      setValidationError(cubageResult.error || 'Informe ou calcule a cubagem do pedido.');
      return;
    }
    setCubagemError('');

    if ((tipoFaturamento === 'Nf pauta' || tipoFaturamento === 'Nf Pauta') && (!percentualNfPauta || Number(percentualNfPauta) <= 0)) {
      setValidationError('Por favor, informe a porcentagem mínima de venda com Nota Fiscal (% NF Pauta).');
      return;
    }

    const subtotal = itens.reduce((sum, item) => sum + item.totalItem, 0);
    
    const vFrete = calculateOrderFreightValue(opcaoFrete, subtotal, percentualFrete, valorFreteInput);
    const totalFinal = calculateOrderTotal(subtotal, vFrete, freteSomarNoTotal, opcaoFrete);
    const freightFields = buildOrderFreightFields(opcaoFrete, vFrete);

    // For non-admins, ensure the commission is exactly the default of the represented company
    let percComissao = operationType === RESALE ? 0 : parseFloat(String(comissaoPercentual));
    if (currentUser?.role !== 'Administrador') {
      const repSelected = representadas.find(r => r.id === representadaId);
      if (repSelected) {
        percComissao = repSelected.comissaoPadrao;
      }
    }

    if (isNaN(percComissao) || percComissao < 0 || percComissao > 100) {
      setValidationError('A porcentagem de comissão deve estar entre 0 e 100.');
      return;
    }

    // Commission calculated on product subtotal, avoiding taxing commission on freight
    const valorComissaoCalculado = subtotal * (percComissao / 100);

    const existingOrder = editingId ? pedidos.find((pedido) => pedido.id === editingId) : undefined;
    const finalPedido: Pedido = {
      id: editingId || `ped-${Date.now()}`,
      ...(operationType ? { operationType } : {}),
      ...(operationType === RESALE ? { version: Math.max(1, existingOrder?.version || 0) + 1 } : {}),
      numeroPedido: numeroPedido.trim(),
      clienteId,
      representadaId,
      dataPedido,
      itens,
      valorSubtotal: subtotal,
      tipoFaturamento,
      percentualNfPauta: (tipoFaturamento === 'Nf pauta' || tipoFaturamento === 'Nf Pauta')
        ? (typeof percentualNfPauta === 'number' ? percentualNfPauta : parseFloat(String(percentualNfPauta)) || undefined)
        : undefined,
      ...freightFields,
      tipoFrete,
      percentualFrete: typeof percentualFrete === 'number' ? percentualFrete : parseFloat(String(percentualFrete)) || undefined,
      freteSomarNoTotal,
      ...cubageResult.fields,
      valorTotal: totalFinal,
      comissaoPercentual: percComissao,
      valorComissao: valorComissaoCalculado,
      status: operationType === RESALE
        ? (editingId ? status : 'Aguardando aprovação')
        : status,
      observacoes: observacoes.trim() || undefined,
      condicoesPagamento: condicoesPagamento.trim() || undefined,
    };

    try {
      if (editingId) await onEdit(finalPedido);
      else await onAdd(finalPedido);
      resetForm();
    } catch (error) {
      setValidationError(error instanceof Error ? error.message : 'Não foi possível salvar o pedido.');
    }
  };

  const approveFiscalResale = async (pedido: Pedido) => {
    setIsApprovingResaleId(pedido.id);
    setFiscalAccessError('');
    try {
      await onApproveFiscalResale(pedido.id);
    } catch (error) {
      setFiscalAccessError(error instanceof Error ? error.message : 'Não foi possível aprovar a revenda no emulador.');
    } finally {
      setIsApprovingResaleId(null);
    }
  };

  const handleExportCSV = () => {
    const headers = [
      'Numero Pedido',
      'Data de Emissao',
      'Cliente',
      'Representada',
      'Status',
      'Valor Total (R$)',
      'Comissao (%)',
      'Valor Comissao (R$)',
      'Itens do Pedido'
    ];

    const rows = pedidosFiltrados.map(p => {
      const cli = clientes.find(c => c.id === p.clienteId);
      const rep = representadas.find(r => r.id === p.representadaId);
      const itemsList = p.itens.map(it => `${it.descricao} (Qtd: ${it.quantidade})`).join(' | ');

      return [
        p.numeroPedido,
        formatarData(p.dataPedido),
        cli ? cli.nomeFantasia : 'N/A',
        rep ? rep.nomeFantasia : 'N/A',
        p.status,
        p.valorTotal.toFixed(2),
        p.comissaoPercentual.toFixed(2),
        p.valorComissao.toFixed(2),
        itemsList
      ];
    });

    const csvContent = [
      headers.join(';'),
      ...rows.map(e => e.map(val => `"${String(val).replace(/"/g, '""')}"`).join(';'))
    ].join('\n');

    const BOM = '\uFEFF';
    const blob = new Blob([BOM + csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `Resumo_Exportacao_${filterDataDe || 'inicio'}_a_${filterDataAte || 'fim'}.csv`);
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Filter orders based on queries
  const pedidosFiltrados = pedidos.filter(p => {
    const cli = clientes.find(c => c.id === p.clienteId);
    const rep = representadas.find(r => r.id === p.representadaId);
    
    const matchesSearch = 
      p.numeroPedido.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (cli && cli.nomeFantasia.toLowerCase().includes(searchQuery.toLowerCase())) ||
      (rep && rep.nomeFantasia.toLowerCase().includes(searchQuery.toLowerCase()));

    const matchesStatus = statusFilter === 'Todos'
      || (statusFilter === 'Enviado' ? Boolean(p.foiEnviado && p.status !== 'Faturado') : p.status === statusFilter);
    
    const matchesDataDe = !filterDataDe || p.dataPedido >= filterDataDe;
    const matchesDataAte = !filterDataAte || p.dataPedido <= filterDataAte;
    const matchesRepresentada = filterRepresentadaId === 'Todos' || p.representadaId === filterRepresentadaId;

    return matchesSearch && matchesStatus && matchesDataDe && matchesDataAte && matchesRepresentada;
  });

  const subtotalProdutosForm = useMemo(() => {
    return itens.reduce((sum, item) => sum + item.totalItem, 0);
  }, [itens]);

  const valorFreteCalculadoForm = useMemo(() => {
    return calculateOrderFreightValue(opcaoFrete, subtotalProdutosForm, percentualFrete, valorFreteInput);
  }, [subtotalProdutosForm, opcaoFrete, percentualFrete, valorFreteInput]);

  const totalCalculadoForm = useMemo(() => {
    if (freteSomarNoTotal && opcaoFrete !== 'nenhum') {
      return subtotalProdutosForm + valorFreteCalculadoForm;
    }
    return subtotalProdutosForm;
  }, [subtotalProdutosForm, valorFreteCalculadoForm, freteSomarNoTotal, opcaoFrete]);

  const valorComissaoForm = useMemo(() => {
    let perc = parseFloat(String(comissaoPercentual));
    if (isNaN(perc)) perc = 0;
    return subtotalProdutosForm * (perc / 100);
  }, [subtotalProdutosForm, comissaoPercentual]);
  const selectedRepForItem = representadas.find((item) => item.id === representadaId);
  const productTenantId = selectedRepForItem?.empresaRepresentacaoId || empresaRepresentacao?.id || '';
  const catalogProducts = (produtos || []).filter((product) =>
    product.representadaId === representadaId
      && (!selectedRepForItem?.empresaRepresentacaoId || product.empresaRepresentacaoId === selectedRepForItem.empresaRepresentacaoId)
  );
  const produtosFiltradosRepresentada = catalogProducts.filter((product) => product.ativo);

  const handleRecalculateCubage = () => {
    const result = calculateOrderCubage(itens, catalogProducts);
    if (result.errors.length > 0 || result.volumeM3 === null) {
      setCubagemError(result.errors.join(' '));
      setCubagemMessage('O volume salvo foi mantido; nenhum total parcial foi gravado.');
      setCubagemNeedsRecalculation(true);
      return;
    }
    setCubagemModo('calculado');
    setVolumeCubagemInput(String(result.volumeM3).replace('.', ','));
    setCubagemNeedsRecalculation(false);
    setCubagemError('');
    setCubagemMessage(`Cubagem recalculada pelos ${itens.length} item(ns) atuais.`);
  };

  return (
    <div className="space-y-6">
      
      {/* Top action bar to trigger new order modal */}
      <div className="flex justify-between items-center bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
        <div className="flex items-center gap-2.5">
          <div className="p-2.5 bg-emerald-50 text-emerald-700 rounded-lg shrink-0">
            <ShoppingCart className="w-5 h-5" />
          </div>
          <div>
            <h3 className="font-serif font-bold text-sm text-slate-800">Emissão de Pedidos de Venda</h3>
            <p className="text-[11px] text-slate-400">Gere novos pedidos de faturamento e envie comissões automáticas para sua carteira.</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => {
              setOrderText('');
              setParsedOrderTextDraft(null);
              setOrderTextDraftError('');
              setIsOrderTextDraftOpen(true);
            }}
            className="bg-white hover:bg-emerald-50 text-emerald-700 border border-emerald-200 px-3 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer"
          >
            <Sparkles className="w-4 h-4" />
            <span>Ler pedido do WhatsApp</span>
          </button>
          <button
            onClick={() => { resetForm(); setIsFormOpen(true); }}
            className="bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer shadow-sm shadow-emerald-100"
          >
            <Plus className="w-4 h-4" />
            <span>Novo Pedido</span>
          </button>
        </div>
      </div>

      <AnimatePresence>
        {isOrderTextDraftOpen && (
          <motion.div
            className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs"
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            role="presentation"
          >
            <motion.section
              initial={{ opacity: 0, y: 12, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 12, scale: 0.98 }}
              role="dialog"
              aria-modal="true"
              aria-labelledby="order-text-draft-title"
              className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
            >
              <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50 px-5 py-4">
                <div>
                  <h3 id="order-text-draft-title" className="font-serif text-base font-bold text-slate-800">Rascunho de pedido por texto</h3>
                  <p className="mt-1 text-xs text-slate-500">Cole a mensagem recebida no WhatsApp. A IA vai organizar os campos para revisão.</p>
                </div>
                <button onClick={() => setIsOrderTextDraftOpen(false)} className="rounded-lg px-2 py-1 text-xl font-bold text-slate-400 hover:bg-slate-200" aria-label="Fechar">×</button>
              </div>
              <div className="space-y-4 overflow-y-auto p-5">
                <label className="block space-y-1.5">
                  <span className="text-xs font-bold text-slate-700">Texto do pedido</span>
                  <textarea
                    value={orderText}
                    onChange={(event) => { setOrderText(event.target.value); setParsedOrderTextDraft(null); setOrderTextDraftError(''); }}
                    maxLength={8000}
                    rows={7}
                    placeholder={'Ex.: Cliente Loja Central, pedido 4821. Marca Alfa: 10 unidades do produto X, cor preta, R$ 120,00 cada. Pagamento 30/60 dias.'}
                    className="w-full resize-y rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-800 outline-none focus:border-emerald-500 focus:bg-white"
                  />
                  <span className="block text-right text-[10px] text-slate-400">{orderText.length}/8.000</span>
                </label>
                <p className="rounded-lg border border-amber-100 bg-amber-50 p-3 text-xs leading-relaxed text-amber-900">
                  O texto será enviado ao serviço de IA para extração. Ele não cria nem salva o pedido. Confira cliente, representada, itens, quantidades e preços no formulário antes de salvar.
                </p>
                {orderTextDraftError && <div role="alert" className="rounded-lg border border-red-100 bg-red-50 p-3 text-xs text-red-700">{orderTextDraftError}</div>}
                {parsedOrderTextDraft && (
                  <div className="space-y-3 rounded-xl border border-emerald-100 bg-emerald-50/60 p-4">
                    <div>
                      <h4 className="text-sm font-bold text-emerald-900">Confira o que foi identificado</h4>
                      <p className="mt-1 text-[11px] text-emerald-800">Campos sem correspondência exata ficarão para seleção manual no formulário.</p>
                    </div>
                    <dl className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
                      <div><dt className="font-bold text-slate-500">Cliente</dt><dd className="text-slate-800">{parsedOrderTextDraft.cliente || 'Não identificado'}</dd></div>
                      <div><dt className="font-bold text-slate-500">Representada</dt><dd className="text-slate-800">{parsedOrderTextDraft.representada || 'Não identificada'}</dd></div>
                      <div><dt className="font-bold text-slate-500">Número do pedido</dt><dd className="text-slate-800">{parsedOrderTextDraft.numeroPedido || 'Será gerado ao selecionar um cliente'}</dd></div>
                      <div><dt className="font-bold text-slate-500">Pagamento</dt><dd className="text-slate-800">{parsedOrderTextDraft.condicoesPagamento || 'Não identificado'}</dd></div>
                    </dl>
                    <div className="overflow-x-auto rounded-lg border border-emerald-100 bg-white">
                      <table className="w-full min-w-[420px] text-left text-xs">
                        <thead className="bg-slate-50 text-[10px] uppercase text-slate-500"><tr><th className="px-3 py-2">Produto</th><th className="px-3 py-2">Qtd.</th><th className="px-3 py-2">Preço un.</th></tr></thead>
                        <tbody className="divide-y divide-slate-100">{parsedOrderTextDraft.itens.map((item, index) => (
                          <tr key={`${item.produto}-${index}`}><td className="px-3 py-2 font-medium text-slate-800">{item.produto}{item.cor ? ` · ${item.cor}` : ''}{item.variacao ? ` · ${item.variacao}` : ''}</td><td className="px-3 py-2">{item.quantidade}</td><td className="px-3 py-2">{item.precoUnitario === null ? 'Verificar no formulário' : formatarMoeda(item.precoUnitario)}</td></tr>
                        ))}</tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
              <div className="flex flex-col-reverse gap-2 border-t border-slate-100 bg-white p-4 sm:flex-row sm:justify-end">
                <button onClick={() => setIsOrderTextDraftOpen(false)} className="rounded-xl border border-slate-200 px-4 py-2.5 text-xs font-bold text-slate-600 hover:bg-slate-50">Cancelar</button>
                {parsedOrderTextDraft ? (
                  <button onClick={handleApplyOrderTextDraft} className="rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-emerald-700">Revisar no formulário</button>
                ) : (
                  <button onClick={handleParseOrderText} disabled={isParsingOrderText} className="flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:cursor-wait disabled:opacity-60">
                    {isParsingOrderText ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                    {isParsingOrderText ? 'Lendo pedido…' : 'Gerar rascunho'}
                  </button>
                )}
              </div>
            </motion.section>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {isFormOpen && (
          <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-2xl shadow-xl border border-slate-200 max-w-5xl w-full overflow-hidden flex flex-col max-h-[90vh]"
            >
              {/* Modal Header */}
              <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50 shrink-0">
                <div className="flex items-center gap-2 text-emerald-800">
                  <ShoppingCart className="w-5 h-5 text-emerald-600" />
                  <h3 className="font-serif font-bold text-base text-slate-800">
                    {editingId ? `Editar Pedido #${numeroPedido}` : 'Gerar e Emitir Novo Pedido'}
                  </h3>
                </div>
                <button 
                  onClick={() => setIsFormOpen(false)}
                  className="p-1 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600 cursor-pointer transition-colors"
                >
                  <span className="font-bold text-lg">&times;</span>
                </button>
              </div>

              {/* Modal Body (Scrollable) */}
              <div className="p-6 overflow-y-auto space-y-4">
                {validationError && (
                  <div className="p-3 bg-red-50 text-red-700 rounded-lg text-xs font-medium border border-red-100">
                    {validationError}
                  </div>
                )}

                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                  
                  {/* Dados Gerais do Pedido */}
                  <form onSubmit={handleSubmitPedido} id="ped-form-elem" className="lg:col-span-8 space-y-4">
                    {(fiscalDemoEnabled && fiscalOperatorAllowed && !editingId) && (
                      <label className="flex flex-col gap-1 text-xs font-bold text-slate-600">
                        Tipo de operação
                        <select
                          aria-label="Tipo de operação"
                          className="rounded-lg border border-slate-200 p-2"
                          value={operationType || 'representacao'}
                          onChange={(event) => {
                            const next = event.target.value === RESALE ? RESALE : 'representacao';
                            setOperationType(next);
                            setStatus(next === RESALE ? 'Aguardando aprovação' : 'Pendente');
                            setComissaoPercentual(next === RESALE ? 0 : 5);
                          }}
                        >
                          <option value="representacao">Representação</option>
                          <option value={RESALE}>Revenda própria (simulação local)</option>
                        </select>
                      </label>
                    )}
                    {operationType === RESALE && (
                      <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                        Fluxo fiscal de demonstração: usa somente Auth/Firestore emuladores. Nenhum envio ou emissão real é feito.
                      </p>
                    )}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      
                      {/* Código/Nº do Pedido */}
                      <div className="space-y-1">
                        <div className="flex justify-between items-center">
                          <label className="block text-xs font-mono uppercase text-slate-500">Número do Pedido <span className="text-red-500">*</span></label>
                          <button
                            type="button"
                            onClick={handleAutoGenerateOrderNumber}
                            className="text-[10px] text-emerald-600 hover:text-emerald-700 hover:underline font-bold cursor-pointer"
                            title="Gerar código automaticamente com base no cliente e ano"
                          >
                            ⚡ Gerar Automático
                          </button>
                        </div>
                        <input 
                          type="text"
                          placeholder="PEDIDO-XXXXX - CLIENTE - ANO"
                          value={numeroPedido}
                          onChange={(e) => setNumeroPedido(e.target.value)}
                          className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2 text-xs focus:outline-none focus:border-emerald-600 focus:bg-white text-slate-800 font-bold font-mono"
                        />
                      </div>

                      {/* Data do Pedido */}
                      <div className="space-y-1">
                        <label className="block text-xs font-mono uppercase text-slate-500">Data de Emissão <span className="text-red-500">*</span></label>
                        <input 
                          type="date"
                          value={dataPedido}
                          onChange={(e) => setDataPedido(e.target.value)}
                          className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2 text-xs focus:outline-none focus:border-emerald-600 focus:bg-white text-slate-800 font-mono"
                        />
                      </div>

                      {/* Cliente */}
                      <div className="space-y-1">
                        <label className="block text-xs font-mono uppercase text-slate-500">Cliente (Comprador) <span className="text-red-500">*</span></label>
                        <SearchableSelect
                          options={clientes.map(c => ({
                            id: c.id,
                            label: c.nomeFantasia,
                            sublabel: `CNPJ: ${c.cnpj} | ${c.cidade}-${c.uf} | ${c.tipoFaturamento === 'Notinha' ? '📝 Notinha' : '📄 NF'}`
                          }))}
                          value={clienteId}
                          onChange={(id) => handleClienteChange(id)}
                          placeholder="Buscar cliente por nome ou CNPJ..."
                        />
                        {selectedClienteInfo?.isOverdue && (
                          <div className="mt-1.5 bg-red-50 text-red-700 border border-red-100 rounded-lg p-2 flex items-start gap-1.5 font-mono text-[10px] font-bold">
                            <AlertCircle className="w-3.5 h-3.5 text-red-600 shrink-0 mt-0.5" />
                            <div>
                              <span className="block text-red-850">ALERTA DE INATIVIDADE</span>
                              <span className="block font-normal mt-0.5 text-red-600">
                                Este cliente está há <strong className="text-red-750">{selectedClienteInfo.daysSinceLast} dias</strong> sem comprar (a média dele é de {selectedClienteInfo.mediaDiasEntreCompras} dias).
                              </span>
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Tipo de Faturamento */}
                      <div className="space-y-1">
                        <label className="block text-xs font-mono uppercase text-slate-500 font-bold text-slate-700">
                          Tipo de Faturamento <span className="text-red-500">*</span>
                        </label>
                        <select 
                          value={tipoFaturamento}
                          onChange={(e) => setTipoFaturamento(e.target.value)}
                          className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2 text-xs focus:outline-none focus:border-emerald-600 focus:bg-white text-slate-800 font-bold cursor-pointer"
                        >
                          <option value="Nf 100%">📄 NF 100% (Faturamento Integral)</option>
                          <option value="Nf 50%">📄 NF 50% (Faturamento 50% em Nota)</option>
                          <option value="Nf 0%">📄 NF 0% (Sem Nota Fiscal)</option>
                          <option value="Nf pauta">📄 NF Pauta (% Mínima por Nota)</option>
                          <option value="Nota Fiscal">📄 Nota Fiscal (100% NF)</option>
                          <option value="Notinha">📝 Notinha (Sem NF)</option>
                        </select>

                        {(tipoFaturamento === 'Nf pauta' || tipoFaturamento === 'Nf Pauta') && (
                          <div className="pt-2 space-y-1 bg-emerald-50/60 p-2.5 rounded-xl border border-emerald-100">
                            <label className="block text-[11px] font-mono uppercase text-emerald-800 font-bold">
                              % Mínima com Nota Fiscal (Pauta) <span className="text-red-500">*</span>
                            </label>
                            <div className="flex items-center gap-2">
                              <input
                                type="number"
                                step="any"
                                min="0"
                                max="100"
                                placeholder="Ex: 30"
                                value={percentualNfPauta}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setPercentualNfPauta(val === '' ? '' : parseFloat(val) || 0);
                                }}
                                className="w-full bg-white border border-emerald-300 rounded-lg px-3 py-1.5 text-xs focus:outline-none focus:border-emerald-600 text-slate-800 font-mono font-bold"
                              />
                              <span className="text-xs font-mono text-emerald-800 font-bold shrink-0">% em NF</span>
                            </div>
                            <p className="text-[10px] text-emerald-700 font-mono">
                              % mínima do valor do pedido a ser faturada com Nota Fiscal.
                            </p>
                          </div>
                        )}
                      </div>

                      {/* Representada */}
                      <div className="space-y-1">
                        <div className="flex items-center justify-between">
                          <label className="block text-xs font-mono uppercase text-slate-500">Representada (Fábrica) <span className="text-red-500">*</span></label>
                          {(() => {
                            const rep = representadas.find(r => r.id === representadaId);
                            if (rep?.catalogoUrl || rep?.catalogoNome) {
                              return (
                                <button
                                  type="button"
                                  onClick={() => handleOpenCatalog(rep)}
                                  className="text-[10px] bg-emerald-100 hover:bg-emerald-200 text-emerald-800 font-bold px-2 py-0.5 rounded-md flex items-center gap-1 transition-all cursor-pointer"
                                >
                                  <FileText className="w-3 h-3 text-emerald-700" />
                                  <span>Ver Catálogo PDF</span>
                                </button>
                              );
                            }
                            return null;
                          })()}
                        </div>
                        <SearchableSelect
                          options={representadas.map(r => ({
                            id: r.id,
                            label: r.nomeFantasia,
                            sublabel: `CNPJ: ${r.cnpj} | ${r.comissaoPadrao}% comissão padrão`
                          }))}
                          value={representadaId}
                          onChange={(id) => handleRepresentadaChange(id)}
                          placeholder="Buscar representada por nome ou CNPJ..."
                        />
                      </div>

                      {/* Porcentagem Comissão */}
                      <div className="space-y-1">
                        <label className="block text-xs font-mono uppercase text-slate-500">Comissão Ajustada (%)</label>
                        <div className="flex items-center gap-2">
                          <input 
                            type="number"
                            step="any"
                            min="0"
                            max="100"
                            placeholder="5.0"
                            value={comissaoPercentual}
                            onChange={(e) => setComissaoPercentual(parseFloat(e.target.value) || 0)}
                            disabled={currentUser?.role !== 'Administrador'}
                            className={`w-full bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2 text-xs focus:outline-none focus:border-emerald-600 focus:bg-white text-slate-800 font-mono font-bold ${
                              currentUser?.role !== 'Administrador' ? 'opacity-60 cursor-not-allowed bg-slate-100' : ''
                            }`}
                          />
                          <span className="text-xs font-mono text-slate-400 font-semibold shrink-0">Comissão</span>
                        </div>
                      </div>

                      {/* Status do Pedido */}
                      {operationType === RESALE ? (
                        <div className="space-y-1">
                          <span className="block text-xs font-mono uppercase text-slate-500">Status da revenda própria</span>
                          <p className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-bold text-slate-700">
                            {status} · aprovação pelo fluxo fiscal local
                          </p>
                        </div>
                      ) : <div className="space-y-1">
                        <label className="block text-xs font-mono uppercase text-slate-500">Status do Pedido <span className="text-red-500">*</span></label>
                        <select 
                          value={status}
                          onChange={(e) => setStatus(e.target.value as PedidoStatus)}
                          className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2 text-xs focus:outline-none focus:border-emerald-600 focus:bg-white text-slate-800 cursor-pointer font-bold"
                        >
                          <option value="Rascunho">Rascunho</option>
                          <option value="Pendente">Pendente (Liberação Fábrica)</option>
                          <option value="Faturado">Faturado (Fábrica enviou)</option>
                          <option value="Pago">Comissão Recebida (Pago)</option>
                          <option value="Cancelado">Cancelado</option>
                        </select>
                      </div>}

                    </div>

                    {/* Condições de Pagamento */}
                    <div className="space-y-1">
                      <label className="block text-xs font-mono uppercase text-slate-500">Condições de Pagamento</label>
                      <input 
                        type="text"
                        placeholder="Ex: 30/60/90 dias, Boleto Bancário, À Vista"
                        value={condicoesPagamento}
                        onChange={(e) => setCondicoesPagamento(e.target.value)}
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2 text-xs focus:outline-none focus:border-emerald-600 focus:bg-white text-slate-800 font-medium"
                      />
                    </div>

                    {/* Observações */}
                    <div className="space-y-1">
                      <label className="block text-xs font-mono uppercase text-slate-500">Observações de Faturamento</label>
                      <textarea 
                        rows={2}
                        placeholder="Ex: Enviar via transportadora indicada pelo cliente."
                        value={observacoes}
                        onChange={(e) => setObservacoes(e.target.value)}
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs focus:outline-none focus:border-emerald-600 focus:bg-white text-slate-800 resize-none leading-relaxed"
                      />
                    </div>

                    {/* Opções de Frete */}
                    <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <label className="text-xs font-mono uppercase text-slate-700 font-bold flex items-center gap-1.5">
                          <Truck className="w-4 h-4 text-emerald-600 shrink-0" />
                          <span>Opções de Frete do Pedido</span>
                        </label>
                        <div className="flex items-center gap-1">
                          <span className="text-[10px] font-mono text-slate-400">Modalidade:</span>
                          <select
                            value={tipoFrete}
                            onChange={(e) => setTipoFrete(e.target.value as any)}
                            className="bg-white border border-slate-200 rounded px-2 py-0.5 text-[11px] font-bold text-slate-700 focus:outline-none focus:border-emerald-600 cursor-pointer"
                          >
                            <option value="FOB">FOB (Comprador/Destinatário)</option>
                            <option value="CIF">CIF (Emitente/Fábrica)</option>
                            <option value="Sem Frete">Sem Frete / Retirada</option>
                          </select>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {/* Opção / Tipo de Cálculo */}
                        <div className="space-y-1">
                          <label className="block text-[10px] font-mono uppercase text-slate-500">Regra de Cálculo</label>
                          <select
                            value={opcaoFrete}
                            onChange={(e) => {
                              const val = e.target.value as any;
                              setOpcaoFrete(val);
                              if (val === 'fixo' && (valorFreteInput === '' || valorFreteInput === 0)) {
                                const rep = representadas.find(r => r.id === representadaId);
                                if (rep?.fretePadraoValor) {
                                  setValorFreteInput(rep.fretePadraoValor);
                                }
                              } else if (val === 'percentual' && (percentualFrete === '' || percentualFrete === 0)) {
                                const rep = representadas.find(r => r.id === representadaId);
                                if (rep?.fretePadraoValor) {
                                  setPercentualFrete(rep.fretePadraoValor);
                                }
                              }
                            }}
                            className="w-full bg-white border border-slate-200 rounded-lg px-3 py-1.5 text-xs focus:outline-none focus:border-emerald-600 text-slate-800 font-bold cursor-pointer"
                          >
                            <option value="nenhum">Sem Frete / Não Informado</option>
                            <option value="percentual">% do valor do pedido</option>
                            <option value="fixo">Frete Fixo da Fábrica (R$)</option>
                            <option value="manual">Digitar um valor de frete (R$)</option>
                            <option value="por_m3">Por m³ (valor manual nesta versão)</option>
                          </select>
                        </div>

                        {/* Input de Valor Dinâmico */}
                        {opcaoFrete === 'percentual' && (
                          <div className="space-y-1">
                            <label className="block text-[10px] font-mono uppercase text-slate-500">Porcentagem do Frete (%)</label>
                            <div className="flex items-center gap-2">
                              <input
                                type="number"
                                step="any"
                                min="0"
                                max="100"
                                placeholder="Ex: 3.5 (%)"
                                value={percentualFrete}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setPercentualFrete(val === '' ? '' : parseFloat(val) || 0);
                                }}
                                className="w-full bg-white border border-slate-200 rounded-lg px-3 py-1.5 text-xs focus:outline-none focus:border-emerald-600 text-slate-800 font-mono font-bold"
                              />
                              <div className="text-[11px] font-mono text-emerald-700 font-bold shrink-0 bg-emerald-50 px-2 py-1 rounded border border-emerald-100">
                                = {formatarMoeda(valorFreteCalculadoForm)}
                              </div>
                            </div>
                          </div>
                        )}

                        {opcaoFrete === 'fixo' && (
                          <div className="space-y-1">
                            <label className="block text-[10px] font-mono uppercase text-slate-500">Valor Frete Fixo (R$)</label>
                            <input
                              type="number"
                              step="any"
                              min="0"
                              placeholder="Ex: 150.00"
                              value={valorFreteInput}
                              onChange={(e) => {
                                const val = e.target.value;
                                setValorFreteInput(val === '' ? '' : parseFloat(val) || 0);
                              }}
                              className="w-full bg-white border border-slate-200 rounded-lg px-3 py-1.5 text-xs focus:outline-none focus:border-emerald-600 text-slate-800 font-mono font-bold"
                            />
                          </div>
                        )}

                        {opcaoFrete === 'manual' && (
                          <div className="space-y-1">
                            <label className="block text-[10px] font-mono uppercase text-slate-500">Digitar Valor do Frete (R$)</label>
                            <input
                              type="number"
                              step="any"
                              min="0"
                              placeholder="Digite o valor ex: 120.50"
                              value={valorFreteInput}
                              onChange={(e) => {
                                const val = e.target.value;
                                setValorFreteInput(val === '' ? '' : parseFloat(val) || 0);
                              }}
                              className="w-full bg-white border border-slate-200 rounded-lg px-3 py-1.5 text-xs focus:outline-none focus:border-emerald-600 text-slate-800 font-mono font-bold"
                            />
                          </div>
                        )}

                        {opcaoFrete === 'por_m3' && (
                          <div className="space-y-1">
                            <label className="block text-[10px] font-mono uppercase text-slate-500">Valor total manual do frete (R$)</label>
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              placeholder="Digite o valor final do frete"
                              value={valorFreteInput}
                              onChange={(e) => {
                                const val = e.target.value;
                                setValorFreteInput(val === '' ? '' : parseFloat(val) || 0);
                              }}
                              className="w-full bg-white border border-slate-200 rounded-lg px-3 py-1.5 text-xs focus:outline-none focus:border-emerald-600 text-slate-800 font-mono font-bold"
                            />
                            <p className="text-[10px] text-slate-500">Informe o valor final. Tarifa por m³ e volume ainda não são preenchidos nem calculados.</p>
                          </div>
                        )}
                      </div>

                      {opcaoFrete !== 'nenhum' && (
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 pt-1.5 border-t border-slate-200/60">
                          <label className="flex items-center gap-2 cursor-pointer text-xs text-slate-700 font-medium">
                            <input
                              type="checkbox"
                              checked={freteSomarNoTotal}
                              onChange={(e) => setFreteSomarNoTotal(e.target.checked)}
                              className="rounded text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                            />
                            <span>Somar frete ({formatarMoeda(valorFreteCalculadoForm)}) ao valor total do pedido</span>
                          </label>
                          <span className="text-[10px] font-mono text-slate-400">
                            {tipoFrete === 'CIF' ? 'CIF: Incluso' : 'FOB: Cobrado à parte'}
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Cubagem do pedido: independente do valor do frete em R$ */}
                    <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-3">
                      <div>
                        <label className="block text-xs font-mono uppercase text-slate-700 font-bold">Volume total do pedido</label>
                        <p className="mt-1 text-[10px] text-slate-500">Informe o total em m³ ou calcule pela embalagem cadastrada de cada SKU/variante. Isso não altera o frete em R$ nem o total financeiro.</p>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                        <div className="space-y-1">
                          <label className="block text-[10px] font-mono uppercase text-slate-500">Modo da cubagem</label>
                          <select
                            value={cubagemModo}
                            onChange={(event) => {
                              const mode = event.target.value as '' | 'manual' | 'calculado';
                              setCubagemModo(mode);
                              setCubagemError('');
                              if (mode === 'calculado') {
                                setCubagemNeedsRecalculation(true);
                                setCubagemMessage('Clique em “Recalcular” para calcular pelos itens atuais.');
                              } else if (mode === 'manual') {
                                setCubagemNeedsRecalculation(false);
                                setCubagemMessage('Digite o volume total em m³.');
                              } else {
                                setVolumeCubagemInput('');
                                setCubagemNeedsRecalculation(false);
                                setCubagemMessage('');
                              }
                            }}
                            className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-800 focus:border-emerald-600 focus:outline-none"
                          >
                            <option value="">Não informar</option>
                            <option value="manual">Digitar volume total</option>
                            <option value="calculado">Calcular pelas embalagens</option>
                          </select>
                        </div>
                        {cubagemModo === 'manual' && (
                          <div className="space-y-1">
                            <label className="block text-[10px] font-mono uppercase text-slate-500">Volume total (m³)</label>
                            <input
                              type="text"
                              inputMode="decimal"
                              placeholder="Ex.: 1,250"
                              value={volumeCubagemInput}
                              onChange={(event) => {
                                const value = event.target.value;
                                setVolumeCubagemInput(value);
                                const parsed = parseBrazilianDecimal(value);
                                setCubagemError(parsed !== null && parsed <= 0 ? MANUAL_CUBAGE_VALIDATION_MESSAGE : '');
                              }}
                              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-mono font-bold text-slate-800 focus:border-emerald-600 focus:outline-none"
                            />
                          </div>
                        )}
                        {cubagemModo === 'calculado' && (
                          <div className="space-y-1">
                            <label className="block text-[10px] font-mono uppercase text-slate-500">Volume total calculado</label>
                            <div className="flex min-h-[36px] items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                              <strong className="text-xs font-mono text-slate-800">
                                {volumeCubagemInput ? `${formatVolumeM3(parseBrazilianDecimal(volumeCubagemInput) ?? 0)} m³` : 'Ainda não calculado'}
                              </strong>
                              <button
                                type="button"
                                onClick={handleRecalculateCubage}
                                className="shrink-0 rounded-md bg-emerald-600 px-2.5 py-1.5 text-[10px] font-bold text-white hover:bg-emerald-700"
                              >
                                Recalcular
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                      {cubagemMessage && <p className="text-[10px] text-slate-500">{cubagemMessage}</p>}
                      {cubagemError && (
                        <div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-[10px] leading-relaxed text-amber-900">
                          {cubagemError}
                        </div>
                      )}
                    </div>

                    {/* Tabela de Itens Adicionados */}
                    <div className="space-y-1.5 pt-2">
                      <span className="block text-xs font-mono uppercase text-slate-500">Produtos no Pedido ({itens.length})</span>
                      <div className="border border-slate-150 rounded-xl overflow-hidden bg-slate-50/30">
                        {itens.length === 0 ? (
                          <div className="p-6 text-center text-xs text-slate-400 italic">
                            Nenhum produto adicionado. Use o painel lateral direito para cadastrar itens!
                          </div>
                        ) : (
                          <table className="w-full text-xs text-left border-collapse">
                            <thead>
                              <tr className="bg-slate-50 text-slate-500 uppercase tracking-wider font-mono text-[9px] border-b border-slate-100">
                                <th className="p-2.5 pl-3">Descrição do Produto</th>
                                <th className="p-2.5 text-center">Qtd</th>
                                <th className="p-2.5 text-right">Preço Unitário</th>
                                <th className="p-2.5 text-right">Subtotal</th>
                                <th className="p-2.5 text-center">Ações</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {itens.map(it => (
                                <tr key={it.id} className="hover:bg-slate-50/60 transition-colors">
                                  <td className="p-2.5 pl-3">
                                    <div className="font-serif text-slate-700 font-bold flex items-center gap-1.5 flex-wrap">
                                      {it.codigo && (
                                        <span className="font-mono text-[10px] bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded border border-slate-200">
                                          [{it.codigo}]
                                        </span>
                                      )}
                                      <span>{it.descricao}</span>
                                      {it.cor && (
                                        <span className="font-mono text-[10px] text-emerald-800 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-100 font-bold">
                                          Cor: {it.cor}
                                        </span>
                                      )}
                                    </div>
                                    {it.variacao && (
                                      <div className="text-[9px] font-mono text-slate-500 mt-0.5">
                                        Var: {it.variacao}
                                      </div>
                                    )}
                                  </td>
                                  <td className="p-2.5 text-center font-mono font-bold text-slate-600">{it.quantidade}</td>
                                    <td className="p-2.5 text-right font-mono text-slate-600">{formatarMoeda(it.precoUnitario)}</td>
                                    <td className="p-2.5 text-right font-mono text-slate-700 font-bold">{formatarMoeda(it.totalItem)}</td>
                                    <td className="p-2.5 text-center">
                                      <div className="flex items-center justify-center gap-1">
                                        <button 
                                          type="button"
                                          onClick={() => handleEditItemInit(it)}
                                          className="text-emerald-600 hover:text-emerald-700 p-1 rounded hover:bg-emerald-50 cursor-pointer"
                                          title="Editar Item"
                                        >
                                          <Edit3 className="w-3.5 h-3.5" />
                                        </button>
                                        <button 
                                          type="button"
                                          onClick={() => handleRemoveItem(it.id)}
                                          className="text-red-500 hover:text-red-700 p-1 rounded hover:bg-red-50 cursor-pointer"
                                          title="Remover Item"
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                        </button>
                                      </div>
                                    </td>
                                  </tr>
                                ))}
                            </tbody>
                          </table>
                        )}
                      </div>
                    </div>
                  </form>

                  {/* Adicionador de Itens lateral */}
                  <div className="lg:col-span-4 bg-slate-50 border border-slate-200/80 p-5 rounded-xl flex flex-col justify-between">
                    <div>
                      <div className="flex items-center justify-between mb-3 border-b border-slate-200 pb-2">
                        <h4 className="font-serif font-bold text-sm text-slate-800 flex items-center gap-1.5">
                          <ShoppingCart className="w-4 h-4 text-emerald-600" />
                          <span>Inserir Item / Produto</span>
                        </h4>
                        {(() => {
                          const rep = representadas.find(r => r.id === representadaId);
                          if (rep?.catalogoUrl || rep?.catalogoNome) {
                            return (
                              <button
                                type="button"
                                onClick={() => handleOpenCatalog(rep)}
                                className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold transition-all shadow-xs cursor-pointer flex items-center gap-1"
                                title="Consultar Catálogo PDF da Fábrica"
                              >
                                <FileText className="w-3.5 h-3.5" />
                                <span>Abrir Catálogo PDF</span>
                              </button>
                            );
                          }
                          return null;
                        })()}
                      </div>
                      
                      <form onSubmit={handleAddItem} className="space-y-3">
                        <div className="space-y-1">
                          <label className="block text-[10px] font-mono uppercase text-slate-500">Selecionar Produto Cadastrado <span className="text-red-500">*</span></label>
                          <SearchableSelect
                            options={produtosFiltradosRepresentada.map(p => ({
                              id: p.id,
                              label: p.nome,
                              sublabel: `Cód: ${p.codigo} | Sugerido: ${formatarMoeda(p.precoVenda)} / ${p.unidade}`,
                              obs: [p.descricao || '', p.apelidos?.length ? 'Apelidos: ' + p.apelidos.join(', ') : ''].filter(Boolean).join(' · '),
                              searchKeys: [p.codigo || '', p.descricao || '', p.nome || '', ...(p.apelidos || [])]
                            }))}
                            value={selectedProdutoId}
                            onChange={(id) => {
                              setSelectedProdutoId(id);
                              const prod = catalogProducts.find(p => p.id === id);
                              if (prod) {
                                setItemCodigo(prod.codigo || '');
                                setItemDescricao(prod.nome);
                                setItemPreco(prod.precoVenda);
                                setItemCor(prod.cor || '');
                                setItemVariacao(prod.variacao || '');
                              }
                            }}
                            placeholder={representadaId ? "Buscar por código, nome ou apelido..." : "Selecione representada primeiro"}
                            disabled={!representadaId}
                            renderSearchAction={(query, filteredCount, closeSearch) => {
                              const term = query.trim();
                              if (!term || !representadaId) return null;

                              const equivalent = findEquivalentCatalogProduct(
                                catalogProducts,
                                term,
                                productTenantId,
                                representadaId,
                              );
                              if (equivalent) {
                                if (equivalent.ativo === false) {
                                  return (
                                    <li className="p-3 text-[11px] text-amber-800 bg-amber-50">
                                      “{equivalent.nome}” já existe, mas está inativo. Ative-o no catálogo para reutilizá-lo.
                                    </li>
                                  );
                                }
                                return (
                                  <li className="p-2 border-t border-slate-100">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setSelectedProdutoId(equivalent.id);
                                        setItemCodigo(equivalent.codigo || '');
                                        setItemDescricao(equivalent.nome);
                                        setItemPreco(equivalent.precoVenda);
                                        setItemCor(equivalent.cor || '');
                                        setItemVariacao(equivalent.variacao || '');
                                        closeSearch();
                                      }}
                                      className="w-full min-h-10 rounded-lg bg-emerald-50 px-3 py-2 text-left text-xs font-bold text-emerald-800 hover:bg-emerald-100"
                                    >
                                      Reutilizar {equivalent.nome} e adicionar ao pedido
                                    </button>
                                  </li>
                                );
                              }

                              if (!userPermissions.editarProdutos || !onCreateProductForOrder) return null;
                              const matchingCount = getCatalogSearchMatches(
                                catalogProducts,
                                term,
                                productTenantId,
                                representadaId,
                              ).length;
                              return (
                                <li className="p-2 border-t border-slate-100">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      closeSearch(true);
                                      handleOpenNewOrderProduct(term);
                                    }}
                                    className="w-full min-h-10 rounded-lg bg-emerald-600 px-3 py-2 text-left text-xs font-bold text-white hover:bg-emerald-700"
                                  >
                                    {matchingCount > 0 || filteredCount > 0
                                      ? `Não encontrou o item? Cadastrar “${term}” e adicionar ao pedido`
                                      : `Cadastrar “${term}” e adicionar ao pedido`}
                                  </button>
                                </li>
                              );
                            }}
                          />
                        </div>

                        {/* Interactive Purchase History Recommendations */}
                        {recomendacoes.length > 0 && (
                          <div className="bg-emerald-50/50 rounded-lg p-2.5 border border-emerald-100/50 space-y-1.5">
                            <span className="block text-[9px] font-mono uppercase text-emerald-800 font-bold flex items-center gap-1">
                              <Sparkles className="w-3 h-3 text-emerald-600 animate-pulse" />
                              Produtos sugeridos do histórico
                            </span>
                            <div className="flex flex-wrap gap-1">
                              {recomendacoes.map((rec, idx) => (
                                <button
                                  key={idx}
                                  type="button"
                                  onClick={() => {
                                    if (rec.produtoId) {
                                      setSelectedProdutoId(rec.produtoId);
                                      const fp = produtos.find(p => p.id === rec.produtoId);
                                      if (fp) setItemCodigo(fp.codigo || '');
                                    } else {
                                      const foundProd = produtos.find(
                                        p => p.nome.toLowerCase() === rec.descricao.toLowerCase() && p.representadaId === representadaId
                                      );
                                      if (foundProd) {
                                        setSelectedProdutoId(foundProd.id);
                                        setItemCodigo(foundProd.codigo || '');
                                      } else {
                                        setSelectedProdutoId('');
                                        setItemCodigo('');
                                      }
                                    }
                                    setItemDescricao(rec.descricao);
                                    setItemPreco(rec.precoUnitario);
                                    setItemCor(rec.cor || '');
                                    setItemVariacao(rec.variacao || '');
                                    setItemQuantidade(''); // Leave quantity free for typing as requested!
                                  }}
                                  className="bg-white hover:bg-emerald-50 text-slate-700 hover:text-emerald-800 border border-slate-200 hover:border-emerald-300 rounded px-2 py-1 text-[10px] transition-all text-left flex flex-col gap-0.5 shadow-2xs shrink-0 max-w-full truncate cursor-pointer"
                                  title={`Frequência: ${rec.count} compras | Qtd total: ${rec.totalQty}`}
                                >
                                  <span className="font-semibold block truncate max-w-[180px]">{rec.descricao}</span>
                                  <span className="text-[9px] text-slate-400 font-mono block">
                                    {rec.cor ? `Cor: ${rec.cor}` : ''} {rec.variacao ? `| Var: ${rec.variacao}` : ''} | {formatarMoeda(rec.precoUnitario)}
                                  </span>
                                </button>
                              ))}
                            </div>
                          </div>
                        )}

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                          <div className="space-y-1 sm:col-span-1">
                            <label className="block text-[10px] font-mono uppercase text-slate-500">Cód. Produto</label>
                            <input 
                              type="text"
                              placeholder="Ex: PROD-101"
                              value={itemCodigo}
                              onChange={(e) => setItemCodigo(e.target.value)}
                              className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs focus:outline-none focus:border-emerald-600 font-mono font-bold text-slate-800"
                            />
                          </div>

                          <div className="space-y-1 sm:col-span-1">
                            <label className="block text-[10px] font-mono uppercase text-slate-500">Cor</label>
                            <input 
                              type="text"
                              placeholder="Ex: Azul"
                              value={itemCor}
                              onChange={(e) => setItemCor(e.target.value)}
                              className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs focus:outline-none focus:border-emerald-600 font-mono"
                            />
                          </div>
                          
                          <div className="space-y-1 sm:col-span-1">
                            <label className="block text-[10px] font-mono uppercase text-slate-500">Variação / Tam</label>
                            <input 
                              type="text"
                              placeholder="Ex: G / Tam 42"
                              value={itemVariacao}
                              onChange={(e) => setItemVariacao(e.target.value)}
                              className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs focus:outline-none focus:border-emerald-600 font-mono"
                            />
                          </div>
                        </div>

                        <div className="space-y-1">
                          <label className="block text-[10px] font-mono uppercase text-slate-500">Descrição no Pedido</label>
                          <input 
                            type="text"
                            placeholder="Descrição final do item"
                            value={itemDescricao}
                            onChange={(e) => setItemDescricao(e.target.value)}
                            className="w-full bg-white border border-slate-200 rounded-lg px-3 py-1.5 text-xs focus:outline-none focus:border-emerald-600 text-slate-850"
                          />
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                          <div className="space-y-1">
                            <label className="block text-[10px] font-mono uppercase text-slate-500">Quantidade</label>
                            <input 
                              type="number"
                              value={itemQuantidade}
                              onChange={(e) => {
                                const val = e.target.value;
                                setItemQuantidade(val === '' ? '' : isNaN(parseInt(val)) ? '' : parseInt(val));
                              }}
                              placeholder="Digite a qtd"
                              className="w-full bg-white border border-slate-200 rounded-lg px-3 py-1.5 text-xs focus:outline-none focus:border-emerald-600 text-slate-850 font-mono font-bold text-slate-900"
                            />
                          </div>
                          <div className="space-y-1">
                            <label className="block text-[10px] font-mono uppercase text-slate-500">P. Unitário (R$)</label>
                            <input 
                              type="number"
                              step="any"
                              min="0"
                              placeholder="0.00"
                              value={itemPreco === 0 ? '' : itemPreco}
                              onChange={(e) => setItemPreco(parseFloat(e.target.value) || 0)}
                              className="w-full bg-white border border-slate-200 rounded-lg px-3 py-1.5 text-xs focus:outline-none focus:border-emerald-600 text-slate-850 font-mono font-bold"
                            />
                          </div>
                        </div>

                        <button 
                          type="submit"
                          className="w-full bg-slate-800 hover:bg-slate-900 text-white py-2 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>{editingItemId ? 'Atualizar Item' : 'Adicionar ao Carrinho'}</span>
                        </button>
                      </form>
                    </div>

                    {/* Painel Financeiro Dinâmico */}
                    <div className="mt-5 pt-4 border-t border-slate-200 space-y-2 text-xs font-mono">
                      <div className="flex justify-between text-slate-500">
                        <span>Subtotal Produtos:</span>
                        <span className="text-slate-800 font-bold">{formatarMoeda(subtotalProdutosForm)}</span>
                      </div>
                      {opcaoFrete !== 'nenhum' && valorFreteCalculadoForm > 0 && (
                        <div className="flex justify-between text-slate-500">
                          <span>Frete ({getOrderFreightModeLabel({ opcaoFrete, tipoFrete })}{freteSomarNoTotal ? ' - Somado' : ' - À parte'}):</span>
                          <span className="text-slate-800 font-bold">{formatarMoeda(valorFreteCalculadoForm)}</span>
                        </div>
                      )}
                      <div className="flex justify-between text-slate-500 border-b border-dashed border-slate-200 pb-2">
                        <span>Comissão ({comissaoPercentual}% s/ prod):</span>
                        <span className="text-emerald-700 font-bold">{formatarMoeda(valorComissaoForm)}</span>
                      </div>
                      <div className="flex justify-between text-slate-700">
                        <span className="font-bold">Total Faturado:</span>
                        <span className="text-slate-900 font-extrabold text-sm">{formatarMoeda(totalCalculadoForm)}</span>
                      </div>
                    </div>
                  </div>

                </div>
              </div>

              {/* Modal Footer */}
              <div className="px-6 py-4 border-t border-slate-100 bg-slate-50 flex justify-between items-center shrink-0">
                <div className="text-left font-mono">
                  <span className="text-[9px] text-slate-400 block uppercase">Resumo Financeiro</span>
                  <span className="text-xs text-slate-600 font-bold">Total: <strong className="text-emerald-700 text-sm">{formatarMoeda(totalCalculadoForm)}</strong></span>
                </div>
                
                <div className="flex gap-3">
                  <button 
                    type="button"
                    onClick={resetForm}
                    className="px-4 py-2 border border-slate-200 text-slate-600 rounded-lg text-xs font-medium hover:bg-slate-50 cursor-pointer"
                  >
                    Fechar / Cancelar
                  </button>
                  <button 
                    type="button"
                    onClick={() => {
                      const formElem = document.getElementById('ped-form-elem') as HTMLFormElement;
                      if (formElem) formElem.requestSubmit();
                    }}
                    className="bg-emerald-600 hover:bg-emerald-700 text-white px-6 py-2 rounded-lg text-xs font-bold transition-all shadow-md cursor-pointer"
                  >
                    {editingId ? 'Salvar Alterações' : 'Emitir Pedido'}
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Caixa de Busca, Filtros e Listagem */}
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h4 className="font-serif font-bold text-base text-slate-700">Relatório Geral de Vendas ({pedidosFiltrados.length})</h4>
          
          <div className="flex items-center gap-2">
            {/* Botão de Exportar Relatório PDF Mensal */}
            <button
              onClick={async () => {
                const currentAnoMes = new Date().toISOString().slice(0, 7);
                const { gerarResumoMensalPDF } = await import('../lib/pdfGenerator');
                gerarResumoMensalPDF(pedidos, clientes, representadas, currentAnoMes, empresaRepresentacao);
              }}
              className="bg-slate-800 hover:bg-slate-900 text-white px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer shadow-xs"
              title="Exportar Resumo de Pedidos do Mês em PDF"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Resumo do Mês (PDF)</span>
            </button>

            {/* Toggle de Filtros */}
            <button
              onClick={() => setIsFiltersExpanded(!isFiltersExpanded)}
              className={`bg-white border text-slate-700 px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer shadow-xs ${
                isFiltersExpanded ? 'border-emerald-500 text-emerald-700 bg-emerald-50/20' : 'border-slate-200 hover:bg-slate-50'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Filtros</span>
              {isFiltersExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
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
              <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-4 shadow-sm mb-2">
                
                {/* Grid de Filtros */}
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-3">
                  {/* Filtro de Status */}
                  <div>
                    <label className="block text-[10px] font-extrabold text-slate-400 uppercase tracking-wider mb-1">Filtrar por Status</label>
                    <select 
                      value={statusFilter}
                      onChange={(e) => setStatusFilter(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 text-xs text-slate-700 font-bold cursor-pointer focus:outline-none focus:border-emerald-600 focus:bg-white"
                    >
                      <option value="Todos">Todos os Status</option>
                      <option value="Rascunho">Rascunho</option>
                      <option value="Pendente">Pendente</option>
                      <option value="Faturado">Faturado</option>
                      <option value="Pago">Comissão Recebida</option>
                      <option value="Cancelado">Cancelado</option>
                      <option value="Enviado">Tag: Enviado</option>
                    </select>
                  </div>

                  {/* Caixa de Busca */}
                  <div>
                    <label className="block text-[10px] font-extrabold text-slate-400 uppercase tracking-wider mb-1">Pesquisar Pedido / Cliente</label>
                    <input
                      type="text"
                      placeholder="Buscar por Nº, cliente..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 text-xs focus:outline-none focus:border-emerald-600 focus:bg-white text-slate-800 font-bold"
                    />
                  </div>

                  {/* Filtro de Representada */}
                  <div>
                    <label className="block text-[10px] font-extrabold text-slate-400 uppercase tracking-wider mb-1">Representada</label>
                    <select 
                      value={filterRepresentadaId}
                      onChange={(e) => setFilterRepresentadaId(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 text-xs text-slate-700 font-bold cursor-pointer focus:outline-none focus:border-emerald-600 focus:bg-white"
                    >
                      <option value="Todos">Todas as Fábricas</option>
                      {representadas.map(rep => (
                        <option key={rep.id} value={rep.id}>{rep.nomeFantasia}</option>
                      ))}
                    </select>
                  </div>

                  {/* Período De */}
                  <div>
                    <label className="block text-[10px] font-extrabold text-slate-400 uppercase tracking-wider mb-1">Período De</label>
                    <input 
                      type="date"
                      value={filterDataDe}
                      onChange={(e) => setFilterDataDe(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 text-xs focus:outline-none focus:border-emerald-600 focus:bg-white text-slate-800 font-mono"
                    />
                  </div>

                  {/* Período Até */}
                  <div>
                    <label className="block text-[10px] font-extrabold text-slate-400 uppercase tracking-wider mb-1">Período Até</label>
                    <input 
                      type="date"
                      value={filterDataAte}
                      onChange={(e) => setFilterDataAte(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 text-xs focus:outline-none focus:border-emerald-600 focus:bg-white text-slate-800 font-mono"
                    />
                  </div>
                </div>

                {/* Central de Exportação e Relatórios */}
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
                  <div className="space-y-0.5">
                    <span className="text-[11px] font-extrabold text-slate-750 uppercase tracking-wide block">Central de Exportação de Relatórios por Período</span>
                    <p className="text-[10px] text-slate-400">
                      Gere relatórios customizados no formato desejado com base nos filtros e período selecionados acima.
                    </p>
                    {pedidosFiltrados.length > 0 && (
                      <span className="inline-block text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-100 mt-1">
                        {pedidosFiltrados.length} pedido(s) filtrado(s) pronto(s) para exportação
                      </span>
                    )}
                  </div>

                  <div className="flex gap-2 shrink-0">
                    {/* Botão de Limpar Filtros */}
                    {(statusFilter !== 'Todos' || searchQuery !== '' || filterRepresentadaId !== 'Todos' || filterDataDe !== '' || filterDataAte !== '') && (
                      <button
                        onClick={() => {
                          setStatusFilter('Todos');
                          setSearchQuery('');
                          setFilterRepresentadaId('Todos');
                          setFilterDataDe('');
                          setFilterDataAte('');
                        }}
                        className="bg-white hover:bg-slate-150 border border-slate-200 text-slate-500 hover:text-slate-700 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1"
                        title="Limpar todos os filtros ativos"
                      >
                        Limpar Filtros
                      </button>
                    )}

                    {/* Botão Exportar CSV */}
                    <button
                      onClick={handleExportCSV}
                      disabled={pedidosFiltrados.length === 0}
                      className="bg-white hover:bg-slate-100 border border-slate-250 text-slate-700 disabled:opacity-50 disabled:cursor-not-allowed px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 shadow-xs"
                      title="Exportar planilha CSV com dados filtrados"
                    >
                      <Download className="w-3.5 h-3.5 text-slate-500" />
                      <span>Exportar Planilha (CSV)</span>
                    </button>

                    {/* Botão Exportar PDF */}
                    <button
                      onClick={async () => {
                        const { gerarResumoPeriodoPDF } = await import('../lib/pdfGenerator');
                        gerarResumoPeriodoPDF(pedidosFiltrados, clientes, representadas, filterDataDe, filterDataAte, empresaRepresentacao);
                      }}
                      disabled={pedidosFiltrados.length === 0}
                      className="bg-emerald-600 hover:bg-emerald-700 text-white disabled:bg-slate-300 disabled:cursor-not-allowed px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 shadow-xs shadow-emerald-100"
                      title="Gerar PDF detalhado com dados filtrados"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span>Exportar Resumo (PDF)</span>
                    </button>
                  </div>
                </div>

              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {pedidosFiltrados.length === 0 ? (
          <div className="p-8 text-center bg-white border border-slate-200 rounded-xl text-xs text-slate-400 italic">
            Nenhum pedido de venda encontrado para os filtros ativos.
          </div>
        ) : (
          <div className="space-y-3">
            {pedidosFiltrados.map(p => {
              const cli = clientes.find(c => c.id === p.clienteId);
              const rep = representadas.find(r => r.id === p.representadaId);

              const badgeColor =
                p.status === 'Aprovado' ? 'text-emerald-700 bg-emerald-50 border-emerald-200' :
                p.status === 'Aguardando aprovação' ? 'text-amber-700 bg-amber-50 border-amber-200' :
                p.status === 'Pago' ? 'text-emerald-700 bg-emerald-50 border-emerald-200' :
                p.status === 'Faturado' ? 'text-blue-700 bg-blue-50 border-blue-200' :
                p.status === 'Pendente' ? 'text-amber-700 bg-amber-50 border-amber-200' :
                p.status === 'Rascunho' ? 'text-slate-600 bg-slate-50 border-slate-200' : 'text-red-700 bg-red-50 border-red-200';

              return (
                <div key={p.id} className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-3 hover:shadow-md transition-all relative">
                  
                  {/* Linha de Cabeçalho */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                    <div className="flex items-center gap-3">
                      <span className="font-mono text-xs font-bold text-slate-400">PEDIDO</span>
                      <h5 className="font-mono font-extrabold text-base text-slate-800">#{p.numeroPedido}</h5>
                      <span className="text-slate-300">|</span>
                      <span className="font-mono text-[11px] text-slate-500">{formatarData(p.dataPedido)}</span>
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                      {p.operationType === RESALE ? (
                        <span className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold border ${badgeColor}`}>{p.status}</span>
                      ) : (
                        <select
                          aria-label={`Alterar status do pedido ${p.numeroPedido}`}
                          value={p.status}
                          onChange={(event) => void onEdit({ ...p, status: event.target.value as PedidoStatus })}
                          className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold border cursor-pointer focus:outline-none focus:ring-2 focus:ring-emerald-200 ${badgeColor}`}
                          title="Alterar status do pedido"
                        >
                          <option value="Rascunho">Rascunho</option>
                          <option value="Pendente">Pendente</option>
                          <option value="Faturado">Faturado</option>
                          <option value="Pago">Pago</option>
                          <option value="Cancelado">Cancelado</option>
                        </select>
                      )}
                      {p.foiEnviado && p.status !== 'Faturado' && (
                        <span
                          title={p.enviadoVia ? `Enviado por ${p.enviadoVia}` : 'Pedido enviado'}
                          className="px-2 py-0.5 rounded text-[10px] font-mono font-bold border text-emerald-700 bg-emerald-50 border-emerald-200"
                        >
                          Enviado
                        </span>
                      )}
                      <span className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold border ${
                        (p.tipoFaturamento || cli?.tipoFaturamento) === 'Notinha' || (p.tipoFaturamento || cli?.tipoFaturamento) === 'Nf 0%'
                          ? 'bg-amber-50 text-amber-800 border-amber-200'
                          : 'bg-blue-50 text-blue-800 border-blue-200'
                      }`}>
                        📄 {formatarTipoFaturamento(p.tipoFaturamento || cli?.tipoFaturamento, p.percentualNfPauta)}
                      </span>
                      {p.opcaoFrete && p.opcaoFrete !== 'nenhum' && (
                        <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold border bg-slate-50 text-slate-700 border-slate-200">
                          🚚 {getOrderFreightModeLabel(p)}
                        </span>
                      )}
                      
                      <div className="flex items-center gap-1 ml-2">
                        <button 
                          onClick={() => setPrintPedido(p)}
                          className="p-1.5 text-slate-500 hover:text-emerald-700 hover:bg-slate-50 rounded transition-colors cursor-pointer"
                          title="Visualização para Impressão (Print View)"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        <button 
                          onClick={() => handleDownloadOrderPdf(p)}
                          disabled={downloadingOrderPdfId !== null}
                          aria-label={downloadingOrderPdfId === p.id ? 'Gerando PDF do pedido' : 'Baixar Pedido (PDF)'}
                          className="p-1.5 text-slate-500 hover:text-emerald-700 hover:bg-slate-50 rounded transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-wait"
                          title={downloadingOrderPdfId === p.id ? 'Gerando PDF...' : 'Baixar Pedido (PDF)'}
                        >
                          {downloadingOrderPdfId === p.id
                            ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            : <Printer className="w-3.5 h-3.5" />}
                        </button>
                        {!fiscalDemoEnabled && p.operationType !== RESALE && <>
                          <button
                            onClick={() => handleOpenEmailModal(p)}
                            className="p-1.5 text-slate-500 hover:text-emerald-700 hover:bg-slate-50 rounded transition-colors cursor-pointer"
                            title="Enviar por E-mail"
                          >
                            <Mail className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => handleSendWhatsApp(p)}
                            className="p-1.5 text-slate-500 hover:text-emerald-700 hover:bg-slate-50 rounded transition-colors cursor-pointer"
                            title="Enviar via WhatsApp"
                          >
                            <MessageCircle className="w-3.5 h-3.5 text-emerald-600" />
                          </button>
                        </>}
                        {(p.operationType !== RESALE || fiscalOperatorAllowed) && <button
                          onClick={() => handleLoadForEdit(p)}
                          className="p-1.5 text-slate-500 hover:text-emerald-700 hover:bg-slate-50 rounded transition-colors cursor-pointer"
                          title="Editar"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>}
                        {p.operationType !== RESALE && <button
                          onClick={() => {
                            if (confirm(`Excluir permanentemente o pedido #${p.numeroPedido}?`)) {
                              onDelete(p.id);
                            }
                          }}
                          className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded transition-colors cursor-pointer"
                          title="Excluir"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>}
                      </div>
                    </div>
                  </div>

                  {orderPdfDownloadError?.orderId === p.id && (
                    <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[11px] text-red-800">
                      {orderPdfDownloadError.message}
                    </p>
                  )}

                  {p.operationType === RESALE && fiscalDemoEnabled && fiscalOperatorAllowed && (
                    <section className="space-y-2 rounded-xl border border-amber-200 bg-amber-50/50 p-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-bold text-amber-950">Revenda própria · {p.status}</span>
                        {p.status === 'Aguardando aprovação' && (
                          <button
                            type="button"
                            disabled={isApprovingResaleId === p.id}
                            onClick={() => void approveFiscalResale(p)}
                            className="rounded-lg bg-amber-700 px-3 py-1.5 text-[11px] font-bold text-white disabled:opacity-60"
                          >
                            {isApprovingResaleId === p.id ? 'Aprovando…' : 'Aprovar revenda'}
                          </button>
                        )}
                        {p.status === 'Aprovado' && (
                          <button
                            type="button"
                            onClick={() => setActiveFiscalPanelOrderId((current) => current === p.id ? null : p.id)}
                            className="rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-[11px] font-bold text-amber-950"
                          >
                            {activeFiscalPanelOrderId === p.id ? 'Fechar simulação' : 'Abrir simulação fiscal'}
                          </button>
                        )}
                      </div>
                      {fiscalAccessError && <p role="alert" className="text-xs text-red-700">{fiscalAccessError}</p>}
                      {activeFiscalPanelOrderId === p.id && p.status === 'Aprovado' && <FiscalSimulationPanel order={p} />}
                    </section>
                  )}

                  {/* Informações de Vendas */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs pt-1">
                    <div>
                      <span className="text-[10px] uppercase font-mono tracking-wider text-slate-400 block">Cliente (Comprador)</span>
                      <strong className="text-slate-800 text-[13px] font-serif block mt-0.5">{cli ? cli.nomeFantasia : 'Não Encontrado'}</strong>
                      <span className="text-slate-400 block mt-0.5 text-[10px]">{cli ? cli.razaoSocial : ''}</span>
                    </div>

                    <div>
                      <span className="text-[10px] uppercase font-mono tracking-wider text-slate-400 block">Representada (Fábrica)</span>
                      <strong className="text-slate-800 text-[13px] font-serif block mt-0.5">{rep ? rep.nomeFantasia : 'Não Encontrado'}</strong>
                      <span className="text-slate-400 block mt-0.5 text-[10px]">{rep ? rep.razaoSocial : ''}</span>
                    </div>

                    <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-100 flex flex-col justify-between gap-1">
                      <div className="flex justify-between font-mono text-[10px]">
                        <span className="text-slate-400 uppercase tracking-wider">Produtos:</span>
                        <span className="text-slate-700 font-bold">{formatarMoeda(p.valorSubtotal || (p.valorFrete ? p.valorTotal - p.valorFrete : p.valorTotal))}</span>
                      </div>
                      {Boolean(p.valorFrete && p.valorFrete > 0) && (
                        <div className="flex justify-between font-mono text-[10px]">
                          <span className="text-slate-400 uppercase tracking-wider flex items-center gap-1">
                            <Truck className="w-3 h-3 text-emerald-600 shrink-0" />
                            <span>Frete ({getOrderFreightModeLabel(p)}):</span>
                          </span>
                          <span className="text-slate-700 font-bold">{formatarMoeda(p.valorFrete || 0)}</span>
                        </div>
                      )}
                      {getOrderCubageText(p) && (
                        <div className="flex justify-between font-mono text-[10px]">
                          <span className="text-slate-400 uppercase tracking-wider">Volume:</span>
                          <span className="text-slate-700 font-bold">{getOrderCubageText(p)}</span>
                        </div>
                      )}
                      <div className="flex justify-between items-center font-mono text-[10px] pt-1 border-t border-slate-200/60">
                        <span className="text-slate-600 font-bold uppercase tracking-wider">Total Pedido:</span>
                        <strong className="text-slate-900 text-xs font-extrabold">{formatarMoeda(p.valorTotal)}</strong>
                      </div>
                      <div className="flex justify-between items-center font-mono text-[9px]">
                        <span className="text-emerald-700">Sua Comissão ({p.comissaoPercentual}%):</span>
                        <strong className="text-emerald-700 font-bold">{formatarMoeda(p.valorComissao)}</strong>
                      </div>
                    </div>
                  </div>

                  {/* Tabela de Produtos Acoplada do Pedido */}
                  <div className="pt-2">
                    <span className="text-[10px] uppercase font-mono tracking-wider text-slate-400 block mb-1.5">Itens do Pedido ({p.itens.length})</span>
                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                      {p.itens.map(it => (
                        <div key={it.id} className="bg-slate-50/50 p-2 rounded-lg border border-slate-100 flex justify-between items-center text-[11px]">
                          <div className="flex flex-col min-w-0">
                            <span className="font-serif text-slate-700 font-bold overflow-hidden text-ellipsis whitespace-nowrap">{it.descricao}</span>
                            {(it.cor || it.variacao) && (
                              <div className="flex gap-1 mt-0.5 text-[9px] font-mono text-slate-500">
                                {it.cor && <span>Cor: {it.cor}</span>}
                                {it.variacao && <span>Var: {it.variacao}</span>}
                              </div>
                            )}
                          </div>
                          <span className="font-mono text-slate-500 font-bold shrink-0 text-right">{it.quantidade}x {formatarMoeda(it.precoUnitario)}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Observações Adicionadas */}
                  {p.observacoes && (
                    <div className="pt-2 text-[11px] text-slate-500 italic border-t border-dashed border-slate-100">
                      Observações: {p.observacoes}
                    </div>
                  )}

                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Modal para envio de Pedido via E-mail */}
      <AnimatePresence>
        {emailPedido && (
          <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-2xl shadow-xl border border-slate-200 max-w-lg w-full overflow-hidden"
            >
              {/* Header */}
              <div className="px-5 py-4 border-b border-slate-100 bg-slate-50 flex items-center justify-between">
                <div className="flex items-center gap-2 text-slate-800">
                  <Mail className="w-5 h-5 text-emerald-600" />
                  <h3 className="font-serif font-bold text-sm text-slate-800">
                    Enviar Pedido #{emailPedido.numeroPedido} por E-mail
                  </h3>
                </div>
                <button
                  onClick={() => setEmailPedido(null)}
                  className="text-slate-400 hover:text-slate-600 font-bold text-lg cursor-pointer"
                  disabled={isSendingEmail}
                >
                  &times;
                </button>
              </div>

              {/* Form */}
              <form onSubmit={handleSendEmail} className="p-5 space-y-4">
                {emailSuccess ? (
                  <div className="py-8 text-center space-y-2">
                    <div className="mx-auto w-12 h-12 bg-emerald-50 text-emerald-600 rounded-full flex items-center justify-center animate-bounce">
                      <Check className="w-6 h-6" />
                    </div>
                    <h4 className="font-serif font-bold text-slate-800 text-sm">E-mail Enviado com Sucesso!</h4>
                    <p className="text-[11px] text-slate-400">O pedido foi processado e enviado para <strong>{emailRecipient}</strong>.</p>
                    {emailMarkWarning && <p className="text-[11px] text-amber-700">{emailMarkWarning}</p>}
                  </div>
                ) : (
                  <>
                    <div className="space-y-1.5 text-xs">
                      <label className="block text-slate-500 font-mono uppercase text-[9px]">Enviar Para</label>
                      <div className="grid grid-cols-3 gap-1 bg-slate-100 p-1 rounded-xl">
                        <button
                          type="button"
                          onClick={() => handleRecipientTypeChange('cliente')}
                          className={`py-1.5 rounded-lg text-[11px] font-bold transition-all cursor-pointer text-center ${
                            recipientType === 'cliente'
                              ? 'bg-emerald-600 text-white shadow-xs'
                              : 'text-slate-600 hover:text-slate-800 hover:bg-slate-50'
                          }`}
                          disabled={isSendingEmail}
                        >
                          Cliente
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRecipientTypeChange('fornecedor')}
                          className={`py-1.5 rounded-lg text-[11px] font-bold transition-all cursor-pointer text-center ${
                            recipientType === 'fornecedor'
                              ? 'bg-emerald-600 text-white shadow-xs'
                              : 'text-slate-600 hover:text-slate-800 hover:bg-slate-50'
                          }`}
                          disabled={isSendingEmail}
                        >
                          Fornecedor
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRecipientTypeChange('ambos')}
                          className={`py-1.5 rounded-lg text-[11px] font-bold transition-all cursor-pointer text-center ${
                            recipientType === 'ambos'
                              ? 'bg-emerald-600 text-white shadow-xs'
                              : 'text-slate-600 hover:text-slate-800 hover:bg-slate-50'
                          }`}
                          disabled={isSendingEmail}
                        >
                          Ambos
                        </button>
                      </div>
                    </div>

                    <div className="space-y-1 text-xs">
                      <label className="block text-slate-500 font-mono uppercase text-[9px]">E-mail do Destinatário <span className="text-red-500">*</span></label>
                      <input
                        type="text"
                        required
                        placeholder="E-mail cadastrado no pedido"
                        value={emailRecipient}
                        readOnly
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs focus:outline-none focus:border-emerald-600 focus:bg-white text-slate-800"
                        disabled={isSendingEmail}
                      />
                    </div>

                    <div className="space-y-1 text-xs">
                      <label className="block text-slate-500 font-mono uppercase text-[9px]">Assunto do E-mail</label>
                      <input
                        type="text"
                        required
                        placeholder="Assunto"
                        value={emailSubject}
                        onChange={(e) => setEmailSubject(e.target.value)}
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs focus:outline-none focus:border-emerald-600 focus:bg-white text-slate-800 font-bold"
                        disabled={isSendingEmail}
                      />
                    </div>

                    <div className="space-y-1 text-xs">
                      <label className="block text-slate-500 font-mono uppercase text-[9px]">Mensagem</label>
                      <textarea
                        rows={5}
                        required
                        value={emailBody}
                        onChange={(e) => setEmailBody(e.target.value)}
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs focus:outline-none focus:border-emerald-600 focus:bg-white text-slate-800 leading-relaxed resize-none"
                        disabled={isSendingEmail}
                      />
                    </div>

                    <div className="bg-emerald-50/50 border border-dashed border-emerald-200 p-3 rounded-lg flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <FileText className="w-5 h-5 text-emerald-600" />
                        <div className="text-left">
                          <p className="text-[11px] font-mono font-bold text-slate-700">Pedido_{emailPedido.numeroPedido}.pdf</p>
                          <p className="text-[9px] text-slate-400">PDF gerado no servidor ao enviar ou baixar para anexar</p>
                        </div>
                      </div>
                      <span className="text-[9px] uppercase font-mono font-bold text-emerald-600 bg-white border border-emerald-100 px-1.5 py-0.5 rounded">
                        PDF
                      </span>
                    </div>

                    <div className="bg-emerald-50/70 border border-emerald-100 p-3 rounded-xl text-[11px] text-emerald-900 leading-relaxed">
                      O envio automático usa o pedido e os destinatários cadastrados no servidor. O e-mail manual continua disponível como alternativa; abrir um rascunho ou baixar o PDF não registra o pedido como enviado.
                    </div>

                    {emailFallbackMessage && (
                      <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-[11px] leading-relaxed text-amber-900 space-y-2">
                        <p>{emailFallbackMessage}</p>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={handleDownloadEmailPdf}
                            disabled={isDownloadingEmailPdf}
                            className="rounded-lg border border-amber-300 bg-white px-3 py-2 font-bold hover:bg-amber-100 disabled:opacity-60"
                          >
                            {isDownloadingEmailPdf ? 'Gerando PDF...' : 'Baixar PDF para anexar'}
                          </button>
                          {!emailFallbackDraftBlocked && <a
                            href={buildOrderEmailMailtoUrl({ recipient: emailRecipient, subject: emailSubject, body: emailBody })}
                            target="_blank"
                            rel="noreferrer"
                            onClick={() => setEmailFallbackOpened(true)}
                            className="rounded-lg border border-amber-300 bg-white px-3 py-2 font-bold hover:bg-amber-100"
                          >
                            Abrir rascunho de e-mail
                          </a>}
                        </div>
                        {emailFallbackDownloadError && <p className="text-red-700">{emailFallbackDownloadError}</p>}
                        {emailFallbackDraftBlocked
                          ? <p>O envio pode ter sido aceito por alguns destinatários. O rascunho ficou bloqueado para evitar duplicidade; confira a pasta Enviados e contate somente quem não recebeu.</p>
                          : <p>O rascunho não leva anexo automático: anexe o PDF baixado. O pedido só recebe a etiqueta depois de você confirmar o envio manual.</p>}
                      </div>
                    )}

                    {emailFallbackOpened && (
                      <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-[11px] leading-relaxed text-emerald-800">
                        Depois de concluir o envio no seu aplicativo de e-mail, confirme no botão abaixo para registrar a etiqueta no pedido.
                      </div>
                    )}

                    {/* Footer */}
                    <div className="pt-2 border-t border-slate-100 flex justify-end gap-3">
                      <button
                        type="button"
                        onClick={() => setEmailPedido(null)}
                        className="px-4 py-2 border border-slate-200 text-slate-600 rounded-lg text-xs font-medium hover:bg-slate-50 cursor-pointer"
                        disabled={isSendingEmail}
                      >
                        Cancelar
                      </button>
                      <button
                        type="submit"
                        className="bg-emerald-600 hover:bg-emerald-700 text-white px-5 py-2 rounded-lg text-xs font-bold transition-all shadow-md cursor-pointer flex items-center gap-1.5"
                        disabled={isSendingEmail || (emailFallbackLocked && !emailFallbackOpened)}
                      >
                        {isSendingEmail ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            <span>Enviando...</span>
                          </>
                        ) : (
                          <>
                            <Send className="w-3.5 h-3.5" />
                            <span>{emailFallbackOpened ? 'Confirmar envio manual' : emailFallbackLocked ? 'Envio automático bloqueado' : 'Enviar por Gmail'}</span>
                          </>
                        )}
                      </button>
                    </div>
                  </>
                )}
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Modal de Visualização para Impressão */}
      <AnimatePresence>
        {printPedido && (() => {
          const cli = clientes.find(c => c.id === printPedido.clienteId);
          const rep = representadas.find(r => r.id === printPedido.representadaId);
          const logoToUse = rep?.logoUrl || empresaRepresentacao?.logoUrl;
          
          return (
            <PrintPortal>
            <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 print-page-root print:p-0 print:bg-white print:static print:inset-auto">
              <style>{`
                @media print {
                  @page {
                    size: A4;
                    margin: 12mm;
                  }
                  body {
                    background: white !important;
                    color: black !important;
                    height: auto !important;
                    min-height: 0 !important;
                    overflow: visible !important;
                  }
                  #root {
                    display: none !important;
                  }
                  body * {
                    visibility: hidden !important;
                  }
                  .print-page-root,
                  .print-page-root * {
                    visibility: visible !important;
                  }
                  .print-page-root {
                    position: static !important;
                    inset: auto !important;
                    display: block !important;
                    width: auto !important;
                    height: auto !important;
                    min-height: 0 !important;
                    max-height: none !important;
                    overflow: visible !important;
                    padding: 0 !important;
                    margin: 0 !important;
                    background: white !important;
                    backdrop-filter: none !important;
                    opacity: 1 !important;
                    transform: none !important;
                  }
                  .print-wrapper {
                    position: static !important;
                    inset: auto !important;
                    display: block !important;
                    width: 100% !important;
                    height: auto !important;
                    min-height: 0 !important;
                    max-width: none !important;
                    max-height: none !important;
                    overflow: visible !important;
                    padding: 0 !important;
                    margin: 0 !important;
                    background: white !important;
                    box-shadow: none !important;
                    border: none !important;
                    border-radius: 0 !important;
                    opacity: 1 !important;
                    transform: none !important;
                  }
                  #print-section {
                    position: static !important;
                    display: block !important;
                    width: 100% !important;
                    height: auto !important;
                    min-height: 0 !important;
                    max-height: none !important;
                    overflow: visible !important;
                    transform: none !important;
                  }
                  .print-order-items {
                    overflow: visible !important;
                  }
                  .print-order-items thead {
                    display: table-header-group !important;
                  }
                  .print-order-items tfoot {
                    display: table-footer-group !important;
                  }
                  .print-order-items tr {
                    break-inside: avoid !important;
                    page-break-inside: avoid !important;
                  }
                  .print-page-root * {
                    transform: none !important;
                  }
                  .no-print {
                    display: none !important;
                  }
                }
              `}</style>

              <motion.div
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.95 }}
                className="bg-white rounded-2xl shadow-xl border border-slate-200 max-w-4xl w-full flex flex-col max-h-[90vh] print-wrapper print:shadow-none print:border-none print:max-h-none print:w-full"
              >
                {/* Control Header Bar */}
                <div className="px-6 py-4 border-b border-slate-100 bg-slate-50 flex items-center justify-between shrink-0 no-print">
                  <div className="flex items-center gap-2 text-slate-800">
                    <Printer className="w-5 h-5 text-emerald-600" />
                    <h3 className="font-serif font-bold text-base text-slate-800">
                      Visualização para Impressão - Pedido #{printPedido.numeroPedido}
                    </h3>
                  </div>
                  <div className="flex gap-2.5">
                    <button
                      type="button"
                      onClick={() => window.print()}
                      className="bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer shadow-md shadow-emerald-100"
                    >
                      <Printer className="w-4 h-4" />
                      <span>Imprimir Documento</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setPrintPedido(null)}
                      className="px-4 py-2 border border-slate-200 text-slate-600 rounded-xl text-xs font-medium hover:bg-slate-50 cursor-pointer"
                    >
                      Fechar
                    </button>
                  </div>
                </div>

                {/* Printable content container */}
                <div className="p-8 overflow-y-auto space-y-6 print:p-0 bg-white print:overflow-visible" id="print-section">
                  
                  {/* Header Banner */}
                  <div className="border-b-2 border-slate-800 pb-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                    <div className="flex items-center gap-4">
                      {logoToUse ? (
                        <img 
                          src={logoToUse} 
                          alt="Logo" 
                          referrerPolicy="no-referrer"
                          className="max-h-16 max-w-[150px] object-contain rounded-lg border border-slate-100 p-1" 
                        />
                      ) : (
                        <div className="w-16 h-16 bg-slate-900 text-white font-serif font-extrabold text-2xl flex items-center justify-center rounded-xl">
                          RP
                        </div>
                      )}
                      <div>
                        <h2 className="font-serif font-extrabold text-lg text-slate-900 leading-tight">
                          {empresaRepresentacao?.nomeFantasia || 'REPRESENTAÇÃO COMERCIAL'}
                        </h2>
                        <p className="text-xs text-slate-500 font-medium">
                          {empresaRepresentacao?.razaoSocial || 'Sistema Integrado de Vendas'}
                        </p>
                        <p className="text-[10px] text-slate-400 font-mono mt-0.5">
                          {empresaRepresentacao?.cnpj ? `CNPJ: ${empresaRepresentacao.cnpj}` : 'Cópia Informativa de Pedido'}
                        </p>
                      </div>
                    </div>

                    <div className="text-left sm:text-right text-[11px] text-slate-500 space-y-0.5 font-mono">
                      {empresaRepresentacao?.endereco && <p>{empresaRepresentacao.endereco}</p>}
                      {empresaRepresentacao?.telefone && <p>Telefone: {empresaRepresentacao.telefone}</p>}
                      {empresaRepresentacao?.email && <p>E-mail: {empresaRepresentacao.email}</p>}
                    </div>
                  </div>

                  {/* Title and ID banner */}
                  <div className="bg-slate-50 border border-slate-200 p-4 rounded-xl flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 print:bg-white print:border-slate-300">
                    <div>
                      <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-slate-400 block">Documento de Venda</span>
                      <h3 className="font-mono font-extrabold text-base text-slate-900">
                        PEDIDO DE VENDA: #{printPedido.numeroPedido}
                      </h3>
                    </div>
                    <div className="text-left sm:text-right font-mono text-xs space-y-0.5">
                      <p className="text-slate-500">Emissão: <strong className="text-slate-800">{formatarData(printPedido.dataPedido)}</strong></p>
                      <p className="text-slate-500">Faturamento: <strong className="text-slate-800">📄 {formatarTipoFaturamento(printPedido.tipoFaturamento || cli?.tipoFaturamento, printPedido.percentualNfPauta)}</strong></p>
                      <p className="text-slate-500">
                        Frete: <strong className="text-slate-800">
                          {formatOrderFreightCopyText(printPedido, formatarMoeda, 'Sem Frete')}
                        </strong>
                      </p>
                      {getOrderCubageText(printPedido) && (
                        <p className="text-slate-500">Volume total: <strong className="text-slate-800">{getOrderCubageText(printPedido)}</strong></p>
                      )}
                      <p className="text-slate-500 mt-0.5">Status: <span className="font-bold text-emerald-700">{printPedido.status.toUpperCase()}</span></p>
                    </div>
                  </div>

                  {/* Two columns: Representada and Cliente */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    
                    {/* Representada Column */}
                    <div className="border border-slate-200 rounded-xl p-4 space-y-2 print:border-slate-300">
                      <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-emerald-700 block border-b border-slate-100 pb-1">
                        REPRESENTADA / FÁBRICA
                      </span>
                      <div className="space-y-1 text-xs">
                        <p className="text-slate-800"><span className="text-slate-400 font-mono text-[11px]">Nome:</span> <strong>{rep?.nomeFantasia || 'N/A'}</strong></p>
                        <p className="text-slate-600"><span className="text-slate-400 font-mono text-[11px]">Razão:</span> {rep?.razaoSocial || 'N/A'}</p>
                        <p className="text-slate-600 font-mono text-[11px]"><span className="text-slate-400">CNPJ:</span> {rep?.cnpj || 'N/A'}</p>
                        <p className="text-slate-600"><span className="text-slate-400 font-mono text-[11px]">Contato:</span> {rep?.contato || 'N/A'}</p>
                        {rep?.telefone && <p className="text-slate-600"><span className="text-slate-400 font-mono text-[11px]">Telefone:</span> {rep.telefone}</p>}
                        {shouldShowRepresentadaEmailInOrderCopy(rep) && <p className="text-slate-600"><span className="text-slate-400 font-mono text-[11px]">E-mail:</span> {rep?.email}</p>}
                      </div>
                    </div>

                    {/* Cliente Column */}
                    <div className="border border-slate-200 rounded-xl p-4 space-y-2 print:border-slate-300">
                      <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-emerald-700 block border-b border-slate-100 pb-1">
                        CLIENTE / COMPRADOR
                      </span>
                      <div className="space-y-1 text-xs">
                        <p className="text-slate-800"><span className="text-slate-400 font-mono text-[11px]">Nome:</span> <strong>{cli?.nomeFantasia || 'N/A'}</strong></p>
                        <p className="text-slate-600"><span className="text-slate-400 font-mono text-[11px]">Razão:</span> {cli?.razaoSocial || 'N/A'}</p>
                        <p className="text-slate-600 font-mono text-[11px]"><span className="text-slate-400">CNPJ:</span> {cli?.cnpj || 'N/A'}</p>
                        <p className="text-slate-600"><span className="text-slate-400 font-mono text-[11px]">Local:</span> {cli?.endereco || ''}, {cli?.cidade || 'N/A'}-{cli?.uf || ''}</p>
                        {cli?.telefone && <p className="text-slate-600"><span className="text-slate-400 font-mono text-[11px]">Telefone:</span> {cli.telefone}</p>}
                        {cli?.email && <p className="text-slate-600"><span className="text-slate-400 font-mono text-[11px]">E-mail:</span> {cli.email}</p>}
                      </div>
                    </div>

                  </div>

                  {/* Items List Table */}
                  <div className="space-y-2">
                    <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-slate-400 block">
                      Itens / Produtos Faturados
                    </span>
                    
                    <div className="border border-slate-200 rounded-xl overflow-hidden print-order-items print:border-slate-300">
                      <table className="w-full text-left text-xs border-collapse">
                        <thead>
                          <tr className="bg-slate-900 text-white font-mono text-[10px] uppercase">
                            <th className="py-2.5 px-3 font-bold text-center">Foto</th>
                            <th className="py-2.5 px-4 font-bold">Produto / Descrição</th>
                            <th className="py-2.5 px-4 font-bold">Cor / Var</th>
                            <th className="py-2.5 px-4 font-bold text-center">Quant.</th>
                            <th className="py-2.5 px-4 font-bold text-right">Preço Unit.</th>
                            <th className="py-2.5 px-4 font-bold text-right">Total Item</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {printPedido.itens.map((it, idx) => (
                            <tr key={it.id} className={idx % 2 === 1 ? 'bg-slate-50/50' : 'bg-white'}>
                              <td className="py-2 px-3 text-center align-middle">
                                {getOrderItemPhoto(it) && (
                                  <img
                                    src={getOrderItemPhoto(it)}
                                    alt={`Foto de ${it.descricao}`}
                                    className="mx-auto h-14 w-14 rounded border border-slate-200 bg-white object-contain"
                                  />
                                )}
                              </td>
                              <td className="py-3 px-4 font-serif font-bold text-slate-800">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  {it.codigo && (
                                    <span className="font-mono text-xs text-slate-500 font-bold bg-slate-100 px-1.5 py-0.5 rounded border border-slate-200">
                                      [{it.codigo}]
                                    </span>
                                  )}
                                  <span>{it.descricao}</span>
                                  {it.cor && (
                                    <span className="font-mono text-[11px] text-emerald-800 font-bold bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-100">
                                      Cor: {it.cor}
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="py-3 px-4 text-slate-500 font-mono text-[11px]">
                                {[it.cor ? `Cor: ${it.cor}` : '', it.variacao ? `Var: ${it.variacao}` : ''].filter(Boolean).join(' | ') || '-'}
                              </td>
                              <td className="py-3 px-4 text-slate-700 font-mono text-center font-bold">{it.quantidade}</td>
                              <td className="py-3 px-4 text-slate-600 font-mono text-right">{formatarMoeda(it.precoUnitario)}</td>
                              <td className="py-3 px-4 text-slate-800 font-mono text-right font-bold">{formatarMoeda(it.totalItem)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Payment Terms and Observations */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="text-xs space-y-1">
                      <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-slate-400 block">Condições de Pagamento</span>
                      <div className="p-3 bg-slate-50 rounded-lg border border-slate-100 italic text-slate-600 font-serif leading-relaxed">
                        {printPedido.condicoesPagamento || 'Não informadas.'}
                        
                        {printPedido.condicoesPagamento && (
                          <div className="mt-3 flex flex-wrap gap-2">
                            {calcularParcelas(printPedido.valorTotal, printPedido.dataPedido, printPedido.condicoesPagamento).map((p) => (
                              <div key={p.numero} className="bg-white border border-slate-200 rounded-md p-2 shadow-sm text-center min-w-[70px]">
                                <div className="text-[9px] font-bold text-slate-500 uppercase flex justify-center items-center gap-1">
                                  <Calendar className="w-3 h-3" />
                                  {formatarData(p.dataVencimento)}
                                </div>
                                <div className="font-extrabold text-emerald-700 mt-0.5 text-xs">
                                  {formatarMoeda(p.valor)}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="text-xs space-y-1">
                      <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-slate-400 block">Observações de Faturamento</span>
                      <div className="p-3 bg-slate-50 rounded-lg border border-slate-100 italic text-slate-600 font-serif leading-relaxed">
                        {printPedido.observacoes || 'Nenhuma observação informada.'}
                      </div>
                    </div>
                  </div>

                  {/* Financial Total Summary Panel */}
                  <div className="border-t border-slate-200 pt-4 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
                    <div className="text-xs text-slate-500 font-mono">
                      <p>Vendedor: <strong className="text-slate-800">{currentUser?.nome || 'Raul Soares (Representante)'}</strong></p>
                      <p>E-mail: {currentUser?.email || 'raulsoares@representaprosistema.com'}</p>
                    </div>

                    <div className="bg-slate-900 text-white rounded-xl p-4 min-w-[280px] space-y-1.5 font-mono text-xs ml-auto">
                      <div className="flex justify-between text-slate-400 border-b border-dashed border-slate-700 pb-1.5">
                        <span>SUBTOTAL PRODUTOS:</span>
                        <span className="font-bold text-white">{formatarMoeda(printPedido.valorSubtotal || (printPedido.valorFrete ? printPedido.valorTotal - printPedido.valorFrete : printPedido.valorTotal))}</span>
                      </div>
                      {Boolean(printPedido.valorFrete && printPedido.valorFrete > 0) && (
                        <div className="flex justify-between text-slate-300 border-b border-dashed border-slate-700 pb-1.5">
                          <span>FRETE ({getOrderFreightModeLabel(printPedido)}):</span>
                          <span className="font-bold text-emerald-400">{formatarMoeda(printPedido.valorFrete || 0)}</span>
                        </div>
                      )}
                      <div className="flex justify-between text-sm pt-0.5">
                        <span className="font-bold">TOTAL FATURADO:</span>
                        <span className="font-extrabold text-white text-base">{formatarMoeda(printPedido.valorTotal)}</span>
                      </div>
                    </div>
                  </div>

                  {/* Copyright Footer */}
                  <div className="border-t border-dashed border-slate-200 pt-5 text-center text-[10px] text-slate-400 italic space-y-1">
                    <p>Este documento é uma cópia digital informativa emitida via RepresentaPRO para faturamento comercial.</p>
                    <p className="font-bold">© {new Date().getFullYear()} Desenvolvido por Raul Soares | WhatsApp: (32) 99909-8468</p>
                  </div>

                </div>
              </motion.div>
            </div>
            </PrintPortal>
          );
        })()}
      </AnimatePresence>

      {/* Modal Enviar WhatsApp */}
      <AnimatePresence>
        {whatsappModalPedido && (() => {
          const p = whatsappModalPedido;
          const cli = clientes.find(c => c.id === p.clienteId);
          const rep = representadas.find(r => r.id === p.representadaId);

          const messageText = buildWhatsAppMessageText(p);

          const getCleanPhone = (tel?: string) => {
            if (!tel) return '';
            const first = tel.split('/')[0].split('|')[0];
            const digits = first.replace(/\D/g, '');
            if (digits && digits.length <= 11) {
              return `55${digits}`;
            }
            return digits;
          };

          const phoneCliente = getCleanPhone(cli?.telefone);
          const phoneFornecedor = getCleanPhone(rep?.telefone);

          const handleOpenWhatsApp = (phone: string) => {
            if (!phone) {
              alert('Telefone não cadastrado ou em formato inválido.');
              return;
            }
            const url = `https://api.whatsapp.com/send?phone=${phone}&text=${encodeURIComponent(messageText)}`;
            const openedWindow = window.open(url, '_blank');
            if (openedWindow) setWhatsappOpened(true);
            else alert('O navegador bloqueou a janela do WhatsApp. Permita pop-ups para este site e tente novamente.');
          };

          return (
            <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
              <motion.div
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.95 }}
                className="bg-white rounded-2xl shadow-xl border border-slate-100 max-w-lg w-full overflow-hidden flex flex-col max-h-[90vh]"
              >
                {/* Header */}
                <div className="p-4 border-b border-slate-100 bg-emerald-600 text-white flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-lg bg-white/10 flex items-center justify-center shrink-0">
                      <MessageCircle className="w-4 h-4 text-white" />
                    </div>
                    <div>
                      <h4 className="font-mono font-bold text-xs text-white">Enviar Pedido via WhatsApp</h4>
                      <p className="text-emerald-100 text-[10px] font-mono">Pedido #{p.numeroPedido}</p>
                    </div>
                  </div>
                  <button
                    onClick={() => { setWhatsappModalPedido(null); setWhatsappOpened(false); }}
                    className="text-white/80 hover:text-white p-1 rounded-lg hover:bg-white/10 transition-colors cursor-pointer text-xs font-bold"
                  >
                    ✕
                  </button>
                </div>

                {/* Body */}
                <div className="p-5 space-y-4 overflow-y-auto">
                  {/* Direct Send Buttons */}
                  <div className="space-y-2">
                    <label className="block text-xs font-mono uppercase text-slate-500 font-bold">
                      Selecione o Destinatário para Envio:
                    </label>

                    {/* Send to Client */}
                    <button
                      type="button"
                      onClick={() => handleOpenWhatsApp(phoneCliente)}
                      disabled={!phoneCliente}
                      className={`w-full p-3 rounded-xl border flex items-center justify-between text-left transition-all ${
                        phoneCliente
                          ? 'bg-emerald-50/80 border-emerald-200 hover:bg-emerald-100/80 text-emerald-950 cursor-pointer shadow-xs'
                          : 'bg-slate-50 border-slate-200 text-slate-400 opacity-60 cursor-not-allowed'
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <div className="w-8 h-8 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0 font-bold text-xs">
                          👤
                        </div>
                        <div>
                          <span className="block text-xs font-bold text-slate-800">
                            Enviar para o Cliente
                          </span>
                          <span className="block text-[11px] font-mono text-slate-500">
                            {cli?.nomeFantasia || 'Cliente'} {cli?.telefone ? `(${cli.telefone})` : '• (Sem telefone)'}
                          </span>
                        </div>
                      </div>
                      <Send className="w-4 h-4 text-emerald-600 shrink-0" />
                    </button>

                    {/* Send to Supplier */}
                    <button
                      type="button"
                      onClick={() => handleOpenWhatsApp(phoneFornecedor)}
                      disabled={!phoneFornecedor}
                      className={`w-full p-3 rounded-xl border flex items-center justify-between text-left transition-all ${
                        phoneFornecedor
                          ? 'bg-blue-50/80 border-blue-200 hover:bg-blue-100/80 text-blue-950 cursor-pointer shadow-xs'
                          : 'bg-slate-50 border-slate-200 text-slate-400 opacity-60 cursor-not-allowed'
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <div className="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center shrink-0 font-bold text-xs">
                          🏢
                        </div>
                        <div>
                          <span className="block text-xs font-bold text-slate-800">
                            Enviar para o Fornecedor (Fábrica)
                          </span>
                          <span className="block text-[11px] font-mono text-slate-500">
                            {rep?.nomeFantasia || 'Representada'} {rep?.telefone ? `(${rep.telefone})` : '• (Sem telefone)'}
                          </span>
                        </div>
                      </div>
                      <Send className="w-4 h-4 text-blue-600 shrink-0" />
                    </button>
                  </div>

                  {/* Preview Text */}
                  <div className="space-y-1.5 pt-2">
                    <div className="flex items-center justify-between">
                      <label className="block text-xs font-mono uppercase text-slate-500 font-bold">
                        Prévia da Mensagem Formada
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(messageText);
                          alert('Texto da mensagem copiado para a área de transferência!');
                        }}
                        className="text-[11px] font-mono font-bold text-emerald-700 hover:underline cursor-pointer flex items-center gap-1"
                      >
                        📋 Copiar Texto
                      </button>
                    </div>
                    <textarea
                      rows={9}
                      readOnly
                      value={messageText}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs font-mono text-slate-800 leading-relaxed resize-none focus:outline-none"
                    />
                  </div>
                </div>

                {/* Footer */}
                <div className="p-3.5 bg-slate-50 border-t border-slate-100 flex items-center justify-between gap-2">
                  {whatsappOpened ? (
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await markPedidoAsSent(p, 'WhatsApp');
                          setWhatsappModalPedido(null);
                          setWhatsappOpened(false);
                        } catch (error) {
                          console.error('Não foi possível registrar o envio pelo WhatsApp:', error);
                          alert('Não foi possível registrar o envio. Confira sua conexão e tente novamente.');
                        }
                      }}
                      className="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg text-xs transition-colors cursor-pointer"
                    >
                      Marcar como enviado
                    </button>
                  ) : <span className="text-[10px] text-slate-400">A etiqueta será aplicada após a confirmação do envio.</span>}
                  <button
                    type="button"
                    onClick={() => { setWhatsappModalPedido(null); setWhatsappOpened(false); }}
                    className="px-4 py-1.5 bg-slate-200 hover:bg-slate-300 text-slate-700 font-bold rounded-lg text-xs transition-colors cursor-pointer"
                  >Fechar</button>
                </div>
              </motion.div>
            </div>
          );
        })()}
      </AnimatePresence>

      <AnimatePresence>
        {isProductCreateOpen && newOrderProductDraft && (
          <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/60 p-3 sm:p-5">
            <motion.div
              initial={{ opacity: 0, y: 12, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 12, scale: 0.98 }}
              role="dialog"
              aria-modal="true"
              aria-labelledby="new-order-product-title"
              className="w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-2xl bg-white shadow-2xl"
            >
              <form onSubmit={handleCreateNewOrderProduct}>
                <div className="flex items-start justify-between gap-3 border-b border-slate-100 p-4 sm:p-5">
                  <div>
                    <h3 id="new-order-product-title" className="text-base font-bold text-slate-900">
                      Cadastrar produto e adicionar ao pedido
                    </h3>
                    <p className="mt-1 text-xs text-slate-500">
                      Produto será salvo em {selectedRepForItem?.nomeFantasia || 'representada selecionada'}.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleCancelNewOrderProduct}
                    disabled={isCreatingOrderProduct}
                    aria-label="Cancelar cadastro de produto"
                    className="min-h-9 min-w-9 rounded-lg text-slate-500 hover:bg-slate-100 disabled:opacity-50"
                  >
                    <span aria-hidden="true">×</span>
                  </button>
                </div>

                <div className="space-y-3 p-4 sm:p-5">
                  <div className="space-y-1">
                    <label className="block text-[10px] font-mono uppercase text-slate-500">Descrição do produto</label>
                    <input
                      type="text"
                      autoFocus
                      required
                      maxLength={200}
                      value={newOrderProductDraft.nome}
                      onChange={(event) => setNewOrderProductDraft((draft) => draft ? { ...draft, nome: event.target.value } : draft)}
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-800 focus:border-emerald-600 focus:outline-none"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[10px] font-mono uppercase text-slate-500">Código sugerido pelo sistema</label>
                    <input
                      type="text"
                      required
                      maxLength={100}
                      value={newOrderProductDraft.codigo}
                      onChange={(event) => setNewOrderProductDraft((draft) => draft ? { ...draft, codigo: event.target.value.toUpperCase() } : draft)}
                      aria-label="Código sugerido"
                      className="w-full rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm font-mono font-bold text-emerald-900"
                    />
                    <p className="text-[10px] text-slate-500">Confira o código sugerido ou ajuste-o antes de confirmar.</p>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                      <label className="block text-[10px] font-mono uppercase text-slate-500">Cor</label>
                      <input
                        type="text"
                        maxLength={100}
                        value={newOrderProductDraft.cor}
                        onChange={(event) => setNewOrderProductDraft((draft) => draft ? { ...draft, cor: event.target.value } : draft)}
                        placeholder="Opcional"
                        className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-800 focus:border-emerald-600 focus:outline-none"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block text-[10px] font-mono uppercase text-slate-500">Variação / tamanho</label>
                      <input
                        type="text"
                        maxLength={100}
                        value={newOrderProductDraft.variacao}
                        onChange={(event) => setNewOrderProductDraft((draft) => draft ? { ...draft, variacao: event.target.value } : draft)}
                        placeholder="Opcional"
                        className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-800 focus:border-emerald-600 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                      <label className="block text-[10px] font-mono uppercase text-slate-500">Quantidade</label>
                      <input
                        type="number"
                        required
                        min="1"
                        step="1"
                        inputMode="numeric"
                        value={newOrderProductDraft.quantidade}
                        onChange={(event) => setNewOrderProductDraft((draft) => draft ? { ...draft, quantidade: event.target.value } : draft)}
                        className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-800 focus:border-emerald-600 focus:outline-none"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block text-[10px] font-mono uppercase text-slate-500">Preço unitário</label>
                      <input
                        type="number"
                        required
                        min="0"
                        step="0.01"
                        inputMode="decimal"
                        value={newOrderProductDraft.preco}
                        onChange={(event) => setNewOrderProductDraft((draft) => draft ? { ...draft, preco: event.target.value } : draft)}
                        className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-800 focus:border-emerald-600 focus:outline-none"
                      />
                    </div>
                  </div>

                  {orderProductCreateError && (
                    <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                      {orderProductCreateError}
                    </div>
                  )}
                </div>

                <div className="flex flex-col-reverse gap-2 border-t border-slate-100 bg-slate-50 p-4 sm:flex-row sm:justify-end sm:p-5">
                  <button
                    type="button"
                    onClick={handleCancelNewOrderProduct}
                    disabled={isCreatingOrderProduct}
                    className="min-h-10 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 disabled:opacity-50"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={isCreatingOrderProduct || !userPermissions.editarProdutos}
                    className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:cursor-wait disabled:opacity-60"
                  >
                    {isCreatingOrderProduct && <Loader2 className="h-4 w-4 animate-spin" />}
                    Confirmar {newOrderProductDraft.codigo} e adicionar
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Modal Visualizador do Catálogo PDF da Fábrica */}
      <CatalogViewerModal
        isOpen={!!activeCatalogViewer}
        onClose={() => setActiveCatalogViewer(null)}
        title={activeCatalogViewer?.title || 'Fábrica'}
        pdfUrl={activeCatalogViewer?.url}
        pdfName={activeCatalogViewer?.filename}
      />

    </div>
  );
}
