export function releaseTagAction({ head, localTag, remoteTag }) {
  if (remoteTag) throw new Error("Remote release tag already exists");
  if (!localTag) return "create";
  if (localTag !== head) throw new Error("Local release tag points to a different commit");
  return "reuse";
}
