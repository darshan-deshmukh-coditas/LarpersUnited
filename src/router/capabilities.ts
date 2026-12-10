/**
 * The capability map in use (M02, spec §4 rule 4): never send a parameter a model doesn't support.
 */
import type { Caps } from "./models.js";

export interface ContentPart {
  type: string;
  text?: string;
  [key: string]: unknown;
}

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | ContentPart[] | null;
  [key: string]: unknown;
}

/** An OpenAI-compatible chat request. */
export interface ChatRequest {
  model: string;
  messages: ChatMessage[];
  tools?: unknown[];
  tool_choice?: unknown;
  response_format?: unknown;
  [key: string]: unknown;
}

/** Roughly how many tokens an image part costs, for the estimate. */
const IMAGE_TOKENS = 800;

/** A copy of `request` without the parameters `caps` says the model can't take. */
export function stripUnsupported(request: ChatRequest, caps: Caps): ChatRequest {
  const out: ChatRequest = { ...request };
  if (!caps.tools) {
    delete out.tools;
    delete out.tool_choice;
  } else if (!caps.toolChoice) {
    delete out.tool_choice;
  }
  if (!caps.jsonMode) delete out.response_format;
  if (!caps.vision) out.messages = request.messages.map(dropImages);
  return out;
}

/** Does any message carry an image part? */
export function hasImages(messages: readonly ChatMessage[]): boolean {
  return messages.some((m) => Array.isArray(m.content) && m.content.some(isImage));
}

/** A rough prompt size: characters / 4, plus a flat cost per image. */
export function estimateTokens(messages: readonly ChatMessage[]): number {
  let chars = 0;
  let images = 0;
  for (const message of messages) {
    if (typeof message.content === "string") chars += message.content.length;
    else if (Array.isArray(message.content)) {
      for (const part of message.content) {
        if (isImage(part)) images += 1;
        else chars += part.text?.length ?? 0;
      }
    }
  }
  return Math.ceil(chars / 4) + images * IMAGE_TOKENS;
}

function isImage(part: ContentPart): boolean {
  return part.type === "image_url" || part.type === "image";
}

function dropImages(message: ChatMessage): ChatMessage {
  if (!Array.isArray(message.content)) return message;
  const parts = message.content.filter((part) => !isImage(part));
  if (parts.length === message.content.length) return message;
  const onlyText = parts.every((part) => part.type === "text");
  return { ...message, content: onlyText ? parts.map((part) => part.text ?? "").join("\n") : parts };
}
