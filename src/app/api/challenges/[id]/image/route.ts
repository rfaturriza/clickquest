import { getStore } from "../../../../../server/store.ts";
import { notFound } from "../../../../../server/rules.ts";
import { errorResponse } from "../../../../../server/http.ts";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  try {
    const { id } = await params;
    const img = await getStore().getImage(id);
    if (!img) throw notFound();
    return new Response(new Blob([img.bytes as Uint8Array<ArrayBuffer>], { type: img.mime }), {
      headers: {
        "Content-Type": img.mime,
        // Not cached, so deletion and expiry take effect immediately.
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "Content-Disposition": "inline",
        "Cross-Origin-Resource-Policy": "same-origin",
      },
    });
  } catch (e) {
    return errorResponse(e);
  }
}
