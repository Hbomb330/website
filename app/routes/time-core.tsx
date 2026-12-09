import { useEffect, useRef, useState } from "react";
import "../time-core.css";
import { useCountdowns, type Timer } from "../time-core-countdowns";
import { TimeCorePwa } from "../time-core-pwa";

export const links = () => [{ rel: "manifest", href: "/time-core.webmanifest" }];

export function meta() {
  return [
    { title: "Time Core — HBOMB Browser Clock" },
    {
      name: "description",
      content:
        "A live local clock and countdown timers in your browser. Free from HBOMB R.G.",
    },
  ];
}
const key = "hbomb-time-core-v1";
export default function TimeCore() {
  const [now, setNow] = useState<Date | null>(null);
  const [format, setFormat] = useState("24");
  const [style, setStyle] = useState("signal");
  const [ready, setReady] = useState(false);
  const [storageNote, setStorageNote] = useState("");
  const { timers, saved, storageAvailable, saveError, setSaved, changeTimers } =
    useCountdowns();
  const [minutes, setMinutes] = useState("5");
  const [seconds, setSeconds] = useState("0");
  const [label, setLabel] = useState("");
  const [message, setMessage] = useState("");
  const [audioStatus, setAudioStatus] = useState(
    "Sound needs a tap to enable.",
  );
  const audio = useRef<AudioContext | null>(null);
  const priorTimers = useRef<Timer[]>([]);
  const completing = useRef(false);
  const nextNumber = useRef(0);
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(key) || "null");
      if (saved?.format === "12" || saved?.format === "24")
        setFormat(saved.format);
      if (["signal", "ember", "minimal"].includes(saved?.style))
        setStyle(saved.style);
    } catch {
      setStorageNote(
        "Local storage is unavailable; preferences last for this visit.",
      );
    }
    setReady(true);
    const tick = () => setNow(new Date());
    tick();
    const interval = window.setInterval(tick, 250);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", tick);
      void audio.current?.close();
      audio.current = null;
    };
  }, []);
  useEffect(() => {
    if (!ready) return;
    try {
      localStorage.setItem(key, JSON.stringify({ format, style }));
    } catch {
      setStorageNote(
        "Local storage is unavailable; preferences last for this visit.",
      );
    }
  }, [format, style, ready]);
  function beep() {
    const context = audio.current;
    if (!context || context.state !== "running") {
      setAudioStatus(
        "Sound is blocked or suspended. Tap Enable / test sound again.",
      );
      return;
    }
    for (let i = 0; i < 3; i++) {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const start = context.currentTime + i * 0.35;
      oscillator.frequency.value = i === 1 ? 660 : 880;
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(0.15, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.22);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start(start);
      oscillator.stop(start + 0.25);
      oscillator.onended = () => {
        oscillator.disconnect();
        gain.disconnect();
      };
    }
  }
  async function enableSound() {
    try {
      if (!audio.current) audio.current = new AudioContext();
      await audio.current.resume();
      if (audio.current.state !== "running") throw new Error("Suspended");
      setAudioStatus(
        "Sound enabled. Keep this tab open and your volume audible.",
      );
      beep();
    } catch {
      setAudioStatus(
        "Audio is unavailable or blocked in this browser. Visual alerts still work.",
      );
    }
  }
  useEffect(() => {
    if (!now || completing.current ||
        !timers.some((timer) => timer.end !== null && timer.end <= now.getTime())) return;
    completing.current = true;
    const finished: string[] = [];
    void changeTimers((current) => {
      const time = Date.now();
      const updated = current.map((timer) => {
        if (timer.end === null || timer.end > time) return timer;
        finished.push(timer.label);
        return { ...timer, end: null, remaining: 0, done: true };
      });
      return finished.length ? updated : current;
    }).then((ok) => {
      if (!ok || !finished.length) return;
      setMessage(finished.map((name) => `${name} finished`).join(". "));
      if (!saved) beep();
    }).finally(() => { completing.current = false; });
  }, [now, timers]);
  useEffect(() => {
    const previous = priorTimers.current;
    priorTimers.current = timers;
    if (saved && audio.current?.state === "running" && timers.some((timer) =>
      timer.done && previous.some((old) => old.id === timer.id && old.end !== null),
    )) beep();
  }, [saved, timers]);
  async function addTimer(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const m = Number(minutes),
      s = Number(seconds);
    if (
      !Number.isInteger(m) ||
      !Number.isInteger(s) ||
      m < 0 ||
      m > 1440 ||
      s < 0 ||
      s > 59 ||
      m * 60 + s <= 0
    ) {
      setMessage(
        "Enter 0–1440 minutes and 0–59 seconds, with a total above zero.",
      );
      return;
    }
    const duration = (m * 60 + s) * 1000;
    let added = false;
    const ok = await changeTimers((current) => {
      if (current.length >= 8) return current;
      let name = label.trim();
      if (!name) {
        do { name = `Timer ${++nextNumber.current}`; }
        while (current.some((timer) => timer.label === name));
      }
      added = true;
      return [...current, {
        id: Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-"),
        label: name,
        duration,
        remaining: duration,
        end: Date.now() + duration,
        done: false,
      }];
    });
    if (!ok) return;
    if (!added) {
      setMessage("Remove a timer before adding another (maximum 8).");
      return;
    }
    setLabel((current) => current === label ? "" : current);
    setMessage("Timer started.");
  }
  function toggle(timer: Timer) {
    void changeTimers((current) => current.map((t) => {
      if (t.id !== timer.id || t.done || t.end !== timer.end) return t;
      const time = Date.now();
      const remaining = t.end === null ? t.remaining : Math.max(0, t.end - time);
      return remaining
        ? { ...t, remaining, end: t.end === null ? time + remaining : null }
        : t;
    }));
  }
  function reset(timer: Timer) {
    void changeTimers((current) =>
      current.map((t) =>
        t.id === timer.id
          ? { ...t, remaining: t.duration, end: null, done: false }
          : t,
      ),
    );
  }
  const displayTime =
    now?.toLocaleTimeString(undefined, {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: format === "12",
    }) || "--:--:--";
  return (
    <div className={`tc tc-${style}`}>
      <a className="tc-skip" href="#tc-main">
        Skip to clock
      </a>
      <header className="tc-header">
        <a href="/">← HBOMB R.G. / App hub</a>
        <span>BROWSER EDITION</span>
      </header>
      <main id="tc-main" className="tc-main">
        <div className="tc-heading">
          <div>
            <p className="tc-eyebrow">YOUR TIME. YOUR SIGNAL.</p>
            <h1>
              Time Core<span>.</span>
            </h1>
          </div>
          <p>
            Live local time.
            <br />
            Room to focus.
          </p>
        </div>
        <section className="tc-clock" aria-label="Local clock">
          <p className="tc-eyebrow">LOCAL DEVICE TIME</p>
          <time dateTime={now?.toISOString()} className="tc-digits">
            {displayTime}
          </time>
          <p>
            {now
              ? now.toLocaleDateString(undefined, {
                  weekday: "long",
                  month: "long",
                  day: "numeric",
                  year: "numeric",
                })
              : "Loading local date…"}
          </p>
          <div className="tc-settings">
            <label>
              Clock format
              <select
                value={format}
                onChange={(e) => setFormat(e.target.value)}
              >
                <option value="24">24-hour</option>
                <option value="12">12-hour</option>
              </select>
            </label>
            <label>
              Visual style
              <select value={style} onChange={(e) => setStyle(e.target.value)}>
                <option value="signal">Signal blue</option>
                <option value="ember">Red ember</option>
                <option value="minimal">Quiet monochrome</option>
              </select>
            </label>
          </div>
          {storageNote && <p>{storageNote}</p>}
        </section>
        <section className="tc-panel" aria-labelledby="timer-title">
          <div className="tc-section-title">
            <div>
              <p className="tc-eyebrow">MAKE EVERY SECOND COUNT</p>
              <h2 id="timer-title">Countdowns</h2>
            </div>
            <button type="button" onClick={enableSound}>
              Enable / test sound
            </button>
          </div>
          <p className="tc-muted" role="status">
            {audioStatus}
          </p>
          <label>
            <input
              type="checkbox"
              checked={saved}
              disabled={!storageAvailable}
              onChange={(event) => void setSaved(event.target.checked)}
            />{" "}
            Save countdowns on this browser
          </label>
          {ready && !storageAvailable && <p className="tc-muted">Countdown saving is unavailable in this browser.</p>}
          {saveError && <p role="status">{saveError}</p>}
          <form className="tc-form" onSubmit={addTimer}>
            <label className="tc-label-input">
              Timer name
              <input
                maxLength={40}
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="Focus session"
              />
            </label>
            <label>
              Minutes
              <input
                type="number"
                required
                min="0"
                max="1440"
                step="1"
                value={minutes}
                onChange={(e) => setMinutes(e.target.value)}
              />
            </label>
            <label>
              Seconds
              <input
                type="number"
                required
                min="0"
                max="59"
                step="1"
                value={seconds}
                onChange={(e) => setSeconds(e.target.value)}
              />
            </label>
            <button
              className="tc-primary"
              type="submit"
              disabled={timers.length >= 8}
            >
              Start timer
            </button>
          </form>
          <p className="tc-message" role="status" aria-atomic="true">
            {message}
          </p>
          <div className="tc-timers">
            {!timers.length && (
              <p className="tc-empty">
                Your next focus session starts here. Add a countdown above.
              </p>
            )}
            {timers.map((timer) => {
              const total = Math.ceil(
                Math.max(
                  0,
                  timer.end === null
                    ? timer.remaining
                    : timer.end - (now?.getTime() || Date.now()),
                ) / 1000,
              );
              const reading = `${String(Math.floor(total / 3600)).padStart(2, "0")}:${String(Math.floor(total / 60) % 60).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
              return (
                <article
                  key={timer.id}
                  className={`tc-timer${timer.done ? " tc-done" : ""}`}
                  aria-label={timer.label}
                >
                  <div>
                    <h3>{timer.label}</h3>
                    <p>
                      {timer.done
                        ? "Finished"
                        : timer.end !== null
                          ? "Running"
                          : "Paused · ready to resume"}
                    </p>
                  </div>
                  <span className="tc-count">{reading}</span>
                  <div className="tc-timer-buttons">
                    <button onClick={() => toggle(timer)} disabled={timer.done}>
                      {timer.end !== null ? "Pause" : "Resume"}
                    </button>
                    <button onClick={() => reset(timer)}>Reset</button>
                    <button
                      onClick={() => {
                        void changeTimers((current) =>
                          current.filter((t) => t.id !== timer.id),
                        );
                      }}
                    >
                      Remove
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
        <TimeCorePwa />
        <aside className="tc-help">
          <h2>Before you step away</h2>
          <ul>
            <li>
              Tap Enable / test sound first. Browser autoplay rules, silent mode
              and device volume can prevent an audible alert.
            </li>
            <li>
              Keep this page open and your device awake. Background tabs, screen
              locks and sleep can delay alerts; countdowns catch up when the
              browser resumes. Device clock changes can affect remaining time.
            </li>
            <li>
              Alerts appear inside this page. This edition does not send system
              notifications or run after the tab closes. Do not rely on it for
              critical reminders.
            </li>
            <li>
              Clock format and style are saved on this browser when storage is
              available. Countdown saving is off by default. Turn it on to share
              countdowns across tabs and restore them when you reopen Time Core.
              Turning it off clears the shared copy and keeps the timers in this
              tab for the current visit. Reset restores the original duration
              and pauses the timer.
            </li>
          </ul>
          <p>
            Want the Windows app?{" "}
            <a href="https://github.com/Hbomb330/hbombrg-com/releases/download/time-core-v2.3.0/HBOMB.Time.Core.Setup.2.3.0.exe">
              Download Time Core 2.3.0 for Windows ↗
            </a>
          </p>
        </aside>
      </main>
      <footer className="tc-footer">
        HBOMB R.G. / TIME CORE WEB · <a href="/orbit-deck">Orbit Deck</a>
      </footer>
    </div>
  );
}
