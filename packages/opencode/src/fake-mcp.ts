import type {
  ApproveMcpToolsRequest,
  BackgroundJob,
  CreateMcpServerRequest,
  CreatedMcpServer,
  McpServerEvents,
  McpServerTestResult,
  McpServerTools,
  McpToolPolicy,
  McpToolRunResult,
  RunMcpToolRequest,
  SetMcpToolPolicyRequest,
} from "@openchat/contracts"
import type { AppsSnapshot } from "./index"
import { FakeMcpInventory } from "./fake-mcp-inventory"
import { FakeTaskStore } from "./fake-tasks"

export interface FakeMcpSurfaceOptions {
  /** Injected clock, forwarded to the task store. */
  now?: () => number
  /** Deterministic job rows for the task store. */
  jobs?: readonly BackgroundJob[]
  /** False simulates a host without the app surface. */
  appsAvailable?: boolean
}

/**
 * App/MCP surfaces of the fake backend: the inventory plus the admin and
 * per-tool controls (#70/#71), held here so the session lifecycle and the
 * policy store can sit above them in the fake's class chain within budget.
 */
export class FakeMcpSurface extends FakeTaskStore {
  protected readonly apps: FakeMcpInventory

  constructor(options: FakeMcpSurfaceOptions = {}) {
    super({ now: options.now, jobs: options.jobs })
    this.apps = new FakeMcpInventory({ available: options.appsAvailable })
  }

  async listApps(): Promise<AppsSnapshot> {
    return this.apps.list()
  }

  async connectApp(name: string): Promise<void> {
    await this.apps.connect(name)
  }

  async disconnectApp(name: string): Promise<void> {
    await this.apps.disconnect(name)
  }

  async createMcpServer(input: CreateMcpServerRequest): Promise<CreatedMcpServer> {
    return this.apps.createServer(input)
  }

  async testMcpServer(name: string): Promise<McpServerTestResult> {
    return this.apps.testServer(name)
  }

  async reconnectMcpServer(name: string): Promise<McpServerTestResult> {
    return this.apps.reconnectServer(name)
  }

  async deleteMcpServer(name: string): Promise<void> {
    await this.apps.deleteServer(name)
  }

  async listMcpTools(name: string): Promise<McpServerTools> {
    return this.apps.listTools(name)
  }

  async listMcpServerEvents(name: string): Promise<McpServerEvents> {
    return this.apps.listEvents(name)
  }

  async refreshMcpTools(name: string): Promise<McpServerTools> {
    return this.apps.refreshTools(name)
  }

  async approveMcpTools(
    name: string,
    input: ApproveMcpToolsRequest,
  ): Promise<McpServerTools> {
    return this.apps.approveTools(name, input)
  }

  async setMcpToolPolicy(
    name: string,
    tool: string,
    patch: SetMcpToolPolicyRequest,
  ): Promise<McpToolPolicy> {
    return this.apps.setToolPolicy(name, tool, patch)
  }

  async runMcpTool(
    name: string,
    tool: string,
    input: RunMcpToolRequest,
  ): Promise<McpToolRunResult> {
    return this.apps.runTool(name, tool, input)
  }
}
