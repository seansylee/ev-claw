import { z } from "zod";
import { tool } from "@anthropic-ai/claude-agent-sdk";
import { insertNote, listNotes } from "../../db/repositories/memoryNotes.js";

function text(value: string) {
  return { content: [{ type: "text" as const, text: value }] };
}

/**
 * Notes are scoped to the conversation (Discord channel, or DMs) they're
 * created from, via closure — the model never has to know or specify a
 * channel id. This is what lets a channel build up durable, dedicated
 * knowledge (e.g. a trading channel's strategy and watchlist, a code
 * channel's conventions and decisions) that survives past the ~25-turn
 * recent-message window instead of scrolling out of context. Set a channel's
 * Discord topic to tell the model what kind of knowledge to track there —
 * contextBuilder.ts surfaces the topic as standing instructions.
 */
export function createMemoryTools(conversationId: string | undefined, conversationName: string | undefined) {
  const saveNoteTool = tool(
    "save_note",
    "Save an important fact, decision, preference, or piece of context to this channel's long-term notes, so it isn't lost once it scrolls out of the recent-message window. Use for things worth remembering long after this conversation turn — not for routine chat.",
    { content: z.string().describe("The fact or note to remember, written so it stands alone without the surrounding conversation") },
    async (args) => {
      insertNote({ content: args.content, conversationId, conversationName });
      return text(`Saved note: ${args.content}`);
    }
  );

  const listNotesTool = tool(
    "list_notes",
    "List this channel's saved long-term notes. Use when asked to recall or summarize what's been remembered here.",
    {},
    async () => {
      const notes = listNotes(conversationId);
      if (notes.length === 0) return text("No notes saved for this channel yet.");
      return text(notes.map((n) => `- ${n.content}`).join("\n"));
    }
  );

  return { saveNoteTool, listNotesTool };
}
