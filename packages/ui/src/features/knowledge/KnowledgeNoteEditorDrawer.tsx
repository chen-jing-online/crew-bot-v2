import {
  Alert,
  AlertContent,
  AlertDescription,
  AlertIcon,
  Button,
  Dialog,
  Field,
  IconButton,
  Input,
  NativeSelect,
  Spinner,
  Textarea,
  TriangleAlert,
  X,
} from "@crewbot/ui";
import { MarkdownFilePreview } from "@crewbot/ui/features/conversation/MarkdownFilePreview";
import { SlidingTabs } from "@crewbot/ui/sliding-tabs";
import { useText } from "@crewbot/ui/text";
import type { JSX } from "@solidjs/web";
import { createEffect, createMemo, createSignal, Show } from "solid-js";

export type KnowledgeNoteFormat = "md" | "txt";

export interface KnowledgeNoteEditorValues {
  title: string;
  format: KnowledgeNoteFormat;
  content: string;
}

export interface KnowledgeNoteEditorDrawerProps {
  open: boolean;
  mode: "create" | "edit";
  loading?: boolean | undefined;
  initialTitle?: string | undefined;
  initialFormat?: KnowledgeNoteFormat | undefined;
  initialContent?: string | undefined;
  onCancel: () => void;
  onSubmit: (values: KnowledgeNoteEditorValues) => Promise<void>;
  onOpenLink?: ((url: string) => void) | undefined;
}

/**
 * Right slide-out in-app Markdown / plain-text editor drawer.
 * Short-circuits edit saves when title and content are unchanged so reindexing is skipped cleanly.
 */
export function KnowledgeNoteEditorDrawer(props: KnowledgeNoteEditorDrawerProps): JSX.Element {
  const { t, errorMessage } = useText();
  const [title, setTitle] = createSignal("");
  const [format, setFormat] = createSignal<KnowledgeNoteFormat>("md");
  const [content, setContent] = createSignal("");
  const [viewMode, setViewMode] = createSignal<"edit" | "preview">("edit");
  const [saving, setSaving] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);

  createEffect(
    () => ({
      open: props.open,
      initialTitle: props.initialTitle ?? "",
      initialFormat: props.initialFormat ?? "md",
      initialContent: props.initialContent ?? "",
    }),
    ({ open, initialTitle, initialFormat, initialContent }) => {
      if (!open) return;
      setTitle(initialTitle);
      setFormat(initialFormat);
      setContent(initialContent);
      setViewMode("edit");
      setError(null);
      setSaving(false);
    },
  );

  const isDirty = createMemo(() => {
    const trimmedTitle = title().trim();
    if (props.mode === "create") {
      return trimmedTitle.length > 0 || content().length > 0;
    }
    return (
      trimmedTitle !== (props.initialTitle ?? "").trim() ||
      format() !== (props.initialFormat ?? "md") ||
      content() !== (props.initialContent ?? "")
    );
  });

  async function handleSave(): Promise<void> {
    if (!isDirty()) return;
    const trimmedTitle = title().trim();
    if (!trimmedTitle) {
      setError(t("knowledge.editor.titleRequired"));
      return;
    }
    const nextContent = content();
    setSaving(true);
    setError(null);
    try {
      await props.onSubmit({
        title: trimmedTitle,
        format: format(),
        content: nextContent,
      });
    } catch (err) {
      setError(errorMessage(err, t("knowledge.editor.saveFailed")));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog.Root
      open={props.open}
      onOpenChange={(open) => {
        if (!open && !saving()) props.onCancel();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay class="kb-dialog-overlay" />
        <Dialog.Content class="kb-drawer kb-drawer-wide">
          <header class="kb-drawer-header">
            <Dialog.Title as="h2" class="kb-drawer-title">
              {props.mode === "create" ? t("knowledge.editor.createTitle") : t("knowledge.editor.editTitle")}
            </Dialog.Title>
            <Dialog.CloseButton
              as={IconButton}
              variant="ghost"
              size="icon-xs"
              label={t("knowledge.editor.close")}
              disabled={saving()}
            >
              <X aria-hidden="true" />
            </Dialog.CloseButton>
          </header>

          <div class="kb-drawer-body kb-editor-body">
            <Show
              when={!props.loading}
              fallback={
                <div class="kb-centered-state">
                  <Spinner size="md" label={t("knowledge.preview.loading")} />
                </div>
              }
            >
              <div class="kb-editor-meta-row">
                <Field label={t("knowledge.editor.titleLabel")} required class="kb-editor-title-field">
                  <Input
                    value={title()}
                    onValueChange={setTitle}
                    placeholder={t("knowledge.editor.titlePlaceholder")}
                    disabled={saving()}
                  />
                </Field>
                <Show when={props.mode === "create"}>
                  <Field label={t("knowledge.editor.formatLabel")} class="kb-editor-format-field">
                    <NativeSelect
                      value={format()}
                      disabled={saving()}
                      onChange={(event) => {
                        const next = event.currentTarget.value === "txt" ? "txt" : "md";
                        setFormat(next);
                        if (next === "txt") setViewMode("edit");
                      }}
                    >
                      <option value="md">{t("knowledge.editor.formatMd")}</option>
                      <option value="txt">{t("knowledge.editor.formatTxt")}</option>
                    </NativeSelect>
                  </Field>
                </Show>
              </div>

              <div class="kb-editor-toolbar">
                <span class="kb-section-label">{t("knowledge.editor.contentLabel")}</span>
                <Show when={format() === "md"}>
                  <SlidingTabs.Root
                    value={viewMode()}
                    onChange={(next) => setViewMode(next === "preview" ? "preview" : "edit")}
                  >
                    <SlidingTabs.List class="kb-segmented-tabs">
                      <SlidingTabs.Trigger value="edit">{t("knowledge.editor.tabEdit")}</SlidingTabs.Trigger>
                      <SlidingTabs.Trigger value="preview">{t("knowledge.editor.tabPreview")}</SlidingTabs.Trigger>
                    </SlidingTabs.List>
                  </SlidingTabs.Root>
                </Show>
              </div>

              <Show when={error()}>
                {(message) => (
                  <Alert tone="danger" report={false}>
                    <AlertIcon>
                      <TriangleAlert />
                    </AlertIcon>
                    <AlertContent>
                      <AlertDescription>{message()}</AlertDescription>
                    </AlertContent>
                  </Alert>
                )}
              </Show>

              <div class="kb-editor-stage">
                <Show
                  when={format() === "md" && viewMode() === "preview"}
                  fallback={
                    <Textarea
                      class="kb-editor-textarea"
                      value={content()}
                      onValueChange={setContent}
                      placeholder={t("knowledge.editor.contentPlaceholder")}
                      aria-label={t("knowledge.editor.contentLabel")}
                      disabled={saving()}
                    />
                  }
                >
                  <div class="kb-editor-preview-pane">
                    <Show
                      when={content().trim().length > 0}
                      fallback={<p class="kb-muted-copy">{t("knowledge.editor.previewEmpty")}</p>}
                    >
                      <MarkdownFilePreview
                        class="kb-preview-markdown"
                        renderedClass="message-markdown"
                        statusClass="kb-preview-status"
                        truncatedClass="kb-preview-truncated"
                        body={content()}
                        agents={[]}
                        onSelectAgent={() => undefined}
                        onOpenLink={(url) => props.onOpenLink?.(url)}
                        onOpenSharedFile={() => undefined}
                      />
                    </Show>
                  </div>
                </Show>
              </div>
            </Show>
          </div>

          <footer class="kb-drawer-footer">
            <Button variant="secondary" type="button" disabled={saving()} onClick={props.onCancel}>
              {t("common.cancel")}
            </Button>
            <Button
              variant="default"
              type="button"
              loading={saving()}
              disabled={props.loading || saving() || !isDirty()}
              onClick={() => void handleSave()}
            >
              {t("knowledge.editor.save")}
            </Button>
          </footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
