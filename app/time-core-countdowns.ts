import { useEffect, useRef, useState } from "react";

export type Timer = {
  id: string;
  label: string;
  duration: number;
  remaining: number;
  end: number | null;
  done: boolean;
};

const key = "hbomb-time-core-countdowns-v1";
const limit = 8;

function readTimers(): Timer[] | null {
  const raw = localStorage.getItem(key);
  if (raw === null) return null;
  try {
    const timers = JSON.parse(raw);
    if (!Array.isArray(timers) || timers.length > limit) return null;
    const valid = timers.every((t: Timer) =>
      t && typeof t.id === "string" &&
      typeof t.label === "string" && t.label.length <= 40 &&
      Number.isSafeInteger(t.duration) && t.duration > 0 && t.duration <= (1440 * 60 + 59) * 1000 &&
      Number.isFinite(t.remaining) && t.remaining >= 0 &&
      (t.end === null || Number.isFinite(t.end)) && typeof t.done === "boolean",
    );
    return valid && new Set(timers.map((t: Timer) => t.id)).size === timers.length
      ? timers : null;
  } catch {
    return null;
  }
}

export function useCountdowns() {
  const [state, setState] = useState({ timers: [] as Timer[], saved: false });
  const current = useRef(state);
  const [storageAvailable, setStorageAvailable] = useState(false);
  const [saveError, setSaveError] = useState("");

  function show(timers: Timer[], saved: boolean) {
    current.current = { timers, saved };
    setState(current.current);
  }

  useEffect(() => {
    if (!navigator.locks) return;
    function sync() {
      try {
        const saved = readTimers();
        if (saved) show(saved, true);
        else if (current.current.saved) show([], false);
      } catch {
        setSaveError("Saved countdowns are unavailable in this browser.");
      }
    }
    const onStorage = (event: StorageEvent) => {
      if (event.key === key || event.key === null) sync();
    };
    window.addEventListener("storage", onStorage);
    sync();
    setStorageAvailable(true);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  async function setSaved(enabled: boolean) {
    try {
      await navigator.locks.request(key, () => {
        const saved = readTimers();
        if (enabled) {
          const timers = saved ?? current.current.timers;
          if (!saved) localStorage.setItem(key, JSON.stringify(timers));
          show(timers, true);
        } else {
          localStorage.removeItem(key);
          show(saved ?? current.current.timers, false);
        }
        setSaveError("");
      });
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
      return await navigator.locks.request(key, () => {
        // Read inside the lock so a tab can only edit the latest saved list.
        const saved = readTimers();
        if (!saved) {
          if (current.current.saved) show([], false);
          return false;
        }
        const timers = update(saved);
        if (timers !== saved) localStorage.setItem(key, JSON.stringify(timers));
        show(timers, true);
        setSaveError("");
        return true;
      });
    } catch {
      setSaveError("Could not save countdown changes. Check browser storage and try again.");
      return false;
    }
  }

  return { ...state, storageAvailable, saveError, setSaved, changeTimers };
}
