// 本機設定的鍵名搬移：舊名 Gitlane 時期存的「gitlane.*」改成「kumiko.*」。

type KV = Pick<Storage, "length" | "key" | "getItem" | "setItem" | "removeItem">;

export function migrateKeys(s: KV | undefined, from: string, to: string) {
  if (!s) return;
  try {
    const old: string[] = [];
    for (let i = 0; i < s.length; i++) { const k = s.key(i); if (k?.startsWith(from)) old.push(k); }
    for (const k of old) {
      const nk = to + k.slice(from.length);
      if (s.getItem(nk) === null) s.setItem(nk, s.getItem(k)!);
      s.removeItem(k);
    }
  } catch { /* 無法存取時略過 */ }
}
