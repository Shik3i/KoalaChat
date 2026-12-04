import { expect, test } from "@playwright/test";
import { applyFormat } from "../src/composer-format";

test("formatting toolbar writes Markdown the renderer understands and toggles it off again", () => {
  const text = "Hallo Welt";
  const bold = applyFormat(text, 6, 10, "bold");
  expect(bold).toEqual({ text: "Hallo **Welt**", start: 8, end: 12 });
  expect(applyFormat(bold.text, bold.start, bold.end, "bold")).toEqual({ text, start: 6, end: 10 });

  const spoiler = applyFormat(text, 6, 10, "spoiler").text;
  expect(spoiler).toBe("Hallo ||Welt||");
  expect(applyFormat(text, 0, 5, "strike").text).toBe("~~Hallo~~ Welt");
  expect(applyFormat(text, 0, 0, "code")).toEqual({ text: "``Hallo Welt", start: 1, end: 1 });

  const block = applyFormat("a\nb", 2, 3, "codeblock");
  expect(block.text).toBe("a\n```\nb\n```");
  expect(block.text.slice(block.start, block.end)).toBe("b");

  const list = applyFormat("eins\nzwei", 1, 7, "list");
  expect(list.text).toBe("- eins\n- zwei");
  expect(applyFormat(list.text, 0, list.text.length, "list").text).toBe("eins\nzwei");
  expect(applyFormat("Satz", 0, 4, "quote").text).toBe("> Satz");

  const link = applyFormat("siehe Doku", 6, 10, "link");
  expect(link.text).toBe("siehe [Doku](https://)");
  expect(link.text.slice(link.start, link.end)).toBe("https://");
  expect(applyFormat("https://koala.test", 0, 18, "link").text).toBe("[https://koala.test](https://koala.test)");
});
