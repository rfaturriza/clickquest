import Link from "next/link";
import { MousePointer2, Plus, SearchX, Target } from "lucide-react";

export default function ChallengeNotFound() {
  return (
    <main className="play">
      <header>
        <Link href="/" className="brand">
          <span>
            <MousePointer2 size={24} fill="white" aria-hidden="true" />
          </span>
          ClickQuest
        </Link>
      </header>
      <section className="gone card" aria-labelledby="gone-title">
        <SearchX size={36} aria-hidden="true" />
        <h1 id="gone-title">This challenge is not available</h1>
        <p>It may have expired or been deleted by its creator. Check that you copied the whole link.</p>
        <div className="actions-row">
          <Link href="/" className="btn">
            <Target size={16} aria-hidden="true" />
            Try the demo
          </Link>
          <Link href="/create" className="btn primary">
            <Plus size={16} aria-hidden="true" />
            Create a challenge
          </Link>
        </div>
      </section>
    </main>
  );
}
