import type { ReplayClip, ReplayMetadata, ReplaySnapshot } from '@/lib/instantReplay';

const DATABASE_NAME = 'tdiab-local-highlights';
const DATABASE_VERSION = 1;
const STORE_NAME = 'highlights';

export interface SavedLocalHighlight {
  id: string;
  ownerId: string;
  title: string;
  savedAt: string;
  tournamentId: string;
  tournamentName: string;
  matchId: string | null;
  players: ReplayMetadata['players'];
  capturedAt: string;
  durationMs: number;
  selectedStartMs: number;
  selectedEndMs: number;
  playbackSpeed: 1 | 0.5;
  initialMetadata: ReplayMetadata | null;
  snapshots: ReplaySnapshot[];
  mimeType: string;
  blob: Blob;
}

function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('Local highlight storage is unavailable in this browser.'));
  }
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        const store = database.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('ownerId', 'ownerId', { unique: false });
        store.createIndex('savedAt', 'savedAt', { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Unable to open local highlight storage.'));
  });
}

function makeRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Local highlight storage request failed.'));
  });
}

function waitForTransaction(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error('Local highlight storage transaction was aborted.'));
    transaction.onerror = () => reject(transaction.error ?? new Error('Local highlight storage transaction failed.'));
  });
}

export async function listLocalHighlights(ownerId: string): Promise<SavedLocalHighlight[]> {
  const database = await openDatabase();
  try {
    const transaction = database.transaction(STORE_NAME, 'readonly');
    const highlights = await makeRequest(
      transaction.objectStore(STORE_NAME).index('ownerId').getAll(ownerId)
    ) as SavedLocalHighlight[];
    return highlights.sort((left, right) => right.savedAt.localeCompare(left.savedAt));
  } finally {
    database.close();
  }
}

export async function saveLocalHighlight(
  clip: ReplayClip,
  ownerId: string,
  playbackSpeed: 1 | 0.5
): Promise<SavedLocalHighlight> {
  if (!ownerId) throw new Error('Sign in before saving a private highlight.');
  const metadata = clip.initialMetadata;
  const highlight: SavedLocalHighlight = {
    id: globalThis.crypto?.randomUUID?.() ?? `highlight-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
    ownerId,
    title: `${metadata?.tournamentName ?? 'Tournament'} · ${new Date(clip.capturedAt).toLocaleString()}`,
    savedAt: new Date().toISOString(),
    tournamentId: metadata?.tournamentId ?? '',
    tournamentName: metadata?.tournamentName ?? 'Tournament',
    matchId: metadata?.matchId ?? null,
    players: metadata?.players ?? [
      { id: '', name: 'Unknown player', score: 0 },
      { id: '', name: 'Unknown player', score: 0 }
    ],
    capturedAt: clip.capturedAt,
    durationMs: clip.durationMs,
    selectedStartMs: clip.selectedStartMs,
    selectedEndMs: clip.selectedEndMs,
    playbackSpeed,
    initialMetadata: clip.initialMetadata,
    snapshots: clip.snapshots,
    mimeType: clip.mimeType,
    blob: clip.blob
  };
  const database = await openDatabase();
  try {
    const transaction = database.transaction(STORE_NAME, 'readwrite');
    await makeRequest(transaction.objectStore(STORE_NAME).add(highlight));
    await waitForTransaction(transaction);
    return highlight;
  } finally {
    database.close();
  }
}

export async function renameLocalHighlight(ownerId: string, id: string, title: string): Promise<void> {
  const database = await openDatabase();
  try {
    const transaction = database.transaction(STORE_NAME, 'readwrite');
    const store = transaction.objectStore(STORE_NAME);
    const highlight = await makeRequest(store.get(id)) as SavedLocalHighlight | undefined;
    if (!highlight || highlight.ownerId !== ownerId) {
      throw new Error('The requested highlight is not available to this account.');
    }
    highlight.title = title.trim() || highlight.title;
    await makeRequest(store.put(highlight));
    await waitForTransaction(transaction);
  } finally {
    database.close();
  }
}

export async function deleteLocalHighlight(ownerId: string, id: string): Promise<void> {
  const database = await openDatabase();
  try {
    const transaction = database.transaction(STORE_NAME, 'readwrite');
    const store = transaction.objectStore(STORE_NAME);
    const highlight = await makeRequest(store.get(id)) as SavedLocalHighlight | undefined;
    if (!highlight || highlight.ownerId !== ownerId) {
      throw new Error('The requested highlight is not available to this account.');
    }
    await makeRequest(store.delete(id));
    await waitForTransaction(transaction);
  } finally {
    database.close();
  }
}
