import { getStore } from "../../../../../server/store.ts";
import { bearer, errorResponse, json } from "../../../../../server/http.ts";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

/** Creator-only summary. Requires the private key as a Bearer token. */
export async function GET(req: Request, { params }: Ctx) {
  try {
    const { id } = await params;
    return json(await getStore().manage(id, bearer(req)));
  } catch (e) {
    return errorResponse(e);
  }
}
