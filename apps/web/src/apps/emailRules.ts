import type { EmailRecipientRule } from "@openchat/contracts"

/**
 * Text ⇄ contract helpers for the email forms (#161).
 *
 * The sender policy is edited as plain text so a rule list stays one field:
 * one rule per line, written as a literal address, `@domain` or `/regex/`.
 * Recipient lists are one line per list: `name: address, address`.
 */

export function parseRules(text: string): EmailRecipientRule[] {
  const rules: EmailRecipientRule[] = []
  for (const raw of text.split("\n")) {
    const line = raw.trim()
    if (line.length === 0) continue
    if (line.startsWith("/") && line.endsWith("/") && line.length > 2) {
      rules.push({ regex: line.slice(1, -1) })
    } else if (line.startsWith("@")) {
      rules.push({ domain: line.slice(1) })
    } else if (line.startsWith("domain:")) {
      rules.push({ domain: line.slice("domain:".length).trim() })
    } else {
      rules.push(line)
    }
  }
  return rules
}

export function formatRules(rules: EmailRecipientRule[]): string {
  return rules
    .map((rule) => {
      if (typeof rule === "string") return rule
      return "domain" in rule ? `@${rule.domain}` : `/${rule.regex}/`
    })
    .join("\n")
}

export function parseLists(text: string): Record<string, string[]> {
  const lists: Record<string, string[]> = {}
  for (const raw of text.split("\n")) {
    const line = raw.trim()
    if (line.length === 0) continue
    const index = line.indexOf(":")
    if (index <= 0) continue
    const name = line.slice(0, index).trim()
    const members = line
      .slice(index + 1)
      .split(",")
      .map((member) => member.trim())
      .filter((member) => member.length > 0)
    if (name.length > 0) lists[name] = members
  }
  return lists
}

export function formatLists(lists: Record<string, string[]>): string {
  return Object.entries(lists)
    .map(([name, members]) => `${name}: ${members.join(", ")}`)
    .join("\n")
}
