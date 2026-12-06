function withSortedKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withSortedKeys);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map((k) => [k, withSortedKeys((value as Record<string, unknown>)[k])]));
}

export function expect<T>(actual: T, want: T, what: string) {
  const a = JSON.stringify(withSortedKeys(actual)), w = JSON.stringify(withSortedKeys(want));
  if (a !== w) throw new Error(`${what}：期望 ${w}，實際 ${a}`);
}
