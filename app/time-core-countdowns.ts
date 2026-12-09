import { useEffect, useRef, useState } from "react";

export type Timer = {
  id: string;
  label: string;
  duration: number;
  remaining: number;
  end: number | null;
  done: boolean;
};

const databaseName = "hbomb-time-core-countdowns";
const storeName = "countdowns";
const key = "saved";
type SavedTimers = Timer[] | null;
let database: Promise<IDBDatabase> | undefined;

function openDatabase() {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(storeName);
    request.onsuccess = () => {
      const connection = request.result;
      connection.onversionchange = () => {
        connection.close();
        database = undefined;
      };
      resolve(connection);
    };
    request.onerror = () => reject(request.error);
  });
  return database;
}

async function savedTimers(update?: (timers: SavedTimers) => SavedTimers) {
  const connection = await openDatabase();
  return new Promise<{ timers: SavedTimers; changed: boolean }>((resolve, reject) => {
    // A read/write transaction serializes the read and write across tabs.
    const transaction = connection.transaction(storeName, update ? "readwrite" : "readonly");
    const store = transaction.objectStore(storeName);
    let timers: SavedTimers = null;
    let changed = false;
    transaction.oncomplete = () => resolve({ timers, changed });
    transaction.onabort = () => reject(transaction.error);
    const request = store.get(key);
    request.onsuccess = () => {
      try {
        const current: SavedTimers = request.result ?? null;
        timers = update ? update(current) : current;
        changed = timers !== current;
        if (changed) {
          if (timers === null) store.delete(key);
          else store.put(timers, key);
        }
      } catch (error) {
        transaction.abort();
        reject(error);
      }
    };
  });
}

export function useCountdowns() {
  const [state, setState] = useState({ timers: [] as Timer[], saved: false });
  const current = useRef(state);
  const channel = useRef<BroadcastChannel | null>(null);
  const [storageAvailable, setStorageAvailable] = useState(false);
  const [saveError, setSaveError] = useState("");

  function show(timers: Timer[], saved: boolean) {
    current.current = { timers, saved };
    setState(current.current);
  }

  useEffect(() => {
    if (!window.indexedDB || !window.BroadcastChannel) return;
    let mounted = true;
    const messages = new BroadcastChannel(databaseName);
    channel.current = messages;
    async function sync() {
      try {
        const { timers } = await savedTimers();
        if (!mounted) return;
        if (timers) show(timers, true);
        else if (current.current.saved) show([], false);
        setStorageAvailable(true);
      } catch {
        if (mounted) setSaveError("Saved countdowns are unavailable in this browser.");
      }
    }
    messages.onmessage = () => void sync();
    void sync();
    return () => {
      mounted = false;
      channel.current = null;
      messages.close();
    };
  }, []);

  async function setSaved(enabled: boolean) {
    try {
      let local = current.current.timers;
      const { timers, changed } = await savedTimers((saved) => {
        local = saved ?? current.current.timers;
        return enabled ? local : null;
      });
      show(timers ?? local, enabled);
      if (changed) channel.current?.postMessage(null);
      setSaveError("");
    } catch {
      setSaveError("Could not change countdown saving. Check browser storage and try again.");
    }
  }

  async function changeTimers(update: (timers: Timer[]) => Timer[]) {
    if (!current.current.saved) {
      show(update(current.current.timers), false);
      return true;
    }
    try {
      const { timers, changed } = await savedTimers((saved) => saved && update(saved));
      if (!timers) {
        if (current.current.saved) show([], false);
        return false;
      }
      show(timers, true);
      if (changed) channel.current?.postMessage(null);
      setSaveError("");
      return true;
    } catch {
      setSaveError("Could not save countdown changes. Check browser storage and try again.");
      return false;
    }
  }

  return { ...state, storageAvailable, saveError, setSaved, changeTimers };
}
