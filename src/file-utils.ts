/**
 * Utilities for multi-file session support.
 * Files are delimited with `--- file: <path> ---` markers.
 */

const FILE_MARKER_RE = /^---\s*file:\s*(.+?)\s*---\s*$/m;

/**
 * Format a files map into a block string with file markers.
 */
export function formatFilesBlock(files: Record<string, string>): string {
  const parts: string[] = [];
  for (const [path, content] of Object.entries(files)) {
    parts.push(`--- file: ${path} ---`);
    parts.push(content);
  }
  return parts.join("\n");
}

/**
 * Parse a block string with file markers back into a files map.
 * Returns null if no file markers are found.
 */
export function parseFilesBlock(content: string): Record<string, string> | null {
  const lines = content.split("\n");
  const files: Record<string, string> = {};
  let currentPath: string | null = null;
  let currentLines: string[] = [];
  let foundMarker = false;

  for (const line of lines) {
    const match = line.match(FILE_MARKER_RE);
    if (match) {
      foundMarker = true;
      // Save previous file if any
      if (currentPath !== null) {
        files[currentPath] = currentLines.join("\n");
      }
      currentPath = match[1];
      currentLines = [];
    } else if (currentPath !== null) {
      currentLines.push(line);
    }
  }

  // Save last file
  if (currentPath !== null) {
    files[currentPath] = currentLines.join("\n");
  }

  if (!foundMarker) return null;

  // Trim trailing newlines from each file content
  for (const path of Object.keys(files)) {
    files[path] = files[path].replace(/\n+$/, "");
  }

  return files;
}

/**
 * Detect whether content contains file markers.
 */
export function isMultiFile(content: string): boolean {
  return FILE_MARKER_RE.test(content);
}
