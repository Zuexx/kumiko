import { useEffect, useState } from "react";
import { api, type Person } from "../ipc/api";
import { hue, initials } from "../themes";

const sized = (url: string, px: number) => url + (url.includes("?") ? "&" : "?") + "s=" + px;

// Azure DevOps 的頭像要帶權杖下載（avatar 以「ado:」開頭）；同一個網址只下載一次，失敗的下次再試
const adoCache = new Map<string, Promise<string>>();
function adoAvatar(url: string): Promise<string> {
  let p = adoCache.get(url);
  if (!p) {
    p = api.adoAvatar(url);
    adoCache.set(url, p);
    p.catch(() => adoCache.delete(url));
  }
  return p;
}

/** GitHub／Azure DevOps 頭像；沒有網址或載入失敗時顯示姓名縮寫 */
export function Avatar({ p, size = 16 }: { p: Person; size?: number }) {
  const [bad, setBad] = useState(false);
  const ado = p.avatar.startsWith("ado:") ? p.avatar.slice(4) : null;
  const [data, setData] = useState<string | null>(null);
  useEffect(() => {
    setData(null); setBad(false);
    if (!ado) return;
    let live = true;
    adoAvatar(ado).then((s) => live && setData(s)).catch(() => {});
    return () => { live = false; };
  }, [ado]);
  const src = bad ? null : ado !== null ? data : p.avatar ? sized(p.avatar, size * 2) : null;
  if (src) {
    return <img className="av" src={src} width={size} height={size} style={{ width: size, height: size }} alt="" title={p.login} onError={() => setBad(true)} />;
  }
  return (
    <span className="av" title={p.login}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.55), background: `hsl(${hue(p.login)} 45% 45%)` }}>
      {initials(p.login)}
    </span>
  );
}
