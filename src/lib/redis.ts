import { Redis } from "@upstash/redis";
import { serverEnv } from "@/lib/env";

let redisClient: Redis | undefined;

/**
 * Returns the singleton Upstash Redis REST client.
 * Edge-compatible: uses only HTTP fetch and contains no Node-only APIs.
 */
export function getRedis(): Redis {
  if (!redisClient) {
    redisClient = new Redis({
      url: serverEnv.UPSTASH_REDIS_REST_URL,
      token: serverEnv.UPSTASH_REDIS_REST_TOKEN,
    });
  }
  return redisClient;
}

export const redis: Redis = new Proxy({} as Redis, {
  get(_target, prop, receiver) {
    const client = getRedis();
    const value = Reflect.get(client, prop, receiver);
    return typeof value === "function" ? value.bind(client) : value;
  },
});

