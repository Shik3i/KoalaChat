import { expect, test } from "@playwright/test";

const { releaseTagAction } = await import("../scripts/release-tag.mjs") as {
  releaseTagAction(state: {
    head: string; localTag: string | null; localTagIsAncestor?: boolean; remoteTag: string | null;
  }): "create" | "reuse" | "move";
};

test("release reuses only an unpublished local tag pointing at HEAD", () => {
  expect(releaseTagAction({ head: "commit-a", localTag: null, remoteTag: null })).toBe("create");
  expect(releaseTagAction({ head: "commit-a", localTag: "commit-a", remoteTag: null })).toBe("reuse");
  expect(releaseTagAction({ head: "commit-b", localTag: "commit-a", localTagIsAncestor: true, remoteTag: null })).toBe("move");
  expect(() => releaseTagAction({ head: "commit-a", localTag: "commit-b", remoteTag: null }))
    .toThrow("Local release tag points to a different commit");
  expect(() => releaseTagAction({ head: "commit-a", localTag: null, remoteTag: "commit-a" }))
    .toThrow("Remote release tag already exists");
  expect(() => releaseTagAction({ head: "commit-a", localTag: "commit-a", remoteTag: "commit-a" }))
    .toThrow("Remote release tag already exists");
});