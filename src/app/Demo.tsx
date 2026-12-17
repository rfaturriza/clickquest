"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  ArrowDownToLine,
  ChevronDown,
  MousePointer2,
  Plus,
  RotateCcw,
  Eye,
  EyeOff,
  Send,
  Target,
  Copy,
  Move,
  ChevronsRight,
} from "lucide-react";
import { score, summarize } from "../core/click";

const target = { x: 0.763, y: 0.175, width: 0.19, height: 0.105 };
function sample() {
  return Array.from({ length: 31 }, (_, i) => {
    const [x, y] =
      i < 21 ? [0.847, 0.23] : i < 27 ? [0.859, 0.842] : [0.66, 0.229];
    return score(
      x + Math.sin(i * 8) * 0.046,
      y + Math.cos(i * 11) * 0.025,
      { x: 0, y: 0, width: 1, height: 1 },
      target,
      720 + ((i * 313) % 4920)
    );
  });
}
function Invoice() {
  return (
    <svg
      viewBox="0 0 840 480"
      width="100%"
      aria-hidden="true"
      fill="#202636"
      fontFamily="Helvetica Neue,Helvetica,sans-serif"
    >
      <rect width="840" height="480" fill="#f5f6f8" />
      <path d="M0 0H840V61H0Z" fill="#fff" />
      <path d="M0 61H840" stroke="#dce0e6" />
      <g transform="translate(36,17)" fill="#5135d8">
        <rect width="12" height="26" rx="3" transform="skewX(-18)" />
        <rect
          x="16"
          y="8"
          width="12"
          height="18"
          rx="3"
          transform="skewX(-18)"
        />
      </g>
      <text x="70" y="37" fontSize="21" fontWeight="750" letterSpacing="-1">
        Ledger
      </text>
      <g fontSize="15" fill="#586174">
        <text x="247" y="36">
          Overview
        </text>
        <text x="355" y="36" fill="#4f38c4" fontWeight="600">
          Invoices
        </text>
        <text x="465" y="36">
          Clients
        </text>
        <text x="558" y="36">
          Settings
        </text>
      </g>
      <rect x="350" y="58" width="70" height="3" rx="1" fill="#5539c8" />
      <circle cx="783" cy="31" r="17" fill="#e1dcff" />
      <text x="783" y="36" fontSize="13" fill="#392990" textAnchor="middle">
        JL
      </text>
      <text x="40" y="118" fontSize="25" fontWeight="650">
        Invoice #1042
      </text>
      <rect x="229" y="96" width="61" height="26" fill="#e7eaf0" rx="13" />
      <text x="244" y="114" fontSize="14" fill="#485165">
        Draft
      </text>
      <rect
        x="501"
        y="84"
        width="123"
        height="50"
        rx="9"
        stroke="#d4d8df"
        fill="white"
      />
      <text x="563" y="115" fontSize="17" textAnchor="middle">
        Edit
      </text>
      <rect
        x={target.x * 840}
        y={target.y * 480}
        width={target.width * 840}
        height={target.height * 480}
        rx="9"
        stroke="#d4d8df"
        fill="white"
      />
      <ArrowDownToLine x="664" y="98" width="22" height="22" color="#262c38" />
      <text x="697" y="115" fontSize="17" fontWeight="550">
        Export
      </text>
      <ChevronDown x="761" y="101" width="18" height="18" />
      <rect
        x="40"
        y="158"
        width="760"
        height="279"
        rx="12"
        fill="#fff"
        stroke="#e1e4eb"
      />
      <g fill="#667080" fontSize="15">
        <text x="70" y="200">
          Billed to
        </text>
        <text x="594" y="200">
          Due date
        </text>
      </g>
      <g fontSize="19" fontWeight="600">
        <text x="70" y="228">
          Oak &amp; Pine Studio
        </text>
        <text x="594" y="228">
          Oct 28, 2026
        </text>
      </g>
      <rect x="69" y="256" width="702" height="36" rx="5" fill="#f4f5f7" />
      <g fontSize="14" fill="#616b80">
        <text x="83" y="279">
          Description
        </text>
        <text x="485" y="279">
          Qty
        </text>
        <text x="696" y="279">
          Amount
        </text>
      </g>
      <g fontSize="16">
        <text x="83" y="325">
          Brand guidelines
        </text>
        <text x="493" y="325">
          1
        </text>
        <text x="680" y="325">
          $2,400.00
        </text>
      </g>
      <path d="M70 352H770" stroke="#e2e5e9" />
      <text x="70" y="400" fontSize="15" fill="#667080">
        Total
      </text>
      <text x="126" y="402" fontSize="23" fontWeight="600">
        $2,400.00
      </text>
      <rect x="596" y="372" width="175" height="48" rx="9" fill="#5436ca" />
      <Send x="616" y="386" width="20" height="20" color="#fff" />
      <text x="646" y="402" fill="white" fontSize="17" fontWeight="550">
        Send invoice
      </text>
    </svg>
  );
}
const samples = sample();
export default function Demo() {
  const [click, setClick] = useState<ReturnType<typeof score>>();
  const [heat, setHeat] = useState(true);
  const [copied, setCopied] = useState(false);
  const [cursor, setCursor] = useState([0.5, 0.5]);
  const [keyboard, setKeyboard] = useState(false);
  const start = useRef(0);
  const board = useRef<HTMLButtonElement>(null);
  const primary = useRef<HTMLButtonElement>(null);
  const results = click ? [...samples, click] : [];
  const stats = summarize(results);
  useEffect(() => {
    start.current = performance.now();
  }, []);
  useEffect(() => {
    if (click) primary.current?.focus({ preventScroll: true });
  }, [click]);
  function submit(x: number, y: number) {
    if (click) return;
    setClick(
      score(
        x,
        y,
        { x: 0, y: 0, width: 1, height: 1 },
        target,
        Math.round(performance.now() - start.current)
      )
    );
  }
  function retry() {
    setClick(undefined);
    setKeyboard(false);
    setCursor([0.5, 0.5]);
    setHeat(true);
    setCopied(false);
    start.current = performance.now();
    requestAnimationFrame(() => board.current?.focus({ preventScroll: true }));
  }
  const feedback =
    "In this sample invoice test, " +
    stats.misses +
    " of " +
    stats.total +
    " clicks missed Export. Make “Export PDF” more visible next to the invoice title. Keep Send invoice separate and preserve the totals.";
  async function copy() {
    try {
      await navigator.clipboard.writeText(feedback);
      setCopied(true);
    } catch {
      window.prompt("Copy prompt", feedback);
    }
  }
  return (
    <main>
      <header>
        <h1>
          <span>
            <MousePointer2 size={24} fill="white" />
          </span>
          ClickQuest
        </h1>
        <nav className="nav" aria-label="Main">
          <div className="tag">
            <Target size={16} />
            Demo challenge
          </div>
          <Link href="/create" className="tag create-link" aria-label="Create your own challenge" title="Create your own challenge">
            <Plus size={16} aria-hidden="true" />
            <span>Create</span>
          </Link>
        </nav>
      </header>
      <section>
        <div className="label">
          <span />
          FIRST CLICK TEST
          <span />
        </div>
        <h2 aria-live="polite">
          {!click ? (
            <>
              Where would you click to <em>export this invoice?</em>
            </>
          ) : click.hit ? (
            "Right on target!"
          ) : (
            "Just missed it!"
          )}
        </h2>
        <p>
          {!click ? (
            "Tap once on the screen below. Your first click counts."
          ) : (
            <>
              You clicked in {(click.ms / 1000).toFixed(2)} s. The dashed box
              marks the target.
            </>
          )}
        </p>
        <div className="board">
          <div className="window">
            <div>
              <i />
              <i />
              <i />
            </div>
            <span>ledger / invoices / 1042</span>
            <ChevronsRight size={18} />
          </div>
          <button
            aria-label="Invoice test. Move with arrow keys and press Enter to choose."
            className="screen"
            ref={board}
            aria-disabled={!!click}
            onKeyDown={(e) => {
              if (click) return;
              if (e.key.startsWith("Arrow")) {
                e.preventDefault();
                setKeyboard(true);
                const d = e.shiftKey ? 0.01 : 0.05;
                setCursor(([x, y]) =>
                  [
                    x +
                      (e.key === "ArrowRight"
                        ? d
                        : e.key === "ArrowLeft"
                        ? -d
                        : 0),
                    y +
                      (e.key === "ArrowDown"
                        ? d
                        : e.key === "ArrowUp"
                        ? -d
                        : 0),
                  ].map((v) => Math.min(0.99, Math.max(0.01, v)))
                );
              }
            }}
            onFocus={(e) =>
              setKeyboard(e.currentTarget.matches(":focus-visible"))
            }
            onClick={(e) => {
              if (click) return;
              if (e.detail === 0) {
                submit(cursor[0], cursor[1]);
                return;
              }
              const r = e.currentTarget.getBoundingClientRect();
              submit(
                Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)),
                Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))
              );
            }}
          >
            <Invoice />
            {click &&
              heat &&
              samples.map((pt, i) => (
                <span
                  key={i}
                  className="spot"
                  style={{ left: pt.x * 100 + "%", top: pt.y * 100 + "%" }}
                />
              ))}
            {click && (
              <span
                className="goal"
                style={{
                  left: target.x * 100 + "%",
                  top: target.y * 100 + "%",
                  width: target.width * 100 + "%",
                  height: target.height * 100 + "%",
                }}
              />
            )}
            {(keyboard || click) && (
              <span
                className="marker"
                style={{
                  left: (click?.x ?? cursor[0]) * 100 + "%",
                  top: (click?.y ?? cursor[1]) * 100 + "%",
                }}
              >
                <Plus size={16} />
              </span>
            )}
          </button>
        </div>
        {click ? (
          <>
            <div className="stats">
              <strong>{Math.round(stats.rate! * 100)}% success</strong>
              <span>
                {stats.hits} hits · {stats.misses} misses
              </span>
              <span>Median {(stats.medianMs! / 1000).toFixed(2)} s</span>
            </div>
            <p className="key">31 sample clicks + your blue marker</p>
            <div className="actions">
              <button onClick={() => setHeat(!heat)}>
                {heat ? <EyeOff size={16} /> : <Eye size={16} />}
                {heat ? "Hide" : "Show"} heatmap
              </button>
              <button onClick={copy}>
                <Copy size={16} />
                {copied ? "Copied" : "Copy fix prompt"}
              </button>
              <button ref={primary} onClick={retry}>
                <RotateCcw size={17} />
                Try again
              </button>
            </div>
          </>
        ) : (
          <div className="hint">
            <Move size={16} />
            <span className="key-help">Arrow keys to aim · Enter to choose</span>
            <span className="tap-help">Tap once on the screenshot to answer</span>
          </div>
        )}
      </section>
    </main>
  );
}
