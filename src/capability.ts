export interface CapabilityContext {
  log(message: string): void;
}

export interface Capability {
  id: string;
  title: string;
  weight: number;
  activate(ctx: CapabilityContext): Promise<void>;
}

export class CapabilityRegistry {
  private capabilities = new Map<string, Capability>();

  register(capability: Capability): void {
    this.capabilities.set(capability.id, capability);
  }

  async listFor(kind: string): Promise<Capability[]> {
    await Promise.resolve(kind);
    return [...this.capabilities.values()];
  }

  async activate(id: string): Promise<void> {
    const capability = this.capabilities.get(id);
    if (!capability) throw new Error(`Unknown capability: ${id}`);
    await capability.activate({ log: (message) => console.log(`[${id}]`, message) });
  }
}
