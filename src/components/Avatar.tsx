import { useState } from "react";
import type { Person } from "../api";
import { hue, initials } from "../themes";

const sized = (url: string, px: number) => url + (url.includes("?") ? "&" : "?") + "s=" + px;

/** GitHub 頭像；沒有網址或載入失敗時顯示姓名縮寫 */
export function Avatar({ p, size = 16 }: { p: Person; size?: number }) {
  const [bad, setBad] = useState(false);
  if (p.avatar && !bad) {
    return <img className="av" src={sized(p.avatar, size * 2)} width={size} height={size} style={{ width: size, height: size }} alt="" title={p.login} onError={() => setBad(true)} />;
  }
  return (
    <span className="av" title={p.login}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.55), background: `hsl(${hue(p.login)} 45% 45%)` }}>
      {initials(p.login)}
    </span>
  );
}
