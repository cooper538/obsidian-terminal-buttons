import { promises as fs } from "fs";
import * as path from "path";
import * as os from "os";
import { DiscoveredSkill } from "./types";

function expandRoot(root: string, vaultPath: string): string {
  let r = root.trim();
  if (r === "~" || r.startsWith("~/") || r.startsWith("~\\"))
    r = path.join(os.homedir(), r.slice(1));
  r = r.replace(/\{vaultPath\}/g, vaultPath);
  return path.normalize(r);
}

function scopeFor(root: string, vaultPath: string): DiscoveredSkill["scope"] {
  const n = root.toLowerCase();
  if (n.includes(vaultPath.toLowerCase())) return "project";
  if (n.includes("plugins")) return "plugin";
  if (n.includes(os.homedir().toLowerCase())) return "user";
  return "unknown";
}

/** Pull `name` and `description` out of a minimal YAML frontmatter block. */
function parseFrontmatter(content: string): { name?: string; description?: string } {
  if (!content.startsWith("---")) return {};
  const end = content.indexOf("\n---", 3);
  if (end === -1) return {};
  const block = content.slice(3, end);
  const out: { name?: string; description?: string } = {};
  for (const line of block.split("\n")) {
    const m = /^(name|description)\s*:\s*(.+)$/.exec(line.trim());
    if (m) {
      const key = m[1] as "name" | "description";
      out[key] = m[2].trim().replace(/^["']|["']$/g, "");
    }
  }
  return out;
}

async function readSkill(
  filePath: string,
  fallbackName: string,
  scope: DiscoveredSkill["scope"]
): Promise<DiscoveredSkill | null> {
  try {
    const content = await fs.readFile(filePath, "utf8");
    const fm = parseFrontmatter(content);
    return {
      name: fm.name?.split(":").pop()?.trim() || fallbackName,
      description: fm.description || "",
      path: filePath,
      scope,
    };
  } catch {
    return null;
  }
}

async function scanRoot(
  root: string,
  vaultPath: string,
  seen: Map<string, DiscoveredSkill>
): Promise<void> {
  const dir = expandRoot(root, vaultPath);
  const scope = scopeFor(dir, vaultPath);
  let entries: import("fs").Dirent[];
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return; // root not present — silently skip
  }

  for (const entry of entries) {
    if (entry.isDirectory()) {
      // <root>/<slug>/SKILL.md
      const skillFile = path.join(dir, entry.name, "SKILL.md");
      const skill = await readSkill(skillFile, entry.name, scope);
      if (skill) seen.set(skill.name, skill);
    } else if (entry.isFile() && entry.name.endsWith(".md") && entry.name !== "SKILL.md") {
      // legacy <root>/<name>.md command files
      const fallback = entry.name.replace(/\.md$/, "");
      const skill = await readSkill(path.join(dir, entry.name), fallback, scope);
      if (skill) seen.set(skill.name, skill);
    }
  }
}

/**
 * Scan every configured root and return skills, de-duplicated by name.
 * Later roots override earlier ones (project beats user for the same name).
 */
export async function discoverSkills(
  roots: string[],
  vaultPath: string
): Promise<DiscoveredSkill[]> {
  const seen = new Map<string, DiscoveredSkill>();
  for (const root of roots) await scanRoot(root, vaultPath, seen);
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}
