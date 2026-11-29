import { solveBruteForce } from '../engines/bruteforce/NumericalSolver';
import { evaluateDualEngine } from '../engines/orchestrator';
import { parseExpression } from '../engines/parser/Parser';
import { AngleMode, BruteForceResult, DualEngineResponse, WorkerRequest, WorkerResponse } from '../types/math';

interface PendingJob {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  onProgress?: (progress: number, stage: string) => void;
}

/**
 * Web Worker Pool / Client Manager for non-blocking 1,000-digit BigDec, Symbolic CAS,
 * and Brute-Force solver execution with automatic cancellation and synchronous fallback.
 */
class MathWorkerPool {
  private workers: Worker[] = [];
  private nextWorkerIdx = 0;
  private pending = new Map<string, { job: PendingJob; worker: Worker }>();
  private counter = 0;

  private ensureWorkers(): Worker[] {
    if (this.workers.length > 0) return this.workers;
    if (typeof Worker === 'undefined') return [];

    const poolSize = typeof navigator !== 'undefined' && navigator.hardwareConcurrency
      ? Math.min(3, Math.max(1, navigator.hardwareConcurrency - 1))
      : 2;

    for (let i = 0; i < poolSize; i++) {
      const worker = new Worker(new URL('./math.worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (ev: MessageEvent<WorkerResponse>) => {
        const msg = ev.data;
        const entry = this.pending.get(msg.id);
        if (!entry) return;

        if (msg.type === 'PROGRESS') {
          entry.job.onProgress?.(msg.progress, msg.stage);
          return;
        }
        this.pending.delete(msg.id);
        if (msg.type === 'ERROR') {
          entry.job.reject(new Error(msg.error));
        } else if (msg.type === 'RESULT_DUAL') {
          entry.job.resolve(msg.result);
        } else if (msg.type === 'RESULT_BRUTE_FORCE') {
          entry.job.resolve(msg.result);
        }
      };
      worker.onerror = (err) => {
        for (const [id, entry] of this.pending.entries()) {
          if (entry.worker === worker) {
            this.pending.delete(id);
            entry.job.reject(new Error(err.message || 'Worker execution error'));
          }
        }
      };
      this.workers.push(worker);
    }
    return this.workers;
  }

  public nextId(): string {
    this.counter += 1;
    return `job_${Date.now()}_${this.counter}`;
  }

  public cancel(jobId: string): void {
    const entry = this.pending.get(jobId);
    if (!entry) return;
    const cancelMsg: WorkerRequest = { id: this.nextId(), type: 'CANCEL', payload: { targetId: jobId } };
    entry.worker.postMessage(cancelMsg);
  }

  public evaluateDual(
    input: string,
    precisionDigits: number,
    angleMode: AngleMode,
    solveBounds?: { min: number; max: number },
    onProgress?: (progress: number, stage: string) => void,
    explicitId?: string,
    variables?: Record<string, string>,
  ): Promise<DualEngineResponse> {
    const id = explicitId ?? this.nextId();
    const pool = this.ensureWorkers();
    if (pool.length === 0) {
      return Promise.resolve(
        evaluateDualEngine(id, { input, precisionDigits, angleMode, solveBounds, variables, onProgress }),
      );
    }

    const worker = pool[this.nextWorkerIdx % pool.length];
    this.nextWorkerIdx++;

    return new Promise((resolve, reject) => {
      this.pending.set(id, {
        job: { resolve: resolve as (v: unknown) => void, reject, onProgress },
        worker,
      });
      const req: WorkerRequest = {
        id,
        type: 'EVALUATE_DUAL',
        payload: { input, precisionDigits, angleMode, solveBounds, variables },
      };
      worker.postMessage(req);
    });
  }

  public solveBruteForceAsync(
    input: string,
    min: number,
    max: number,
    precisionDigits: number,
    angleMode: AngleMode,
    samples = 3000,
    onProgress?: (progress: number, stage: string) => void,
    explicitId?: string,
  ): Promise<BruteForceResult> {
    const id = explicitId ?? this.nextId();
    const pool = this.ensureWorkers();
    if (pool.length === 0) {
      const ast = parseExpression(input);
      return Promise.resolve(
        solveBruteForce(ast, { min, max, samples, precisionDigits, angleMode, onProgress }),
      );
    }

    const worker = pool[this.nextWorkerIdx % pool.length];
    this.nextWorkerIdx++;

    return new Promise((resolve, reject) => {
      this.pending.set(id, {
        job: { resolve: resolve as (v: unknown) => void, reject, onProgress },
        worker,
      });
      const req: WorkerRequest = {
        id,
        type: 'BRUTE_FORCE_SOLVE',
        payload: { input, min, max, samples, precisionDigits, angleMode },
      };
      worker.postMessage(req);
    });
  }
}

export const mathWorkerPool = new MathWorkerPool();
