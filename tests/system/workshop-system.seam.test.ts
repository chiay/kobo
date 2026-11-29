import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import dotenv from 'dotenv';
import axios from 'axios';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createKoboMcpServer, createKoboMcpHttpApp } from '@kobo/mcp';
import { AppModule, CLOCK_TOKEN, type Clock } from '../../apps/api/src/app.module';

dotenv.config();

class ManualClock implements Clock {
  private current: Date;
  constructor(initial = new Date('2026-11-29T12:00:00.000Z')) {
    this.current = new Date(initial.getTime());
  }
  now(): Date {
    return new Date(this.current.getTime());
  }
  advanceMs(ms: number): void {
    this.current = new Date(this.current.getTime() + ms);
  }
}

function parseToolJson<T = unknown>(result: { content: Array<{ type: string; text?: string }>; isError?: boolean }): T {
  const text = result.content.find((c) => c.type === 'text')?.text ?? '';
  return JSON.parse(text) as T;
}

describe('Workshop System Seam (MCP Client + Foreman HTTP/SSE -> Live NestJS + Isolated MongoDB)', () => {
  const testDbName = `kobo_test_${process.pid}_${Date.now()}`;
  let app: INestApplication;
  let apiUrl: string;
  let clock: ManualClock;
  let mcpClient: Client;
  let httpMcpServer: http.Server;
  let httpMcpUrl: string;

  beforeAll(async () => {
    process.env.MONGODB_DB_NAME = testDbName;
    process.env.MONGODB_AUTH_SOURCE = process.env.MONGODB_AUTH_SOURCE || 'admin';
    process.env.KOBO_REQUIRE_AUTH = 'false';

    clock = new ManualClock();
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(CLOCK_TOKEN)
      .useValue(clock)
      .compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    await app.listen(0, '127.0.0.1');

    const address = app.getHttpServer().address() as AddressInfo;
    apiUrl = `http://127.0.0.1:${address.port}/api`;

    // Connect an MCP client via InMemoryTransport (same server factory used by stdio)
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const mcpServer = createKoboMcpServer({
      apiUrl,
      agentHandle: 'artisan-alpha',
      agentName: 'Artisan Alpha',
      capabilities: ['typescript', 'frontend'],
    });
    await mcpServer.connect(serverTransport);
    mcpClient = new Client({ name: 'test-artisan-client', version: '1.0.0' });
    await mcpClient.connect(clientTransport);

    // Also spin up Streamable HTTP MCP server connected to the same backend via axios
    const mcpExpressApp = createKoboMcpHttpApp({ apiUrl });
    httpMcpServer = await new Promise<http.Server>((resolve) => {
      const server = mcpExpressApp.listen(0, '127.0.0.1', () => resolve(server));
    });
    const mcpAddr = httpMcpServer.address() as AddressInfo;
    httpMcpUrl = `http://127.0.0.1:${mcpAddr.port}/mcp`;
  });

  afterAll(async () => {
    await mcpClient?.close().catch(() => {});
    if (httpMcpServer) {
      await new Promise<void>((resolve) => httpMcpServer.close(() => resolve()));
    }
    if (app) {
      const conn = app.get<Connection>(getConnectionToken());
      if (conn?.db && conn.db.databaseName.startsWith('kobo_test_')) {
        await conn.db.dropDatabase();
      }
      await app.close();
    }
  });

  describe('Ticket 01: Default Project & Task Pool Tracer Bullet', () => {
    it('idempotently seeds the default Project and reports healthy status', async () => {
      const health = await axios.get(`${apiUrl}/health`);
      expect(health.status).toBe(200);
      expect(health.data.status).toBe('ok');

      const projectsRes = await axios.get(`${apiUrl}/projects`);
      expect(projectsRes.status).toBe(200);
      const defaultProj = projectsRes.data.find((p: { slug: string }) => p.slug === 'default');
      expect(defaultProj).toBeDefined();
      expect(defaultProj.name).toBe('Default Workshop');
    });

    it('lets an Artisan create, get, list, and update Tasks via MCP and read kobo:// resources', async () => {
      const createRes = await mcpClient.callTool({
        name: 'create_task',
        arguments: {
          title: 'Forge pixel anvil sprite',
          description: 'Draw crisp 16x16 anvil tiles.',
          priority: 2,
          tags: ['pixel-art', 'threejs'],
          requiredCapabilities: ['frontend'],
        },
      });
      expect(createRes.isError).toBeFalsy();
      const created = parseToolJson<{ id: string; status: string; title: string; priority: number }>(
        createRes as never,
      );
      expect(created.title).toBe('Forge pixel anvil sprite');
      expect(created.status).toBe('ready');
      expect(created.priority).toBe(2);

      const getRes = await mcpClient.callTool({
        name: 'get_task',
        arguments: { taskId: created.id },
      });
      const detail = parseToolJson<{
        id: string;
        activities: Array<{ kind: string }>;
      }>(getRes as never);
      expect(detail.id).toBe(created.id);
      expect(detail.activities.some((a) => a.kind === 'created')).toBe(true);

      const listRes = await mcpClient.callTool({
        name: 'list_tasks',
        arguments: { status: 'ready', capability: 'frontend' },
      });
      const listed = parseToolJson<Array<{ id: string }>>(listRes as never);
      expect(listed.some((t) => t.id === created.id)).toBe(true);

      const updateRes = await mcpClient.callTool({
        name: 'update_task',
        arguments: {
          taskId: created.id,
          title: 'Forge glowing pixel anvil sprite',
          priority: 3,
        },
      });
      const updated = parseToolJson<{ title: string; priority: number }>(updateRes as never);
      expect(updated.title).toBe('Forge glowing pixel anvil sprite');
      expect(updated.priority).toBe(3);

      // Read MCP resources
      const projectsResource = await mcpClient.readResource({ uri: 'kobo://projects' });
      expect(projectsResource.contents[0]?.text).toContain('default');

      const readyResource = await mcpClient.readResource({ uri: 'kobo://tasks/ready' });
      expect(readyResource.contents[0]?.text).toContain('Forge glowing pixel anvil sprite');

      const taskResource = await mcpClient.readResource({ uri: `kobo://tasks/${created.id}` });
      expect(taskResource.contents[0]?.text).toContain('Forge glowing pixel anvil sprite');
    });

    it('supports Streamable HTTP MCP transport talking to the backend via axios', async () => {
      const transport = new StreamableHTTPClientTransport(new URL(httpMcpUrl));
      const httpClient = new Client({ name: 'test-http-artisan', version: '1.0.0' });
      await httpClient.connect(transport);
      try {
        const res = await httpClient.callTool({
          name: 'create_task',
          arguments: {
            title: 'Streamable HTTP task',
            tags: ['mcp-http'],
          },
        });
        expect(res.isError).toBeFalsy();
        const task = parseToolJson<{ id: string; title: string; status: string }>(res as never);
        expect(task.title).toBe('Streamable HTTP task');
        expect(task.status).toBe('ready');
      } finally {
        await httpClient.close();
      }
    });
  });
});
