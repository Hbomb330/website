import { useEffect, useRef, useState } from 'react';
type InstallEvent = Event & { prompt(): Promise<void>; userChoice: Promise<{outcome:string}> };
type WorkerMessage = 'CHECK_OFFLINE' | 'PREPARE_OFFLINE';

function askWorker(worker: ServiceWorker, type: WorkerMessage, timeoutMs: number) {
  return new Promise<boolean | null>(resolve => {
    const channel = new MessageChannel();
    const finish = (value: boolean | null) => {
      window.clearTimeout(timeout);
      channel.port1.close();
      resolve(value);
    };
    const timeout = window.setTimeout(() => finish(null), timeoutMs);
    channel.port1.onmessage = e => finish(e.data?.ok === true);
    try { worker.postMessage({type}, [channel.port2]); }
    catch { channel.port2.close(); finish(null); }
  });
}

export function TimeCorePwa() {
  const [prompt, setPrompt] = useState<InstallEvent | null>(null);
  const [installed, setInstalled] = useState(false);
  const [status, setStatus] = useState('Offline setup not verified.');
  const [preparing, setPreparing] = useState(false);
  const busy = useRef(false);
  const requestId = useRef(0);

  async function checkOffline() {
    if (busy.current || !('serviceWorker' in navigator)) return;
    const id = ++requestId.current;
    try {
      const registration = await navigator.serviceWorker.getRegistration('/time-core');
      const worker = registration?.active;
      if (!worker) return;
      const result = await askWorker(worker, 'CHECK_OFFLINE', 2500);
      if (id !== requestId.current || busy.current) return;
      setStatus(result === true ? 'Offline files saved. Test with Wi-Fi off.' :
        result === false ? 'Offline files incomplete. Prepare offline access while online.' :
        'Offline setup not verified. Prepare offline access while online.');
    } catch {
      if (id === requestId.current && !busy.current) setStatus('Offline setup unavailable.');
    }
  }

  useEffect(() => {
    const media = window.matchMedia('(display-mode: standalone)');
    const update = () => setInstalled(media.matches);
    const capture = (e: Event) => { e.preventDefault(); setPrompt(e as InstallEvent); };
    const done = () => { setInstalled(true); setPrompt(null); };
    const recheck = () => void checkOffline();
    const visible = () => { if (document.visibilityState === 'visible') recheck(); };
    update();
    media.addEventListener('change', update);
    window.addEventListener('beforeinstallprompt', capture);
    window.addEventListener('appinstalled', done);
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('controllerchange', recheck);
      document.addEventListener('visibilitychange', visible);
      navigator.serviceWorker.register('/time-core-sw.js', {scope:'/time-core'})
        .then(recheck).catch(() => {
          // A registration fetch can fail offline while an existing worker still works.
          if (navigator.serviceWorker.controller) recheck();
          else if (!busy.current) setStatus('Offline setup unavailable.');
        });
      recheck();
    } else setStatus('Offline setup unavailable in this browser.');
    return () => {
      ++requestId.current;
      media.removeEventListener('change', update);
      window.removeEventListener('beforeinstallprompt', capture);
      window.removeEventListener('appinstalled', done);
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('controllerchange', recheck);
        document.removeEventListener('visibilitychange', visible);
      }
    };
  }, []);

  async function prepare() {
    if (busy.current) return;
    busy.current = true;
    ++requestId.current;
    setPreparing(true);
    setStatus('Preparing offline files…');
    try {
      const registration = await navigator.serviceWorker.getRegistration('/time-core');
      if (!registration?.active) throw Error('Reload once after setup');
      const ok = await askWorker(registration.active, 'PREPARE_OFFLINE', 20000);
      if (ok) setStatus('Offline files saved. Test with Wi-Fi off.');
      else {
        const previous = await askWorker(registration.active, 'CHECK_OFFLINE', 2500);
        setStatus(previous === true
          ? 'Offline update incomplete. Previous offline files are still available. Try again online.'
          : 'Offline setup incomplete. Try again online.');
      }
    } catch {setStatus('Offline setup unavailable. Reload online and retry.');}
    finally {busy.current = false; setPreparing(false);}
  }
  return <section className="tc-panel" aria-label="App installation">
    <h2>Time Core app</h2>
    {installed ? <p>Standalone mode</p> : prompt ? <button type="button" onClick={async () => {try {await prompt.prompt(); await prompt.userChoice;} catch {setStatus('Install prompt unavailable. Try the browser menu.');} finally {setPrompt(null);}}}>Install App</button> : <p>Use your browser menu to install or add a shortcut if available.</p>}
    <button type="button" disabled={preparing} onClick={prepare}>{preparing ? 'Preparing offline access…' : 'Prepare offline access'}</button>
    <p role="status">{status}</p>
  </section>;
}
