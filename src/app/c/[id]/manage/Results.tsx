"use client";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { BarChart3, Check, ChevronsRight, Copy, Download, ImageOff, Inbox, Loader2, RefreshCw } from "lucide-react";
import type { CreatorView } from "../../../../server/rules.ts";
import { feedback, heatmapGrid, missPatterns, percent, seconds } from "../../../../core/results.ts";
import { CREDIT_MAX, cleanCredit, creditProblem, reportFileName } from "../../../../core/report.ts";
import { paintGrid } from "../../../components/heatmap.ts";
import { renderReport } from "./report.ts";

type Props = {
  view: CreatorView;
  refreshing: boolean;
  refreshNote: { kind: "ok" | "error"; text: string } | null;
  onRefresh: () => void;
};

export default function ResultsPanel({ view, refreshing, refreshNote, onRefresh }: Props) {
  const { results, target, image, task } = view;
  const aspect = image.width / image.height;
  const empty = results.total === 0;
  const [showTarget, setShowTarget] = useState(true);
  const [showDots, setShowDots] = useState(false);
  const [imgState, setImgState] = useState<"loading" | "ready" | "broken">("loading");
  const img = useRef<HTMLImageElement>(null);
  const layer = useRef<HTMLCanvasElement>(null);
  const grid = useMemo(() => heatmapGrid(results.points, aspect), [results.points, aspect]);
  const fb = useMemo(() => feedback(task, results, target, aspect), [task, results, target, aspect]);
  const top = useMemo(() => missPatterns(results.points, target, aspect)[0], [results.points, target, aspect]);

  // The image may load before hydration, in which case onLoad never fires.
  useEffect(() => {
    if (img.current?.complete) setImgState(img.current.naturalWidth > 0 ? "ready" : "broken");
  }, []);
  useEffect(() => {
    if (layer.current) paintGrid(layer.current, grid);
  }, [grid, empty]);

  const label = empty
    ? "Screenshot with the target marked. No clicks yet."
    : `Heatmap of ${results.total} first clicks. ${results.hits} landed on the target and ${results.misses} missed.` +
      (top ? ` Most misses landed ${top.area}.` : "");

  return (
    <>
      <section className="card results-card" aria-labelledby="results-title" data-testid="results">
        <div className="card-head">
          <h2 id="results-title">
            <BarChart3 size={22} aria-hidden="true" />
            Results
          </h2>
          <button type="button" className="btn" onClick={onRefresh} disabled={refreshing} data-testid="refresh">
            {refreshing ? <Loader2 size={16} className="spin" aria-hidden="true" /> : <RefreshCw size={16} aria-hidden="true" />}
            {refreshing ? "Refreshing…" : "Refresh"}
          </button>
        </div>
        <p className={refreshNote?.kind === "error" ? "error inline" : "small refresh-note"} role={refreshNote?.kind === "error" ? "alert" : "status"}>
          {refreshNote?.text ?? ""}
        </p>

        {empty ? (
          <div className="empty" data-testid="results-empty">
            <Inbox size={30} aria-hidden="true" />
            <h3>No responses yet</h3>
            <p>
              Share the link above. The heatmap, success rate and median time appear here after the first response. Use
              Refresh to check for new answers.
            </p>
          </div>
        ) : (
          <dl className="result-stats">
            <div>
              <dt>Responses</dt>
              <dd data-testid="stat-total">{results.total}</dd>
              <span className="small">Actual first clicks</span>
            </div>
            <div>
              <dt>Success rate</dt>
              <dd data-testid="stat-rate" className="accent">
                {percent(results.rate!)}
              </dd>
              <span className="small">
                {results.hits} of {results.total} on target
              </span>
            </div>
            <div>
              <dt>Median time</dt>
              <dd data-testid="stat-median">{seconds(results.medianMs!)}</dd>
              <span className="small">To the first click</span>
            </div>
            <div>
              <dt>Missed</dt>
              <dd data-testid="stat-misses">{results.misses}</dd>
              <span className="small">Clicked elsewhere first</span>
            </div>
          </dl>
        )}

        <figure className="heat-figure">
          <div className="board heat-board" style={{ maxWidth: `min(100%, calc(${aspect.toFixed(4)} * (70vh - 40px)))` }}>
            <div className="window">
              <div>
                <i />
                <i />
                <i />
              </div>
              <span>{empty ? "target preview" : "results heatmap"}</span>
              <ChevronsRight size={18} aria-hidden="true" />
            </div>
            <div className="heat-stage" role="img" aria-label={label} data-testid="heatmap">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                ref={img}
                src={image.url}
                width={image.width}
                height={image.height}
                alt=""
                draggable={false}
                onLoad={() => setImgState("ready")}
                onError={() => setImgState("broken")}
              />
              {!empty && <canvas ref={layer} className="heat-layer" aria-hidden="true" data-testid="heat-layer" />}
              {showTarget && (
                <span
                  className="goal"
                  data-testid="results-goal"
                  style={{
                    left: target.x * 100 + "%",
                    top: target.y * 100 + "%",
                    width: target.width * 100 + "%",
                    height: target.height * 100 + "%",
                  }}
                />
              )}
              {showDots &&
                results.points.map((p, i) => (
                  <span
                    key={i}
                    className={"dot " + (p.hit ? "hit" : "miss")}
                    data-testid="dot"
                    style={{ left: p.x * 100 + "%", top: p.y * 100 + "%" }}
                  />
                ))}
            </div>
          </div>
          <figcaption className="small">
            {empty
              ? "Dashed box: target. Clicks will appear here as a heatmap."
              : `Heatmap of ${results.total} real first ${results.total === 1 ? "click" : "clicks"}, scaled to this screenshot. Colors are relative: the warmest area got the most clicks.`}
          </figcaption>
          {!empty && (
            <div className="legend" aria-hidden="true">
              <span>Fewer</span>
              <span className="ramp" />
              <span>More clicks</span>
              {showDots && <span className="dot-key">Filled dot: on target · Ring: missed</span>}
            </div>
          )}
        </figure>
        {imgState === "broken" && (
          <p className="error" role="alert">
            The screenshot could not be loaded. Reload the page to try again.
          </p>
        )}
        <div className="toggles">
          <label className="check">
            <input type="checkbox" checked={showTarget} onChange={(e) => setShowTarget(e.target.checked)} />
            Show target
          </label>
          {!empty && (
            <label className="check">
              <input type="checkbox" checked={showDots} onChange={(e) => setShowDots(e.target.checked)} data-testid="show-dots" />
              Show each click
            </label>
          )}
        </div>
      </section>

      <FollowUp
        view={view}
        text={fb?.text ?? null}
        image={img}
        imageReady={imgState === "ready"}
        imageBroken={imgState === "broken"}
      />
    </>
  );
}

function FollowUp({
  view,
  text,
  image,
  imageReady,
  imageBroken,
}: {
  view: CreatorView;
  text: string | null;
  image: React.RefObject<HTMLImageElement | null>;
  imageReady: boolean;
  imageBroken: boolean;
}) {
  const fbId = useId();
  const creditId = useId();
  const area = useRef<HTMLTextAreaElement>(null);
  const [copied, setCopied] = useState(false);
  const [credit, setCredit] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const problem = creditProblem(credit);
  const length = [...cleanCredit(credit)].length;

  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(t);
  }, [copied]);

  // Grow the feedback box to fit its wrapped text, so nothing is hidden behind a scrollbar.
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    const fit = () => {
      el.style.height = "auto";
      el.style.height = el.scrollHeight + 4 + "px";
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el.parentElement ?? el);
    return () => ro.disconnect();
  }, [text]);

  async function copy() {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      area.current?.focus();
      area.current?.select();
    }
  }

  async function exportImage() {
    if (!image.current || !imageReady || problem || busy) return;
    setBusy(true);
    setNote(null);
    try {
      const blob = await renderReport({
        image: image.current,
        task: view.task,
        target: view.target,
        results: view.results,
        credit,
      });
      const name = reportFileName(view.id, new Date());
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setNote({ kind: "ok", text: `Image saved as ${name}.` });
    } catch (e) {
      setNote({ kind: "error", text: (e as Error).message || "The image could not be created. Reload and try again." });
    } finally {
      setBusy(false);
    }
  }

  if (!text)
    return (
      <section className="card followup-card" aria-labelledby="followup-title">
        <h2 id="followup-title">Follow-up</h2>
        <p className="small" data-testid="followup-empty">
          Feedback text and the results image become available after the first response.
        </p>
      </section>
    );

  const rows = text.split("\n").length + 1;
  const exportBlocked = !!problem || !imageReady;
  return (
    <section className="card followup-card" aria-labelledby="followup-title">
      <h2 id="followup-title">Follow-up</h2>
      <div className="copy-field">
        <label htmlFor={fbId} className="field-label">
          Feedback based on the misses
        </label>
        <p className="small copy-hint">
          Generated from where people actually clicked. Paste it into a design review or an assistant.
        </p>
        <textarea id={fbId} ref={area} readOnly value={text} rows={rows} className="feedback" data-testid="feedback" />
        <div className="actions-row start">
          <button type="button" className="btn" onClick={copy} data-testid="copy-feedback">
            {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
            <span aria-live="polite">{copied ? "Copied" : "Copy feedback"}</span>
          </button>
        </div>
      </div>

      <div className="export">
        <h3>Results image</h3>
        <p className="small">
          A branded PNG with the screenshot, heatmap, target and these numbers. It contains no participant details.
        </p>
        <label htmlFor={creditId} className="field-label">
          Credit <span className="small">(optional)</span>
          <span className="count small" aria-hidden="true">
            {length}/{CREDIT_MAX}
          </span>
        </label>
        <input
          id={creditId}
          className="text-input"
          value={credit}
          onChange={(e) => setCredit(e.target.value)}
          placeholder="For example: Research by Sam Rivera"
          aria-invalid={!!problem}
          aria-describedby={problem ? creditId + "-err" : undefined}
          autoComplete="off"
          data-testid="credit"
        />
        {problem && (
          <p id={creditId + "-err"} className="error inline" role="alert">
            {problem}
          </p>
        )}
        <div className="actions-row start">
          <button
            type="button"
            className="btn primary"
            onClick={exportImage}
            aria-disabled={exportBlocked || busy}
            data-testid="export"
          >
            {busy ? <Loader2 size={16} className="spin" aria-hidden="true" /> : <Download size={16} aria-hidden="true" />}
            {busy ? "Creating image…" : "Export image"}
          </button>
        </div>
        {imageBroken && (
          <p className="error inline" role="alert" data-testid="export-blocked">
            <ImageOff size={14} aria-hidden="true" /> Export needs the screenshot, which could not be loaded.
          </p>
        )}
        <p className={note?.kind === "error" ? "error inline" : "small export-note"} role={note?.kind === "error" ? "alert" : "status"} data-testid="export-note">
          {note?.text ?? ""}
        </p>
      </div>
    </section>
  );
}
