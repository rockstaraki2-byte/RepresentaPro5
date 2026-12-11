import React, { useState } from 'react';
import { EmpresaRepresentacao, Usuario, UserRole, UserPermissions } from '../types';
import { FEATURE_REGISTRY, getModuleToggleRestriction, MODULE_REGISTRY } from '../moduleRegistry.mjs';
import type { FeatureFlags, ModuleFlags, CapabilityKey } from '../moduleRegistry.mjs';
import { 
  Building2, 
  Users, 
  UserPlus, 
  ShieldAlert, 
  CheckCircle2, 
  XCircle, 
  Plus, 
  Edit3, 
  Trash2, 
  Building,
  KeyRound,
  Lock,
  User,
  Activity,
  Globe,
  Briefcase,
  ShieldCheck,
  CheckSquare,
  Square,
  Sparkles
} from 'lucide-react';
import { formatarCNPJ, formatarTelefone, getUserPermissions } from '../utils';

interface AdminTabProps {
  empresas: EmpresaRepresentacao[];
  usuarios: Usuario[];
  activeEmpresaId: string;
  currentUserId: string;
  onAddEmpresa: (emp: EmpresaRepresentacao) => void;
  onEditEmpresa: (emp: EmpresaRepresentacao) => void;
  onDeleteEmpresa: (id: string) => void;
  onAddUsuario: (usr: Usuario) => void;
  onEditUsuario: (usr: Usuario) => void;
  onDeleteUsuario: (id: string) => void;
  onSelectEmpresa: (id: string) => void;
  isSystemAdmin: boolean;
  moduleFlags: ModuleFlags;
  featureFlags: FeatureFlags;
  moduleConfigLoading: boolean;
  moduleConfigError: string | null;
  moduleConfigServerConfirmed: boolean;
  onSetModuleEnabled: (tenantId: string, moduleKey: CapabilityKey, enabled: boolean) => Promise<void>;
}

export default function AdminTab({
  empresas,
  usuarios,
  activeEmpresaId,
  currentUserId,
  onAddEmpresa,
  onEditEmpresa,
  onDeleteEmpresa,
  onAddUsuario,
  onEditUsuario,
  onDeleteUsuario,
  onSelectEmpresa,
  isSystemAdmin,
  moduleFlags,
  featureFlags,
  moduleConfigLoading,
  moduleConfigError,
  moduleConfigServerConfirmed,
  onSetModuleEnabled,
}: AdminTabProps) {
  // Current states (moved to top to be available to all functions and state initializers)
  const activeUser = usuarios.find(u => u.id === currentUserId) || usuarios[0];
  const isCurrentUserAdmin = activeUser?.role === 'Administrador';

  // Filter visible users and companies for restricted admins
  const visibleUsuarios = usuarios.filter(usr => {
    if (isSystemAdmin) return usr.id !== currentUserId;
    if (activeUser?.empresaRepresentacaoId) {
      return usr.empresaRepresentacaoId === activeUser.empresaRepresentacaoId;
    }
    return true;
  });

  const visibleEmpresas = empresas.filter(emp => {
    if (isSystemAdmin) return true;
    if (activeUser?.empresaRepresentacaoId) {
      return emp.id === activeUser.empresaRepresentacaoId;
    }
    return true;
  });

  const [subTab, setSubTab] = useState<'empresas' | 'usuarios' | 'modulos'>('usuarios');
  const [savingModuleKey, setSavingModuleKey] = useState<CapabilityKey | null>(null);
  const [moduleActionError, setModuleActionError] = useState<string | null>(null);
  
  // Modals editing state
  const [editingEmpresaId, setEditingEmpresaId] = useState<string | null>(null);
  const [showEmpresaModal, setShowEmpresaModal] = useState(false);
  const [empresaForm, setEmpresaForm] = useState<Partial<EmpresaRepresentacao>>({
    nomeFantasia: '',
    razaoSocial: '',
    cnpj: '',
    telefone: '',
    email: '',
    endereco: '',
    cidade: '',
    uf: '',
  });

  const [editingUsuarioId, setEditingUsuarioId] = useState<string | null>(null);
  const [showUsuarioModal, setShowUsuarioModal] = useState(false);
  const [usuarioForm, setUsuarioForm] = useState<Partial<Usuario>>({
    nome: '',
    email: '',
    role: 'Administrador',
    ativo: true,
    empresaRepresentacaoId: activeEmpresaId,
  });

  const [validationError, setValidationError] = useState<string | null>(null);

  const handleModuleToggle = async (moduleKey: CapabilityKey, enabled: boolean) => {
    if (!isSystemAdmin || activeEmpresaId === 'all') return;
    setSavingModuleKey(moduleKey);
    setModuleActionError(null);
    try {
      await onSetModuleEnabled(activeEmpresaId, moduleKey, enabled);
    } catch (error: any) {
      setModuleActionError(error?.message || 'Não foi possível atualizar o módulo.');
    } finally {
      setSavingModuleKey(null);
    }
  };

  const handleLogoChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      if (file.size > 1.5 * 1024 * 1024) {
        setValidationError('A imagem do logo deve ter no máximo 1.5MB.');
        return;
      }
      const reader = new FileReader();
      reader.onload = (event) => {
        setEmpresaForm(prev => ({ ...prev, logoUrl: event.target?.result as string }));
      };
      reader.readAsDataURL(file);
    }
  };

  const handleActiveLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      if (file.size > 1.5 * 1024 * 1024) {
        alert('A imagem do logo deve ter no máximo 1.5MB.');
        return;
      }
      const reader = new FileReader();
      reader.onload = (event) => {
        const logoDataUrl = event.target?.result as string;
        const activeEmp = visibleEmpresas.find(e => e.id === activeEmpresaId) || visibleEmpresas[0];
        if (activeEmp) {
          onEditEmpresa({
            ...activeEmp,
            logoUrl: logoDataUrl
          });
        }
      };
      reader.readAsDataURL(file);
    }
  };

  const handleRemoveActiveLogo = () => {
    const activeEmp = visibleEmpresas.find(e => e.id === activeEmpresaId) || visibleEmpresas[0];
    if (activeEmp && confirm('Tem certeza que deseja remover o logo desta empresa?')) {
      onEditEmpresa({
        ...activeEmp,
        logoUrl: ''
      });
    }
  };

  // --- Handlers for Empresa ---
  const handleAddEditEmpresaClick = (emp?: EmpresaRepresentacao) => {
    if (emp) {
      setEmpresaForm(emp);
      setEditingEmpresaId(emp.id);
    } else {
      setEmpresaForm({
        nomeFantasia: '',
        razaoSocial: '',
        cnpj: '',
        telefone: '',
        email: '',
        endereco: '',
        cidade: '',
        uf: '',
        logoUrl: '',
      });
      setEditingEmpresaId(null);
    }
    setValidationError(null);
    setShowEmpresaModal(true);
  };

  const handleEmpresaSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!empresaForm.nomeFantasia?.trim() || !empresaForm.razaoSocial?.trim() || !empresaForm.cnpj?.trim()) {
      setValidationError('Preencha os campos obrigatórios (*).');
      return;
    }

    const cleanedCnpj = empresaForm.cnpj.replace(/\D/g, '');
    if (cleanedCnpj.length !== 14) {
      setValidationError('CNPJ deve conter exatamente 14 dígitos numéricos.');
      return;
    }

    const finalEmp: EmpresaRepresentacao = {
      id: editingEmpresaId || `emp-${Date.now()}`,
      nomeFantasia: empresaForm.nomeFantasia.trim(),
      razaoSocial: empresaForm.razaoSocial.trim(),
      cnpj: formatarCNPJ(cleanedCnpj),
      telefone: empresaForm.telefone?.trim() || '',
      email: empresaForm.email?.trim() || '',
      endereco: empresaForm.endereco?.trim() || '',
      cidade: empresaForm.cidade?.trim() || '',
      uf: empresaForm.uf?.toUpperCase().trim() || '',
      logoUrl: empresaForm.logoUrl?.trim() || '',
      corPrimaria: empresaForm.corPrimaria || '#059669',
      isDefault: editingEmpresaId ? (empresas.find(e => e.id === editingEmpresaId)?.isDefault || false) : (empresas.length === 0),
    };

    if (editingEmpresaId) {
      onEditEmpresa(finalEmp);
    } else {
      onAddEmpresa(finalEmp);
    }
    setShowEmpresaModal(false);
  };

  const handleDeleteEmpresaClick = (id: string, name: string) => {
    if (empresas.length <= 1) {
      alert('Você deve manter pelo menos uma empresa de representação ativa.');
      return;
    }
    if (id === activeEmpresaId) {
      alert('Não é possível excluir a empresa atualmente ativa no sistema. Mude de empresa primeiro.');
      return;
    }
    if (confirm(`Tem certeza que deseja remover a empresa "${name}"? Todos os cadastros associados a esta empresa de representação ficarão inacessíveis nesta sessão.`)) {
      onDeleteEmpresa(id);
    }
  };

  // --- Handlers for Usuario ---
  const handleAddEditUsuarioClick = (usr?: Usuario) => {
    if (usr) {
      setUsuarioForm({
        ...usr,
        permissoes: getUserPermissions(usr)
      });
      setEditingUsuarioId(usr.id);
    } else {
      const defaultRole: UserRole = 'Vendedor';
      const defaultPerms = getUserPermissions({ role: defaultRole } as Usuario);
      setUsuarioForm({
        nome: '',
        email: '',
        role: defaultRole,
        ativo: true,
        empresaRepresentacaoId: activeEmpresaId,
        permissoes: defaultPerms
      });
      setEditingUsuarioId(null);
    }
    setValidationError(null);
    setShowUsuarioModal(true);
  };

  const applyPermissionPreset = (preset: 'vendedor_padrao' | 'vendedor_avancado' | 'representante_completo' | 'todos' | 'nenhum') => {
    let perms: Required<UserPermissions>;
    if (preset === 'todos') {
      perms = {
        verDashboard: true, verTodasVendas: true, verComissoes: true,
        verClientes: true, editarClientes: true, verLeads: true, editarLeads: true, verTodosLeads: true,
        verProdutos: true, editarProdutos: true,
        verRepresentadas: true, verFinanceiro: true, criarPedidos: true, editarPedidos: true,
        excluirPedidos: true, gerenciarUsuarios: true,
        verTabelaPrecos: true, verRelatorioStatusClientes: true, verBloqueioVenda: true,
        criarPedidosEmLote: true, verSubcomissoes: true, gerenciarPortalCliente: true
      };
    } else if (preset === 'vendedor_padrao') {
      perms = {
        verDashboard: true, verTodasVendas: false, verComissoes: false,
        verClientes: true, editarClientes: true, verLeads: true, editarLeads: true, verTodosLeads: false,
        verProdutos: true, editarProdutos: false,
        verRepresentadas: true, verFinanceiro: false, criarPedidos: true, editarPedidos: true,
        excluirPedidos: false, gerenciarUsuarios: false,
        verTabelaPrecos: false, verRelatorioStatusClientes: false, verBloqueioVenda: false,
        criarPedidosEmLote: false, verSubcomissoes: false, gerenciarPortalCliente: false
      };
    } else if (preset === 'vendedor_avancado') {
      perms = {
        verDashboard: true, verTodasVendas: true, verComissoes: true,
        verClientes: true, editarClientes: true, verLeads: true, editarLeads: true, verTodosLeads: true,
        verProdutos: true, editarProdutos: true,
        verRepresentadas: true, verFinanceiro: false, criarPedidos: true, editarPedidos: true,
        excluirPedidos: false, gerenciarUsuarios: false,
        verTabelaPrecos: false, verRelatorioStatusClientes: false, verBloqueioVenda: false,
        criarPedidosEmLote: false, verSubcomissoes: false, gerenciarPortalCliente: false
      };
    } else if (preset === 'representante_completo') {
      perms = {
        verDashboard: true, verTodasVendas: true, verComissoes: true,
        verClientes: true, editarClientes: true, verLeads: true, editarLeads: true, verTodosLeads: true,
        verProdutos: true, editarProdutos: true,
        verRepresentadas: true, verFinanceiro: true, criarPedidos: true, editarPedidos: true,
        excluirPedidos: true, gerenciarUsuarios: false,
        verTabelaPrecos: false, verRelatorioStatusClientes: false, verBloqueioVenda: false,
        criarPedidosEmLote: false, verSubcomissoes: false, gerenciarPortalCliente: false
      };
    } else {
      perms = {
        verDashboard: false, verTodasVendas: false, verComissoes: false,
        verClientes: false, editarClientes: false, verLeads: false, editarLeads: false, verTodosLeads: false,
        verProdutos: false, editarProdutos: false,
        verRepresentadas: false, verFinanceiro: false, criarPedidos: false, editarPedidos: false,
        excluirPedidos: false, gerenciarUsuarios: false,
        verTabelaPrecos: false, verRelatorioStatusClientes: false, verBloqueioVenda: false,
        criarPedidosEmLote: false, verSubcomissoes: false, gerenciarPortalCliente: false
      };
    }
    setUsuarioForm(prev => ({ ...prev, permissoes: perms }));
  };

  const togglePermission = (key: keyof UserPermissions) => {
    const currentPerms = usuarioForm.permissoes || getUserPermissions(usuarioForm as Usuario);
    setUsuarioForm(prev => ({
      ...prev,
      permissoes: {
        ...currentPerms,
        [key]: !currentPerms[key]
      }
    }));
  };

  const handleUsuarioSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!usuarioForm.nome?.trim() || !usuarioForm.email?.trim() || !usuarioForm.empresaRepresentacaoId || usuarioForm.empresaRepresentacaoId === 'all') {
      setValidationError('Preencha os campos obrigatórios (*).');
      return;
    }

    const currentPerms = usuarioForm.permissoes || getUserPermissions(usuarioForm as Usuario);

    let finalUsr: Usuario = {
      id: editingUsuarioId || `usr-${Date.now()}`,
      nome: usuarioForm.nome.trim(),
      email: usuarioForm.email.trim().toLowerCase(),
      role: (usuarioForm.role as UserRole) || 'Vendedor',
      ativo: usuarioForm.ativo !== undefined ? usuarioForm.ativo : true,
      empresaRepresentacaoId: usuarioForm.empresaRepresentacaoId,
      legacyId: usuarioForm.legacyId,
      permissoes: currentPerms
    };

    if (editingUsuarioId) {
      onEditUsuario(finalUsr);
    } else {
      onAddUsuario(finalUsr);
    }
    setShowUsuarioModal(false);
  };

  const handleDeleteUsuarioClick = (id: string, name: string) => {
    if (id === currentUserId) {
      alert('Não é possível remover o próprio usuário atualmente logado!');
      return;
    }
    if (confirm(`Tem certeza que deseja remover o usuário "${name}"?`)) {
      onDeleteUsuario(id);
    }
  };

  return (
    <div className="space-y-6">

      {/* System administrator can change the data context, never impersonate another account. */}
      {isSystemAdmin && (
        <div className="bg-gradient-to-r from-slate-800 to-slate-900 text-white rounded-2xl p-5 sm:p-6 shadow-md border border-slate-700/50">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
            <div className="space-y-1.5">
              <span className="text-[10px] uppercase font-mono tracking-widest text-emerald-400 bg-emerald-900/40 px-2 py-0.5 rounded font-bold">Administração do sistema</span>
              <h3 className="font-serif font-extrabold text-base leading-tight">Contexto da empresa</h3>
              <p className="text-xs text-slate-300">
                A troca de empresa altera apenas os dados exibidos; o acesso continua vinculado à sua conta autenticada.
              </p>
            </div>
            <div className="space-y-1 w-full lg:w-80 shrink-0">
              <label className="block text-[10px] uppercase font-mono tracking-wider text-slate-400 font-bold">Empresa ativa</label>
              <select value={activeEmpresaId} onChange={(e) => onSelectEmpresa(e.target.value)} className="w-full bg-slate-800/80 hover:bg-slate-700 border border-slate-600 rounded-xl px-3 py-2 text-xs text-white font-bold focus:outline-none focus:border-emerald-500 cursor-pointer">
                <option value="all" className="bg-slate-900">Todas as representações</option>
                {empresas.map(emp => <option key={emp.id} value={emp.id} className="bg-slate-900">{emp.nomeFantasia}</option>)}
              </select>
            </div>
          </div>
          <div className="mt-4 pt-4 border-t border-slate-700/60 flex flex-wrap items-center gap-4 text-xs text-slate-300">
            <div className="flex items-center gap-1.5 bg-slate-800 px-3 py-1.5 rounded-lg border border-slate-700">
              <KeyRound className="w-4 h-4 text-emerald-400" />
              <span>Conta autenticada: <strong className="text-white">{activeUser?.email}</strong></span>
            </div>
            <div className="flex items-center gap-1.5 bg-slate-800 px-3 py-1.5 rounded-lg border border-slate-700">
              <Building className="w-4 h-4 text-blue-400" />
              <span>Contexto: <strong className="text-white">{activeEmpresaId === 'all' ? 'Todas' : empresas.find(e => e.id === activeEmpresaId)?.nomeFantasia}</strong></span>
            </div>
          </div>
        </div>
      )}

      {/* Configuração da Logo para a Razão Social Ativada no Sistema */}
      {isSystemAdmin && (() => {
        const activeEmp = visibleEmpresas.find(e => e.id === activeEmpresaId) || visibleEmpresas[0];
        return (
          <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-sm flex flex-col md:flex-row items-center gap-5 justify-between">
            <div className="flex items-center gap-4">
              {activeEmp?.logoUrl ? (
                <div className="w-16 h-16 bg-white border border-slate-200 rounded-2xl flex items-center justify-center p-2 overflow-hidden shrink-0 shadow-xs">
                  <img src={activeEmp.logoUrl} alt="Logo" className="object-contain max-w-full max-h-full" referrerPolicy="no-referrer" />
                </div>
              ) : (
                <div className="w-16 h-16 bg-slate-50 text-slate-400 rounded-2xl flex items-center justify-center border border-dashed border-slate-300 shrink-0 font-bold font-serif text-lg">
                  {activeEmp?.nomeFantasia?.substring(0, 2).toUpperCase() || 'EP'}
                </div>
              )}
              <div>
                <span className="text-[9px] uppercase font-mono tracking-widest text-emerald-600 font-extrabold bg-emerald-50 px-2 py-0.5 rounded">
                  Configuração de Logo (Empresa Ativa)
                </span>
                <h4 className="font-serif font-extrabold text-slate-900 text-sm mt-1 leading-tight">{activeEmp?.nomeFantasia}</h4>
                <p className="text-[10px] font-mono text-slate-500 mt-0.5">CNPJ: {activeEmp?.cnpj} | {activeEmp?.razaoSocial}</p>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-center gap-2 w-full md:w-auto shrink-0">
              <label className="w-full sm:w-auto bg-slate-900 hover:bg-slate-850 text-white px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer text-center shadow-xs">
                <span>Alterar Logo</span>
                <input 
                  type="file" 
                  accept="image/*" 
                  onChange={handleActiveLogoUpload} 
                  className="hidden" 
                />
              </label>
              {activeEmp?.logoUrl && (
                <button
                  onClick={handleRemoveActiveLogo}
                  className="w-full sm:w-auto bg-red-50 hover:bg-red-100 text-red-600 border border-red-200 px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <span>Remover Logo</span>
                </button>
              )}
            </div>
          </div>
        );
      })()}

      {/* Tabs toggle */}
      <div className="flex border-b border-slate-200">
        <button
          onClick={() => setSubTab('usuarios')}
          className={`px-4 py-2.5 text-xs font-bold transition-all border-b-2 cursor-pointer ${
            subTab === 'usuarios' 
              ? 'border-emerald-600 text-emerald-700' 
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <div className="flex items-center gap-1.5">
            <Users className="w-4 h-4" />
            <span>Controle de Usuários ({visibleUsuarios.length})</span>
          </div>
        </button>
        {isSystemAdmin && (
          <button
            onClick={() => setSubTab('empresas')}
            className={`px-4 py-2.5 text-xs font-bold transition-all border-b-2 cursor-pointer ${
              subTab === 'empresas' ? 'border-emerald-600 text-emerald-700' : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <div className="flex items-center gap-1.5">
              <Building2 className="w-4 h-4" />
              <span>Empresas ({visibleEmpresas.length})</span>
            </div>
          </button>
        )}
        {isSystemAdmin && (
          <button
            onClick={() => setSubTab('modulos')}
            className={`px-4 py-2.5 text-xs font-bold transition-all border-b-2 cursor-pointer ${
              subTab === 'modulos' ? 'border-emerald-600 text-emerald-700' : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <div className="flex items-center gap-1.5">
              <Sparkles className="w-4 h-4" />
              <span>Módulos</span>
            </div>
          </button>
        )}
      </div>

      {subTab === 'modulos' && isSystemAdmin && (
        <section className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <h4 className="font-serif font-bold text-sm text-slate-800">Módulos comerciais por empresa</h4>
            <p className="mt-1 text-xs text-slate-500">Somente o administrador da plataforma pode ativar módulos e recursos. A alteração vale para a empresa selecionada sem novo deploy e só libera acesso após confirmação do servidor.</p>
          </div>
          {activeEmpresaId === 'all' ? (
            <div role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">Selecione uma empresa específica no contexto acima para configurar os módulos.</div>
          ) : (
            <>
              {moduleConfigLoading && <div role="status" className="rounded-xl border border-blue-200 bg-blue-50 p-3 text-xs text-blue-900">Confirmando a configuração dos módulos com o servidor…</div>}
              {moduleConfigError && <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">{moduleConfigError}</div>}
              {moduleActionError && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800">{moduleActionError}</div>}
              {!moduleConfigServerConfirmed && !moduleConfigLoading && !moduleConfigError && <div role="status" className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">Os módulos continuam desativados até a leitura ser confirmada pelo servidor.</div>}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                {MODULE_REGISTRY.map((module) => {
                  const enabled = moduleFlags[module.key];
                  const toggleRestriction = getModuleToggleRestriction(module.key, moduleFlags, featureFlags);
                  const hasDependents = toggleRestriction === 'has-dependents';
                  const requiresCadastro = toggleRestriction === 'requires-cadastro';
                  return (
                    <div key={module.key} className="flex items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-4">
                      <div>
                        <h5 className="text-sm font-bold text-slate-800">{module.label}</h5>
                        <p className="mt-1 text-[11px] text-slate-500">{module.key === 'cadastro' ? 'Base necessária para os demais módulos comerciais' : enabled ? 'Disponível para este tenant' : 'Desativado por padrão'}{hasDependents ? ' · desative os dependentes primeiro' : requiresCadastro ? ' · ative Cadastro primeiro' : ''}</p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-label={`Ativar ${module.label}`}
                        aria-checked={enabled}
                        disabled={!moduleConfigServerConfirmed || savingModuleKey !== null || toggleRestriction !== null}
                        onClick={() => void handleModuleToggle(module.key, !enabled)}
                        className={`relative h-7 w-12 shrink-0 rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${enabled ? 'bg-emerald-600' : 'bg-slate-300'}`}
                      >
                        <span className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-transform ${enabled ? 'translate-x-6' : 'translate-x-1'}`} />
                      </button>
                    </div>
                  );
                })}
              </div>
              <h5 className="pt-3 text-xs font-black uppercase tracking-wider text-slate-500">Recursos opcionais</h5>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                {FEATURE_REGISTRY.map((feature) => {
                  const enabled = featureFlags[feature.key];
                  return (
                    <div key={feature.key} className="flex items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-4">
                      <div>
                        <h5 className="text-sm font-bold text-slate-800">{feature.label}</h5>
                        <p className="mt-1 text-[11px] text-slate-500">Requer: {feature.parentModules.join(' + ')}</p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-label={`Ativar ${feature.label}`}
                        aria-checked={enabled}
                        disabled={!moduleConfigServerConfirmed || savingModuleKey !== null}
                        onClick={() => void handleModuleToggle(feature.key, !enabled)}
                        className={`relative h-7 w-12 shrink-0 rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${enabled ? 'bg-emerald-600' : 'bg-slate-300'}`}
                      >
                        <span className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-transform ${enabled ? 'translate-x-6' : 'translate-x-1'}`} />
                      </button>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </section>
      )}

      {/* --- CONTENT 1: USUARIOS --- */}
      {subTab === 'usuarios' && (
        <div className="space-y-4">
          <div className="flex justify-between items-center bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
            <div>
              <h4 className="font-serif font-bold text-sm text-slate-800">Equipes e Acessos</h4>
              <p className="text-[11px] text-slate-400">Configure as contas dos representantes, gestores e vendedores com permissões específicas.</p>
            </div>
            <button
              disabled={!isCurrentUserAdmin}
              onClick={() => handleAddEditUsuarioClick()}
              className="bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer disabled:bg-slate-200 disabled:text-slate-400 disabled:cursor-not-allowed"
            >
              <UserPlus className="w-4 h-4" />
              <span>Adicionar Usuário</span>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {visibleUsuarios.map(usr => {
              const userCompany = visibleEmpresas.find(e => e.id === usr.empresaRepresentacaoId);
              return (
                <div key={usr.id} className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm flex flex-col justify-between hover:shadow-md transition-all">
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <div className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-600 shrink-0">
                          <User className="w-4 h-4" />
                        </div>
                        <div>
                          <h5 className="font-bold text-xs text-slate-800 leading-none">{usr.nome}</h5>
                          <span className="text-[9px] text-slate-400 font-mono leading-none">{usr.email}</span>
                        </div>
                      </div>
                      <span className={`text-[9px] font-mono font-bold px-2 py-0.5 rounded ${
                        usr.role === 'Administrador' ? 'bg-red-50 text-red-700 border border-red-100' :
                        usr.role === 'Representante' ? 'bg-blue-50 text-blue-700 border border-blue-100' :
                        'bg-slate-100 text-slate-700 border border-slate-200'
                      }`}>
                        {usr.role}
                      </span>
                    </div>

                    <div className="border-t border-dashed border-slate-100 pt-2.5 space-y-1 text-[11px] text-slate-500">
                      <div className="flex items-center justify-between">
                        <span>Vinculado a:</span>
                        <strong className="text-slate-700 font-serif">
                          {userCompany?.nomeFantasia || 'Nenhuma'}
                        </strong>
                      </div>
                      <div className="flex items-center justify-between">
                        <span>Status:</span>
                        <div className="flex items-center gap-1">
                          {usr.ativo ? (
                            <>
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                              <span className="text-emerald-700 font-bold">Ativo</span>
                            </>
                          ) : (
                            <>
                              <XCircle className="w-3.5 h-3.5 text-red-500" />
                              <span className="text-red-700 font-bold">Inativo</span>
                            </>
                          )}
                        </div>
                      </div>

                      {/* Permissions Summary Badges */}
                      {(() => {
                        const userPerms = getUserPermissions(usr);
                        const totalActive = Object.values(userPerms).filter(Boolean).length;
                        return (
                          <div className="mt-2 pt-2 border-t border-slate-100 text-[10px] text-slate-500 flex flex-wrap items-center justify-between gap-1">
                            <span className="font-mono text-slate-400">Permissões: <strong className="text-emerald-700">{totalActive}/13 ativas</strong></span>
                            <div className="flex gap-1 flex-wrap">
                              {userPerms.verTodasVendas ? (
                                <span className="px-1.5 py-0.5 rounded bg-blue-50 text-blue-800 font-mono text-[9px] font-bold">Todas Vendas</span>
                              ) : (
                                <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-mono text-[9px] font-bold">Próprias Vendas</span>
                              )}
                              {userPerms.verComissoes ? (
                                <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 font-mono text-[9px] font-bold">Comissões</span>
                              ) : (
                                <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 font-mono text-[9px] font-bold">Sem Comissões</span>
                              )}
                            </div>
                          </div>
                        );
                      })()}
                    </div>
                  </div>

                  <div className="mt-3 pt-2.5 border-t border-slate-100 flex justify-end gap-1.5">
                    <button
                      disabled={!isCurrentUserAdmin}
                      onClick={() => handleAddEditUsuarioClick(usr)}
                      className="p-1.5 text-slate-500 hover:text-emerald-700 hover:bg-slate-50 rounded transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                      title="Editar dados"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      disabled={!isCurrentUserAdmin || usr.id === currentUserId}
                      onClick={() => handleDeleteUsuarioClick(usr.id, usr.nome)}
                      className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                      title="Remover"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* --- CONTENT 2: EMPRESAS --- */}
      {isSystemAdmin && subTab === 'empresas' && (
        <div className="space-y-4">
          <div className="flex justify-between items-center bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
            <div>
              <h4 className="font-serif font-bold text-sm text-slate-800">Razões Sociais e CNPJs</h4>
              <p className="text-[11px] text-slate-400">Cadastre as empresas de representação e selecione a empresa para consultar seus dados.</p>
            </div>
            <button
              disabled={!isSystemAdmin}
              onClick={() => handleAddEditEmpresaClick()}
              className="bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer disabled:bg-slate-200 disabled:text-slate-400 disabled:cursor-not-allowed shrink-0"
              title={isSystemAdmin ? "Cadastrar nova empresa" : "Apenas o administrador do sistema pode cadastrar empresas"}
            >
              <Plus className="w-4 h-4" />
              <span>Nova Razão Social</span>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {visibleEmpresas.map(emp => (
              <div key={emp.id} className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm flex flex-col justify-between hover:shadow-md transition-all">
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3">
                      {emp.logoUrl ? (
                        <div className="w-12 h-12 bg-white border border-slate-150 rounded-lg flex items-center justify-center p-1 overflow-hidden shrink-0 shadow-xs">
                          <img src={emp.logoUrl} alt="Logo" className="object-contain max-w-full max-h-full" referrerPolicy="no-referrer" />
                        </div>
                      ) : (
                        <div className="w-12 h-12 bg-slate-50 text-slate-400 rounded-lg flex items-center justify-center border border-dashed border-slate-200 shrink-0">
                          <Building2 className="w-6 h-6" />
                        </div>
                      )}
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <h5 className="font-serif font-bold text-base text-slate-800 leading-tight">{emp.nomeFantasia}</h5>
                          {emp.id === activeEmpresaId && (
                            <span className="text-[9px] bg-emerald-50 text-emerald-800 font-bold px-1.5 py-0.5 rounded border border-emerald-100">Ativa</span>
                          )}
                        </div>
                        <p className="text-[10px] text-slate-400 font-mono mt-0.5">{emp.cnpj}</p>
                      </div>
                    </div>
                  </div>

                  <div className="border-t border-dashed border-slate-100 pt-2.5 space-y-1.5 text-xs text-slate-600">
                    <div>
                      <span className="text-[9px] uppercase font-mono tracking-wider text-slate-400 block font-bold">Razão Social</span>
                      <strong className="text-slate-800">{emp.razaoSocial}</strong>
                    </div>

                    <div className="grid grid-cols-2 gap-2 pt-1">
                      <div>
                        <span className="text-[9px] uppercase font-mono tracking-wider text-slate-400 block">Cidade / UF</span>
                        <span className="text-slate-700 font-medium">{emp.cidade || 'N/A'}{emp.uf ? `, ${emp.uf}` : ''}</span>
                      </div>
                      <div>
                        <span className="text-[9px] uppercase font-mono tracking-wider text-slate-400 block font-bold">Contato</span>
                        <span className="text-slate-700 font-mono font-medium">{emp.telefone ? formatarTelefone(emp.telefone) : 'N/A'}</span>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="mt-4 pt-3 border-t border-slate-100 flex justify-end gap-1.5">
                  <button
                    onClick={() => onSelectEmpresa(emp.id)}
                    className="mr-auto text-[11px] font-bold text-emerald-600 hover:text-emerald-700 transition-colors cursor-pointer"
                  >
                    Ativar no Sistema
                  </button>
                  <button
                    disabled={!isSystemAdmin}
                    onClick={() => handleAddEditEmpresaClick(emp)}
                    className="p-1.5 text-slate-500 hover:text-emerald-700 hover:bg-slate-50 rounded transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                    title={isSystemAdmin ? "Editar" : "Apenas o administrador do sistema pode alterar as razões sociais"}
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    disabled={!isSystemAdmin || emp.id === activeEmpresaId}
                    onClick={() => handleDeleteEmpresaClick(emp.id, emp.nomeFantasia)}
                    className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                    title={isSystemAdmin ? "Excluir" : "Apenas o administrador do sistema pode remover as razões sociais"}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* --- MODAL 1: EMPRESA CRUD --- */}
      {showEmpresaModal && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-xl border border-slate-200 max-w-lg w-full overflow-hidden flex flex-col max-h-[90vh]">
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50 shrink-0">
              <h3 className="font-serif font-bold text-sm text-slate-800">
                {editingEmpresaId ? 'Editar Razão Social' : 'Cadastrar Razão Social'}
              </h3>
              <button 
                onClick={() => setShowEmpresaModal(false)}
                className="p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <span className="font-bold text-lg">&times;</span>
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-4 text-xs">
              {validationError && (
                <div className="p-3 rounded-lg text-xs font-medium border bg-red-50 text-red-700 border-red-100">
                  {validationError}
                </div>
              )}

              <form onSubmit={handleEmpresaSubmit} id="empresa-form-elem" className="space-y-3">
                <div className="space-y-1">
                  <label className="block text-[10px] font-mono uppercase text-slate-500 font-bold">CNPJ da Representação *</label>
                  <input
                    type="text"
                    placeholder="00.000.000/0000-00"
                    value={empresaForm.cnpj || ''}
                    onChange={(e) => setEmpresaForm({ ...empresaForm, cnpj: e.target.value })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs focus:outline-none focus:border-emerald-600 focus:bg-white text-slate-800 font-mono"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-[10px] font-mono uppercase text-slate-500 font-bold">Nome Fantasia *</label>
                  <input
                    type="text"
                    placeholder="Ex: Planalto Vendas"
                    value={empresaForm.nomeFantasia || ''}
                    onChange={(e) => setEmpresaForm({ ...empresaForm, nomeFantasia: e.target.value })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs focus:outline-none focus:border-emerald-600 focus:bg-white text-slate-800 font-bold"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-[10px] font-mono uppercase text-slate-500 font-bold">Razão Social Completa *</label>
                  <input
                    type="text"
                    placeholder="Ex: Planalto Representações Ltda"
                    value={empresaForm.razaoSocial || ''}
                    onChange={(e) => setEmpresaForm({ ...empresaForm, razaoSocial: e.target.value })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs focus:outline-none focus:border-emerald-600 focus:bg-white text-slate-800"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="block text-[10px] font-mono uppercase text-slate-500">Telefone</label>
                    <input
                      type="text"
                      placeholder="(00) 00000-0000"
                      value={empresaForm.telefone || ''}
                      onChange={(e) => setEmpresaForm({ ...empresaForm, telefone: e.target.value })}
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs focus:outline-none focus:border-emerald-600"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[10px] font-mono uppercase text-slate-500">Email Comercial</label>
                    <input
                      type="email"
                      placeholder="vendas@empresa.com.br"
                      value={empresaForm.email || ''}
                      onChange={(e) => setEmpresaForm({ ...empresaForm, email: e.target.value })}
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs focus:outline-none focus:border-emerald-600"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="block text-[10px] font-mono uppercase text-slate-500 font-bold">Logotipo da Empresa (PNG / JPG)</label>
                  <div className="flex items-center gap-3 bg-slate-50 border border-slate-200 p-2 rounded-lg">
                    {empresaForm.logoUrl ? (
                      <div className="relative w-12 h-12 bg-white rounded border border-slate-150 flex items-center justify-center overflow-hidden shrink-0">
                        <img src={empresaForm.logoUrl} alt="Logo" className="object-contain max-w-full max-h-full" referrerPolicy="no-referrer" />
                        <button
                          type="button"
                          onClick={() => setEmpresaForm(prev => ({ ...prev, logoUrl: undefined }))}
                          className="absolute -top-1 -right-1 bg-red-500 text-white w-4 h-4 rounded-full text-[9px] flex items-center justify-center font-bold shadow hover:bg-red-600 cursor-pointer"
                          title="Remover logo"
                        >
                          &times;
                        </button>
                      </div>
                    ) : (
                      <div className="w-12 h-12 bg-slate-100 rounded border border-dashed border-slate-250 flex items-center justify-center text-[10px] text-slate-400 font-mono font-bold uppercase tracking-wider leading-none select-none shrink-0">
                        Sem Logo
                      </div>
                    )}
                    <input 
                      type="file"
                      accept="image/*"
                      onChange={handleLogoChange}
                      className="text-[10px] text-slate-500 file:mr-2 file:py-1 file:px-2.5 file:rounded-md file:border-0 file:text-[10px] file:font-bold file:bg-slate-200 file:text-slate-700 hover:file:bg-slate-300 cursor-pointer flex-1"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="block text-[10px] font-mono uppercase text-slate-500">Endereço Fiscal</label>
                  <input
                    type="text"
                    placeholder="Av. Principal, 123"
                    value={empresaForm.endereco || ''}
                    onChange={(e) => setEmpresaForm({ ...empresaForm, endereco: e.target.value })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs focus:outline-none focus:border-emerald-600"
                  />
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div className="col-span-2 space-y-1">
                    <label className="block text-[10px] font-mono uppercase text-slate-500">Cidade</label>
                    <input
                      type="text"
                      placeholder="Ex: São Paulo"
                      value={empresaForm.cidade || ''}
                      onChange={(e) => setEmpresaForm({ ...empresaForm, cidade: e.target.value })}
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[10px] font-mono uppercase text-slate-500">UF</label>
                    <input
                      type="text"
                      maxLength={2}
                      placeholder="SP"
                      value={empresaForm.uf || ''}
                      onChange={(e) => setEmpresaForm({ ...empresaForm, uf: e.target.value })}
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs focus:outline-none"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="block text-[10px] font-mono uppercase text-slate-500">Logo (URL Pública)</label>
                  <input
                    type="url"
                    placeholder="https://exemplo.com/logo.png"
                    value={empresaForm.logoUrl || ''}
                    onChange={(e) => setEmpresaForm({ ...empresaForm, logoUrl: e.target.value })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs focus:outline-none"
                  />
                  <p className="text-[10px] text-slate-400">Insira um link válido para exibir a logo no topo da aplicação e impressos.</p>
                </div>

                <div className="space-y-1">
                  <label className="block text-[10px] font-mono uppercase text-slate-500 font-bold">Cor Primária (Hexadecimal)</label>
                  <div className="flex gap-2">
                    <input
                      type="color"
                      value={empresaForm.corPrimaria || '#059669'}
                      onChange={(e) => setEmpresaForm({ ...empresaForm, corPrimaria: e.target.value })}
                      className="h-8 w-8 cursor-pointer rounded overflow-hidden bg-transparent"
                    />
                    <input
                      type="text"
                      placeholder="#059669"
                      value={empresaForm.corPrimaria || '#059669'}
                      onChange={(e) => setEmpresaForm({ ...empresaForm, corPrimaria: e.target.value })}
                      className="flex-1 bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 text-xs focus:outline-none font-mono uppercase text-slate-800"
                    />
                  </div>
                </div>

              </form>
            </div>

            <div className="px-6 py-4 border-t border-slate-100 bg-slate-50 flex justify-end gap-3 shrink-0">
              <button
                type="button"
                onClick={() => setShowEmpresaModal(false)}
                className="px-4 py-2 border border-slate-200 text-slate-600 rounded-lg text-xs font-medium hover:bg-slate-50 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleEmpresaSubmit}
                className="bg-emerald-600 hover:bg-emerald-700 text-white px-5 py-2 rounded-lg text-xs font-bold shadow-sm cursor-pointer"
              >
                {editingEmpresaId ? 'Salvar Alterações' : 'Cadastrar Empresa'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* --- MODAL 2: USUARIO CRUD --- */}
      {showUsuarioModal && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-xl border border-slate-200 max-w-lg w-full overflow-hidden flex flex-col max-h-[90vh]">
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50 shrink-0">
              <h3 className="font-serif font-bold text-sm text-slate-800">
                {editingUsuarioId ? 'Editar Usuário' : 'Adicionar Usuário'}
              </h3>
              <button 
                onClick={() => setShowUsuarioModal(false)}
                className="p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <span className="font-bold text-lg">&times;</span>
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-4 text-xs">
              {validationError && (
                <div className="p-3 rounded-lg text-xs font-medium border bg-red-50 text-red-700 border-red-100">
                  {validationError}
                </div>
              )}

              <form onSubmit={handleUsuarioSubmit} id="usuario-form-elem" className="space-y-3">
                <div className="space-y-1">
                  <label className="block text-[10px] font-mono uppercase text-slate-500 font-bold">Nome do Usuário *</label>
                  <input
                    type="text"
                    placeholder="Ex: João Silva"
                    value={usuarioForm.nome || ''}
                    onChange={(e) => setUsuarioForm({ ...usuarioForm, nome: e.target.value })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs focus:outline-none focus:border-emerald-600 focus:bg-white text-slate-800 font-bold"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-[10px] font-mono uppercase text-slate-500 font-bold">Email do Usuário *</label>
                    <input
                    type="email"
                    placeholder="ex: joao@representante.com"
                    value={usuarioForm.email || ''}
                      disabled={Boolean(usuarioForm.legacyId)}
                      onChange={(e) => setUsuarioForm({ ...usuarioForm, email: e.target.value.toLowerCase() })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs focus:outline-none focus:border-emerald-600 focus:bg-white text-slate-800"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-[10px] font-mono uppercase text-slate-500 font-bold">Empresa de Representação *</label>
                  <select
                    value={usuarioForm.empresaRepresentacaoId || ''}
                    onChange={(e) => setUsuarioForm({ ...usuarioForm, empresaRepresentacaoId: e.target.value })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs focus:outline-none cursor-pointer"
                  >
                    <option value="">Selecione uma empresa...</option>
                    {visibleEmpresas.map(emp => (
                      <option key={emp.id} value={emp.id}>
                        {emp.nomeFantasia} ({emp.razaoSocial})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="block text-[10px] font-mono uppercase text-slate-500 font-bold">Nível de Acesso *</label>
                    <select
                      value={usuarioForm.role || 'Administrador'}
                      onChange={(e) => setUsuarioForm({ ...usuarioForm, role: e.target.value as UserRole })}
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs focus:outline-none cursor-pointer"
                    >
                      <option value="Administrador">Administrador</option>
                      <option value="Representante">Representante</option>
                      <option value="Vendedor">Vendedor</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[10px] font-mono uppercase text-slate-500 font-bold">Status do Usuário</label>
                    <select
                      value={usuarioForm.ativo ? 'true' : 'false'}
                      onChange={(e) => setUsuarioForm({ ...usuarioForm, ativo: e.target.value === 'true' })}
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs focus:outline-none cursor-pointer"
                    >
                      <option value="true">Ativo</option>
                      <option value="false">Inativo</option>
                    </select>
                  </div>
                </div>

                <div className="p-3 bg-blue-50 border border-blue-100 rounded-xl text-[11px] text-blue-700">
                  A pessoa deve abrir o sistema, selecionar “Criar acesso do convite”, definir a própria senha e confirmar este e-mail antes de entrar.
                </div>

                {/* Seção de Permissões de Acesso Personalizadas */}
                <div className="pt-3 border-t border-slate-200 space-y-3">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <div className="flex items-center gap-1.5">
                      <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span className="font-serif font-bold text-xs text-slate-800">Permissões de Acesso do Usuário</span>
                    </div>
                    <span className="text-[10px] text-slate-400 font-mono">Personalize o que este usuário pode ver ou fazer</span>
                  </div>

                  {/* Quick Presets */}
                  <div className="flex flex-wrap gap-1.5 bg-slate-100/80 p-2 rounded-xl border border-slate-200">
                    <span className="text-[10px] text-slate-500 font-bold self-center mr-1">Atalhos:</span>
                    <button
                      type="button"
                      onClick={() => applyPermissionPreset('vendedor_padrao')}
                      className="text-[10px] bg-white hover:bg-slate-50 text-slate-700 font-bold px-2 py-1 rounded border border-slate-200 transition-colors cursor-pointer"
                    >
                      🎯 Vendedor Padrão
                    </button>
                    <button
                      type="button"
                      onClick={() => applyPermissionPreset('vendedor_avancado')}
                      className="text-[10px] bg-white hover:bg-slate-50 text-slate-700 font-bold px-2 py-1 rounded border border-slate-200 transition-colors cursor-pointer"
                    >
                      🌟 Vendedor Completo
                    </button>
                    <button
                      type="button"
                      onClick={() => applyPermissionPreset('representante_completo')}
                      className="text-[10px] bg-white hover:bg-slate-50 text-slate-700 font-bold px-2 py-1 rounded border border-slate-200 transition-colors cursor-pointer"
                    >
                      💼 Representante
                    </button>
                    <button
                      type="button"
                      onClick={() => applyPermissionPreset('todos')}
                      className="text-[10px] bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-bold px-2 py-1 rounded border border-emerald-200 transition-colors cursor-pointer"
                    >
                      ✅ Selecionar Todos
                    </button>
                  </div>

                  {/* Checklist Grid */}
                  {(() => {
                    const perms = usuarioForm.permissoes || getUserPermissions(usuarioForm as Usuario);
                    const permItems: { key: keyof UserPermissions; label: string; desc: string }[] = [
                      { key: 'verDashboard', label: '📊 Painel Geral / Dashboard', desc: 'Acessar tela principal com gráficos e estatísticas' },
                      { key: 'verTodasVendas', label: '🌐 Ver Vendas de Toda a Empresa', desc: 'Se desativado, o vendedor enxerga apenas seus próprios pedidos' },
                      { key: 'verComissoes', label: '💰 Ver Valores e % de Comissões', desc: 'Exibir percentual e valor de comissão nos pedidos' },
                      { key: 'criarPedidos', label: '🛒 Lançar / Criar Novos Pedidos', desc: 'Permissão para registrar novos pedidos de venda' },
                      { key: 'editarPedidos', label: '✏️ Editar Pedidos Existentes', desc: 'Permissão para alterar produtos ou dados do pedido' },
                      { key: 'excluirPedidos', label: '🗑️ Excluir Pedidos', desc: 'Permissão para apagar pedidos do sistema' },
                      { key: 'verClientes', label: '👥 Carteira de Clientes', desc: 'Acessar a lista e consulta de clientes' },
                      { key: 'editarClientes', label: '➕ Cadastrar / Editar Clientes', desc: 'Permissão para cadastrar e alterar clientes' },
                      { key: 'verLeads', label: '🎯 CRM / Prospecção', desc: 'Acessar oportunidades comerciais' },
                      { key: 'editarLeads', label: '➕ Cadastrar / Editar Leads', desc: 'Criar e atualizar oportunidades' },
                      { key: 'verTodosLeads', label: '🌐 Ver Leads da Empresa', desc: 'Se desativado, o usuário enxerga apenas os leads sob sua responsabilidade' },
                      { key: 'verProdutos', label: '📦 Catálogo de Produtos', desc: 'Acessar a lista e preços dos produtos' },
                      { key: 'editarProdutos', label: '✏️ Cadastrar / Editar Produtos', desc: 'Permissão para alterar catálogo de produtos' },
                      { key: 'verRepresentadas', label: '🏭 Representadas / Fábricas', desc: 'Visualizar fornecedores e indústrias' },
                      { key: 'verFinanceiro', label: '📈 Módulo Financeiro & Metas', desc: 'Acessar fluxo financeiro e metas mensais' },
                      { key: 'gerenciarUsuarios', label: '🔑 Painel Admin & Usuários', desc: 'Cadastrar e alterar usuários no sistema' },
                      { key: 'verTabelaPrecos', label: '🏷️ Módulo: Tabela de preços', desc: 'Só vale quando o módulo estiver habilitado para a empresa' },
                      { key: 'verRelatorioStatusClientes', label: '📊 Módulo: Status de clientes', desc: 'Só vale quando o módulo estiver habilitado para a empresa' },
                      { key: 'verBloqueioVenda', label: '🚫 Módulo: Bloqueio de venda', desc: 'Só vale quando o módulo estiver habilitado para a empresa' },
                      { key: 'criarPedidosEmLote', label: '📦 Módulo: Pedidos em lote', desc: 'Só vale quando o módulo estiver habilitado para a empresa' },
                      { key: 'verSubcomissoes', label: '💸 Módulo: Comissão da comissão', desc: 'Só vale quando o módulo estiver habilitado para a empresa' },
                      { key: 'gerenciarPortalCliente', label: '🔗 Módulo: Portal do cliente', desc: 'Só vale quando o módulo estiver habilitado para a empresa' },
                    ];

                    return (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 bg-slate-50/50 p-2.5 rounded-xl border border-slate-200 max-h-64 overflow-y-auto">
                        {permItems.map(item => {
                          const isChecked = !!perms[item.key];
                          return (
                            <div
                              key={item.key}
                              onClick={() => togglePermission(item.key)}
                              className={`flex items-start gap-2 p-2 rounded-lg border transition-all cursor-pointer ${
                                isChecked
                                  ? 'bg-emerald-50/80 border-emerald-300 text-emerald-950 shadow-2xs'
                                  : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100/80'
                              }`}
                            >
                              <div className="mt-0.5 shrink-0">
                                {isChecked ? (
                                  <CheckSquare className="w-4 h-4 text-emerald-600" />
                                ) : (
                                  <Square className="w-4 h-4 text-slate-300" />
                                )}
                              </div>
                              <div className="space-y-0.5">
                                <span className="block text-xs font-bold leading-tight">{item.label}</span>
                                <span className="block text-[10px] text-slate-500 leading-tight">{item.desc}</span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    );
                  })()}
                </div>
              </form>
            </div>

            <div className="px-6 py-4 border-t border-slate-100 bg-slate-50 flex justify-end gap-3 shrink-0">
              <button
                type="button"
                onClick={() => setShowUsuarioModal(false)}
                className="px-4 py-2 border border-slate-200 text-slate-600 rounded-lg text-xs font-medium hover:bg-slate-50 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleUsuarioSubmit}
                className="bg-emerald-600 hover:bg-emerald-700 text-white px-5 py-2 rounded-lg text-xs font-bold shadow-sm cursor-pointer"
              >
                {editingUsuarioId ? 'Salvar Alterações' : 'Adicionar Usuário'}
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
