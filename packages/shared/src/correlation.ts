import { randomUUID } from "node:crypto";

export const REQUEST_ID_HEADER = "x-request-id";
export const CORRELATION_ID_HEADER = "x-correlation-id";
export const EXPERIMENT_ID_HEADER = "x-experiment-id";

export interface CorrelationContext {
  readonly requestId: string;
  readonly correlationId: string;
  readonly experimentId?: string;
}

export function createCorrelationContext(
  existing?: Partial<CorrelationContext>
): CorrelationContext {
  return {
    requestId: existing?.requestId || randomUUID(),
    correlationId: existing?.correlationId || randomUUID(),
    ...(existing?.experimentId ? { experimentId: existing.experimentId } : {})
  };
}

export function headersFromCorrelation(ctx: CorrelationContext): Record<string, string> {
  return {
    [REQUEST_ID_HEADER]: ctx.requestId,
    [CORRELATION_ID_HEADER]: ctx.correlationId,
    ...(ctx.experimentId ? { [EXPERIMENT_ID_HEADER]: ctx.experimentId } : {})
  };
}
