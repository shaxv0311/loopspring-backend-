import Redis from 'ioredis';
import { env } from '../config/env';

class DragonflyClient {
  private client: Redis | null = null;
  private isAvailable = false;

  connect() {
    if (this.client) return;
    this.client = new Redis(env.DRAGONFLY_URL, {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      retryStrategy: (times) => {
        if (times > 3) return null;
        return Math.min(times * 500, 2000);
      },
    });

    this.client.on('ready', () => {
      this.isAvailable = true;
    });
    this.client.on('error', () => {
      this.isAvailable = false;
    });
    this.client.on('close', () => {
      this.isAvailable = false;
    });

    this.client.connect().catch(() => {
      this.isAvailable = false;
      console.warn(
        '[Dragonfly] Cache unavailable at',
        env.DRAGONFLY_URL,
        '— continuing with database-backed fallback.'
      );
    });
  }

  async ping(): Promise<boolean> {
    if (!this.client) return false;
    try {
      const res = await this.client.ping();
      this.isAvailable = res === 'PONG';
      return this.isAvailable;
    } catch {
      this.isAvailable = false;
      return false;
    }
  }

  async get(key: string): Promise<string | null> {
    if (!this.client || !this.isAvailable) return null;
    try {
      return await this.client.get(key);
    } catch {
      return null;
    }
  }

  async set(key: string, value: string, ttlSeconds?: number): Promise<void> {
    if (!this.client || !this.isAvailable) return;
    try {
      if (ttlSeconds && ttlSeconds > 0) {
        await this.client.set(key, value, 'EX', ttlSeconds);
      } else {
        await this.client.set(key, value);
      }
    } catch {
      // Cache write errors should not break API operations
    }
  }

  async del(...keys: string[]): Promise<void> {
    if (!this.client || !this.isAvailable || keys.length === 0) return;
    try {
      await this.client.del(...keys);
    } catch {
      // ignore
    }
  }

  async delByPrefix(prefix: string): Promise<void> {
    if (!this.client || !this.isAvailable) return;
    try {
      const keys = await this.client.keys(`${prefix}*`);
      if (keys.length > 0) {
        await this.client.del(...keys);
      }
    } catch {
      // ignore
    }
  }

  async incrWithWindow(key: string, windowSeconds: number): Promise<number> {
    if (!this.client || !this.isAvailable) return 0;
    try {
      const count = await this.client.incr(key);
      if (count === 1) {
        await this.client.expire(key, windowSeconds);
      }
      return count;
    } catch {
      return 0;
    }
  }

  async acquireLock(key: string, ttlSeconds: number): Promise<boolean> {
    if (!this.client || !this.isAvailable) return true;
    try {
      const result = await this.client.set(key, '1', 'EX', ttlSeconds, 'NX');
      return result === 'OK';
    } catch {
      return true;
    }
  }

  async disconnect(): Promise<void> {
    if (this.client) {
      await this.client.quit().catch(() => {});
      this.client = null;
      this.isAvailable = false;
    }
  }
}

export const cache = new DragonflyClient();
