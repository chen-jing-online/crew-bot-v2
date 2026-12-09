import { afterEach, describe, expect, it } from "vitest";
import { applyAppFonts, interfaceFontStack, isChineseFontFamily } from "./app-fonts";

describe("app-fonts Chinese interface font Latin fallback", () => {
  afterEach(() => {
    document.documentElement.style.removeProperty("--crewbot-font-sans");
    document.documentElement.style.removeProperty("--crewbot-font-mono");
  });

  it("detects localized Chinese font names containing Han characters", () => {
    for (const font of ["黑体", "宋体", "微软雅黑", "仿宋", "楷体", "思源黑体", "苹方-简", "等线"]) {
      expect(isChineseFontFamily(font), font).toBe(true);
    }
  });

  it("detects known Romanized Chinese font names and variants case-insensitively", () => {
    for (const font of [
      "SimHei",
      "simsun",
      "SimSun-ExtB",
      "NSimSun",
      "FangSong",
      "FangSong_GB2312",
      "KaiTi",
      "DengXian",
      "DengXian Light",
      "Microsoft YaHei",
      "Microsoft YaHei UI",
      "PingFang SC",
      "Noto Sans SC",
      "Source Han Sans CN",
      "STHeiti",
    ]) {
      expect(isChineseFontFamily(font), font).toBe(true);
    }
  });

  it("does not treat Latin/English fonts as Chinese fonts", () => {
    for (const font of ["Inter", "Segoe UI", "Roboto", "Georgia", "SF Pro Text", "IBM Plex Sans", "Helvetica Neue"]) {
      expect(isChineseFontFamily(font), font).toBe(false);
    }
  });

  it("prepends default Latin UI fonts before Chinese interface fonts and leaves English fonts intact", () => {
    expect(interfaceFontStack("黑体")).toBe('"Inter Variable", "Segoe UI", "黑体", var(--crewbot-font-sans-default)');
    expect(interfaceFontStack("SimHei")).toBe(
      '"Inter Variable", "Segoe UI", "SimHei", var(--crewbot-font-sans-default)',
    );
    expect(interfaceFontStack("Georgia")).toBe('"Georgia", var(--crewbot-font-sans-default)');
  });

  it("applies --crewbot-font-sans with Latin fallback for Chinese fonts and leaves --crewbot-font-mono unchanged", () => {
    applyAppFonts({ interfaceFont: "黑体", codeFont: "JetBrains Mono" });
    expect(document.documentElement.style.getPropertyValue("--crewbot-font-sans")).toBe(
      '"Inter Variable", "Segoe UI", "黑体", var(--crewbot-font-sans-default)',
    );
    expect(document.documentElement.style.getPropertyValue("--crewbot-font-mono")).toBe(
      '"JetBrains Mono", var(--crewbot-font-mono-default)',
    );

    applyAppFonts({ interfaceFont: "Roboto", codeFont: null });
    expect(document.documentElement.style.getPropertyValue("--crewbot-font-sans")).toBe(
      '"Roboto", var(--crewbot-font-sans-default)',
    );
    expect(document.documentElement.style.getPropertyValue("--crewbot-font-mono")).toBe("");

    applyAppFonts({ interfaceFont: null, codeFont: null });
    expect(document.documentElement.style.getPropertyValue("--crewbot-font-sans")).toBe("");
  });
});
