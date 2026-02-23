/**
 * Strip markdown code fences from submitted code.
 * Handles ```lang\n...\n```, ```\n...\n```, and returns
 * the raw content if no fences are found.
 */
export function stripCodeFences(content: string): string {
  const trimmed = content.trim();

  // Match opening ``` with optional language tag, through closing ```
  const match = trimmed.match(/^```[^\n]*\n([\s\S]*?)\n```\s*$/);
  if (match) {
    return match[1];
  }

  return content;
}
