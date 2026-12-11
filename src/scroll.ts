/**
 * Scrolls `node` into view inside its nearest scroll container only. Plain `scrollIntoView`
 * also scrolls every scrollable ancestor up to the document, which moved the whole window (F-36).
 */
export function scrollIntoNearest(node: Element, options: ScrollIntoViewOptions = {}): void {
  node.scrollIntoView({ ...options, container: "nearest" } as ScrollIntoViewOptions);
}
