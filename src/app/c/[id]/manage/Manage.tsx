"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { AlertTriangle, ExternalLink, KeyRound, Loader2, MousePointer2, Plus, Trash2, Users } from "lucide-react";
import type { CreatorView } from "../../../../server/rules.ts";
import { CopyField, LocalDate, absoluteUrl } from "../../../components/CopyField";
import { findOwned, keyFromHash, removeOwned, saveOwned } from "../../../owned";
import ResultsPanel from "./Results";

type State =
  | { kind: "loading" }
  | { kind: "no-key" }
  | { kind: "error"; title: string; message: string }
  | { kind: "ready"; view: CreatorView; key: string }
  | { kind: "deleted" };

export default function Manage({ id }: { id: string }) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshNote, setRefreshNote] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const confirmBtn = useRef<HTMLButtonElement>(null);

  // Re-read the key when only the #fragment changes (pasting the manage link into this tab).
  const [hash, setHash] = useState<string | null>(null);
  useEffect(() => {
    const sync = () => setHash(window.location.hash);
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);

  useEffect(() => {
    if (hash === null) return;
    const fromHash = keyFromHash(hash);
    const key = fromHash ?? findOwned(id)?.key ?? null;
    if (!key) {
      setState({ kind: "no-key" });
      return;
    }
    let cancelled = false;
    setState({ kind: "loading" });
    (async () => {
      try {
        const res = await fetch(`/api/challenges/${id}/manage`, { headers: { authorization: `Bearer ${key}` } });
        const data = await res.json().catch(() => null);
        if (cancelled) return;
        if (res.ok && data) {
          setState({ kind: "ready", view: data, key });
          if (fromHash) saveOwned({ id, key, task: data.task, expiresAt: data.expiresAt });
        } else if (res.status === 404) {
          removeOwned(id);
          setState({ kind: "error", title: "This challenge is not available", message: data?.error ?? "" });
        } else
          setState({
            kind: "error",
            title: "This manage link does not work",
            message: data?.error ?? "Check that you copied the whole private link.",
          });
      } catch {
        if (!cancelled)
          setState({ kind: "error", title: "Could not load the challenge", message: "Check your connection and reload." });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [id, hash]);

  useEffect(() => {
    if (confirming) confirmBtn.current?.focus();
  }, [confirming]);
  useEffect(() => {
    if (state.kind === "deleted") heading.current?.focus();
  }, [state.kind]);

  async function refresh() {
    if (state.kind !== "ready" || refreshing) return;
    const key = state.key;
    setRefreshing(true);
    setRefreshNote(null);
    try {
      const res = await fetch(`/api/challenges/${id}/manage`, { headers: { authorization: `Bearer ${key}` } });
      const data = await res.json().catch(() => null);
      if (res.ok && data) {
        setState({ kind: "ready", view: data, key });
        setRefreshNote({
          kind: "ok",
          text: `Updated. ${data.results.total} ${data.results.total === 1 ? "response" : "responses"} so far.`,
        });
      } else if (res.status === 404) {
        removeOwned(id);
        setState({ kind: "error", title: "This challenge is not available", message: data?.error ?? "" });
      } else setRefreshNote({ kind: "error", text: data?.error ?? "The results could not be refreshed. Try again." });
    } catch {
      setRefreshNote({ kind: "error", text: "The results could not be refreshed. Check your connection and try again." });
    } finally {
      setRefreshing(false);
    }
  }

  async function remove() {
    if (state.kind !== "ready") return;
    setBusy(true);
    setDeleteError(null);
    try {
      const res = await fetch(`/api/challenges/${id}`, {
        method: "DELETE",
        headers: { authorization: `Bearer ${state.key}` },
      });
      if (res.status === 204 || res.status === 404) {
        removeOwned(id);
        setState({ kind: "deleted" });
        return;
      }
      const data = await res.json().catch(() => null);
      setDeleteError(data?.error ?? "The challenge could not be deleted. Please try again.");
    } catch {
      setDeleteError("The challenge could not be deleted. Check your connection and try again.");
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  }

  return (
    <main className="play manage">
      <header>
        <Link href="/" className="brand">
          <span>
            <MousePointer2 size={24} fill="white" aria-hidden="true" />
          </span>
          ClickQuest
        </Link>
        <nav className="nav" aria-label="Main">
          <Link href="/create" className="tag create-link" aria-label="Create a new challenge" title="Create a new challenge">
            <Plus size={16} aria-hidden="true" />
            <span>Create</span>
          </Link>
        </nav>
      </header>

      <div className="label">
        <span />
        MANAGE CHALLENGE
        <span />
      </div>

      {state.kind === "loading" && (
        <section className="card manage-card" aria-busy="true">
          <p className="hint" role="status">
            <Loader2 size={16} className="spin" aria-hidden="true" /> Loading…
          </p>
        </section>
      )}

      {state.kind === "no-key" && (
        <section className="card manage-card" aria-labelledby="m-title">
          <KeyRound size={32} aria-hidden="true" />
          <h1 id="m-title">Open your private manage link</h1>
          <p>
            Only the creator can manage this challenge. Use the private link you received when you published it, in the
            same browser or on another device.
          </p>
        </section>
      )}

      {state.kind === "error" && (
        <section className="card manage-card" aria-labelledby="m-title">
          <AlertTriangle size={32} aria-hidden="true" />
          <h1 id="m-title">{state.title}</h1>
          <p role="alert">{state.message}</p>
        </section>
      )}

      {state.kind === "deleted" && (
        <section className="card manage-card" aria-labelledby="m-title">
          <Trash2 size={32} aria-hidden="true" />
          <h1 id="m-title" ref={heading} tabIndex={-1} data-testid="deleted">
            Challenge deleted
          </h1>
          <p>The screenshot and all responses were removed. The share link no longer works.</p>
          <div className="actions-row">
            <Link href="/create" className="btn primary">
              <Plus size={16} aria-hidden="true" />
              Create a new challenge
            </Link>
          </div>
        </section>
      )}

      {state.kind === "ready" && (
        <div className="manage-stack">
        <section className="card manage-card ready-card" aria-labelledby="m-title">
          <h1 id="m-title" className="manage-task">
            {state.view.task}
          </h1>
          <dl className="facts">
            <div>
              <dt>Responses</dt>
              <dd data-testid="response-count">
                <Users size={16} aria-hidden="true" /> {state.view.responses}
              </dd>
            </div>
            <div>
              <dt>Created</dt>
              <dd>
                <LocalDate iso={state.view.createdAt} />
              </dd>
            </div>
            <div>
              <dt>Expires</dt>
              <dd>
                <LocalDate iso={state.view.expiresAt} />
              </dd>
            </div>
          </dl>
          <CopyField label="Share link" value={absoluteUrl(`/c/${id}`)} testId="manage-share" />
          <Link href={`/c/${id}`} className="btn ghost" target="_blank" rel="noopener">
            <ExternalLink size={16} aria-hidden="true" />
            Open challenge
          </Link>
        </section>

        <ResultsPanel view={state.view} refreshing={refreshing} refreshNote={refreshNote} onRefresh={refresh} />

          <section className="card danger" aria-labelledby="danger-title">
            <h2 id="danger-title">Delete challenge</h2>
            <p className="small">This removes the screenshot and every response now. It cannot be undone.</p>
            {deleteError && (
              <p className="error" role="alert">
                {deleteError}
              </p>
            )}
            {confirming ? (
              <div className="actions-row start">
                <button ref={confirmBtn} type="button" className="btn destructive" onClick={remove} disabled={busy}>
                  <Trash2 size={16} aria-hidden="true" />
                  {busy ? "Deleting…" : "Yes, delete permanently"}
                </button>
                <button type="button" className="btn" onClick={() => setConfirming(false)} disabled={busy}>
                  Cancel
                </button>
              </div>
            ) : (
              <button type="button" className="btn destructive-outline" onClick={() => setConfirming(true)}>
                <Trash2 size={16} aria-hidden="true" />
                Delete challenge
              </button>
            )}
          </section>
        </div>
      )}
    </main>
  );
}
