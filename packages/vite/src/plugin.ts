/**
 * tailwind-styled-v4 — Vite Plugin
 *
 * Usage in vite.config.ts:
 *   import { tailwindStyledPlugin } from "tailwind-styled-v4/vite"
 *   export default defineConfig({
 *     plugins: [react(), tailwindStyledPlugin()]
 *   })
 */

import fs from "node:fs"
import path from "node:path"

import type { TransformOptions } from "@tailwind-styled/compiler"
import { generateSafelist, shouldProcess, transformSource } from "@tailwind-styled/compiler"
import { createEngine } from "@tailwind-styled/engine"
import { scanWorkspace } from "@tailwind-styled/scanner"

export interface VitePluginOptions extends TransformOptions {
  include?: RegExp
  exclude?: RegExp
  scanDirs?: string[]
  safelistOutput?: string
  generateSafelist?: boolean
  /** Emit scanner summary JSON in build mode. */
  scanReportOutput?: string
  /** Run unified engine.build() at build end (compileCss disabled by default). */
  useEngineBuild?: boolean
  /** v4.9: Generate per-route CSS chunks at build end. Default: false */
  routeCss?: boolean
  /** v4.9: Output directory for route CSS chunks. Default: dist/route-css */
  routeCssDir?: string
  /** v4.9: Run dead style elimination on each route CSS chunk. Default: true when routeCss */
  deadStyleElimination?: boolean
}

export function tailwindStyledPlugin(opts: VitePluginOptions = {}): any {
  const {
    include = /\.(tsx|ts|jsx|js)$/,
    exclude = /node_modules/,
    scanDirs = ["src"],
    safelistOutput = ".tailwind-styled-safelist.json",
    scanReportOutput = ".tailwind-styled-scan-report.json",
    generateSafelist: doSafelist = true,
    useEngineBuild = true,
    routeCss = false,
    routeCssDir: routeCssDirOpt,
    deadStyleElimination = true,
    ...transformOpts
  } = opts

  let root = process.cwd()
  let isDev = true

  return {
    name: "tailwind-styled-v4",
    enforce: "pre" as const,

    configResolved(config: any) {
      root = config.root
      isDev = config.command === "serve"
    },

    transform(source: string, id: string) {
      const filepath = id.split("?")[0]
      if (!include.test(filepath)) return null
      if (exclude.test(filepath)) return null
      if (!shouldProcess(filepath)) return null

      const result = transformSource(source, {
        ...transformOpts,
        mode: transformOpts.mode ?? (isDev ? "runtime" : "zero-runtime"),
        addDataAttr: transformOpts.addDataAttr ?? isDev,
        filename: filepath,
      })

      if (!result.changed) return null
      return { code: result.code, map: null }
    },

    async buildEnd() {
      if (isDev) return

      if (doSafelist) {
        try {
          generateSafelist(
            scanDirs.map((d) => path.resolve(root, d)),
            path.resolve(root, safelistOutput),
            root
          )
        } catch (e) {
          console.warn("[tailwind-styled-v4] Safelist generation failed:", e)
        }
      }

      try {
        const report = scanWorkspace(root)
        const reportPath = path.resolve(root, scanReportOutput)
        fs.writeFileSync(
          reportPath,
          JSON.stringify(
            {
              root,
              totalFiles: report.totalFiles,
              uniqueClassCount: report.uniqueClasses.length,
            },
            null,
            2
          ) + "\n"
        )
      } catch (e) {
        console.warn("[tailwind-styled-v4] Scan report generation failed:", e)
      }

      if (useEngineBuild) {
        try {
          const engine = await createEngine({ root, compileCss: false })
          await engine.build()
        } catch (e) {
          console.warn("[tailwind-styled-v4] Engine build step failed:", e)
        }
      }

      // v4.9: Route-based CSS splitting
      if (routeCss) {
        try {
          const { spawnSync } = await import("node:child_process")
          const splitScript  = path.resolve(root, "scripts/v49/split-routes.mjs")
          const outDir       = routeCssDirOpt
            ? path.resolve(root, routeCssDirOpt)
            : path.join(root, "dist", "route-css")

          if (fs.existsSync(splitScript)) {
            const result = spawnSync(process.execPath, [splitScript, root, outDir], {
              encoding: "utf8", timeout: 60_000, cwd: root,
            })

            if (result.status === 0) {
              let stats: any = {}
              try { stats = JSON.parse(result.stdout) } catch {}
              const routeCount = Object.keys(stats.manifest ?? {}).length
              const totalKb    = ((stats.totalSizeBytes ?? 0) / 1024).toFixed(1)
              console.log(
                `[tailwind-styled-v4] ✓ Route CSS: ${routeCount} routes, ${totalKb}KB → ${outDir}`
              )

              // Dead style elimination per route
              if (deadStyleElimination && stats.manifest) {
                const shakeScript = path.resolve(root, "scripts/v47/shake-css.mjs")
                if (fs.existsSync(shakeScript)) {
                  let saved = 0
                  for (const cssRelPath of Object.values(stats.manifest as Record<string, string>)) {
                    const cssFile = path.resolve(root, cssRelPath)
                    if (!fs.existsSync(cssFile)) continue
                    const before = fs.statSync(cssFile).size
                    const sr = spawnSync(process.execPath,
                      [shakeScript, cssFile, "--classes-from", root],
                      { encoding: "utf8", timeout: 30_000, cwd: root })
                    if (sr.status === 0) saved += Math.max(0, before - (fs.existsSync(cssFile) ? fs.statSync(cssFile).size : before))
                  }
                  if (saved > 0) console.log(`[tailwind-styled-v4] ✓ Dead styles: ~${(saved/1024).toFixed(1)}KB saved`)
                }
              }
            } else {
              console.warn("[tailwind-styled-v4] split-routes failed:", result.stderr?.slice(0, 200))
            }
          } else {
            console.warn("[tailwind-styled-v4] split-routes script not found — run from project root")
          }
        } catch (e) {
          console.warn("[tailwind-styled-v4] Route CSS generation failed:", e)
        }
      }
    },

    handleHotUpdate({ file, server }: any) {
      if (include.test(file) && shouldProcess(file)) {
        server.ws.send({ type: "full-reload" })
      }
    },
  }
}

export default tailwindStyledPlugin
