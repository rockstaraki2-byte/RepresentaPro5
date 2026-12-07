export type RaiChannel = 'internal' | 'whatsapp-simulated';
export type RaiIntent = 'pending_order_count';
export type RaiOutcome = 'answered' | 'denied' | 'unsupported' | 'limited' | 'rejected' | 'error';

export interface RaiPrincipal {
  readonly accountId: string;
  readonly tenantId: string;
  readonly authenticated: boolean;
  readonly permissions: {
    readonly readPendingOrderCount: boolean;
  };
}

export interface RaiChannelBinding {
  readonly accountId: string;
  readonly channel: RaiChannel;
  readonly channelId: string;
  readonly tenantId: string;
  readonly status: 'active' | 'revoked';
  readonly boundAt: string;
  readonly revokedAt?: string;
}

export interface RaiBindingRegistry {
  find(accountId: string, channel: RaiChannel, channelId: string): RaiChannelBinding | undefined;
}

export interface RaiBindingInput {
  readonly accountId: string;
  readonly channel: RaiChannel;
  readonly channelId: string;
  readonly tenantId: string;
}

function bindingKey(channel: RaiChannel, channelId: string): string {
  return `${channel}:${channelId}`;
}

/** In-memory registry for the PoC. It is intentionally not a production identity store. */
export class InMemoryRaiBindingRegistry implements RaiBindingRegistry {
  private readonly bindings = new Map<string, RaiChannelBinding>();

  bind(input: RaiBindingInput): RaiChannelBinding {
    if (![input.accountId, input.channelId, input.tenantId].every((value) => value.trim())) {
      throw new Error('A conta, o canal e a empresa são obrigatórios para criar o vínculo.');
    }

    const key = bindingKey(input.channel, input.channelId);
    const current = this.bindings.get(key);
    if (current?.status === 'active') {
      if (current.accountId === input.accountId && current.tenantId === input.tenantId) {
        return { ...current };
      }
      throw new Error('Este canal já possui um vínculo ativo. Revogue-o antes de vinculá-lo novamente.');
    }
    if (current && (current.accountId !== input.accountId || current.tenantId !== input.tenantId)) {
      throw new Error('Este canal já foi associado a outra conta ou empresa.');
    }

    const binding: RaiChannelBinding = {
      ...input,
      status: 'active',
      boundAt: new Date().toISOString(),
    };
    this.bindings.set(key, binding);
    return { ...binding };
  }

  find(accountId: string, channel: RaiChannel, channelId: string): RaiChannelBinding | undefined {
    const binding = this.bindings.get(bindingKey(channel, channelId));
    if (!binding || binding.accountId !== accountId) return undefined;
    return { ...binding };
  }

  revoke(accountId: string, channel: RaiChannel, channelId: string): boolean {
    const key = bindingKey(channel, channelId);
    const binding = this.bindings.get(key);
    if (!binding || binding.accountId !== accountId || binding.status !== 'active') return false;

    this.bindings.set(key, {
      ...binding,
      status: 'revoked',
      revokedAt: new Date().toISOString(),
    });
    return true;
  }
}

export interface RaiReadOnlyDataSource {
  countPendingOrders(tenantId: string): Promise<number> | number;
}

export interface RaiAuditEvent {
  readonly channel: RaiChannel;
  readonly outcome: RaiOutcome;
  readonly intent?: RaiIntent;
  readonly occurredAt: string;
}

export interface RaiAuditSink {
  record(event: RaiAuditEvent): void;
}

/** Metadata-only in-memory audit log; it never accepts query text or account identifiers. */
export class InMemoryRaiAuditLog implements RaiAuditSink {
  private readonly storedEvents: RaiAuditEvent[] = [];

  constructor(private readonly maxEvents = 100) {}

  record(event: RaiAuditEvent): void {
    this.storedEvents.push({ ...event });
    if (this.storedEvents.length > this.maxEvents) this.storedEvents.shift();
  }

  get events(): readonly RaiAuditEvent[] {
    return this.storedEvents.map((event) => ({ ...event }));
  }
}

export interface RaiPolicy {
  readonly maxInputCharacters: number;
  readonly maxRequestsPerWindow: number;
  readonly rateLimitWindowMs: number;
  readonly paidIntegrationsEnabled: false;
}

export const DEFAULT_RAI_POLICY: RaiPolicy = Object.freeze({
  maxInputCharacters: 240,
  maxRequestsPerWindow: 8,
  rateLimitWindowMs: 60_000,
  paidIntegrationsEnabled: false,
});

export interface RaiExecutionRequest {
  readonly principal: RaiPrincipal | null;
  readonly channel: RaiChannel;
  readonly channelId: string;
  readonly text: string;
}

export interface RaiExecutionResult {
  readonly status: RaiOutcome;
  readonly message: string;
  readonly intent?: RaiIntent;
}

function normalizeQuery(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

export function recognizeRaiIntent(text: string): RaiIntent | undefined {
  const words = normalizeQuery(text).split(' ').filter(Boolean);
  const asksForCount = words.some((word) => ['quantos', 'quantidade', 'qtd', 'total'].includes(word));
  const mentionsOrders = words.some((word) => ['pedido', 'pedidos'].includes(word));
  const mentionsPending = words.some((word) => ['pendente', 'pendentes'].includes(word));
  return asksForCount && mentionsOrders && mentionsPending ? 'pending_order_count' : undefined;
}

export class RaiEngine {
  private readonly requestsByAccount = new Map<string, number[]>();

  constructor(
    private readonly bindings: RaiBindingRegistry,
    private readonly dataSource: RaiReadOnlyDataSource,
    private readonly audit: RaiAuditSink,
    private readonly policy: RaiPolicy = DEFAULT_RAI_POLICY,
    private readonly now: () => number = () => Date.now(),
  ) {}

  async execute(request: RaiExecutionRequest): Promise<RaiExecutionResult> {
    const { principal } = request;
    const text = typeof request.text === 'string' ? request.text.trim() : '';
    if (!text || text.length > this.policy.maxInputCharacters) {
      return this.respond(request.channel, 'rejected', 'A consulta está vazia ou excede o limite deste teste.');
    }

    if (!principal?.authenticated || !principal.accountId || !principal.tenantId
      || !principal.permissions?.readPendingOrderCount) {
      return this.respond(request.channel, 'denied', 'Não consegui validar a conta e a permissão para essa consulta.');
    }

    const binding = this.bindings.find(principal.accountId, request.channel, request.channelId);
    if (!binding || binding.status !== 'active' || binding.accountId !== principal.accountId
      || binding.tenantId !== principal.tenantId) {
      return this.respond(request.channel, 'denied', 'O vínculo ativo deste canal não autoriza essa consulta.');
    }

    if (!this.reserveRequest(`${request.channel}:${principal.accountId}`)) {
      return this.respond(request.channel, 'limited', 'Limite de consultas atingido nesta janela de teste.');
    }

    const intent = recognizeRaiIntent(text);
    if (!intent) {
      return this.respond(
        request.channel,
        'unsupported',
        'Neste PoC, posso consultar somente a quantidade de pedidos pendentes.',
      );
    }

    try {
      // The only tenant scope comes from the verified principal and its active binding.
      const count = await this.dataSource.countPendingOrders(binding.tenantId);
      if (!Number.isInteger(count) || count < 0) throw new Error('Invalid demo count.');
      const noun = count === 1 ? 'pedido pendente' : 'pedidos pendentes';
      return this.respond(request.channel, 'answered', `Há ${count} ${noun} no conjunto autorizado.`, intent);
    } catch {
      return this.respond(request.channel, 'error', 'Não foi possível consultar os dados de demonstração.', intent);
    }
  }

  private reserveRequest(key: string): boolean {
    const cutoff = this.now() - this.policy.rateLimitWindowMs;
    const recent = (this.requestsByAccount.get(key) || []).filter((timestamp) => timestamp > cutoff);
    if (recent.length >= this.policy.maxRequestsPerWindow) {
      this.requestsByAccount.set(key, recent);
      return false;
    }
    recent.push(this.now());
    this.requestsByAccount.set(key, recent);
    return true;
  }

  private respond(
    channel: RaiChannel,
    status: RaiOutcome,
    message: string,
    intent?: RaiIntent,
  ): RaiExecutionResult {
    this.audit.record({
      channel,
      outcome: status,
      ...(intent ? { intent } : {}),
      occurredAt: new Date(this.now()).toISOString(),
    });
    return { status, message, ...(intent ? { intent } : {}) };
  }
}
