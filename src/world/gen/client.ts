import GenWorker from '../../workers/gen.worker.ts?worker&inline';
import type { WorldBuffers, WorldParams } from '../World';
import { generateWorld, type ProgressFn } from './generate';

/**
 * Generates a world without freezing the page: in a Web Worker when possible, falling back to the
 * main thread (some sandboxed hosts forbid workers).
 */
export function generateWorldAsync(params: WorldParams, onProgress: ProgressFn): Promise<WorldBuffers> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const fallback = (): void => {
      if (settled) return;
      settled = true;
      onProgress('Gerando o planeta (modo compatível)', 0.05);
      setTimeout(() => {
        try {
          resolve(generateWorld(params, onProgress));
        } catch (e) {
          reject(e);
        }
      }, 30);
    };
    let worker: Worker;
    try {
      worker = new GenWorker();
    } catch {
      fallback();
      return;
    }
    let gotMessage = false;
    worker.onmessage = (ev: MessageEvent) => {
      gotMessage = true;
      const m = ev.data as { type: string; stage?: string; fraction?: number; buffers?: WorldBuffers; message?: string };
      if (m.type === 'progress') onProgress(m.stage ?? '', m.fraction ?? 0);
      else if (m.type === 'done' && m.buffers) {
        settled = true;
        worker.terminate();
        resolve(m.buffers);
      } else if (m.type === 'error') {
        settled = true;
        worker.terminate();
        reject(new Error(m.message));
      }
    };
    worker.onerror = () => {
      worker.terminate();
      if (!gotMessage) fallback();
      else if (!settled) {
        settled = true;
        reject(new Error('Falha no gerador de mundos.'));
      }
    };
    worker.postMessage({ type: 'generate', params });
  });
}
