export type Request = { org: string; name: string } & (
  | { action: "create"; image: string }
  | {
      action: "fork";
      source: string;
      checkpoint: string;
      mode: "existing" | "current";
    }
);
declare module "orca" {
  interface PluginRequests {
    provision: { input: Request; output: string };
  }
}
const slug = /^[a-z0-9][a-z0-9-]*[a-z0-9]$/;
const sprite = (s: string) =>
  typeof s === "string" && s.length >= 3 && s.length <= 55 && slug.test(s);
export const checkpointId = (s: string) =>
  typeof s === "string" && /^[a-zA-Z0-9][\w.-]*$/.test(s);

export function problem(r: Request) {
  if (!r || typeof r.org !== "string" || !/^[a-z0-9][a-z0-9_-]*$/.test(r.org))
    return "Enter the Fly organization slug.";
  if (!sprite(r.name))
    return "Use 3–55 lowercase letters, digits or internal hyphens for the new name.";
  if (r.action === "create") {
    if (
      typeof r.image !== "string" ||
      (r.image &&
        !/^[\w][\w.:/-]*(?::(?!latest$)[\w][\w.-]*|@sha256:[a-fA-F0-9]{64})$/.test(
          r.image,
        ))
    )
      return "Specify an image with a tag other than latest or a SHA-256 digest.";
  } else if (r.action === "fork") {
    if (!sprite(r.source) || r.name === r.source)
      return "Enter a different source Sprite name.";
    if (
      r.mode === "existing"
        ? !checkpointId(r.checkpoint)
        : r.mode !== "current" || r.checkpoint !== ""
    )
      return "Choose a snapshot or enter an existing checkpoint ID.";
  } else return "Choose Create or Fork.";
  return "";
}
