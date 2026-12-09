import type { SkillCategory } from "@crewbot/contracts/ipc";
import type { AppTextKey } from "@crewbot/i18n";
import type { JSX } from "@solidjs/web";
import { DingTalkTile, FeishuTile, GitHubTile, QQTile, WeComTile } from "../settings/brand-marks";
import type { ConnectorId } from "./connectors";

export interface ConnectorListing {
  title: AppTextKey;
  /** The line under the name on a Marketplace card. */
  tagline: AppTextKey;
  /** The Marketplace category. */
  category: SkillCategory;
  /** The app icon: the brand color fills the square, as the icon of a catalog app does. */
  Mark: () => JSX.Element;
}

/** What each connector is called and how it looks, on every screen that lists it. */
export const CONNECTOR_LISTINGS: Readonly<Record<ConnectorId, ConnectorListing>> = {
  feishu: {
    title: "connector.feishu.title",
    tagline: "marketplace.app.feishuTagline",
    category: "productivity",
    Mark: () => <FeishuTile />,
  },
  dingtalk: {
    title: "connector.dingtalk.title",
    tagline: "marketplace.app.dingtalkTagline",
    category: "productivity",
    Mark: () => <DingTalkTile />,
  },
  wecom: {
    title: "connector.wecom.title",
    tagline: "marketplace.app.wecomTagline",
    category: "productivity",
    Mark: () => <WeComTile />,
  },
  qq: {
    title: "connector.qq.title",
    tagline: "marketplace.app.qqTagline",
    category: "productivity",
    Mark: () => <QQTile />,
  },
  github: {
    title: "connector.github.title",
    tagline: "marketplace.app.githubTagline",
    category: "coding",
    Mark: () => <GitHubTile />,
  },
};
