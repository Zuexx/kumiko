export function expect<T>(actual: T, want: T, what: string) {
  const a = JSON.stringify(actual), w = JSON.stringify(want);
  if (a !== w) throw new Error(`${what}：期望 ${w}，實際 ${a}`);
}
