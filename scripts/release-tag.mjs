export function releaseTagAction({ head, localTag, localTagIsAncestor = false, remoteTag }) {
  if (remoteTag) throw new Error("Remote release tag already exists");
  if (!localTag) return "create";
  if (localTag !== head && !localTagIsAncestor) throw new Error("Local release tag points to a different commit");
  if (localTag !== head) return "move";
  return "reuse";
}
