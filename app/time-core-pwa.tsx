import { useEffect, useState } from 'react';
type InstallEvent = Event & { prompt(): Promise<void>; userChoice: Promise<{outcome:string}> };
export function TimeCorePwa() {
  const [prompt, setPrompt] = useState<InstallEvent | null>(null);
  const [installed, setInstalled] = useState(false);
  const [status, setStatus] = useState('Offline setup not verified.');
  useEffect(() => {
    const media = window.matchMedia('(display-mode: standalone)');
    const update = () => setInstalled(media.matches);
    const capture = (e: Event) => { e.preventDefault(); setPrompt(e as InstallEvent); };
    const done = () => { setInstalled(true); setPrompt(null); };
    update();
    media.addEventListener('change', update);
    window.addEventListener('beforeinstallprompt', capture);
    window.addEventListener('appinstalled', done);
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('/time-core-sw.js', {scope:'/time-core'}).catch(() => setStatus('Offline setup unavailable.'));
    return () => { media.removeEventListener('change', update); window.removeEventListener('beforeinstallprompt', capture); window.removeEventListener('appinstalled', done); };
  }, []);
  async function prepare() {
    setStatus('Preparing offline files…');
    try {
      const registration = await navigator.serviceWorker.getRegistration('/time-core');
      if (!registration?.active) throw Error('Reload once after setup');
      const urls = [...performance.getEntriesByType('resource').map(r => r.name), ...Array.from(document.querySelectorAll<HTMLScriptElement | HTMLLinkElement>('script[src],link[rel=modulepreload],link[rel=stylesheet]')).map(e => e instanceof HTMLScriptElement ? e.src : e.href)];
      const channel = new MessageChannel();
      const ok = await new Promise<boolean>(resolve => {
        const timeout = window.setTimeout(() => {channel.port1.close(); resolve(false);}, 20000);
        channel.port1.onmessage = e => {clearTimeout(timeout); channel.port1.close(); resolve(e.data?.ok === true);};
        registration.active!.postMessage({type:'PREPARE_OFFLINE',urls},[channel.port2]);
      });
      setStatus(ok ? 'Offline files saved. Test with Wi-Fi off.' : 'Offline setup incomplete. Try again online.');
    } catch {setStatus('Offline setup unavailable. Reload online and retry.');}
  }
  return <section className="tc-panel" aria-label="App installation">
    <h2>Time Core app</h2>
    {installed ? <p>Standalone mode</p> : prompt ? <button type="button" onClick={async () => {try {await prompt.prompt(); await prompt.userChoice;} finally {setPrompt(null);}}}>Install App</button> : <p>Use your browser menu to install or add a shortcut if available.</p>}
    <button type="button" onClick={prepare}>Prepare offline access</button>
    <p role="status">{status}</p>
  </section>;
}
