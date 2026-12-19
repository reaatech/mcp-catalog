import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { and, desc, eq, gte, isNull, or, sql } from 'drizzle-orm';
import ipaddr from 'ipaddr.js';
import { Agent } from 'undici';
import { env } from '../config.js';
import { db } from '../db/index.js';
import { healthChecks, servers } from '../db/schema.js';
import { logger } from '../utils/logger.js';

function isBlockedIp(ip: string): boolean {
  try {
    let address = ipaddr.parse(ip);
    if (address instanceof ipaddr.IPv6 && address.isIPv4MappedAddress()) {
      address = address.toIPv4Address();
    }
    return [
      'unspecified',
      'broadcast',
      'multicast',
      'linkLocal',
      'loopback',
      'private',
      'reserved',
      'carrierGradeNat',
      'uniqueLocal',
    ].includes(address.range());
  } catch {
    return true;
  }
}

export interface SafeUrlResult {
  resolvedIp: string;
  isIpLiteral: boolean;
  family: 4 | 6;
}

export async function assertSafeUrl(
  rawUrl: string,
  allowLoopback: boolean,
): Promise<SafeUrlResult> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid URL: ${rawUrl}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported protocol: ${parsed.protocol}`);
  }
  if (parsed.username || parsed.password) {
    throw new Error('URL credentials are not allowed');
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, '');
  const candidates: LookupAddress[] = [];
  if (isIP(host)) {
    candidates.push({ address: host, family: host.includes(':') ? 6 : 4 });
  } else {
    const records = await lookup(host, { all: true });
    for (const r of records) candidates.push(r);
  }
  for (const { address } of candidates) {
    if (allowLoopback && (address === '127.0.0.1' || address === '::1')) continue;
    if (isBlockedIp(address)) {
      throw new Error(`URL resolves to blocked address ${address}`);
    }
  }
  const first = candidates[0];
  if (!first) throw new Error(`Could not resolve ${host}`);
  return {
    resolvedIp: first.address,
    isIpLiteral: isIP(host) > 0,
    family: first.family === 6 ? 6 : 4,
  };
}

async function fetchSafe(
  rawUrl: string,
  allowLoopback: boolean,
  signal: AbortSignal,
): Promise<Response> {
  let currentUrl = rawUrl;
  for (let redirects = 0; redirects <= 5; redirects++) {
    const safe = await assertSafeUrl(currentUrl, allowLoopback);
    const originalHost = new URL(currentUrl).hostname.replace(/^\[|\]$/g, '');
    const dispatcher = new Agent({
      connect: {
        lookup: (hostname, options, callback) => {
          const normalized = hostname.replace(/^\[|\]$/g, '');
          if (normalized === originalHost) {
            callback(null, safe.resolvedIp, safe.family);
            return;
          }
          dnsLookup(hostname, options, callback);
        },
      },
    });
    try {
      const response = await fetch(currentUrl, {
        method: 'GET',
        signal,
        redirect: 'manual',
        headers: { 'User-Agent': 'mcp-catalog-health-checker/2.0' },
        dispatcher,
      } as RequestInit & { dispatcher: Agent });
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        await response.body?.cancel();
        if (!location || redirects === 5) return response;
        currentUrl = new URL(location, currentUrl).toString();
        continue;
      }
      await response.body?.cancel();
      return response;
    } finally {
      await dispatcher.close();
    }
  }
  throw new Error('Too many redirects');
}

export interface HealthCheckResult {
  serverId: string;
  status: 'healthy' | 'unhealthy' | 'timeout' | 'error';
  responseTimeMs: number;
  statusCode?: number;
  errorMessage?: string;
  checkedAt: Date;
}

export interface HealthCheckConfig {
  timeout?: number;
  retries?: number;
  backoffMs?: number;
  allowLoopback?: boolean;
}

const DEFAULT_CONFIG: HealthCheckConfig = {
  timeout: 10000,
  retries: 3,
  backoffMs: 1000,
  allowLoopback: process.env.NODE_ENV !== 'production',
};

export class HealthCheckService {
  private config: HealthCheckConfig;

  constructor(config: HealthCheckConfig = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  async checkServer(serverId: string): Promise<HealthCheckResult> {
    const [server] = await db.select().from(servers).where(eq(servers.id, serverId)).limit(1);
    if (!server) {
      throw new Error(`Server ${serverId} not found`);
    }

    const url = server.healthEndpoint || server.url;
    const startTime = Date.now();

    try {
      await assertSafeUrl(url, this.config.allowLoopback ?? false);
    } catch (error) {
      const result: HealthCheckResult = {
        serverId,
        status: 'error',
        responseTimeMs: 0,
        errorMessage: (error as Error).message,
        checkedAt: new Date(),
      };
      await this.recordHealthCheck(result);
      return result;
    }

    try {
      let lastError: Error | null = null;
      let response: Response | null = null;

      const maxRetries = this.config.retries ?? 3;
      const backoffMs = this.config.backoffMs ?? 1000;

      for (let attempt = 1; attempt <= maxRetries; attempt++) {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), this.config.timeout);
        try {
          response = await fetchSafe(url, this.config.allowLoopback ?? false, controller.signal);
          break;
        } catch (error) {
          lastError = error as Error;
          if (attempt < maxRetries) {
            const backoff = backoffMs * 2 ** (attempt - 1);
            await new Promise((resolve) => setTimeout(resolve, backoff));
          }
        } finally {
          clearTimeout(timeoutId);
        }
      }

      const responseTimeMs = Date.now() - startTime;

      if (!response) {
        const result: HealthCheckResult = {
          serverId,
          status: 'error',
          responseTimeMs,
          errorMessage: lastError?.message || 'All retries failed',
          checkedAt: new Date(),
        };
        await this.recordHealthCheck(result);
        return result;
      }

      const status = response.status >= 200 && response.status < 300 ? 'healthy' : 'unhealthy';
      const result: HealthCheckResult = {
        serverId,
        status,
        responseTimeMs,
        statusCode: response.status,
        checkedAt: new Date(),
      };
      await this.recordHealthCheck(result);
      return result;
    } catch (error) {
      const responseTimeMs = Date.now() - startTime;
      const result: HealthCheckResult = {
        serverId,
        status: 'timeout',
        responseTimeMs,
        errorMessage: (error as Error).message,
        checkedAt: new Date(),
      };
      await this.recordHealthCheck(result);
      return result;
    }
  }

  private async recordHealthCheck(result: HealthCheckResult): Promise<void> {
    await db.insert(healthChecks).values({
      serverId: result.serverId,
      status: result.status,
      responseTimeMs: result.responseTimeMs,
      statusCode: result.statusCode,
      errorMessage: result.errorMessage,
      checkedAt: result.checkedAt,
    });

    await this.updateServerStatus(result.serverId);
  }

  private async updateServerStatus(serverId: string): Promise<void> {
    const recentChecks = await db
      .select()
      .from(healthChecks)
      .where(eq(healthChecks.serverId, serverId))
      .orderBy(desc(healthChecks.checkedAt))
      .limit(5);

    if (recentChecks.length === 0) return;

    const healthyCount = recentChecks.filter((c) => c.status === 'healthy').length;
    let newStatus: 'healthy' | 'unhealthy' | 'unknown' = 'unknown';

    if (healthyCount === recentChecks.length) {
      newStatus = 'healthy';
    } else if (healthyCount === 0) {
      newStatus = 'unhealthy';
    } else {
      const [server] = await db.select().from(servers).where(eq(servers.id, serverId)).limit(1);
      newStatus = server?.status || 'unknown';
    }

    await db
      .update(servers)
      .set({ status: newStatus, lastHealthCheck: new Date(), updatedAt: new Date() })
      .where(eq(servers.id, serverId));
  }

  async checkDueServers(concurrency = 10): Promise<HealthCheckResult[]> {
    const now = new Date();
    const fiveMinutesAgo = new Date(now.getTime() - 5 * 60 * 1000);

    const serversToCheck = await db
      .select()
      .from(servers)
      .where(
        or(
          isNull(servers.lastHealthCheck),
          and(
            sql`${servers.lastHealthCheck} < ${fiveMinutesAgo}`,
            sql`${servers.lastHealthCheck} < ${sql`now() - interval '1 second' * ${servers.healthCheckInterval}`}`,
          ),
        ),
      );

    logger.info(`Found ${serversToCheck.length} servers to check`);

    const results: PromiseSettledResult<HealthCheckResult>[] = [];
    for (let i = 0; i < serversToCheck.length; i += concurrency) {
      const batch = serversToCheck.slice(i, i + concurrency);
      const batchResults = await Promise.allSettled(
        batch.map((server) => this.checkServer(server.id)),
      );
      results.push(...batchResults);
    }

    const successfulResults: HealthCheckResult[] = [];
    results.forEach((result, index) => {
      if (result.status === 'fulfilled') {
        successfulResults.push(result.value);
      } else {
        logger.error(`Failed to check server ${serversToCheck[index].id}: ${result.reason}`);
      }
    });

    return successfulResults;
  }

  async getHealthHistory(serverId: string, limit: number = 100): Promise<HealthCheckResult[]> {
    const records = await db
      .select()
      .from(healthChecks)
      .where(eq(healthChecks.serverId, serverId))
      .orderBy(desc(healthChecks.checkedAt))
      .limit(limit);

    return records.map((r) => ({
      serverId: r.serverId,
      status: r.status,
      responseTimeMs: r.responseTimeMs,
      statusCode: r.statusCode ?? undefined,
      errorMessage: r.errorMessage ?? undefined,
      checkedAt: r.checkedAt,
    }));
  }

  async getHealthSummary(): Promise<{
    total: number;
    healthy: number;
    unhealthy: number;
    unknown: number;
    averageResponseTime: number;
  }> {
    const allServers = await db.select().from(servers).limit(10000);
    const summary = {
      total: allServers.length,
      healthy: allServers.filter((s) => s.status === 'healthy').length,
      unhealthy: allServers.filter((s) => s.status === 'unhealthy').length,
      unknown: allServers.filter((s) => s.status === 'unknown').length,
    };

    const recentChecks = await db
      .select({ responseTimeMs: healthChecks.responseTimeMs })
      .from(healthChecks)
      .where(gte(healthChecks.checkedAt, new Date(Date.now() - 24 * 60 * 60 * 1000)))
      .limit(1000);

    const avgResponseTime =
      recentChecks.length > 0
        ? Math.round(
            recentChecks.reduce((sum, c) => sum + c.responseTimeMs, 0) / recentChecks.length,
          )
        : 0;

    return { ...summary, averageResponseTime: avgResponseTime };
  }
}

export const healthCheckService = new HealthCheckService({
  timeout: env.HEALTH_CHECK_TIMEOUT * 1000,
  retries: env.HEALTH_CHECK_RETRIES,
});
