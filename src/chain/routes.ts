// A token's pools from HYPE: from the museum's own data where it has them, else from Montra's composites index.
import { intel, WHYPE } from "../cart/cart";
import type { Hop } from "./seed";
const cache = new Map<string, Hop[] | null>();
const API = "https://api.montramarkets.xyz/api/composites/assets";
export async function routeOf(address: string): Promise<Hop[] | null> {
  const a = address.toLowerCase();
  if (a === WHYPE) return null;
  const known = (intel()?.tokens[a]?.route as Hop[] | null) ?? cache.get(a);
  if (known?.length) return known;
  try {
    const j = await fetch(`${API}?search=${a}&limit=5`).then((r) => r.json());
    const hit = (j.assets ?? []).find((x: { address: string }) => x.address.toLowerCase() === a);
    const hops = (hit?.route?.hops as Hop[] | undefined) ?? null;
    if (hops?.length) cache.set(a, hops);
    return hops;
  } catch { return null; }
}
export const hypePrice = () => fetch(`${API}?limit=3`).then((r) => r.json()).then((j) => (j.assets.find((a: { kind: string }) => a.kind === "wrapped")?.usd as number) ?? 0).catch(() => 0);
