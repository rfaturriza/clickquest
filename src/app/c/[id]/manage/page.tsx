import type { Metadata } from "next";
import Manage from "./Manage";

export const metadata: Metadata = {
  title: "Manage challenge · ClickQuest",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function ManagePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <Manage id={id} />;
}
