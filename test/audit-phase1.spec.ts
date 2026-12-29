import { expect, test } from "@playwright/test";
import { cleanTranscriptLine } from "../src/call-transcript-text";
import { appendGlossaryTerm } from "../src/call-transcript-words";
import { Downsampler } from "../src/call-transcript-audio";
import { parseNaturalSearch } from "../src/nl-search-parser";
import { SearchIndex } from "../src/search-index";
import { rankSettingsEntries, type SettingsSearchEntry } from "../src/settings-search";
import { defaultSounds, isValidSoundId, soundIds } from "../src/sounds";
import { buildMiniLlmServerArgs, gbnfGrammars } from "../dist-main/mini-llm-extension.cjs";

test("cleanTranscriptLine removes bracket tags, stock credits and hallucination loops", () => {
  expect(cleanTranscriptLine("[Musik]")).toBe("");
  expect(cleanTranscriptLine("Vielen Dank fürs Zuschauen!")).toBe("");
  expect(cleanTranscriptLine("Hallo [Lachen] zusammen")).toBe("Hallo zusammen");
  expect(cleanTranscriptLine("ja ja genau")).toBe("ja ja genau");
  expect(cleanTranscriptLine("danke danke danke danke danke")).toBe("danke");
  expect(cleanTranscriptLine("alles gut alles gut alles gut alles gut")).toBe("alles gut");
});

test("appendGlossaryTerm appends without duplicates and respects 220-char budget", () => {
  const first = appendGlossaryTerm("Alpha, Beta", "Changelog");
  expect(first).toBe("Alpha, Beta, Changelog");
  expect(appendGlossaryTerm(first, "beta")).toBe(first);
  const full = "a".repeat(218);
  expect(appendGlossaryTerm(full, "KoalaChat")).toBe(full);
});

test("Downsampler outputs finite 16 kHz audio with triangular anti-aliasing", () => {
  const ds = new Downsampler(48_000);
  const input = Float32Array.from({ length: 4800 }, (_, i) => Math.sin((2 * Math.PI * 440 * i) / 48_000));
  const out = ds.push(input);
  expect(out.length).toBe(1600);
  expect(out.every((v) => Number.isFinite(v) && Math.abs(v) <= 1)).toBe(true);
});

test("parseNaturalSearch extracts DE/EN dates, media, sender and room filters", () => {
  const now = new Date(2026, 11, 29, 12, 0, 0).getTime();
  const q1 = parseNaturalSearch("Zeig mir gestern von Anna PDF in Team über Budget", now);
  expect(q1.hasInferredFilter).toBe(true);
  expect(q1.sender).toBe("Anna");
  expect(q1.room).toBe("Team");
  expect(q1.mediaOnly).toBe(true);
  expect(q1.dateFrom).toBe(new Date(2026, 11, 28, 0, 0, 0, 0).getTime());
  expect(q1.dateTo).toBe(new Date(2026, 11, 28, 23, 59, 59, 999).getTime());
  expect(q1.text).toContain("PDF");
  expect(q1.text).toContain("Budget");
  expect(q1.text.toLowerCase()).not.toContain("zeig");

  const q2 = parseNaturalSearch("last week photos from Max", now);
  expect(q2.sender).toBe("Max");
  expect(q2.mediaOnly).toBe(true);
  expect(q2.dateFrom).toBeDefined();
  expect(q2.dateTo).toBeDefined();
  expect(q2.text).toBe("");

  const q3 = parseNaturalSearch("KoalaChat", now);
  expect(q3.hasInferredFilter).toBe(false);
  expect(q3.text).toBe("KoalaChat");
});

test("SearchIndex supports diacritic folding, multi-token matching and typo tolerance", () => {
  const platform = {
    load: async () => null,
    save: async () => {},
  } as any;
  const index = new SearchIndex(platform, "test");
  index.ingest([{
    id: "!r:test",
    name: "Planung",
    messages: [
      { id: "$1", sender: "@anna:test", senderName: "Anna", body: "Wir treffen uns in München wegen der Größe des Projekts.", timestamp: 1000 },
      { id: "$2", sender: "@max:test", senderName: "Max", body: "Die Transkription funktioniert jetzt viel besser.", timestamp: 2000 },
    ],
  } as any]);

  expect(index.query("munchen grosse")).toHaveLength(1);
  expect(index.query("grosse munchen")[0].eventId).toBe("$1");
  expect(index.query("transkripton")[0].eventId).toBe("$2");
});

test("rankSettingsEntries strips natural stopwords, checks descriptions and matches new synonyms", () => {
  const fakeEl = {} as HTMLElement;
  const entries: SettingsSearchEntry[] = [
    { id: "calls:0", label: "Anruf-Klingelton", section: "calls", element: fakeEl, description: "Ton beim Auflegen und Annehmen" },
    { id: "ai:0", label: "Live-Mitschrift", section: "extensions", element: fakeEl, description: "Lokale Zusammenfassung im Markdown" },
    { id: "overlay:0", label: "Spiel-Overlay", section: "calls", element: fakeEl, description: "Zeigt Sprecher im Spiel" },
  ];
  expect(rankSettingsEntries("wie kann ich den ton beim auflegen einstellen", entries)[0]?.id).toBe("calls:0");
  expect(rankSettingsEntries("wo ist das protokoll", entries)[0]?.id).toBe("ai:0");
  expect(rankSettingsEntries("ingame anzeigen", entries)[0]?.id).toBe("overlay:0");
});

test("Embedded mini-LLM uses --parallel 1 and exposes allowlisted GBNF grammars", () => {
  const args = buildMiniLlmServerArgs({ modelPath: "m.gguf", port: 12345, apiKey: "k" });
  expect(args).toContain("--parallel");
  expect(args[args.indexOf("--parallel") + 1]).toBe("1");
  expect(gbnfGrammars.yesNo).toContain("JA");
  expect(gbnfGrammars.smartReplies).toContain("replies");
  expect(gbnfGrammars.wordSuggestions.length).toBeGreaterThan(0);
});

test("New ringtones are registered and valid sound IDs", () => {
  for (const id of ["phoneRetro", "marimbaRing", "sunrise", "crystal", "retroGame", "lofi", "pulseBeat", "nordic", "digitalRing", "koalaHop"]) {
    expect(soundIds).toContain(id);
    expect(isValidSoundId(id)).toBe(true);
  }
  expect(defaultSounds.callEnd.sound).toBe("hangup");
  expect(soundIds.length).toBeGreaterThanOrEqual(30);
});
