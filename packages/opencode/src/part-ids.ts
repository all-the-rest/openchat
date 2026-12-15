export function textPartID(
  messageID: string,
  kind: "text" | "reasoning",
  index: number,
): string {
  return `${messageID}_${kind}_${index}`
}
