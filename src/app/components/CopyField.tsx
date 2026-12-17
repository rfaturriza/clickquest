"use client";
import { useEffect, useId, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";

/** Read-only link with a copy button. Falls back to selecting the text if the clipboard is blocked. */
export function CopyField({ label, value, testId, hint }: { label: string; value: string; testId?: string; hint?: string }) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(t);
  }, [copied]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      input.current?.focus();
      input.current?.select();
    }
  }
  return (
    <div className="copy-field">
      <label htmlFor={id} className="field-label">
        {label}
      </label>
      {hint && <p className="small copy-hint">{hint}</p>}
      <div className="copy-row">
        <input
          id={id}
          ref={input}
          readOnly
          value={value}
          data-testid={testId}
          onFocus={(e) => e.currentTarget.select()}
        />
        <button type="button" className="btn" onClick={copy} aria-label={`Copy ${label.toLowerCase()}`}>
          {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
          <span aria-live="polite">{copied ? "Copied" : "Copy"}</span>
        </button>
      </div>
    </div>
  );
}

/** Shows a date in UTC for the server render, then in the visitor's own time zone. */
export function LocalDate({ iso }: { iso: string }) {
  const fmt = (tz?: string) =>
    new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: tz }).format(new Date(iso));
  const [text, setText] = useState(() => fmt("UTC") + " UTC");
  useEffect(() => setText(fmt()), [iso]); // eslint-disable-line react-hooks/exhaustive-deps
  return <time dateTime={iso}>{text}</time>;
}

export const absoluteUrl = (path: string) =>
  typeof window === "undefined" ? path : new URL(path, window.location.origin).toString();
