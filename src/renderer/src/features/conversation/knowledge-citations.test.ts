import type { KnowledgeCitation } from "@crewbot/contracts/knowledge";
import {
  buildKnowledgeCitationStripItems,
  citationPageRange,
  parseKnowledgeCitationSegments,
  sanitizeStreamingKnowledgeText,
  stripIncompleteCitationTail,
} from "@crewbot/ui/features/conversation/knowledge-citations";
import { describe, expect, it } from "vitest";

function sampleCitation(overrides: Partial<KnowledgeCitation> = {}): KnowledgeCitation {
  return {
    index: 1,
    chunkId: "chk_alpha_1",
    kbId: "kb_handbook",
    kbName: "Employee Handbook",
    docId: "doc_leave_policy",
    docTitle: "Leave Policy.pdf",
    pageStart: 3,
    pageEnd: 3,
    headingPath: "Annual Leave > Carryover",
    snippet: "Employees may carry over up to 5 unused vacation days.",
    ...overrides,
  };
}

describe("knowledge-citations streaming anti-flicker & parser", () => {
  it("strips partial trailing [cite:... prefixes while streaming without touching normal text", () => {
    const prefixes = ["[", "[c", "[ci", "[cit", "[cite", "[cite:", "[cite: ", "[cite:chk_123", "[cite:chk_123 "];
    for (const prefix of prefixes) {
      expect(stripIncompleteCitationTail(`Answer body.${prefix}`)).toBe("Answer body.");
    }
    // Completed or non-citation brackets are left intact.
    expect(stripIncompleteCitationTail("Web link [1]")).toBe("Web link [1]");
    expect(stripIncompleteCitationTail("Link [Click here](https://example.com)")).toBe(
      "Link [Click here](https://example.com)",
    );
    expect(stripIncompleteCitationTail("Not cite [ch")).toBe("Not cite [ch");
  });

  it("hides both trailing incomplete fragments and unverified [cite:<id>] markers during streaming", () => {
    expect(sanitizeStreamingKnowledgeText("Carryover is 5 days [cite:chk_alpha_1] and more [cite:chk_", true)).toBe(
      "Carryover is 5 days  and more ",
    );
    // Web citations [1] remain untouched while streaming.
    expect(sanitizeStreamingKnowledgeText("See web [1] and handbook [cite:chk_alpha", true)).toBe(
      "See web [1] and handbook ",
    );
  });

  it("preserves fenced code blocks and inline code spans verbatim", () => {
    const source = [
      "Real cite [cite:chk_alpha_1] and unverified [cite:chk_fake].",
      "",
      "Inline `[cite:chk_fake]` and ``[cite:partial`` stay raw.",
      "",
      "```ts",
      'const example = "[cite:chk_fake] [cite:partial";',
      "```",
      "",
      "~~~md",
      "Tilde fence [cite:chk_fake]",
      "~~~",
    ].join("\n");

    const sanitized = sanitizeStreamingKnowledgeText(source, false, [sampleCitation()]);
    expect(sanitized).toContain("Real cite [cite:chk_alpha_1] and unverified .");
    expect(sanitized).toContain("Inline `[cite:chk_fake]` and ``[cite:partial`` stay raw.");
    expect(sanitized).toContain('const example = "[cite:chk_fake] [cite:partial";');
    expect(sanitized).toContain("Tilde fence [cite:chk_fake]");
  });

  it("keeps unclosed streaming code fences and inline backticks untouched", () => {
    expect(sanitizeStreamingKnowledgeText("```txt\n[cite:chk_123", true)).toBe("```txt\n[cite:chk_123");
    expect(sanitizeStreamingKnowledgeText("Use `[cite:chk_123", true)).toBe("Use `[cite:chk_123");
  });

  it("splits settled text into text runs and verified citation segments while ignoring web [1]", () => {
    const first = sampleCitation({ index: 1, chunkId: "chk_1" });
    const second = sampleCitation({ index: 2, chunkId: "chk_2", pageStart: 5, pageEnd: 6 });

    const segments = parseKnowledgeCitationSegments(
      "Policy [1] allows 5 days[cite:chk_1], except [cite:chk_missing] contractors[cite: chk_2 ].",
      [first, second],
    );

    expect(segments).toEqual([
      { kind: "text", text: "Policy [1] allows 5 days" },
      { kind: "citation", citation: first, raw: "[cite:chk_1]" },
      { kind: "text", text: ", except  contractors" },
      { kind: "citation", citation: second, raw: "[cite: chk_2 ]" },
      { kind: "text", text: "." },
    ]);
  });

  it("deduplicates bottom strip items by document and page range in first-appearance order", () => {
    const c1 = sampleCitation({ index: 2, chunkId: "chk_b", docId: "doc_1", pageStart: 4, pageEnd: 4 });
    const c2 = sampleCitation({ index: 1, chunkId: "chk_a", docId: "doc_1", pageStart: 4, pageEnd: 4 });
    const c3 = sampleCitation({ index: 3, chunkId: "chk_c", docId: "doc_1", pageStart: 7, pageEnd: 8 });
    const c4 = sampleCitation({ index: 4, chunkId: "chk_d", docId: "doc_2", pageStart: null, pageEnd: null });

    const strip = buildKnowledgeCitationStripItems([c1, c2, c3, c4]);
    expect(strip).toHaveLength(3);
    expect(strip[0]).toMatchObject({
      key: "doc_1:4-4",
      index: 1,
      indices: [1, 2],
      chunkIds: ["chk_a", "chk_b"],
    });
    expect(strip[1]).toMatchObject({
      key: "doc_1:7-8",
      index: 3,
      indices: [3],
      chunkIds: ["chk_c"],
    });
    expect(strip[2]).toMatchObject({
      key: "doc_2:all",
      index: 4,
      indices: [4],
      chunkIds: ["chk_d"],
    });
  });

  it("normalizes page ranges and ignores invalid page values", () => {
    expect(citationPageRange({ pageStart: 2, pageEnd: 4 })).toEqual({ start: 2, end: 4 });
    expect(citationPageRange({ pageStart: 5, pageEnd: 3 })).toEqual({ start: 5, end: 5 });
    expect(citationPageRange({ pageStart: 5, pageEnd: null })).toEqual({ start: 5, end: 5 });
    expect(citationPageRange({ pageStart: 0, pageEnd: 2 })).toBeNull();
    expect(citationPageRange({ pageStart: null, pageEnd: null })).toBeNull();
  });
});
