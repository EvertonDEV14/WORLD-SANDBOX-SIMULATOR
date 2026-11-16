import { generateWorld } from '../world/gen/generate';
import { worldTransferables, type WorldParams } from '../world/World';

/** World generation off the main thread: the UI keeps animating while the planet forms. */
interface WorkerScope {
  postMessage(msg: unknown, transfer?: Transferable[]): void;
  onmessage: ((ev: MessageEvent) => void) | null;
}
const ctx = self as unknown as WorkerScope;

ctx.onmessage = (ev: MessageEvent) => {
  const msg = ev.data as { type: string; params: WorldParams };
  if (msg.type === 'generate') {
    try {
      let last = 0;
      const buffers = generateWorld(msg.params, (stage, fraction) => {
        const now = Date.now();
        if (now - last > 40 || fraction >= 1) {
          last = now;
          ctx.postMessage({ type: 'progress', stage, fraction });
        }
      });
      ctx.postMessage({ type: 'done', buffers }, worldTransferables(buffers));
    } catch (err) {
      ctx.postMessage({ type: 'error', message: String((err as Error)?.message ?? err) });
    }
  }
};
