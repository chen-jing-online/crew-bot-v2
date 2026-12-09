import type { KnowledgeDocStatus, KnowledgeDocument } from "@crewbot/contracts/knowledge";
import {
  BookOpen,
  Briefcase,
  Code,
  Database,
  File,
  FileCode,
  FileSpreadsheet,
  FileText,
  FlaskConical,
  Folder,
  FolderOpen,
  Globe,
  GraduationCap,
  Headset,
  Image,
  Inbox,
  Layers,
  Lightbulb,
  Link2,
  Presentation,
  Scale,
  ScanText,
  Sparkles,
} from "@crewbot/ui";
import type { useText } from "@crewbot/ui/text";
import type { JSX } from "@solidjs/web";
import { createEffect, createSignal, Match, Show, Switch } from "solid-js";
import { cx } from "../../utils";
import { isImageKnowledgeDocument, isSpreadsheetKnowledgeDocument } from "./knowledge-folder";

export const KB_ICON_PRESETS = [
  "book-open",
  "database",
  "folder",
  "layers",
  "sparkles",
  "file-text",
  "briefcase",
  "scale",
  "graduation-cap",
  "flask-conical",
  "code",
  "lightbulb",
  "headset",
  "globe",
  "inbox",
] as const;

export type KbIconPreset = (typeof KB_ICON_PRESETS)[number];

export const KB_ICON_LINK_ID = "link" as const;

export type KbIconSize = "sm" | "md" | "lg";

export const KB_ICON_SIZES: Record<KbIconSize, { containerPx: number; iconPx: number }> = {
  sm: { containerPx: 24, iconPx: 14 },
  md: { containerPx: 32, iconPx: 16 },
  lg: { containerPx: 40, iconPx: 20 },
};

const PRESET_SET: ReadonlySet<string> = new Set(KB_ICON_PRESETS);

const CODE_EXTENSIONS = new Set([
  "c",
  "cc",
  "cpp",
  "cs",
  "css",
  "go",
  "h",
  "hpp",
  "html",
  "java",
  "js",
  "json",
  "jsx",
  "mjs",
  "cjs",
  "py",
  "rb",
  "rs",
  "scss",
  "sh",
  "sql",
  "swift",
  "toml",
  "ts",
  "tsx",
  "xml",
  "yaml",
  "yml",
]);

const PRESENTATION_EXTENSIONS = new Set(["ppt", "pptx", "key", "odp"]);

const TEXT_DOC_EXTENSIONS = new Set(["pdf", "doc", "docx", "md", "markdown", "txt", "rtf", "odt", "csv"]);

/** Maps legacy preset aliases (`"book"`, `"shield"`) and unknown names to a valid 15-preset key. */
export function normalizeKbIconPreset(name: string | null | undefined): KbIconPreset {
  const trimmed = name?.trim() ?? "";
  if (trimmed === "book") return "book-open";
  if (trimmed === "shield") return "scale";
  if (PRESET_SET.has(trimmed)) {
    for (const preset of KB_ICON_PRESETS) {
      if (preset === trimmed) return preset;
    }
  }
  return "book-open";
}

export function kbIconPresetLabel(preset: string, t: ReturnType<typeof useText>["t"]): string {
  if (preset === KB_ICON_LINK_ID) return t("knowledge.base.iconLink");
  switch (normalizeKbIconPreset(preset)) {
    case "book-open":
      return t("knowledge.base.iconBook");
    case "database":
      return t("knowledge.base.iconDatabase");
    case "folder":
      return t("knowledge.base.iconFolder");
    case "layers":
      return t("knowledge.base.iconLayers");
    case "sparkles":
      return t("knowledge.base.iconSparkles");
    case "file-text":
      return t("knowledge.base.iconFileText");
    case "briefcase":
      return t("knowledge.base.iconBriefcase");
    case "scale":
      return t("knowledge.base.iconScale");
    case "graduation-cap":
      return t("knowledge.base.iconGraduationCap");
    case "flask-conical":
      return t("knowledge.base.iconFlask");
    case "code":
      return t("knowledge.base.iconCode");
    case "lightbulb":
      return t("knowledge.base.iconLightbulb");
    case "headset":
      return t("knowledge.base.iconHeadset");
    case "globe":
      return t("knowledge.base.iconGlobe");
    case "inbox":
      return t("knowledge.base.iconInbox");
  }
}

export function KbPresetGlyph(props: { name: string }): JSX.Element {
  if (props.name === KB_ICON_LINK_ID) {
    return <Link2 aria-hidden="true" />;
  }
  const preset = () => normalizeKbIconPreset(props.name);
  return (
    <Switch fallback={<BookOpen aria-hidden="true" />}>
      <Match when={preset() === "database"}>
        <Database aria-hidden="true" />
      </Match>
      <Match when={preset() === "folder"}>
        <Folder aria-hidden="true" />
      </Match>
      <Match when={preset() === "layers"}>
        <Layers aria-hidden="true" />
      </Match>
      <Match when={preset() === "sparkles"}>
        <Sparkles aria-hidden="true" />
      </Match>
      <Match when={preset() === "file-text"}>
        <FileText aria-hidden="true" />
      </Match>
      <Match when={preset() === "briefcase"}>
        <Briefcase aria-hidden="true" />
      </Match>
      <Match when={preset() === "scale"}>
        <Scale aria-hidden="true" />
      </Match>
      <Match when={preset() === "graduation-cap"}>
        <GraduationCap aria-hidden="true" />
      </Match>
      <Match when={preset() === "flask-conical"}>
        <FlaskConical aria-hidden="true" />
      </Match>
      <Match when={preset() === "code"}>
        <Code aria-hidden="true" />
      </Match>
      <Match when={preset() === "lightbulb"}>
        <Lightbulb aria-hidden="true" />
      </Match>
      <Match when={preset() === "headset"}>
        <Headset aria-hidden="true" />
      </Match>
      <Match when={preset() === "globe"}>
        <Globe aria-hidden="true" />
      </Match>
      <Match when={preset() === "inbox"}>
        <Inbox aria-hidden="true" />
      </Match>
    </Switch>
  );
}

export interface BasePresetIconProps {
  name: string;
  iconUrl?: string | undefined;
  alt?: string | undefined;
  size?: KbIconSize | undefined;
  class?: string | undefined;
}

/**
 * Neutral-ink knowledge base icon in three standard sizes (`sm` 24/14, `md` 32/16, `lg` 40/20).
 * Custom `iconUrl` fills the frame with `object-fit: cover` and falls back cleanly on load error.
 */
export function BasePresetIcon(props: BasePresetIconProps): JSX.Element {
  const [imgFailed, setImgFailed] = createSignal(false);

  createEffect(
    () => props.iconUrl,
    () => {
      setImgFailed(false);
    },
  );

  const trimmedUrl = () => {
    const raw = props.iconUrl?.trim();
    return raw && !imgFailed() ? raw : "";
  };

  return (
    <span
      class={cx("kb-ava", props.class)}
      data-size={props.size ?? "md"}
      aria-hidden={trimmedUrl() ? undefined : "true"}
    >
      <Show
        when={trimmedUrl()}
        fallback={
          <Show when={!imgFailed()} fallback={<BookOpen aria-hidden="true" />}>
            <KbPresetGlyph name={props.name} />
          </Show>
        }
      >
        {(url) => <img class="kb-ava-img" src={url()} alt={props.alt ?? ""} onError={() => setImgFailed(true)} />}
      </Show>
    </span>
  );
}

export type DocGlyphKind =
  | "folder"
  | "folder-open"
  | "scan"
  | "spreadsheet"
  | "presentation"
  | "code"
  | "image"
  | "text"
  | "file";

function extensionOf(filename: string): string {
  const dot = filename.lastIndexOf(".");
  return dot >= 0 ? filename.slice(dot + 1).toLowerCase() : "";
}

export function resolveDocGlyphKind(input: {
  filename?: string | undefined;
  mimeType?: string | undefined;
  isDir?: boolean | undefined;
  open?: boolean | undefined;
  status?: KnowledgeDocStatus | undefined;
}): DocGlyphKind {
  if (input.isDir) {
    return input.open ? "folder-open" : "folder";
  }
  if (input.status === "no_text_layer") {
    return "scan";
  }
  const filename = input.filename ?? "";
  const mimeType = input.mimeType ?? "";
  if (isSpreadsheetKnowledgeDocument({ filename, mimeType })) {
    return "spreadsheet";
  }
  if (isImageKnowledgeDocument({ filename, mimeType })) {
    return "image";
  }
  const ext = extensionOf(filename);
  const lowerMime = mimeType.toLowerCase();
  if (PRESENTATION_EXTENSIONS.has(ext) || lowerMime.includes("presentation") || lowerMime.includes("powerpoint")) {
    return "presentation";
  }
  if (CODE_EXTENSIONS.has(ext)) {
    return "code";
  }
  if (
    TEXT_DOC_EXTENSIONS.has(ext) ||
    lowerMime === "application/pdf" ||
    lowerMime.includes("wordprocessingml") ||
    lowerMime.startsWith("text/")
  ) {
    return "text";
  }
  return "file";
}

export interface EntryTypeIconProps {
  doc?: Pick<KnowledgeDocument, "filename" | "mimeType" | "isDir" | "status"> | undefined;
  filename?: string | undefined;
  mimeType?: string | undefined;
  isDir?: boolean | undefined;
  open?: boolean | undefined;
  status?: KnowledgeDocStatus | undefined;
  class?: string | undefined;
}

/** Monochrome document/folder glyph differentiated strictly by silhouette (`--crewbot-text-secondary`). */
export function EntryTypeIcon(props: EntryTypeIconProps): JSX.Element {
  const kind = () =>
    resolveDocGlyphKind({
      filename: props.doc?.filename ?? props.filename,
      mimeType: props.doc?.mimeType ?? props.mimeType,
      isDir: props.doc?.isDir ?? props.isDir,
      open: props.open,
      status: props.doc?.status ?? props.status,
    });

  return (
    <span class={cx("kb-entry-glyph", props.class)} data-glyph={kind()} aria-hidden="true">
      <Switch fallback={<File aria-hidden="true" />}>
        <Match when={kind() === "folder"}>
          <Folder aria-hidden="true" />
        </Match>
        <Match when={kind() === "folder-open"}>
          <FolderOpen aria-hidden="true" />
        </Match>
        <Match when={kind() === "scan"}>
          <ScanText aria-hidden="true" />
        </Match>
        <Match when={kind() === "spreadsheet"}>
          <FileSpreadsheet aria-hidden="true" />
        </Match>
        <Match when={kind() === "presentation"}>
          <Presentation aria-hidden="true" />
        </Match>
        <Match when={kind() === "code"}>
          <FileCode aria-hidden="true" />
        </Match>
        <Match when={kind() === "image"}>
          <Image aria-hidden="true" />
        </Match>
        <Match when={kind() === "text"}>
          <FileText aria-hidden="true" />
        </Match>
      </Switch>
    </span>
  );
}
