import { useEffect, useRef, useState } from "react";
import { Cloud, CloudAlert, CloudOff, LoaderCircle } from "lucide-react";
import {
  SignedOutError, connectSync, disconnectSync, syncConnected, syncSupported, takeSignInResult, signInFailureMessage,
} from "@/lib/cloud-sync";
import { SAVE_VERSION, pullNewer, pushRemote, readLocal, writeLocal, type CollageSave } from "@/lib/collage-save";

export type SyncSlot = { name: string; file: File } | null;
export type CollageSnapshot = Omit<CollageSave, "v" | "savedAt" | "slots"> & { slots: SyncSlot[] };

export type CloudState =
  | { status: "off" }
  | { status: "syncing" }
  | { status: "synced"; at: number }
  | { status: "error"; message: string };

const signature = (state: CollageSnapshot) =>
  JSON.stringify({ ...state, slots: state.slots.map((slot) => (slot ? [slot.name, slot.file.size, slot.file.lastModified] : null)) });

const toSave = (state: CollageSnapshot, savedAt: number): CollageSave => ({
  ...state, v: SAVE_VERSION, savedAt,
  slots: state.slots.map((slot) => (slot ? { name: slot.name, type: slot.file.type, blob: slot.file } : null)),
});

const fromSave = (save: CollageSave): CollageSnapshot => ({
  count: save.count, layoutId: save.layoutId, aspectKey: save.aspectKey, fit: save.fit,
  target: save.target, mat: save.mat, gap: save.gap,
  slots: save.slots.map((slot) =>
    slot ? { name: slot.name, file: new File([slot.blob], slot.name, { type: slot.type, lastModified: 0 }) } : null),
});

const failure = (err: unknown): CloudState =>
  err instanceof SignedOutError ? { status: "off" } : { status: "error", message: err instanceof Error ? err.message : "Google Drive sync failed" };

/**
 * Autosaves the collage in this browser on every change, uploads it to Google Drive a few seconds later
 * when connected, and loads a newer Drive copy on start or when the tab comes back into view.
 * `apply` must put a snapshot into the tool's state.
 */
export function useCollageAutosave(state: CollageSnapshot, apply: (next: CollageSnapshot) => void) {
  const [loaded, setLoaded] = useState(false);
  const [cloud, setCloud] = useState<CloudState>({ status: "off" });
  const [canSync, setCanSync] = useState(false);
  const savedSig = useRef<string | null>(null);
  const savedAt = useRef(0);
  const latest = useRef(state);
  latest.current = state;
  const applyRef = useRef(apply);
  applyRef.current = apply;
  const pending = useRef(false);
  const running = useRef<Promise<void> | null>(null);
  const cloudTimer = useRef<number | null>(null);

  function load(save: CollageSave) {
    const snapshot = fromSave(save);
    savedSig.current = signature(snapshot);
    savedAt.current = save.savedAt;
    applyRef.current(snapshot);
  }

  async function sync() {
    if (!syncConnected()) { setCloud({ status: "off" }); return; }
    if (running.current) return running.current;
    running.current = (async () => {
      setCloud({ status: "syncing" });
      try {
        const newer = pending.current ? null : await pullNewer(savedAt.current);
        if (newer && !pending.current && signature(latest.current) === savedSig.current) {
          await writeLocal(newer);
          load(newer);
        } else {
          const local = await readLocal();
          if (local) await pushRemote(local);
        }
        setCloud({ status: "synced", at: Date.now() });
      } catch (err) {
        setCloud(failure(err));
      } finally {
        running.current = null;
      }
    })();
    return running.current;
  }
  const syncRef = useRef(sync);
  syncRef.current = sync;

  // Start: take a finished sign-in, restore this browser's save, then check Drive.
  useEffect(() => {
    let cancelled = false;
    setCanSync(syncSupported());
    const signIn = takeSignInResult();
    if (signIn && !signIn.ok) setCloud({ status: "error", message: signInFailureMessage(signIn.reason) });
    readLocal()
      .catch(() => null)
      .then((save) => {
        if (cancelled) return;
        // A blank board counts as saved, so a fresh device never uploads it over the Drive copy.
        if (save) load(save);
        else savedSig.current = signature(latest.current);
        setLoaded(true);
        if (syncConnected()) void syncRef.current();
      });
    let lastCheck = Date.now();
    const onVisible = () => {
      if (document.visibilityState !== "visible" || !syncConnected() || Date.now() - lastCheck < 20_000) return;
      lastCheck = Date.now();
      void syncRef.current();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  // Every change: save here after a short pause, then to Drive a little later.
  const sig = signature(state);
  const flushRef = useRef<() => void>(() => undefined);
  useEffect(() => {
    if (!loaded || sig === savedSig.current) return;
    pending.current = true;
    const save = () => {
      flushRef.current = () => undefined;
      const now = Date.now();
      const save = toSave(latest.current, now);
      void writeLocal(save).then(() => {
        savedSig.current = signature(latest.current);
        savedAt.current = now;
        pending.current = false;
        if (!syncConnected()) return;
        if (cloudTimer.current) window.clearTimeout(cloudTimer.current);
        cloudTimer.current = window.setTimeout(() => {
          cloudTimer.current = null;
          void (running.current ?? Promise.resolve()).then(async () => {
            setCloud({ status: "syncing" });
            try {
              await pushRemote(save);
              setCloud({ status: "synced", at: Date.now() });
            } catch (err) {
              setCloud(failure(err));
            }
          });
        }, 2500);
      }).catch(() => { pending.current = false; });
    };
    flushRef.current = save;
    const timer = window.setTimeout(save, 700);
    return () => window.clearTimeout(timer);
  }, [sig, loaded]);

  // Leaving the tool or the page: save right away instead of losing the last change.
  useEffect(() => {
    const flush = () => flushRef.current();
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, []);

  return { loaded, cloud, canSync, sync, setCloud };
}

const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

export function CloudPanel({ cloud, onSync, onOff }: { cloud: CloudState; onSync: () => void; onOff: () => void }) {
  const connected = cloud.status !== "off" || syncConnected();
  const Icon = !connected ? CloudOff : cloud.status === "syncing" ? LoaderCircle : cloud.status === "error" ? CloudAlert : Cloud;
  const detail = !connected
    ? "Your collage autosaves in this browser. Connect Google Drive to pick it up on any device."
    : cloud.status === "syncing" ? "Saving to Google Drive…"
    : cloud.status === "error" ? cloud.message
    : cloud.status === "synced" ? `Saved to Google Drive at ${time(cloud.at)}.`
    : "Connected. Changes upload a few seconds after you stop editing.";
  const button = "inline-flex h-9 items-center rounded-md px-3 text-sm font-medium transition-colors";
  return (
    <section className="flex flex-col gap-3 rounded-md border border-line p-3" aria-label="Google Drive autosave">
      <div className="flex items-center gap-2">
        <Icon className={`size-4 shrink-0 ${cloud.status === "syncing" ? "animate-spin" : ""} ${cloud.status === "error" ? "text-red-400" : "text-muted"}`} aria-hidden />
        <h2 className="text-sm font-semibold text-ink">Autosave</h2>
      </div>
      <p role="status" className="text-xs leading-5 text-muted">{detail}</p>
      <div className="flex gap-2">
        {!connected ? (
          <button type="button" className={`${button} bg-accent font-semibold text-accent-ink hover:opacity-90`} onClick={() => connectSync()}>
            Connect Google Drive
          </button>
        ) : (
          <>
            <button type="button" disabled={cloud.status === "syncing"} onClick={onSync}
              className={`${button} bg-accent font-semibold text-accent-ink hover:opacity-90 disabled:opacity-50`}>
              Sync now
            </button>
            <button type="button" className={`${button} text-muted hover:bg-surface-2 hover:text-ink`}
              onClick={() => { disconnectSync(); onOff(); }}>
              Disconnect
            </button>
          </>
        )}
      </div>
    </section>
  );
}
