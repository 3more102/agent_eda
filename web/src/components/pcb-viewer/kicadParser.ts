// ============================================================================
// KiCad PCB Parser Client Manager
// Transparent worker dispatch with fallback to inline parser & timeout safety
// ============================================================================

import type { PCBData, NetInfo } from './types';
import { parseKiCadPCBText } from './kicadParser.worker';

let workerInstance: Worker | null = null;
let activeRequestId = 0;
const pendingRequests = new Map<
  string,
  { resolve: (data: PCBData) => void; reject: (err: Error) => void }
>();

function getOrCreateWorker(): Worker | null {
  if (typeof window === 'undefined' || typeof Worker === 'undefined') {
    return null;
  }

  if (!workerInstance) {
    try {
      workerInstance = new Worker(
        new URL('./kicadParser.worker.ts', import.meta.url),
        { type: 'module' }
      );

      workerInstance.onmessage = (event: MessageEvent) => {
        const { success, id, data, error } = event.data || {};
        const pending = pendingRequests.get(id);
        if (!pending) return;
        pendingRequests.delete(id);

        if (success && data) {
          // Rehydrate Map objects
          const nets = new Map<number, string>(data.netsArray || data.nets || []);
          const netInfoMap = new Map<number, NetInfo>(data.netInfoArray || data.netInfo || []);
          const pcbData: PCBData = {
            ...data,
            nets,
            netInfoMap
          };
          pending.resolve(pcbData);
        } else {
          pending.reject(new Error(error || 'Worker parsing error'));
        }
      };

      workerInstance.onerror = (err) => {
        console.warn('[PCB Worker] Error in worker, falling back to sync parser:', err);
      };
    } catch (e) {
      console.warn('[PCB Worker] Could not initialize Web Worker, falling back to sync parser:', e);
      workerInstance = null;
    }
  }

  return workerInstance;
}

/**
 * Asynchronously parses a KiCad .kicad_pcb text string using a Web Worker.
 * If Web Workers are unavailable, fail, or time out, transparently runs the synchronous parser.
 */
export async function parseKiCadPCBAsync(content: string): Promise<PCBData> {
  const worker = getOrCreateWorker();

  if (!worker) {
    return parseKiCadPCBSync(content);
  }

  return new Promise<PCBData>((resolve, reject) => {
    const id = `req_${++activeRequestId}_${Date.now()}`;

    // Safety timeout: if worker takes > 2500ms, fallback to synchronous parsing
    const timeoutTimer = setTimeout(() => {
      pendingRequests.delete(id);
      try {
        const syncResult = parseKiCadPCBSync(content);
        resolve(syncResult);
      } catch (err: unknown) {
        reject(err);
      }
    }, 2500);

    pendingRequests.set(id, {
      resolve: (data) => {
        clearTimeout(timeoutTimer);
        resolve(data);
      },
      reject: (err) => {
        clearTimeout(timeoutTimer);
        // On worker error, attempt synchronous parse as well
        try {
          const syncResult = parseKiCadPCBSync(content);
          resolve(syncResult);
        } catch {
          reject(err);
        }
      }
    });

    try {
      worker.postMessage({ content, id });
    } catch {
      clearTimeout(timeoutTimer);
      pendingRequests.delete(id);
      try {
        const result = parseKiCadPCBSync(content);
        resolve(result);
      } catch (fallbackErr: unknown) {
        reject(fallbackErr);
      }
    }
  });
}

/**
 * Synchronous parser for immediate / fallback execution
 */
export function parseKiCadPCBSync(content: string): PCBData {
  return parseKiCadPCBText(content);
}

/**
 * Terminate worker to free memory
 */
export function terminateParserWorker(): void {
  if (workerInstance) {
    workerInstance.terminate();
    workerInstance = null;
    pendingRequests.clear();
  }
}
