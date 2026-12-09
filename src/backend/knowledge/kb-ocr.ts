import type { KnowledgeOcrMode } from "@crewbot/contracts/knowledge";
import { isDynamicRecord, isString } from "@crewbot/contracts/runtime-values";

export const OCR_PROMPT =
  "Transcribe all visible text in this image exactly. Preserve reading order, headings, lists, and table rows. Return only the transcription, without commentary.";

/**
 * Refusals from a remote vision model that failed to receive or inspect the image are short and
 * directed at the caller. Requiring both a short response and a refusal phrasing avoids false
 * positives on real pages that merely discuss uploading images.
 */
export const OCR_REFUSAL_MAX_CHARS = 400;

const OCR_REFUSAL_RE = new RegExp(
  [
    "no image (?:was |is |has been )?(?:attached|provided|found|received|included)",
    "(?:don'?t|do not|can'?t|cannot|unable to|didn'?t)\\s+(?:see|find|detect|receive|locate|read|recognize)[^.\\n]{0,30}(?:image|picture|photo|scan|attachment)",
    "please (?:attach|upload|provide|send|share)[^.\\n]{0,40}(?:image|picture|photo|scan|attachment|file)",
    "as an ai\\b[^.\\n]{0,60}(?:cannot|can'?t|unable to)[^.\\n]{0,40}(?:see|view|read|process|recognize)",
    "(?:未|没有)(?:收到|看到|检测到|获取到|附带)[^。\\n]{0,12}(?:图片|图像|照片|附件|扫描件)",
    "(?:无法|不能)(?:查看|看到|识别|读取|处理)[^。\\n]{0,16}(?:图片|图像|照片|附件|文字|内容)",
    "请(?:上传|提供|重新上传|发送|附上)[^。\\n]{0,12}(?:图片|图像|照片|附件|文件)",
    "作为(?:一个|一名)?\\s*(?:AI|人工智能)[^。\\n]{0,24}(?:无法|不能)[^。\\n]{0,16}(?:查看|看到|识别|读取)",
  ].join("|"),
  "i",
);

/** Returns `true` when remote Vision OCR output is a model refusal rather than source text. */
export function isOcrNoImageRefusal(text: string): boolean {
  const stripped = text.trim();
  if (!stripped || stripped.length > OCR_REFUSAL_MAX_CHARS) {
    return false;
  }
  return OCR_REFUSAL_RE.test(stripped);
}

export interface RemoteVisionOcrConfig {
  mode: KnowledgeOcrMode;
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs?: number | undefined;
}

export interface OcrFetchRequestInit {
  method: "POST";
  headers: Record<string, string>;
  body: string;
  signal?: AbortSignal | undefined;
}

export interface OcrFetchResponseLike {
  ok: boolean;
  status: number;
  text(): Promise<string>;
}

export type OcrFetchFn = (url: string, init: OcrFetchRequestInit) => Promise<OcrFetchResponseLike>;

export interface OcrPageResult {
  text: string;
  rejectedAsRefusal: boolean;
  warning: string | null;
}

function normalizeChatCompletionsUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, "");
  if (trimmed.endsWith("/chat/completions")) return trimmed;
  return `${trimmed}/chat/completions`;
}

function extractChatCompletionPayload(parsed: unknown): string {
  if (!isDynamicRecord(parsed) || !Array.isArray(parsed.choices) || parsed.choices.length === 0) {
    return "";
  }
  const first = parsed.choices[0];
  if (!isDynamicRecord(first) || !isDynamicRecord(first.message)) {
    return "";
  }
  const content = first.message.content;
  if (isString(content)) return content;
  if (Array.isArray(content)) {
    const parts: string[] = [];
    for (const part of content) {
      if (isDynamicRecord(part) && isString(part.text)) {
        parts.push(part.text);
      }
    }
    return parts.join("\n");
  }
  return "";
}

function extractChatCompletionText(rawBody: string): string {
  return extractChatCompletionPayload(JSON.parse(rawBody));
}

export function isRemoteVisionOcrConfigured(config: RemoteVisionOcrConfig): boolean {
  return config.mode === "remote_vision" && config.baseUrl.trim().length > 0 && config.model.trim().length > 0;
}

/**
 * Runs remote Vision OCR against an OpenAI-compatible `/chat/completions` endpoint with built-in
 * anti-refusal pollution guardrails.
 */
export async function runRemoteVisionOcr(input: {
  imageBytes: Uint8Array;
  mimeType: string;
  config: RemoteVisionOcrConfig;
  fetchFn?: OcrFetchFn | undefined;
}): Promise<OcrPageResult> {
  if (!isRemoteVisionOcrConfigured(input.config)) {
    return { text: "", rejectedAsRefusal: false, warning: "Remote vision OCR is disabled or unconfigured." };
  }

  const endpoint = normalizeChatCompletionsUrl(input.config.baseUrl);
  const encoded = Buffer.from(input.imageBytes).toString("base64");
  const timeoutMs = input.config.timeoutMs ?? 60_000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref?.();

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (input.config.apiKey.trim()) {
    headers.Authorization = `Bearer ${input.config.apiKey.trim()}`;
  }

  const body = JSON.stringify({
    model: input.config.model.trim(),
    temperature: 0,
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: OCR_PROMPT },
          {
            type: "image_url",
            image_url: {
              url: `data:${input.mimeType};base64,${encoded}`,
            },
          },
        ],
      },
    ],
  });

  const doFetch: OcrFetchFn =
    input.fetchFn ??
    ((url, init) =>
      fetch(url, {
        method: init.method,
        headers: init.headers,
        body: init.body,
        signal: init.signal,
      }));

  try {
    const response = await doFetch(endpoint, {
      method: "POST",
      headers,
      body,
      signal: controller.signal,
    });
    const raw = await response.text();
    if (!response.ok) {
      throw new Error(`Remote vision OCR failed with HTTP ${response.status}.`);
    }
    const text = extractChatCompletionText(raw).trim();
    if (!text) {
      return { text: "", rejectedAsRefusal: false, warning: null };
    }
    if (isOcrNoImageRefusal(text)) {
      return {
        text: "",
        rejectedAsRefusal: true,
        warning: "Remote vision OCR returned a refusal response; discarded to prevent index pollution.",
      };
    }
    return { text, rejectedAsRefusal: false, warning: null };
  } finally {
    clearTimeout(timer);
  }
}
