"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { CheckCircle2, ChevronsRight, Loader2, MousePointer2, Move, Plus, Target, XCircle } from "lucide-react";
import type { OwnResult, PublicChallenge } from "../../../server/rules.ts";
import { LocalDate } from "../../components/CopyField";

type Phase =
  | { kind: "ready" }
  | { kind: "sending" }
  | { kind: "done"; result: OwnResult; returning: boolean }
  | { kind: "gone" };

const clamp = (v: number) => Math.min(0.99, Math.max(0.01, v));

export default function Play({ challenge }: { challenge: PublicChallenge }) {
  const { id, task, image } = challenge;
  const [phase, setPhase] = useState<Phase>(
    challenge.mine ? { kind: "done", result: challenge.mine, returning: true } : { kind: "ready" }
  );
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [broken, setBroken] = useState(false);
  const [cursor, setCursor] = useState({ x: 0.5, y: 0.5 });
  const [keyboard, setKeyboard] = useState(false);
  const start = useRef<number | null>(null);
  const img = useRef<HTMLImageElement>(null);
  const result = useRef<HTMLDivElement>(null);
  const done = phase.kind === "done" ? phase : null;
  const canAnswer = phase.kind === "ready" && loaded && !broken;

  // The image may finish loading before hydration, in which case onLoad never fires.
  useEffect(() => {
    if (img.current?.complete && img.current.naturalWidth > 0) markLoaded();
  }, []);
  useEffect(() => {
    if (done && !done.returning) result.current?.focus({ preventScroll: false });
  }, [done]);

  function markLoaded() {
    setLoaded(true);
    start.current ??= performance.now();
  }

  async function submit(x: number, y: number) {
    if (!canAnswer) return;
    const ms = Math.round(performance.now() - (start.current ?? performance.now()));
    setPhase({ kind: "sending" });
    setError(null);
    try {
      const res = await fetch(`/api/challenges/${id}/responses`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ x, y, ms }),
      });
      const data = await res.json().catch(() => null);
      if ((res.status === 201 || res.status === 409) && data?.result) {
        setPhase({ kind: "done", result: data.result, returning: res.status === 409 });
        return;
      }
      if (res.status === 404) {
        setPhase({ kind: "gone" });
        return;
      }
      setError(data?.error ?? "Your click could not be saved. Please try again.");
    } catch {
      setError("Your click could not be sent. Check your connection and try again.");
    }
    setPhase({ kind: "ready" });
  }

  if (phase.kind === "gone")
    return (
      <main className="play">
        <Brand />
        <section className="gone card" aria-labelledby="gone-title">
          <XCircle size={36} aria-hidden="true" />
          <h1 id="gone-title">This challenge is not available</h1>
          <p>It expired or was deleted while you were answering. Your click was not saved.</p>
          <div className="actions-row">
            <Link href="/create" className="btn primary">
              <Plus size={16} aria-hidden="true" />
              Create a challenge
            </Link>
          </div>
        </section>
      </main>
    );

  const ratio = image.width / image.height;
  const mark = done?.result ?? (keyboard && phase.kind === "ready" ? cursor : null);

  return (
    <main className="play">
      <Brand />
      <section aria-labelledby="task-title">
        <div className="label">
          <span />
          FIRST CLICK TEST
          <span />
        </div>
        <h1 id="task-title" data-testid="task">
          {task}
        </h1>
        {!done && (
          <p className="lede">Click once where you would start. Only your first click counts.</p>
        )}
        {done && (
          <div
            ref={result}
            tabIndex={-1}
            className={"result " + (done.result.hit ? "hit" : "miss")}
            data-testid="result"
            role="status"
          >
            {done.result.hit ? <CheckCircle2 size={26} aria-hidden="true" /> : <XCircle size={26} aria-hidden="true" />}
            <div>
              <strong>{done.result.hit ? "Right on target!" : "Just missed it!"}</strong>
              <p>
                {done.returning ? "You already answered this challenge. Only your first click counts. " : ""}
                You clicked in {(done.result.ms / 1000).toFixed(2)} s. The dashed box marks the target.
              </p>
            </div>
          </div>
        )}

        <div className="board" style={{ maxWidth: `min(100%, calc(${ratio.toFixed(4)} * (72vh - 40px)))` }}>
          <div className="window">
            <div>
              <i />
              <i />
              <i />
            </div>
            <span>first click challenge</span>
            <ChevronsRight size={18} aria-hidden="true" />
          </div>
          <button
            type="button"
            className="screen"
            data-testid="screen"
            aria-label={
              done
                ? "Screenshot with your click and the target marked."
                : "Screenshot for this task. Move with arrow keys and press Enter to choose."
            }
            aria-disabled={!canAnswer}
            onFocus={(e) => setKeyboard(e.currentTarget.matches(":focus-visible"))}
            onKeyDown={(e) => {
              if (!canAnswer || !e.key.startsWith("Arrow")) return;
              e.preventDefault();
              setKeyboard(true);
              const d = e.shiftKey ? 0.01 : 0.05;
              setCursor(({ x, y }) => ({
                x: clamp(x + (e.key === "ArrowRight" ? d : e.key === "ArrowLeft" ? -d : 0)),
                y: clamp(y + (e.key === "ArrowDown" ? d : e.key === "ArrowUp" ? -d : 0)),
              }));
            }}
            onClick={(e) => {
              if (!canAnswer) return;
              if (e.detail === 0) {
                submit(cursor.x, cursor.y);
                return;
              }
              // Normalize against the displayed image, not the button.
              const r = img.current!.getBoundingClientRect();
              const x = (e.clientX - r.left) / r.width;
              const y = (e.clientY - r.top) / r.height;
              if (x >= 0 && x <= 1 && y >= 0 && y <= 1) submit(x, y);
            }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              ref={img}
              src={image.url}
              width={image.width}
              height={image.height}
              alt=""
              draggable={false}
              onLoad={markLoaded}
              onError={() => setBroken(true)}
            />
            {done && (
              <span
                className="goal"
                data-testid="goal"
                style={{
                  left: done.result.target.x * 100 + "%",
                  top: done.result.target.y * 100 + "%",
                  width: done.result.target.width * 100 + "%",
                  height: done.result.target.height * 100 + "%",
                }}
              />
            )}
            {mark && (
              <span className="marker" style={{ left: mark.x * 100 + "%", top: mark.y * 100 + "%" }}>
                <Plus size={16} aria-hidden="true" />
              </span>
            )}
          </button>
        </div>

        {broken && (
          <p className="error" role="alert">
            The screenshot could not be loaded. Reload the page to try again.
          </p>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {phase.kind === "sending" ? (
          <div className="hint" role="status">
            <Loader2 size={16} className="spin" aria-hidden="true" />
            Saving your click…
          </div>
        ) : done ? (
          <>
            <p className="key">Your blue marker and the target. Other participants’ clicks are not shown here.</p>
            <div className="actions-row">
              <Link href="/" className="btn">
                <Target size={16} aria-hidden="true" />
                Try the demo
              </Link>
              <Link href="/create" className="btn primary">
                <Plus size={16} aria-hidden="true" />
                Create your own
              </Link>
            </div>
          </>
        ) : (
          <div className="hint">
            <Move size={16} aria-hidden="true" />
            <span className="key-help">Arrow keys to aim · Enter to choose</span>
            <span className="tap-help">Tap once on the screenshot to answer</span>
          </div>
        )}
        <p className="small expires">
          This challenge closes on <LocalDate iso={challenge.expiresAt} />.
        </p>
      </section>
    </main>
  );
}

function Brand() {
  return (
    <header>
      <Link href="/" className="brand">
        <span>
          <MousePointer2 size={24} fill="white" aria-hidden="true" />
        </span>
        ClickQuest
      </Link>
      <nav className="nav" aria-label="Main">
        <Link href="/create" className="tag create-link" aria-label="Create your own challenge" title="Create your own challenge">
          <Plus size={16} aria-hidden="true" />
          <span>Create</span>
        </Link>
      </nav>
    </header>
  );
}
