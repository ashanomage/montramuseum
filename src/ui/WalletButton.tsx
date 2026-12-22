// Connect a wallet from anywhere: the HUD and the checkout. Browser wallets are found by EIP-6963; on a phone without
// one, the museum offers to open itself inside a wallet app. Connected: the address and its HYPE balance.
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { connect, connectWalletConnect, disconnect, hasWalletConnect, listWallets, refreshBalance, tryResume, walletAppLinks } from "../chain/session";
import type { WalletInfo } from "../chain/wallet";
import { useStore } from "../store";
import { reducedMotion } from "../scene/quality";

const short = (a: string) => a.slice(0, 6) + "…" + a.slice(-4);
const ease = [0.16, 1, 0.3, 1] as const;

export function WalletButton({ big = false }: { big?: boolean }) {
  const w = useStore((s) => s.wallet);
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<WalletInfo[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [wc, setWc] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { tryResume(); }, []);
  useEffect(() => {
    if (!open) return;
    setErr(null);
    if (!w) { listWallets().then(setList).catch(() => setList([])); hasWalletConnect().then(setWc).catch(() => {}); }
    else refreshBalance();
    const close = (e: PointerEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    addEventListener("pointerdown", close); addEventListener("keydown", esc);
    return () => { removeEventListener("pointerdown", close); removeEventListener("keydown", esc); };
  }, [open, w]);
  const pickWc = () => pick(null);
  const pick = async (x: WalletInfo | null) => {
    setBusy(x ? x.name : "WalletConnect"); setErr(null);
    try { if (x) await connect(x); else await connectWalletConnect(); setOpen(false); }
    catch (e) { const m = (e as { shortMessage?: string; message?: string })?.shortMessage ?? (e as Error)?.message ?? ""; setErr(/reject|denied|cancel/i.test(m) ? "You cancelled it in your wallet." : m.slice(0, 140) || "Couldn't connect."); }
    finally { setBusy(null); }
  };
  return (
    <div className={"wal" + (big ? " big" : "")} ref={box}>
      <button className={(big ? "btn-gold" : "btn-ghost") + " wal-btn" + (w ? " on" : "")} onClick={() => setOpen((x) => !x)} aria-expanded={open} aria-haspopup="dialog">
        {w ? (<><i className="wal-dot" aria-hidden /><span className="mono wal-addr-s">{short(w.address)}</span>{w.hype !== null && w.hype !== undefined && <small className="mono wal-bal">{w.hype.toFixed(3)} HYPE</small>}</>) : (<><svg className="wal-ico" width="16" height="14" viewBox="0 0 16 14" aria-hidden><rect x="0.75" y="2.25" width="14.5" height="11" rx="2" fill="none" stroke="currentColor" strokeWidth="1.3" /><path d="M2.5 2.2 11.5.8v1.4" fill="none" stroke="currentColor" strokeWidth="1.3" /><circle cx="12" cy="8" r="1.1" fill="currentColor" /></svg><span className="wal-label">Connect wallet</span></>)}
      </button>
      <AnimatePresence>
        {open && (
          <motion.div className="wal-pop" role="dialog" aria-label="Wallet" initial={{ opacity: 0, y: -6, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: reducedMotion ? 0 : 0.22, ease }}>
            {w ? (
              <>
                <p className="label">Connected · {w.name}</p>
                <p className="mono wal-addr">{w.address}</p>
                <p className="wal-big mono">{w.hype !== null && w.hype !== undefined ? `${w.hype.toFixed(4)} HYPE` : "…"} <span className="dim">on Elysium</span></p>
                <button className="btn-ghost" onClick={() => { disconnect(); setOpen(false); }}>Disconnect</button>
              </>
            ) : (
              <>
                <p className="label">Connect a wallet</p>
                <p className="fine">It signs every step itself; the museum never holds your funds or keys. You'll be asked to switch to Elysium.</p>
                {list === null && <p className="fine">Looking for wallets…</p>}
                {list && list.length > 0 && (
                  <div className="wal-list">
                    {list.map((x) => (
                      <button key={x.id} className="wal-item" onClick={() => pick(x)} disabled={!!busy}>
                        {x.icon ? <img src={x.icon} alt="" width={24} height={24} /> : <i className="wal-icon" />}
                        <span>{x.name}</span>
                        {busy === x.name && <small className="mono dim">opening…</small>}
                      </button>
                    ))}
                  </div>
                )}
                {wc && (
                  <div className="wal-list">
                    <button className="wal-item" onClick={pickWc} disabled={!!busy}>
                      <img src="/walletconnect.svg" alt="" width={24} height={24} />
                      <span>WalletConnect <small className="dim">· phone wallets, QR code</small></span>
                      {busy === "WalletConnect" && <small className="mono dim">opening…</small>}
                    </button>
                  </div>
                )}
                {list && list.length === 0 && !wc && (
                  <>
                    <p className="fine">No wallet in this browser. Open the museum inside your wallet app:</p>
                    <div className="wal-list">
                      {walletAppLinks().map((l) => <a key={l.name} className="wal-item" href={l.href}><i className="wal-icon" /><span>{l.name}</span></a>)}
                    </div>
                    <p className="fine">On a computer: install Rabby or MetaMask, then reload.</p>
                  </>
                )}
                {err && <p className="lx-err">{err}</p>}
              </>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
