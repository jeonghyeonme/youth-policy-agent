// 스크립트 전용: 분당 한도(429)에 걸리면 안내된 시간만큼 기다렸다가 다시 부른다. 서버(api/chat)는 기다리지 않고 503을 돌려준다.
import { RateLimitError } from "../lib/llm/client.ts";
import type { ChatJson } from "../lib/llm/client.ts";

export const retryOnRateLimit =
  (chat: ChatJson, attempts = 3): ChatJson =>
  async (messages, options) => {
    for (let i = 1; ; i++) {
      try {
        return await chat(messages, options);
      } catch (e) {
        if (!(e instanceof RateLimitError) || i >= attempts) throw e;
        const wait = (e.retryAfterSeconds ?? 30) + 1;
        console.error(`분당 한도에 걸려 ${wait}초 기다린다 (${i}/${attempts - 1})`);
        await new Promise((r) => setTimeout(r, wait * 1000));
      }
    }
  };
