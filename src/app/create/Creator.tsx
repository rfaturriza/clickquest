"use client";
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import {
  CheckCircle2,
  Circle,
  ExternalLink,
  ImagePlus,
  Loader2,
  MousePointer2,
  RefreshCw,
  Send,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Target,
  Trash2,
  Upload,
} from "lucide-react";
import { ImageError, LIMITS, checkCandidates, prepareImage } from "../../core/image";
import { DEFAULT_TTL_DAYS, TTL_DAYS } from "../../core/challenge";
import { CopyField, LocalDate, absoluteUrl } from "../components/CopyField";
import { saveOwned } from "../owned";
import {
  DEFAULT_TARGET,
  TASK_LIMITS,
  moveRect,
  nudgeRect,
  rectFromPoints,
  resizeRect,
  setRectField,
  taskProblem,
  toNormalized,
} from "../../core/target";
import type { Handle, Point, Rect } from "../../core/target";

type Shot = {
  url: string;
  name: string;
  format: string;
  width: number;
  height: number;
  bytes: number;
  originalBytes: number;
  removed: string[];
};
type Drag = { mode: "draw" | "move" | Handle; start: Point; rect: Rect; id: number };
type Published = { id: string; creatorKey: string; expiresAt: string; url: string; manageUrl: string; saved: boolean };

const HANDLES: Handle[] = ["nw", "ne", "sw", "se"];
const FIELDS: { key: keyof Rect; label: string }[] = [
  { key: "x", label: "Left" },
  { key: "y", label: "Top" },
  { key: "width", label: "Width" },
  { key: "height", label: "Height" },
];
const pct = (v: number) => Math.round(v * 1000) / 10;
const kb = (n: number) => (n < 1024 * 1024 ? Math.max(1, Math.round(n / 1024)) + " KB" : (n / 1024 / 1024).toFixed(1) + " MB");

/**
 * Fully decodes the cleaned image once to prove the pixels are readable. Dimensions were checked
 * from the header first, so this allocation is bounded. The bitmap is released immediately.
 * (HTMLImageElement.decode() alone can resolve from the header without decoding the pixels.)
 */
async function verifyPixels(blob: Blob) {
  if (typeof createImageBitmap !== "function") {
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return { width: img.naturalWidth, height: img.naturalHeight };
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  const bitmap = await createImageBitmap(blob);
  const size = { width: bitmap.width, height: bitmap.height };
  bitmap.close();
  return size;
}

export default function Creator() {
  const [shot, setShot] = useState<Shot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [task, setTask] = useState("");
  const [taskTouched, setTaskTouched] = useState(false);
  const [rect, setRect] = useState<Rect>(DEFAULT_TARGET);
  const [fields, setFields] = useState<Record<keyof Rect, string> | null>(null);
  const [status, setStatus] = useState("");
  const [ttl, setTtl] = useState<number>(DEFAULT_TTL_DAYS);
  const [publishing, setPublishing] = useState(false);
  const [publishError, setPublishError] = useState<string | null>(null);
  const [published, setPublished] = useState<Published | null>(null);
  const publishedRef = useRef<HTMLParagraphElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const job = useRef(0);
  const urlRef = useRef<string | null>(null);
  const ids = { help: useId(), task: useId(), taskHelp: useId(), keys: useId(), drop: useId(), ttl: useId(), draft: useId() };

  useEffect(() => {
    if (published) publishedRef.current?.focus();
  }, [published]);

  // Release the object URL when leaving the page.
  useEffect(() => () => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
  }, []);

  async function accept(list: FileList | File[]) {
    setError(null);
    let file: File;
    try {
      file = checkCandidates(Array.from(list)) as File;
    } catch (e) {
      setError(message(e));
      return;
    }
    const token = ++job.current;
    setBusy(true);
    setStatus("Checking image…");
    let url: string | null = null;
    try {
      // Size was checked above, so reading the bytes is bounded.
      const prepared = prepareImage(new Uint8Array(await file.arrayBuffer()), file.type);
      const blob = new Blob([prepared.bytes], { type: prepared.mime });
      const decoded = await verifyPixels(blob);
      if (decoded.width !== prepared.width || decoded.height !== prepared.height)
        throw new ImageError("corrupt", "The image size does not match its header.");
      if (token !== job.current) return;
      url = URL.createObjectURL(blob);
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      urlRef.current = url;
      url = null;
      setShot({
        url: urlRef.current,
        name: file.name,
        format: prepared.format.toUpperCase(),
        width: prepared.width,
        height: prepared.height,
        bytes: prepared.bytes.length,
        originalBytes: prepared.originalBytes,
        removed: prepared.removed,
      });
      setConfirmed(false);
      setStatus(
        "Screenshot ready. " +
          (prepared.removed.length
            ? `Removed hidden data: ${prepared.removed.join(", ")}.`
            : "No hidden metadata was found.")
      );
    } catch (e) {
      if (token !== job.current) return;
      setError(message(e) + (shot ? " Your previous screenshot is still in use." : ""));
      setStatus("");
    } finally {
      if (url) URL.revokeObjectURL(url);
      if (token === job.current) setBusy(false);
    }
  }

  function removeShot() {
    job.current++;
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = null;
    setShot(null);
    setConfirmed(false);
    setBusy(false);
    setError(null);
    setStatus("Screenshot removed.");
    requestAnimationFrame(() => input.current?.focus());
  }

  function point(e: { clientX: number; clientY: number }) {
    const r = surface.current!.getBoundingClientRect();
    return toNormalized(e.clientX, e.clientY, r);
  }

  function update(next: Rect) {
    setRect(next);
    setFields(null);
  }

  function onPointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    if (!shot || (e.pointerType === "mouse" && e.button !== 0)) return;
    const handle = (e.target as HTMLElement).dataset.handle as Drag["mode"] | undefined;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const start = point(e);
    const mode = handle ?? "draw";
    drag.current = { mode, start, rect, id: e.pointerId };
    if (mode === "draw") update(rectFromPoints(start, start));
    box.current?.focus({ preventScroll: true });
  }

  function onPointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const p = point(e);
    const dx = p.x - d.start.x;
    const dy = p.y - d.start.y;
    if (d.mode === "draw") update(rectFromPoints(d.start, p));
    else if (d.mode === "move") update(moveRect(d.rect, dx, dy));
    else update(resizeRect(d.rect, d.mode, dx, dy));
  }

  function endDrag(e: ReactPointerEvent<HTMLDivElement>) {
    if (drag.current?.id !== e.pointerId) return;
    drag.current = null;
    setStatus(describe(rect));
  }

  function onBoxKey(e: ReactKeyboardEvent<HTMLDivElement>) {
    if (e.key === "Escape" && drag.current) {
      update(drag.current.rect);
      drag.current = null;
      return;
    }
    const next = nudgeRect(rect, e.key, { resize: e.shiftKey, fine: e.altKey });
    if (!next) return;
    e.preventDefault();
    update(next);
    setStatus(describe(next));
  }

  const problem = taskProblem(task);
  const showTaskError = taskTouched && problem;
  const checklist = [
    { done: !!shot, label: "Screenshot added" },
    { done: !!shot && confirmed, label: "Privacy check confirmed" },
    { done: !problem, label: "Task written" },
    { done: !!shot, label: "Target placed" },
  ];
  const ready = checklist.every((c) => c.done);
  const values = fields ?? {
    x: String(pct(rect.x)),
    y: String(pct(rect.y)),
    width: String(pct(rect.width)),
    height: String(pct(rect.height)),
  };

  async function publish() {
    if (publishing) return;
    if (!ready || !shot) {
      setTaskTouched(true);
      setPublishError("Complete the draft checklist before publishing.");
      return;
    }
    setPublishing(true);
    setPublishError(null);
    setStatus("Publishing…");
    try {
      const blob = await (await fetch(shot.url)).blob();
      const form = new FormData();
      // The original file name is not sent.
      form.append("image", new File([blob], "screenshot." + shot.format.toLowerCase(), { type: blob.type }));
      form.append("task", task.trim());
      form.append("target", JSON.stringify(rect));
      form.append("ttlDays", String(ttl));
      const res = await fetch("/api/challenges", { method: "POST", body: form });
      const data = await res.json().catch(() => null);
      if (res.status !== 201 || !data?.id) {
        setPublishError(data?.error ?? `Publishing failed (error ${res.status}). Please try again.`);
        setStatus("");
        return;
      }
      const saved = saveOwned({ id: data.id, key: data.creatorKey, task: task.trim(), expiresAt: data.expiresAt });
      setPublished({ ...data, saved });
      setStatus("Challenge published. The share link is ready.");
    } catch {
      setPublishError("Could not reach the server. Check your connection and try again.");
      setStatus("");
    } finally {
      setPublishing(false);
    }
  }

  return (
    <main className="creator">
      <header>
        <Link href="/" className="brand">
          <span>
            <MousePointer2 size={24} fill="white" aria-hidden="true" />
          </span>
          ClickQuest
        </Link>
        <Link href="/" className="tag pill-link">
          <Target size={16} aria-hidden="true" />
          Try the demo
        </Link>
      </header>

      <div className="intro">
        <div className="label">
          <span />
          CREATE A CHALLENGE
          <span />
        </div>
        <h1 className="page-title">Set up a first click test</h1>
        <p>Add one screenshot, write one task and mark where the right answer is.</p>
        <p className="local-note">Your draft stays in this browser tab until you publish it.</p>
      </div>

      <div className="layout">
        <div className="side">
          <section className="card" aria-labelledby="step-image">
            <h2 id="step-image">
              <span className="num">1</span> Screenshot
            </h2>
            <div
              className={"drop" + (dragOver ? " over" : "") + (busy ? " busy" : "")}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                accept(e.dataTransfer.files);
              }}
            >
              <ImagePlus size={28} aria-hidden="true" />
              <input
                ref={input}
                id={ids.drop}
                className="visually-hidden"
                type="file"
                accept="image/png,image/webp,.png,.webp"
                aria-describedby={ids.help}
                disabled={busy}
                onChange={(e) => {
                  if (e.target.files) accept(e.target.files);
                  e.target.value = "";
                }}
              />
              <label className="btn primary" htmlFor={ids.drop}>
                <Upload size={16} aria-hidden="true" />
                {shot ? "Replace image" : "Choose PNG or WebP"}
              </label>
              <p id={ids.help} className="small">
                or drop it here. One image, up to {LIMITS.maxFileBytes / 1024 / 1024} MB and{" "}
                {(LIMITS.maxPixels / 1e6).toFixed(1)} megapixels.
              </p>
            </div>
            {busy && <p className="small">Checking image…</p>}
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}

            <div className="warn" id="privacy-warning">
              <ShieldAlert size={20} aria-hidden="true" />
              <div>
                <strong>Check for private details first</strong>
                <p>
                  Participants will see the whole image. Crop or blur names, emails, phone numbers,
                  account or invoice numbers, API keys, internal links and customer data.
                </p>
                <p>
                  We remove hidden metadata such as EXIF, location and text notes. We cannot remove
                  anything that is visible in the image.
                </p>
              </div>
            </div>

            {shot && (
              <>
                <dl className="facts">
                  <div>
                    <dt>File</dt>
                    <dd className="name">{shot.name}</dd>
                  </div>
                  <div>
                    <dt>Image</dt>
                    <dd>
                      {shot.width}×{shot.height} {shot.format} · {kb(shot.bytes)}
                    </dd>
                  </div>
                  <div>
                    <dt>Metadata</dt>
                    <dd data-testid="metadata">
                      <ShieldCheck size={16} aria-hidden="true" />{" "}
                      {shot.removed.length
                        ? `Removed: ${shot.removed.join(", ")} (${kb(shot.originalBytes - shot.bytes)})`
                        : "None found"}
                    </dd>
                  </div>
                </dl>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={confirmed}
                    aria-describedby="privacy-warning"
                    onChange={(e) => setConfirmed(e.target.checked)}
                  />
                  I checked this screenshot and it shows no private information.
                </label>
                <button type="button" className="btn ghost" onClick={removeShot}>
                  <Trash2 size={16} aria-hidden="true" />
                  Remove image
                </button>
              </>
            )}
          </section>

          <section className="card" aria-labelledby="step-task">
            <h2 id="step-task">
              <span className="num">2</span> Task
            </h2>
            <label htmlFor={ids.task} className="field-label">
              What should participants try to do?
            </label>
            <textarea
              id={ids.task}
              rows={2}
              value={task}
              maxLength={TASK_LIMITS.max + 20}
              placeholder="Find where to download last month's receipt"
              aria-invalid={!!showTaskError}
              aria-describedby={ids.taskHelp}
              onChange={(e) => setTask(e.target.value)}
              onBlur={() => setTaskTouched(true)}
            />
            <p id={ids.taskHelp} className={showTaskError ? "error inline" : "small"}>
              {showTaskError ? problem : "Describe the goal, not the button name."}{" "}
              <span className="count">
                {task.trim().length}/{TASK_LIMITS.max}
              </span>
            </p>
          </section>
        </div>

        <section className="card editor" aria-labelledby="step-target">
          <h2 id="step-target">
            <span className="num">3</span> Target
          </h2>
          <p id={ids.keys} className="small">
            Drag on the image to draw the target. Drag the box to move it or a corner to resize it.
            With a keyboard, focus the box and use the arrow keys to move, Shift + arrows to resize
            and Alt + arrows for small steps.
          </p>
          {shot ? (
            <>
              {task.trim() && <p className="task-preview">“{task.trim()}”</p>}
              <div className="stage">
                <div
                  ref={surface}
                  className="surface"
                  onPointerDown={onPointerDown}
                  onPointerMove={onPointerMove}
                  onPointerUp={endDrag}
                  onPointerCancel={endDrag}
                  data-testid="surface"
                >
                  <img src={shot.url} alt="Screenshot preview" draggable={false} />
                  <div className="shade" aria-hidden="true">
                    <span
                      style={{
                        left: rect.x * 100 + "%",
                        top: rect.y * 100 + "%",
                        width: rect.width * 100 + "%",
                        height: rect.height * 100 + "%",
                      }}
                    />
                  </div>
                  <div
                    ref={box}
                    className="target-box"
                    data-handle="move"
                    data-testid="target"
                    tabIndex={0}
                    role="application"
                    aria-roledescription="target box"
                    aria-label={"Target. " + describe(rect)}
                    aria-describedby={ids.keys}
                    onKeyDown={onBoxKey}
                    style={{
                      left: rect.x * 100 + "%",
                      top: rect.y * 100 + "%",
                      width: rect.width * 100 + "%",
                      height: rect.height * 100 + "%",
                    }}
                  >
                    {HANDLES.map((h) => (
                      <span key={h} className={"handle " + h} data-handle={h} aria-hidden="true" />
                    ))}
                  </div>
                </div>
              </div>
              <fieldset className="fields">
                <legend>Target position (% of the image)</legend>
                {FIELDS.map((f) => (
                  <label key={f.key}>
                    {f.label}
                    <input
                      type="number"
                      inputMode="decimal"
                      min={0}
                      max={100}
                      step={0.5}
                      value={values[f.key]}
                      onChange={(e) => {
                        setFields({ ...values, [f.key]: e.target.value });
                        setRect((r) => setRectField(r, f.key, e.target.value));
                      }}
                      onBlur={() => setFields(null)}
                    />
                  </label>
                ))}
              </fieldset>
              <button type="button" className="btn ghost" onClick={() => update(DEFAULT_TARGET)}>
                <RefreshCw size={16} aria-hidden="true" />
                Reset target
              </button>
            </>
          ) : (
            <div className="empty">
              <ImagePlus size={32} aria-hidden="true" />
              <p>Your screenshot will appear here.</p>
            </div>
          )}
        </section>
      </div>

      <section className="card summary" aria-labelledby="step-summary">
        <h2 id="step-summary">Draft checklist</h2>
        <ul>
          {checklist.map((c) => (
            <li key={c.label} className={c.done ? "done" : ""}>
              {c.done ? <CheckCircle2 size={18} aria-hidden="true" /> : <Circle size={18} aria-hidden="true" />}
              {c.label}
              <span className="visually-hidden">{c.done ? " (done)" : " (to do)"}</span>
            </li>
          ))}
        </ul>
        <p className={ready ? "ready" : "small"} data-testid="draft-state" id={ids.draft}>
          {ready ? "Draft ready. Everything is checked." : "Complete the steps above to finish the draft."}
        </p>
      </section>

      <section className="card publish" aria-labelledby="step-publish">
        <h2 id="step-publish">
          <span className="num">4</span> Publish and share
        </h2>
        {published ? (
          <div className="published" data-testid="published">
            <p className="ready" ref={publishedRef} tabIndex={-1}>
              <CheckCircle2 size={18} aria-hidden="true" /> Challenge published. It closes on{" "}
              <LocalDate iso={published.expiresAt} />.
            </p>
            <div className="share-grid">
              <CopyField
                label="Share link"
                value={absoluteUrl(published.url)}
                testId="share-url"
                hint="Anyone with this link can answer once. The target stays hidden until they click."
              />
              <CopyField
                label="Private manage link"
                value={absoluteUrl(published.manageUrl)}
                testId="manage-url"
                hint={
                  "Keep this private. It is the only way to delete the challenge." +
                  (published.saved ? " It is also saved in this browser." : " This browser could not save it, so copy it now.")
                }
              />
            </div>
            <div className="actions-row start">
              <Link href={published.url} className="btn primary">
                <ExternalLink size={16} aria-hidden="true" />
                Open challenge
              </Link>
              <Link href={published.manageUrl} className="btn">
                <Settings2 size={16} aria-hidden="true" />
                Manage
              </Link>
              <a href="/create" className="btn">
                <RefreshCw size={16} aria-hidden="true" />
                Start a new challenge
              </a>
            </div>
            <p className="small">Later edits on this page do not change the published challenge.</p>
          </div>
        ) : (
          <div className="publish-form">
            <p className="small">
              Publishing sends the cleaned screenshot, task and target to this ClickQuest server. Participants see
              the screenshot and task. The target is only shown to each person after their click.
            </p>
            <div className="publish-row">
              <label className="field-label" htmlFor={ids.ttl}>
                Link expires after
                <select id={ids.ttl} value={ttl} onChange={(e) => setTtl(Number(e.target.value))}>
                  {TTL_DAYS.map((d) => (
                    <option key={d} value={d}>
                      {d === 1 ? "1 day" : `${d} days`}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className="btn primary"
                onClick={publish}
                aria-disabled={!ready || publishing}
                aria-describedby={ids.draft}
                data-testid="publish"
              >
                {publishing ? (
                  <Loader2 size={16} className="spin" aria-hidden="true" />
                ) : (
                  <Send size={16} aria-hidden="true" />
                )}
                {publishing ? "Publishing…" : "Publish challenge"}
              </button>
            </div>
            {publishError && (
              <p className="error" role="alert">
                {publishError}
              </p>
            )}
          </div>
        )}
      </section>
      <p className="visually-hidden" role="status" aria-live="polite">
        {status}
      </p>
    </main>
  );
}

function describe(r: Rect) {
  return `Left ${pct(r.x)}%, top ${pct(r.y)}%, width ${pct(r.width)}%, height ${pct(r.height)}%.`;
}

function message(e: unknown) {
  if (e instanceof ImageError) return e.message;
  if (e instanceof DOMException || e instanceof Error)
    return "The browser could not open this image. It may be damaged.";
  return "Something went wrong while reading the image.";
}
