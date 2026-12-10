import { describe, expect, it } from "vitest";
import { estimateTokens, hasImages, stripUnsupported, type ChatRequest } from "./capabilities.js";

const FULL = { tools: true, vision: true, toolChoice: true, jsonMode: true };
const NONE = { tools: false, vision: false, toolChoice: false, jsonMode: false };

function request(): ChatRequest {
  return {
    model: "m",
    temperature: 0.2,
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: "what is this" },
          { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } },
        ],
      },
    ],
    tools: [{ type: "function", function: { name: "ping" } }],
    tool_choice: "required",
    response_format: { type: "json_object" },
  };
}

describe("stripUnsupported (M02.T09)", () => {
  it("removes tools, tool_choice, response_format and image parts for a model without the caps", () => {
    const out = stripUnsupported(request(), NONE);
    expect(out).not.toHaveProperty("tools");
    expect(out).not.toHaveProperty("tool_choice");
    expect(out).not.toHaveProperty("response_format");
    expect(out.messages[0]?.content).toBe("what is this");
    expect(out.temperature).toBe(0.2);
  });

  it("keeps tools but drops tool_choice when only toolChoice is missing", () => {
    const out = stripUnsupported(request(), { ...FULL, toolChoice: false });
    expect(out.tools).toBeDefined();
    expect(out).not.toHaveProperty("tool_choice");
    expect(out.response_format).toBeDefined();
  });

  it("leaves a fully capable request alone, and never mutates the input", () => {
    const input = request();
    expect(stripUnsupported(input, FULL)).toEqual(input);
    stripUnsupported(input, NONE);
    expect(input.tools).toBeDefined();
    expect(hasImages(input.messages)).toBe(true);
  });
});

describe("estimateTokens", () => {
  it("is characters / 4, with a flat cost per image", () => {
    expect(estimateTokens([{ role: "user", content: "x".repeat(400) }])).toBe(100);
    expect(estimateTokens(request().messages)).toBeGreaterThan(800);
  });
});
