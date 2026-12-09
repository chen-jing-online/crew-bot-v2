// @vitest-environment node

import { type KbBuildPlan, parseApplyBuildPlanInput, parseKbBuildPlan } from "@crewbot/contracts/knowledge-builder";
import { describe, expect, it } from "vitest";
import { redactStringsForLlm, redactTextForLlm } from "./kb-pii-redact";

function createValidPlan(): KbBuildPlan {
  return {
    planId: "plan_valid_001",
    scanSessionId: "scan_session_001",
    summary: "Organize engineering specs and HR handbooks into two knowledge bases.",
    bases: [
      {
        refId: "base_eng",
        target: {
          mode: "create",
          name: "Engineering Docs",
          description: "Architecture and SOPs",
          embeddingMode: "local_onnx",
          chunkSize: 600,
          chunkOverlap: 100,
        },
        mountAgentIds: ["agent_eng_lead"],
      },
      {
        refId: "base_hr",
        target: {
          mode: "existing",
          kbId: "kb_hr_existing",
        },
      },
    ],
    items: [
      {
        fileRefId: "fref_alpha_001",
        targetBaseRef: "base_eng",
        folderPath: "architecture/backend",
        title: "Service Overview.md",
      },
      {
        fileRefId: "fref_beta_002",
        targetBaseRef: "base_hr",
        folderPath: "",
        title: "Draft Notes.md",
        exclude: true,
      },
    ],
    recommendedVerifyQueries: ["How does service discovery work?"],
  };
}

describe("kb-pii-redact", () => {
  it("redacts 18-digit and 15-digit Chinese resident ID cards without false-flagging invalid dates or other numbers", () => {
    const id18UpperX = "11010519900307881X";
    const id18LowerX = "44030119881225123x";
    const id15Legacy = "110105750615201";

    const res18 = redactTextForLlm(`申请人身份证号：${id18UpperX}，配偶：${id18LowerX}`);
    expect(res18.text).toBe("申请人身份证号：[REDACTED_ID_CARD]，配偶：[REDACTED_ID_CARD]");
    expect(res18.redactedCount).toBe(2);
    expect(res18.redactedKinds).toEqual(["cn_id_card_18"]);

    const res15 = redactTextForLlm(`旧版证件：${id15Legacy}`);
    expect(res15.text).toBe("旧版证件：[REDACTED_ID_CARD]");
    expect(res15.redactedCount).toBe(1);
    expect(res15.redactedKinds).toEqual(["cn_id_card_15"]);

    // Non-date / out-of-range calendar dates and wrong digit lengths must NOT be redacted
    const safeText = [
      "无效月份：11010519901307881X",
      "无效月份纯数字非Luhn：110105199013078813",
      "无效闰日：110105199002298812",
      "无效日期15位：110105750431201",
      "17位数字：11010519900307881",
      "19位非Luhn编号：1101051990030788123",
      "订单号：990000123456",
    ].join(" | ");
    const safeRes = redactTextForLlm(safeText);
    expect(safeRes.text).toBe(safeText);
    expect(safeRes.redactedCount).toBe(0);
    expect(safeRes.redactedKinds).toEqual([]);
  });

  it("redacts 11-digit mainland mobile numbers with and without +86 / 86- prefixes", () => {
    const res = redactTextForLlm("联系手机：13800138000，备用：+86 18612345678，值班：86-19987654321");
    expect(res.text).toBe("联系手机：[REDACTED_PHONE]，备用：[REDACTED_PHONE]，值班：[REDACTED_PHONE]");
    expect(res.redactedCount).toBe(3);
    expect(res.redactedKinds).toEqual(["cn_mobile"]);

    const nonPhones = "工号10086，短号1380013800，非13-19开头12800138000，12位数字138001380001";
    const nonPhoneRes = redactTextForLlm(nonPhones);
    expect(nonPhoneRes.text).toBe(nonPhones);
    expect(nonPhoneRes.redactedCount).toBe(0);
    expect(nonPhoneRes.redactedKinds).toEqual([]);
  });

  it("redacts hyphenated and space-grouped mainland mobile numbers (3-4-4 format)", () => {
    const res = redactTextForLlm("联系：138-0013-8000，备用：139 1234 5678，国际：+86 186-1234-5678");
    expect(res.text).toBe("联系：[REDACTED_PHONE]，备用：[REDACTED_PHONE]，国际：[REDACTED_PHONE]");
    expect(res.redactedCount).toBe(3);
    expect(res.redactedKinds).toEqual(["cn_mobile"]);
  });

  it("redacts Luhn-valid 16-to-19-digit bank cards (plain and space/dash-grouped) and skips non-Luhn numbers", () => {
    const card16Plain = "4000000000000002";
    const card16Space = "4111 1111 1111 1111";
    const card19Dash = "4000-0000-0000-0000-006";

    const res = redactTextForLlm(`主卡：${card16Plain}；副卡：${card16Space}；对公：${card19Dash}`);
    expect(res.text).toBe("主卡：[REDACTED_BANK_CARD]；副卡：[REDACTED_BANK_CARD]；对公：[REDACTED_BANK_CARD]");
    expect(res.redactedCount).toBe(3);
    expect(res.redactedKinds).toEqual(["bank_card"]);

    const nonLuhnOrMixed = [
      "非Luhn16位：4000000000000003",
      "非Luhn19位：4000-0000-0000-0000-007",
      "全同数字：0000000000000000",
      "混用分隔符：4111 1111-1111 1111",
      "15位非Luhn：123456789012345",
    ].join(" | ");
    const safeRes = redactTextForLlm(nonLuhnOrMixed);
    expect(safeRes.text).toBe(nonLuhnOrMixed);
    expect(safeRes.redactedCount).toBe(0);
    expect(safeRes.redactedKinds).toEqual([]);
  });

  it("redacts emails and API keys/tokens (sk-, AIza, ghp_, Bearer) with accurate counts and kinds", () => {
    const email = "alice.zhang@example-corp.cn";
    const openAiKey = "sk-proj1234567890abcdef";
    const googleKey = "AIzaSyD1234567890abcdefghijklmnopqr";
    const githubPat = "ghp_1234567890abcdefghijklmnopqr";
    const bearer = "Bearer tok_1234567890abcdef";

    const emailRes = redactTextForLlm(`联系邮箱：${email}`);
    expect(emailRes.text).toBe("联系邮箱：[REDACTED_EMAIL]");
    expect(emailRes.redactedCount).toBe(1);
    expect(emailRes.redactedKinds).toEqual(["email"]);

    const secretInput = `key1=${openAiKey} key2=${googleKey} key3=${githubPat} auth="${bearer}"`;
    const secretRes = redactTextForLlm(secretInput);
    expect(secretRes.text).not.toContain(openAiKey);
    expect(secretRes.text).not.toContain(googleKey);
    expect(secretRes.text).not.toContain(githubPat);
    expect(secretRes.text).not.toContain("tok_1234567890abcdef");
    expect(secretRes.redactedCount).toBeGreaterThanOrEqual(4);
    expect(secretRes.redactedKinds).toContain("api_key_or_secret");
  });

  it("recursively redacts nested DTOs in redactStringsForLlm without mutating input", () => {
    const original = {
      sessionId: "scan_01",
      count: 42,
      active: true,
      note: null,
      samples: [
        {
          fileRefId: "fref_doc_001",
          excerpt: "负责人 13912345678，邮箱 bob@acme.io，卡号 4111 1111 1111 1111",
          toc: [{ title: "身份证 11010519900307881X 与密钥 sk-secret1234567890", level: 1 }],
        },
      ],
    };
    const snapshot = JSON.stringify(original);

    const redacted = redactStringsForLlm(original);
    expect(JSON.stringify(original)).toBe(snapshot);

    expect(redacted.value.count).toBe(42);
    expect(redacted.value.active).toBe(true);
    expect(redacted.value.note).toBeNull();
    expect(redacted.value.samples[0]?.excerpt).toBe(
      "负责人 [REDACTED_PHONE]，邮箱 [REDACTED_EMAIL]，卡号 [REDACTED_BANK_CARD]",
    );
    expect(redacted.value.samples[0]?.toc[0]?.title).not.toContain("11010519900307881X");
    expect(redacted.value.samples[0]?.toc[0]?.title).not.toContain("sk-secret1234567890");
    expect(redacted.value.samples[0]?.toc[0]?.title).toContain("[REDACTED_ID_CARD]");
    expect(redacted.redactedCount).toBe(5);
    expect(redacted.redactedKinds).toEqual(
      expect.arrayContaining(["cn_mobile", "email", "bank_card", "cn_id_card_18", "api_key_or_secret"]),
    );

    const emptyRes = redactTextForLlm("");
    expect(emptyRes).toEqual({ text: "", redactedCount: 0, redactedKinds: [] });
  });
});

describe("parseKbBuildPlan & parseApplyBuildPlanInput strictness", () => {
  it("accepts a valid KbBuildPlan and ApplyBuildPlanInput with top-level externalChannelAllowlist", () => {
    const plan = createValidPlan();
    const parsedPlan = parseKbBuildPlan(plan);
    expect(parsedPlan.planId).toBe(plan.planId);
    expect(parsedPlan.items).toHaveLength(2);

    const parsedApply = parseApplyBuildPlanInput({
      plan,
      externalChannelAllowlist: [
        {
          channelId: "oc_feishu_12345",
          channelType: "feishu_group",
          displayName: "Engineering Channel",
          targetBaseRefs: ["base_eng"],
        },
      ],
    });
    expect(parsedApply.plan.planId).toBe(plan.planId);
    expect(parsedApply.externalChannelAllowlist).toHaveLength(1);
    expect(parsedApply.externalChannelAllowlist?.[0]?.channelType).toBe("feishu_group");
  });

  it("rejects unknown keys on plan, base entry, target, item, apply input, and allowlist entry", () => {
    const planWithExtra = { ...createValidPlan(), extraFlag: true };
    expect(() => parseKbBuildPlan(planWithExtra)).toThrow(/Unknown key/);

    const basePlan = createValidPlan();
    const baseWithExtra = {
      ...basePlan,
      bases: [{ ...basePlan.bases[0], unexpected: 1 }, ...basePlan.bases.slice(1)],
    };
    expect(() => parseKbBuildPlan(baseWithExtra)).toThrow(/Unknown key/);

    const firstTargetBase = basePlan.bases[0];
    if (firstTargetBase) {
      const targetWithExtra = {
        ...basePlan,
        bases: [
          { ...firstTargetBase, target: { ...firstTargetBase.target, unknownTargetProp: "x" } },
          ...basePlan.bases.slice(1),
        ],
      };
      expect(() => parseKbBuildPlan(targetWithExtra)).toThrow(/Unknown key/);
    }

    const itemWithExtra = {
      ...basePlan,
      items: [{ ...basePlan.items[0], extraField: "nope" }, ...basePlan.items.slice(1)],
    };
    expect(() => parseKbBuildPlan(itemWithExtra)).toThrow(/Unknown key/);

    expect(() =>
      parseApplyBuildPlanInput({
        plan: createValidPlan(),
        unknownTopLevel: true,
      }),
    ).toThrow(/Unknown key/);

    expect(() =>
      parseApplyBuildPlanInput({
        plan: createValidPlan(),
        externalChannelAllowlist: [
          {
            channelId: "ch_1",
            channelType: "dingtalk_group",
            targetBaseRefs: ["base_eng"],
            extraProp: "bad",
          },
        ],
      }),
    ).toThrow(/Unknown key/);
  });

  it("rejects path fields and external channel fields at any nesting depth inside KbBuildPlan", () => {
    for (const pathKey of ["path", "filePath", "rootPath", "sourcePath", "absolutePath", "absPath", "localPath"]) {
      const basePlan = createValidPlan();
      const planWithPath = {
        ...basePlan,
        items: [{ ...basePlan.items[0], [pathKey]: "/etc/passwd" }, ...basePlan.items.slice(1)],
      };
      expect(() => parseKbBuildPlan(planWithPath)).toThrow(/Forbidden filesystem path key/);
    }

    for (const channelKey of [
      "feishu",
      "dingtalk",
      "wecom",
      "qq",
      "channelBindings",
      "channelPolicies",
      "externalChannelAllowlist",
      "channels",
      "channelId",
      "channelType",
    ]) {
      const basePlan = createValidPlan();
      const planWithChannel = {
        ...basePlan,
        bases: [{ ...basePlan.bases[0], [channelKey]: ["oc_123"] }, ...basePlan.bases.slice(1)],
      };
      expect(() => parseKbBuildPlan(planWithChannel)).toThrow(/Forbidden external channel key/);
    }
  });

  it("rejects invalid fileRefId, folderPath, title, unknown targetBaseRef, and desktop_channel allowlist", () => {
    const badFref = createValidPlan();
    if (badFref.items[0]) {
      badFref.items[0] = { ...badFref.items[0], fileRefId: "bad_id" };
    }
    expect(() => parseKbBuildPlan(badFref)).toThrow(/fileRefId/);

    for (const badFolder of ["../secret", "/leading", "\\win", "a\\b", "C:drive", "a//b", "a/./b"]) {
      const plan = createValidPlan();
      if (plan.items[0]) {
        plan.items[0] = { ...plan.items[0], folderPath: badFolder };
      }
      expect(() => parseKbBuildPlan(plan)).toThrow(/folderPath/);
    }

    for (const badTitle of ["", "   ", "a/b.md", "a\\b.md", "..", "doc:1.md", "."]) {
      const plan = createValidPlan();
      if (plan.items[0]) {
        plan.items[0] = { ...plan.items[0], title: badTitle };
      }
      expect(() => parseKbBuildPlan(plan)).toThrow(/title/);
    }

    const unknownBaseRef = createValidPlan();
    if (unknownBaseRef.items[0]) {
      unknownBaseRef.items[0] = { ...unknownBaseRef.items[0], targetBaseRef: "base_missing" };
    }
    expect(() => parseKbBuildPlan(unknownBaseRef)).toThrow(/Unknown targetBaseRef/);

    expect(() =>
      parseApplyBuildPlanInput({
        plan: createValidPlan(),
        externalChannelAllowlist: [
          {
            channelId: "desktop_main",
            channelType: "desktop_channel",
            targetBaseRefs: ["base_eng"],
          },
        ],
      }),
    ).toThrow(/desktop_channel/);

    expect(() =>
      parseApplyBuildPlanInput({
        plan: createValidPlan(),
        externalChannelAllowlist: [
          {
            channelId: "ch_feishu",
            channelType: "feishu_group",
            targetBaseRefs: ["base_nonexistent"],
          },
        ],
      }),
    ).toThrow(/Unknown targetBaseRef/);
  });

  it("blocks prototype keys, nested forbidden keys in arrays/target, and mixed-case sneaky keys in KbBuildPlan", () => {
    const valid = createValidPlan();
    const protoTop = JSON.parse(
      JSON.stringify({
        ...valid,
        __proto__: { path: "/etc/passwd" },
      }),
    );
    const protoInJson = JSON.parse(
      `{"planId":"p1","scanSessionId":"s1","summary":"s","bases":[{"refId":"b1","target":{"mode":"create","name":"KB"}}],"items":[],"recommendedVerifyQueries":[],"__proto__":{"path":"/etc/passwd"}}`,
    );
    expect(() => parseKbBuildPlan(protoTop)).not.toThrow();
    expect(() => parseKbBuildPlan(protoInJson)).toThrow(/Forbidden filesystem path key/);

    const protoInTarget = JSON.parse(
      `{"planId":"p1","scanSessionId":"s1","summary":"s","bases":[{"refId":"b1","target":{"mode":"create","name":"KB","__proto__":{"feishu":["oc_1"]}}}],"items":[],"recommendedVerifyQueries":[]}`,
    );
    expect(() => parseKbBuildPlan(protoInTarget)).toThrow(/Forbidden external channel key/);

    const nestedArrayAttack = {
      ...valid,
      bases: [
        {
          refId: "base_eng",
          target: { mode: "create", name: "Engineering" },
          mountAgentIds: ["agent_1"],
          nested: [{ absPath: "/etc/shadow" }],
        },
      ],
    };
    expect(() => parseKbBuildPlan(nestedArrayAttack)).toThrow(/Forbidden filesystem path key/);

    for (const sneakyKey of ["Path", "FILE_PATH", "AbsPath", "Feishu", "WeCom", "QQ", "channel_id", "source_path"]) {
      expect(() => parseKbBuildPlan({ ...valid, [sneakyKey]: "x" })).toThrow(/Unknown key/);
    }

    for (const traversalFolder of ["a/../b", "./", "./docs", ".", "..", "\\\\server\\share", "//server/share"]) {
      const plan = createValidPlan();
      if (plan.items[0]) {
        plan.items[0] = { ...plan.items[0], folderPath: traversalFolder };
      }
      expect(() => parseKbBuildPlan(plan)).toThrow(/folderPath/);
    }
  });
});
