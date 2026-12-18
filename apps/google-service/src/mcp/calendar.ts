import { handleToolRpc, SERVER_VERSION, type ToolCall, type ToolSurface } from "./common"
import { CALENDAR_TOOLS, callCalendarTool, type CalendarToolDeps } from "./calendar-tools"

/** Calendar MCP endpoint (#106, slice B): its own tool list, never Gmail's. */
export const CALENDAR_SERVER_NAME = "openchat-calendar"

const SURFACE: ToolSurface = {
  serverName: CALENDAR_SERVER_NAME,
  serverVersion: SERVER_VERSION,
  tools: CALENDAR_TOOLS,
}

export function calendarCall(deps: CalendarToolDeps): ToolCall {
  return (name, args) => callCalendarTool(name, args, deps)
}

export function handleCalendarRpc(message: unknown, call: ToolCall): Promise<unknown> {
  return handleToolRpc(message, call, SURFACE)
}
