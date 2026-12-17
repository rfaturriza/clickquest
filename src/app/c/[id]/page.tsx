import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { getStore } from "../../../server/store.ts";
import { PID_COOKIE } from "../../../server/http.ts";
import Play from "./Play";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "First click challenge · ClickQuest",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function ChallengePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // Only the public view reaches the client. It has no target until this browser has responded.
  const view = await getStore().getPublic(id, (await cookies()).get(PID_COOKIE)?.value);
  if (!view) notFound();
  return <Play challenge={view} />;
}
