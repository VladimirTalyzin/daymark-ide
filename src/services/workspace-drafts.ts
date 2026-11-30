export class WorkspaceDrafts {
  private database: Promise<IDBDatabase> | undefined;

  read(projectId: string, path: string): Promise<string | undefined> {
    return this.transaction('readonly', (store) => store.get([projectId, path]));
  }

  async record(projectId: string, texts: ReadonlyMap<string, string>): Promise<void> {
    if (!texts.size) return;
    await this.transaction('readwrite', (store) => {
      for (const [path, text] of texts) store.put(text, [projectId, path]);
    });
  }

  async clear(projectId: string, path: string): Promise<void> {
    await this.transaction('readwrite', (store) => store.delete([projectId, path]));
  }

  private async transaction<T>(
    mode: IDBTransactionMode,
    action: (store: IDBObjectStore) => IDBRequest<T> | void,
  ): Promise<T | undefined> {
    this.database ??= new Promise((resolve, reject) => {
      const request = indexedDB.open('daymark-workspace-drafts', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('drafts');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const db = await this.database.catch((error: unknown) => {
      this.database = undefined;
      throw error;
    });
    return new Promise((resolve, reject) => {
      const transaction = db.transaction('drafts', mode);
      const request = action(transaction.objectStore('drafts'));
      transaction.oncomplete = () => resolve(request?.result);
      transaction.onabort = () => reject(transaction.error);
    });
  }
}
