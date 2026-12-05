import { checkCompatibility } from "../catalog/index.ts";
import { metricName, nodeCount, type QuerySpec, QuerySpecError } from "./builder.ts";

/** Studio accepted 30 nodes in one request and refused 40 [spike]; 25 leaves a margin. */
export const MAX_NODES_PER_REQUEST = 25;

export interface BatchOptions {
  /** Upper bound on wire nodes (lookup nodes included) per request. */
  maxNodes?: number;
  /**
   * What to do with specs the compatibility table cannot vouch for (a name or a pair never probed):
   * `solo` sends each in a request of its own, so it cannot fail the others; `reject` does not send it.
   */
  unknown?: "solo" | "reject";
}

export interface Batch {
  specs: QuerySpec[];
  /** True when the batch holds one unverified spec on its own. */
  solo: boolean;
}

export interface BatchPlan {
  batches: Batch[];
  rejected: { spec: QuerySpec; status: "invalid" | "unknown"; reasons: string[] }[];
}

/**
 * Groups specs into requests. Only specs whose every metric is known to work with every dimension share a request,
 * because one invalid node makes Studio fail every node of the request.
 */
export function planBatches(specs: readonly QuerySpec[], options: BatchOptions = {}): BatchPlan {
  const maxNodes = options.maxNodes ?? MAX_NODES_PER_REQUEST;
  const unknownPolicy = options.unknown ?? "solo";
  const seen = new Set<string>();
  const plan: BatchPlan = { batches: [], rejected: [] };
  let current: QuerySpec[] = [];
  let currentNodes = 0;
  const flush = () => {
    if (current.length) plan.batches.push({ specs: current, solo: false });
    current = [];
    currentNodes = 0;
  };
  for (const spec of specs) {
    if (seen.has(spec.id)) throw new QuerySpecError(`duplicate spec id ${spec.id}`);
    seen.add(spec.id);
    const compat = checkCompatibility(spec.dimensions, spec.metrics.map(metricName));
    if (compat.status === "invalid") {
      plan.rejected.push({ spec, status: "invalid", reasons: compat.reasons });
      continue;
    }
    if (compat.status === "unknown") {
      if (unknownPolicy === "reject") plan.rejected.push({ spec, status: "unknown", reasons: compat.reasons });
      else plan.batches.push({ specs: [spec], solo: true });
      continue;
    }
    const n = nodeCount(spec);
    if (n > maxNodes) throw new QuerySpecError(`${spec.id}: needs ${n} nodes, more than ${maxNodes}`);
    if (currentNodes + n > maxNodes) flush();
    current.push(spec);
    currentNodes += n;
  }
  flush();
  return plan;
}
