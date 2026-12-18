import type { ChatBackend } from "./index"
import { FakeHostSwitchCore } from "./fake-host-core"

/**
 * The MCP admin/tool and owner-policy forwards of `FakeHostSwitch`, split
 * out so neither file breaches the length budget. The subclass adds the
 * #70/#71/#73 port methods to the guarded core; while the host is down the
 * core guard refuses them exactly like every other host call.
 */
export class FakeHostSwitch extends FakeHostSwitchCore implements ChatBackend {
  async createMcpServer(
    ...args: Parameters<ChatBackend["createMcpServer"]>
  ): ReturnType<ChatBackend["createMcpServer"]> {
    this.guard()
    return this.backend.createMcpServer(...args)
  }

  async testMcpServer(name: string): ReturnType<ChatBackend["testMcpServer"]> {
    this.guard()
    return this.backend.testMcpServer(name)
  }

  async reconnectMcpServer(
    name: string,
  ): ReturnType<ChatBackend["reconnectMcpServer"]> {
    this.guard()
    return this.backend.reconnectMcpServer(name)
  }

  async deleteMcpServer(name: string): Promise<void> {
    this.guard()
    return this.backend.deleteMcpServer(name)
  }

  async listMcpTools(name: string): ReturnType<ChatBackend["listMcpTools"]> {
    this.guard()
    return this.backend.listMcpTools(name)
  }

  async listMcpServerEvents(name: string): ReturnType<ChatBackend["listMcpServerEvents"]> {
    this.guard()
    return this.backend.listMcpServerEvents(name)
  }

  async refreshMcpTools(name: string): ReturnType<ChatBackend["refreshMcpTools"]> {
    this.guard()
    return this.backend.refreshMcpTools(name)
  }

  async approveMcpTools(
    ...args: Parameters<ChatBackend["approveMcpTools"]>
  ): ReturnType<ChatBackend["approveMcpTools"]> {
    this.guard()
    return this.backend.approveMcpTools(...args)
  }

  async setMcpToolPolicy(
    ...args: Parameters<ChatBackend["setMcpToolPolicy"]>
  ): ReturnType<ChatBackend["setMcpToolPolicy"]> {
    this.guard()
    return this.backend.setMcpToolPolicy(...args)
  }

  async runMcpTool(
    ...args: Parameters<ChatBackend["runMcpTool"]>
  ): ReturnType<ChatBackend["runMcpTool"]> {
    this.guard()
    return this.backend.runMcpTool(...args)
  }

  async getAgentInstructions(
    agentID: string,
  ): ReturnType<ChatBackend["getAgentInstructions"]> {
    this.guard()
    return this.backend.getAgentInstructions(agentID)
  }

  async putAgentInstructions(
    ...args: Parameters<ChatBackend["putAgentInstructions"]>
  ): ReturnType<ChatBackend["putAgentInstructions"]> {
    this.guard()
    return this.backend.putAgentInstructions(...args)
  }

  async listRules(): ReturnType<ChatBackend["listRules"]> {
    this.guard()
    return this.backend.listRules()
  }

  async createRule(
    ...args: Parameters<ChatBackend["createRule"]>
  ): ReturnType<ChatBackend["createRule"]> {
    this.guard()
    return this.backend.createRule(...args)
  }

  async updateRule(
    ...args: Parameters<ChatBackend["updateRule"]>
  ): ReturnType<ChatBackend["updateRule"]> {
    this.guard()
    return this.backend.updateRule(...args)
  }

  async deleteRule(id: string): Promise<void> {
    this.guard()
    return this.backend.deleteRule(id)
  }

  async listSessionHandoffs(
    sessionID: string,
  ): ReturnType<ChatBackend["listSessionHandoffs"]> {
    this.guard()
    return this.backend.listSessionHandoffs(sessionID)
  }

  async markHandoffHandled(...args: Parameters<ChatBackend["markHandoffHandled"]>): Promise<void> {
    this.guard()
    return this.backend.markHandoffHandled(...args)
  }

  async googleStatus(): ReturnType<ChatBackend["googleStatus"]> {
    this.guard()
    return this.backend.googleStatus()
  }

  async googleLoginUrl(
    ...args: Parameters<ChatBackend["googleLoginUrl"]>
  ): ReturnType<ChatBackend["googleLoginUrl"]> {
    this.guard()
    return this.backend.googleLoginUrl(...args)
  }

  async exchangeGoogleCallback(
    ...args: Parameters<ChatBackend["exchangeGoogleCallback"]>
  ): ReturnType<ChatBackend["exchangeGoogleCallback"]> {
    this.guard()
    return this.backend.exchangeGoogleCallback(...args)
  }

  async disconnectGoogle(): ReturnType<ChatBackend["disconnectGoogle"]> {
    this.guard()
    return this.backend.disconnectGoogle()
  }
}
