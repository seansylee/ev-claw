import type { Client, Message } from "discord.js";
import { config } from "../config.js";
import { runTurn } from "../agent/brain.js";
import type { ChannelInfo } from "../agent/contextBuilder.js";
import { DM_CONVERSATION_ID } from "../db/repositories/messages.js";
import { chunkForDiscord } from "./client.js";
import { interactiveLaneFor } from "../scheduler/queue.js";

export function registerHandlers(client: Client): void {
  client.once("clientReady", (readyClient) => {
    console.log(`[discord] logged in as ${readyClient.user.tag}`);
  });

  client.on("messageCreate", (message: Message) => {
    // One serial lane per conversation: rapid-fire messages in one channel are
    // handled in order, while other channels carry on in parallel.
    interactiveLaneFor(conversationIdOf(message)).enqueue(() => handleMessage(message));
  });

  client.on("error", (err) => {
    console.error("[discord] client error:", err);
  });

  // The gateway connection can drop silently (network blip, Discord-side
  // reset); discord.js auto-reconnects, but without logging these events
  // there's no way to tell a silent drop/reconnect from "nothing happened" —
  // found live: a message sent during an undetected drop never reached
  // messageCreate at all, with nothing in the logs to explain why.
  client.on("shardDisconnect", (event, shardId) => {
    console.warn(`[discord] shard ${shardId} disconnected (code ${event.code})`);
  });
  client.on("shardReconnecting", (shardId) => {
    console.warn(`[discord] shard ${shardId} reconnecting...`);
  });
  client.on("shardResume", (shardId, replayedEvents) => {
    console.log(`[discord] shard ${shardId} resumed (${replayedEvents} events replayed)`);
  });
  client.on("shardError", (err, shardId) => {
    console.error(`[discord] shard ${shardId} error:`, err);
  });
}

/** DMs share one conversation; every server channel and thread is its own. */
function conversationIdOf(message: Message): string {
  return message.channel.isDMBased() ? DM_CONVERSATION_ID : message.channelId;
}

/**
 * Whether ev-claw should answer an owner message without an @mention here.
 * DMs always; server channels unless EV_CLAW_CHANNEL_IDS narrows it down
 * (a thread counts as its parent channel for that list).
 */
export function isFreeChatChannel(
  channel: { isDM: boolean; id: string; parentId?: string | null },
  allowlist: string[]
): boolean {
  if (channel.isDM) return true;
  if (allowlist.length === 0) return true;
  return allowlist.includes(channel.id) || (!!channel.parentId && allowlist.includes(channel.parentId));
}

function channelInfoOf(message: Message): ChannelInfo {
  const channel = message.channel;
  if (channel.isDMBased()) return { conversationId: DM_CONVERSATION_ID };

  if (channel.isThread()) {
    const parent = channel.parent;
    return {
      conversationId: channel.id,
      name: parent ? `#${parent.name} › ${channel.name}` : `#${channel.name}`,
      topic: (parent && "topic" in parent ? parent.topic : null) ?? undefined,
    };
  }
  return {
    conversationId: channel.id,
    name: `#${channel.name}`,
    topic: ("topic" in channel ? channel.topic : null) ?? undefined,
  };
}

async function handleMessage(message: Message): Promise<void> {
  // Ignore anything from bots (including ourselves) and anyone but the owner.
  // This is the entire auth model for ev-claw: single hardcoded owner ID, no
  // separate auth system.
  if (message.author.bot) return;
  if (message.author.id !== config.ownerDiscordId) {
    console.warn(`[discord] ignored message from non-owner id=${message.author.id}`);
    return;
  }

  const channel = message.channel;
  const botId = message.client.user?.id;
  const isMentioned = botId ? message.mentions.users.has(botId) : false;
  const freeChat = isFreeChatChannel(
    {
      isDM: channel.isDMBased(),
      id: channel.id,
      parentId: channel.isThread() ? channel.parentId : undefined,
    },
    config.freeChatChannelIds
  );
  if (!freeChat && !isMentioned) return;

  // Strip any @mention text so it's not part of the prompt.
  const text = (botId ? message.content.replace(new RegExp(`<@!?${botId}>`, "g"), "") : message.content).trim();
  if (!text) return;

  try {
    if ("sendTyping" in channel) {
      await channel.sendTyping();
    }
    const reply = await runTurn(
      { type: "chat", content: text, channel: channelInfoOf(message) },
      { discordMessageId: message.id }
    );
    // Plain sends rather than message.reply(): in a channel you're chatting in
    // back-and-forth, a reply-quote on every answer is just clutter.
    for (const chunk of chunkForDiscord(reply)) {
      if ("send" in channel) await channel.send(chunk);
      else await message.reply(chunk);
    }
  } catch (err) {
    console.error("[brain] error handling message:", err);
    await message.reply("Something went wrong processing that — check the logs.");
  }
}
