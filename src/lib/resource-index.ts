// Preserve the order and identity of the original resources. Repeated tags count once.
export function indexLearningResources<T extends {node_ids: string[]}>(items: readonly T[]) {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    for (const id of new Set(item.node_ids)) {
      const bucket = groups.get(id);
      if (bucket) bucket.push(item);
      else groups.set(id, [item]);
    }
  }
  return groups;
}
