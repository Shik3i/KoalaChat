import type { KoalaExtension } from "../../extension-host";
import { t } from "../../i18n";
import { buildAccessibleFontStack, optionalFontPacks } from "./fonts";

/**
 * Reference template for optional large asset extensions (see AGENTS.md & docs/community-extensions.md).
 * Shipped disabled by default without embedded font binaries; shows upstream sources, licenses
 * (SIL OFL-1.1 / OpenDyslexic), and lets the user apply a chosen stack locally or open the upstream page.
 */
export const accessibilityFontsExtension: KoalaExtension = {
  id: "accessibility-fonts",
  apiVersion: 1,
  name: () => t("extFonts.name"),
  description: () => t("extFonts.description"),
  summary: () => t("extFonts.summary"),
  capabilities: ["no-network", "no-send", "no-keys"],
  docsUrl: "https://github.com/Shik3i/KoalaChat/blob/main/src/extensions/accessibility-fonts/README.md",
  enabledByDefault: false,
  commands: [
    {
      id: "open-packs",
      label: () => t("extFonts.commandOpen"),
      hint: () => t("extFonts.commandHint"),
      keywords: "font schrift atkinson opendyslexic dyslexie lesbarkeit accessibility",
      run: (context) => {
        const body = document.createElement("div");
        body.className = "ext-font-packs";
        const intro = document.createElement("p");
        intro.className = "setting-hint";
        intro.textContent = t("extFonts.panelIntro");
        body.append(intro);
        for (const pack of optionalFontPacks) {
          const card = document.createElement("article");
          card.className = "model-card";
          const head = document.createElement("div");
          head.className = "model-card-head";
          const title = document.createElement("strong");
          title.textContent = pack.family;
          const badge = document.createElement("span");
          badge.className = "model-badge";
          badge.textContent = pack.license;
          head.append(title, badge);
          const desc = document.createElement("p");
          desc.className = "setting-hint";
          desc.textContent = t(pack.summaryKey);
          const meta = document.createElement("p");
          meta.className = "model-meta";
          meta.textContent = `~${pack.approxSizeKb} KB · ${pack.license}`;
          const actions = document.createElement("div");
          actions.className = "model-card-actions";
          const applyBtn = document.createElement("button");
          applyBtn.type = "button";
          applyBtn.textContent = t("extFonts.applyStack");
          applyBtn.onclick = () => {
            document.documentElement.style.setProperty("--font-sans", buildAccessibleFontStack(pack.id));
            context.status(t("extFonts.applied", { name: pack.family }), "success");
          };
          const sourceBtn = document.createElement("button");
          sourceBtn.type = "button";
          sourceBtn.className = "link-button";
          sourceBtn.textContent = t("extFonts.openUpstream");
          sourceBtn.onclick = () => void context.openLink(pack.upstreamUrl);
          const licenseBtn = document.createElement("button");
          licenseBtn.type = "button";
          licenseBtn.className = "link-button";
          licenseBtn.textContent = pack.license;
          licenseBtn.onclick = () => void context.openLink(pack.licenseUrl);
          actions.append(applyBtn, sourceBtn, licenseBtn);
          card.append(head, desc, meta, actions);
          body.append(card);
        }
        const resetBtn = document.createElement("button");
        resetBtn.type = "button";
        resetBtn.textContent = t("extFonts.reset");
        resetBtn.onclick = () => {
          document.documentElement.style.removeProperty("--font-sans");
          context.status(t("extFonts.resetDone"), "success");
        };
        body.append(resetBtn);
        context.showPanel({ title: t("extFonts.name"), body });
      },
    },
  ],
};
