import { spawnSync } from "node:child_process"
import registryData from "../registry.json"

const PLUGIN_NAME_REGEX = /^(@[a-z0-9-]+\/)?[a-z0-9-]+$/

export interface PluginInfo {
  name: string
  description: string
  version: string
  tags: string[]
  official?: boolean
}

interface RegistryData {
  official: PluginInfo[]
  community: PluginInfo[]
}

export interface InstallResult {
  plugin: string
  installed: boolean
  command: string
  exitCode: number
}

export type PluginRegistryErrorCode =
  | "INVALID_PLUGIN_NAME"
  | "PLUGIN_NOT_FOUND"
  | "EXTERNAL_CONFIRMATION_REQUIRED"
  | "INSTALL_COMMAND_FAILED"
  | "INSTALL_FAILED"

export interface PluginRegistryErrorPayload {
  code: PluginRegistryErrorCode
  message: string
  context?: Record<string, unknown>
}

export class PluginRegistryError extends Error {
  readonly code: PluginRegistryErrorCode
  readonly context?: Record<string, unknown>

  constructor(payload: PluginRegistryErrorPayload) {
    super(payload.message)
    this.name = "PluginRegistryError"
    this.code = payload.code
    this.context = payload.context
  }

  toObject(): PluginRegistryErrorPayload {
    return {
      code: this.code,
      message: this.message,
      context: this.context,
    }
  }
}

export interface InstallOptions {
  dryRun?: boolean
  npmBin?: string
  allowExternal?: boolean
  confirmExternal?: boolean
}

export class PluginRegistry {
  private readonly plugins: PluginInfo[]

  constructor() {
    const data = registryData as RegistryData
    const official = data.official.map((item) => ({
      name: item.name,
      description: item.description,
      version: item.version,
      tags: [...item.tags],
      official: true,
    }))
    const community = data.community.map((item) => ({
      name: item.name,
      description: item.description,
      version: item.version,
      tags: [...item.tags],
      official: false,
    }))
    this.plugins = [...official, ...community]
  }

  search(query: string): PluginInfo[] {
    const q = query.trim().toLowerCase()
    if (!q) return [...this.plugins]

    return this.plugins.filter((plugin) => {
      return (
        plugin.name.toLowerCase().includes(q) ||
        plugin.description.toLowerCase().includes(q) ||
        plugin.tags.some((tag) => tag.toLowerCase().includes(q))
      )
    })
  }

  getAll(): PluginInfo[] {
    return [...this.plugins]
  }

  getByName(pluginName: string): PluginInfo | undefined {
    return this.plugins.find((plugin) => plugin.name === pluginName)
  }

  install(pluginName: string, options: InstallOptions = {}): InstallResult {
    const npmBin = options.npmBin ?? process.env.TW_PLUGIN_NPM_BIN ?? "npm"

    if (!PLUGIN_NAME_REGEX.test(pluginName)) {
      throw new PluginRegistryError({
        code: "INVALID_PLUGIN_NAME",
        message: `Nama plugin tidak valid: '${pluginName}'.`,
        context: {
          pluginName,
          expectedPattern: String(PLUGIN_NAME_REGEX),
        },
      })
    }

    const knownPlugin = this.getByName(pluginName)
    const isExternal = !knownPlugin

    if (isExternal && !options.allowExternal) {
      throw new PluginRegistryError({
        code: "PLUGIN_NOT_FOUND",
        message: `Plugin '${pluginName}' tidak ditemukan di registry. Coba cari dengan 'tw-plugin search <keyword>'.`,
        context: {
          pluginName,
          allowExternal: false,
        },
      })
    }

    if (isExternal && options.allowExternal && !options.confirmExternal) {
      throw new PluginRegistryError({
        code: "EXTERNAL_CONFIRMATION_REQUIRED",
        message: `Plugin eksternal '${pluginName}' butuh konfirmasi. Jalankan ulang dengan --allow-external --yes.`,
        context: {
          pluginName,
          allowExternal: true,
        },
      })
    }

    const command = `${npmBin} install ${pluginName}`
    if (options.dryRun) {
      return { plugin: pluginName, installed: true, command, exitCode: 0 }
    }

    const child = spawnSync(npmBin, ["install", pluginName], { stdio: "inherit" })
    if (child.error) {
      throw new PluginRegistryError({
        code: "INSTALL_COMMAND_FAILED",
        message: `Gagal menjalankan perintah install: ${command}`,
        context: {
          pluginName,
          command,
          reason: child.error.message,
        },
      })
    }

    if (child.status !== 0) {
      throw new PluginRegistryError({
        code: "INSTALL_FAILED",
        message: `Install gagal (${child.status ?? 1}): ${command}`,
        context: {
          pluginName,
          command,
          exitCode: child.status ?? 1,
        },
      })
    }

    return {
      plugin: pluginName,
      installed: true,
      command,
      exitCode: 0,
    }
  }

  // ─── Sprint 10+: Checksum verification ───────────────────────────────────────

  /** Verify installed plugin integrity against registry checksum (sha256). */
  verifyIntegrity(pluginName: string): { ok: boolean; reason?: string } {
    const plugin = this.getByName(pluginName)
    if (!plugin) return { ok: false, reason: `Plugin '${pluginName}' not in registry` }
    if (!("integrity" in plugin) || !(plugin as any).integrity) {
      return { ok: true, reason: "no checksum registered (skip)" }
    }
    try {
      const { createHash } = require("crypto") as typeof import("crypto")
      const { existsSync, readFileSync } = require("fs") as typeof import("fs")
      const { join } = require("path") as typeof import("path")
      const pkgPath = join(process.cwd(), "node_modules", pluginName, "package.json")
      if (!existsSync(pkgPath)) return { ok: false, reason: "plugin not installed" }
      const content = readFileSync(pkgPath, "utf8")
      const hash = "sha256-" + createHash("sha256").update(content).digest("base64")
      return hash === (plugin as any).integrity
        ? { ok: true }
        : { ok: false, reason: `Integrity mismatch: expected ${(plugin as any).integrity}` }
    } catch (e: any) {
      return { ok: false, reason: `Integrity check failed: ${e.message}` }
    }
  }

  // ─── Sprint 10+: Auto-update detection ───────────────────────────────────────

  /** Check if an installed plugin has a newer version in the registry. */
  checkForUpdate(pluginName: string): { hasUpdate: boolean; current?: string; latest?: string; error?: string } {
    const plugin = this.getByName(pluginName)
    if (!plugin) return { hasUpdate: false, error: `Plugin '${pluginName}' not in registry` }
    try {
      const { existsSync, readFileSync } = require("fs") as typeof import("fs")
      const { join } = require("path") as typeof import("path")
      const pkgPath = join(process.cwd(), "node_modules", pluginName, "package.json")
      if (!existsSync(pkgPath)) return { hasUpdate: false, error: "plugin not installed" }
      const current = JSON.parse(readFileSync(pkgPath, "utf8")).version ?? "0.0.0"
      const latest  = plugin.version
      const parseV  = (v: string) => v.replace(/[^0-9.]/g, "").split(".").map(Number)
      const [ca, cb, cc] = parseV(current)
      const [la, lb, lc] = parseV(latest)
      const hasUpdate = la > ca || (la === ca && lb > cb) || (la === ca && lb === cb && lc > cc)
      return { hasUpdate, current, latest }
    } catch (e: any) {
      return { hasUpdate: false, error: `Update check failed: ${e.message}` }
    }
  }

  /** Check all registered plugins for available updates. */
  checkAllUpdates(): Array<{ name: string; hasUpdate: boolean; current?: string; latest?: string; error?: string }> {
    return this.plugins.map(p => ({ name: p.name, ...this.checkForUpdate(p.name) }))
  }
}

export const registry = new PluginRegistry()
