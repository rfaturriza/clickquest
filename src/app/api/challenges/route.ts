import { getStore } from "../../../server/store.ts";
import { CHALLENGE_LIMITS, ChallengeError } from "../../../server/rules.ts";
import { assertSameOrigin, errorResponse, json, readCapped } from "../../../server/http.ts";

export const runtime = "nodejs";

const invalid = (m: string) => new ChallengeError("invalid", m);

/** Publishes a challenge from a multipart form: image, task, target (JSON) and ttlDays. */
export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    const type = req.headers.get("content-type") ?? "";
    if (!type.toLowerCase().startsWith("multipart/form-data")) throw invalid("Send the challenge as a form upload.");
    const body = await readCapped(req, CHALLENGE_LIMITS.maxCreateBodyBytes);
    let form: FormData;
    try {
      form = await new Response(body, { headers: { "content-type": type } }).formData();
    } catch {
      throw invalid("The upload could not be read.");
    }
    const files = form.getAll("image").filter((f): f is File => typeof f !== "string");
    if (files.length !== 1) throw invalid(files.length ? "Upload one image." : "Add a PNG or WebP screenshot.");
    const created = await getStore().create({
      image: new Uint8Array(await files[0].arrayBuffer()),
      declaredType: files[0].type,
      task: form.get("task"),
      target: form.get("target"),
      ttlDays: form.get("ttlDays"),
    });
    return json(
      {
        ...created,
        url: `/c/${created.id}`,
        manageUrl: `/c/${created.id}/manage#key=${created.creatorKey}`,
      },
      201
    );
  } catch (e) {
    return errorResponse(e);
  }
}
