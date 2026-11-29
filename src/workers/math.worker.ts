import { solveBruteForce } from '../engines/bruteforce/NumericalSolver';
import { evaluateDualEngine } from '../engines/orchestrator';
import { parseExpression } from '../engines/parser/Parser';
import { WorkerRequest, WorkerResponse } from '../types/math';

const cancelledIds = new Set<string>();

self.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  const msg = ev.data;
  if (msg.type === 'CANCEL') {
    cancelledIds.add(msg.payload.targetId);
    return;
  }

  const reqId = msg.id;
  const shouldCancel = () => cancelledIds.has(reqId);

  const post = (res: WorkerResponse) => {
    self.postMessage(res);
  };

  try {
    if (msg.type === 'EVALUATE_DUAL') {
      const result = evaluateDualEngine(reqId, {
        input: msg.payload.input,
        precisionDigits: msg.payload.precisionDigits,
        angleMode: msg.payload.angleMode,
        solveBounds: msg.payload.solveBounds,
        variables: msg.payload.variables,
        shouldCancel,
        onProgress: (progress, stage) => post({ id: reqId, type: 'PROGRESS', progress, stage }),
      });
      cancelledIds.delete(reqId);
      post({ id: reqId, type: 'RESULT_DUAL', result });
      return;
    }

    if (msg.type === 'BRUTE_FORCE_SOLVE') {
      const ast = parseExpression(msg.payload.input);
      const result = solveBruteForce(ast, {
        min: msg.payload.min,
        max: msg.payload.max,
        samples: msg.payload.samples,
        precisionDigits: msg.payload.precisionDigits,
        angleMode: msg.payload.angleMode,
        shouldCancel,
        onProgress: (progress, stage) => post({ id: reqId, type: 'PROGRESS', progress, stage }),
      });
      cancelledIds.delete(reqId);
      post({ id: reqId, type: 'RESULT_BRUTE_FORCE', result });
    }
  } catch (err) {
    cancelledIds.delete(reqId);
    post({
      id: reqId,
      type: 'ERROR',
      error: err instanceof Error ? err.message : 'Worker computation failed',
    });
  }
};
