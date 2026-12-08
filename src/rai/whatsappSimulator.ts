import type { RaiExecutionResult, RaiPrincipal } from './core';
import { RaiEngine } from './core';

export interface SimulatedWhatsAppEvent {
  /** Fake account id from the local test fixture; this is not a phone number. */
  readonly fromAccountId: string;
  readonly text: string;
}

export interface SimulatedWhatsAppReply {
  readonly mode: 'simulated';
  readonly delivery: 'not-sent';
  readonly response: RaiExecutionResult;
}

/** Local event adapter only. It has no HTTP client and exposes no send operation. */
export class SimulatedWhatsAppAdapter {
  constructor(
    private readonly engine: RaiEngine,
    private readonly channelId: string,
    private readonly resolvePrincipal: (accountId: string) => RaiPrincipal | null,
  ) {}

  async receive(event: SimulatedWhatsAppEvent): Promise<SimulatedWhatsAppReply> {
    const response = await this.engine.execute({
      principal: this.resolvePrincipal(event.fromAccountId),
      channel: 'whatsapp-simulated',
      channelId: this.channelId,
      text: event.text,
    });
    return { mode: 'simulated', delivery: 'not-sent', response };
  }
}
