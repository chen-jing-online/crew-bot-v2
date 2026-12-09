/** Brand marks for integrations. The file imports only plain paths, so the public site can use it without the shared UI root. */

import {
  DINGTALK_MARK_PATH,
  FEISHU_BOTTOM_WING_PATH,
  FEISHU_FOLD_SHADOW_PATH,
  FEISHU_TOP_WING_PATH,
  GITHUB_MARK_PATH,
  QQ_MARK_PATH,
  WECOM_MARK_PATH,
} from "@crewbot/brand/connector-mark-shape";
import type { JSX } from "@solidjs/web";

/** GitHub's mark. Lucide has no brand icons, so the path is GitHub's own. */
export function GitHubMark(props: { class?: string | undefined }) {
  return (
    <svg class={props.class} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d={GITHUB_MARK_PATH} />
    </svg>
  );
}

/** The QQ mark, for the same reason. */
export function QQMark(props: { class?: string | undefined }) {
  return (
    <svg class={props.class} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d={QQ_MARK_PATH} />
    </svg>
  );
}

/** The WeCom mark, for the same reason. */
export function WeComMark(props: { class?: string | undefined }) {
  return (
    <svg class={props.class} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d={WECOM_MARK_PATH} />
    </svg>
  );
}

/** The DingTalk mark (Ant Design 1024×1024 scaled precisely to 24×24). */
export function DingTalkMark(props: { class?: string | undefined }) {
  return (
    <svg class={props.class} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <g transform="scale(0.0234375)">
        <path d={DINGTALK_MARK_PATH} />
      </g>
    </svg>
  );
}

/** The Feishu mark (official monochrome wing silhouette on its 256×256 coordinate grid). */
export function FeishuMark(props: { class?: string | undefined }) {
  return (
    <svg class={props.class} viewBox="24 32 212 192" fill="currentColor" aria-hidden="true">
      <path d={FEISHU_TOP_WING_PATH} />
      <path d={FEISHU_BOTTOM_WING_PATH} />
      <path d={FEISHU_FOLD_SHADOW_PATH} opacity="0.72" />
    </svg>
  );
}

const X_MARK_PATH =
  "M17.5 3h3.2l-7 8 8.2 10h-6.4l-5-6.5L4.7 21H1.5l7.5-8.5L1.1 3h6.5l4.5 6 5.4-6Zm-1.1 16h1.8L7.6 4.9H5.7L16.4 19Z";

/** The X mark, for the same reason. The public site footer draws the same path. */
export function XMark(props: { class?: string | undefined }) {
  return (
    <svg class={props.class} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d={X_MARK_PATH} />
    </svg>
  );
}

/**
 * A connector's app icon: its brand color fills the whole square and the mark is on it, as the icon of a
 * catalog app fills its tile. The colors are the Simple Icons brand colors (CC0).
 */
function BrandTile(props: { background: string; children: JSX.Element }) {
  return (
    <svg class="connector-brand-tile" viewBox="-6 -6 36 36" aria-hidden="true">
      <rect x="-6" y="-6" width="36" height="36" fill={props.background} />
      {props.children}
    </svg>
  );
}

export function QQTile() {
  return (
    <BrandTile background="#1EBAFC">
      <path d={QQ_MARK_PATH} fill="#FFFFFF" />
    </BrandTile>
  );
}

export function WeComTile() {
  return (
    <BrandTile background="#2B7CE9">
      <path d={WECOM_MARK_PATH} fill="#FFFFFF" />
    </BrandTile>
  );
}

export function DingTalkTile() {
  return (
    <BrandTile background="#0089FF">
      <g transform="scale(0.0234375)">
        <path d={DINGTALK_MARK_PATH} fill="#FFFFFF" />
      </g>
    </BrandTile>
  );
}

export function FeishuTile() {
  return (
    <svg class="connector-brand-tile" viewBox="0 0 256 256" aria-hidden="true">
      <rect x="0" y="0" width="256" height="256" fill="#FFFFFF" />
      <path d={FEISHU_TOP_WING_PATH} fill="#00D6B9" />
      <path d={FEISHU_BOTTOM_WING_PATH} fill="#3370FF" />
      <path d={FEISHU_FOLD_SHADOW_PATH} fill="#133C9A" />
    </svg>
  );
}

export function GitHubTile() {
  return (
    <BrandTile background="#181717">
      <path d={GITHUB_MARK_PATH} fill="#FFFFFF" />
    </BrandTile>
  );
}
