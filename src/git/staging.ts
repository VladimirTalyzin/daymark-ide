import type { RemoteConfig } from './storage';

export interface StagedFile {
  path: string;
  content: string | null;
  sha: string | null;
  id: string;
}

let database: Promise<IDBDatabase> | undefined;

function openDatabase(): Promise<IDBDatabase> {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('daymark-git', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('staging');
    request.onsuccess = () => {
      request.result.onversionchange = () => {
        request.result.close();
        database = undefined;
      };
      resolve(request.result);
    };
    request.onerror = () => reject(request.error);
  }).catch((error: unknown) => {
    database = undefined;
    throw error;
  });
  return database;
}

async function accessStaging(
  remote: RemoteConfig,
  change?: (files: Map<string, StagedFile>) => void,
): Promise<Map<string, StagedFile>> {
  const db = await openDatabase();
  const key = [remote.owner.toLowerCase(), remote.repo.toLowerCase(), remote.branch];
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('staging', change ? 'readwrite' : 'readonly');
    const store = transaction.objectStore('staging');
    const request = store.get(key);
    let files = new Map<string, StagedFile>();
    let failure: unknown;
    request.onsuccess = () => {
      files = new Map((request.result as StagedFile[] | undefined)?.map((file) => [file.path, file]));
      if (!change) return;
      try {
        change(files);
        if (files.size) store.put([...files.values()], key);
        else store.delete(key);
      } catch (error) {
        failure = error;
        transaction.abort();
      }
    };
    transaction.oncomplete = () => resolve(files);
    transaction.onabort = () => reject(failure ?? transaction.error);
  });
}

export function readStaging(remote: RemoteConfig): Promise<Map<string, StagedFile>> {
  return accessStaging(remote);
}

export function updateStaging(
  remote: RemoteConfig,
  change: (files: Map<string, StagedFile>) => void,
): Promise<Map<string, StagedFile>> {
  return accessStaging(remote, change);
}
