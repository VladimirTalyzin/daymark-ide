export interface PwaCallbacks {
  onInstallAvailable: () => void;
  onUpdateAvailable: () => void;
  onOnlineChange: (online: boolean) => void;
  onInstalled: () => void;
}

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export class PwaController {
  private installEvent: BeforeInstallPromptEvent | null = null;
  private waiting: ServiceWorker | null = null;
  private reloading = false;

  constructor(private readonly callbacks: PwaCallbacks) {}

  init(): void {
    window.addEventListener('online', () => this.callbacks.onOnlineChange(true));
    window.addEventListener('offline', () => this.callbacks.onOnlineChange(false));
    window.addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault();
      this.installEvent = event as BeforeInstallPromptEvent;
      this.callbacks.onInstallAvailable();
    });
    window.addEventListener('appinstalled', () => {
      this.installEvent = null;
      this.callbacks.onInstalled();
    });
    if (import.meta.env.PROD && 'serviceWorker' in navigator) {
      void this.register();
    }
  }

  get canInstall(): boolean {
    return Boolean(this.installEvent);
  }

  get canUpdate(): boolean {
    return Boolean(this.waiting);
  }

  async promptInstall(): Promise<boolean> {
    if (!this.installEvent) return false;
    await this.installEvent.prompt();
    const result = await this.installEvent.userChoice;
    if (result.outcome === 'accepted') this.installEvent = null;
    return result.outcome === 'accepted';
  }

  applyUpdate(): void {
    if (!this.waiting) return;
    this.reloading = true;
    this.waiting.postMessage({ type: 'SKIP_WAITING' });
  }

  private async register(): Promise<void> {
    try {
      const base = new URL(import.meta.env.BASE_URL, document.baseURI);
      const registration = await navigator.serviceWorker.register(new URL('sw.js', base));
      const announce = (worker: ServiceWorker) => {
        if (this.waiting === worker) return;
        this.waiting = worker;
        this.callbacks.onUpdateAvailable();
      };
      const watchInstall = (installing: ServiceWorker | null) => {
        if (!installing) return;
        const check = () => {
          if (installing.state === 'installed' && navigator.serviceWorker.controller) {
            announce(installing);
          }
        };
        installing.addEventListener('statechange', check);
        check();
      };
      registration.addEventListener('updatefound', () => watchInstall(registration.installing));
      watchInstall(registration.installing);
      if (registration.waiting) announce(registration.waiting);
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (this.reloading) window.location.reload();
      });
    } catch {
      /* PWA is a progressive enhancement; ignore registration errors. */
    }
  }
}
