#!/usr/bin/env node

import fs from "node:fs"
import path from "node:path"

type TemplateHandler = (projectDir: string, name: string) => void

const TEMPLATES: Record<string, TemplateHandler> = {
  "next-app": createNextApp,
  "vite-react": createViteReactApp,
  "vite-vue": createViteVueApp,
  "vite-svelte": createViteSvelteApp,
  simple: createSimpleApp,
}

function prompt(q: string): string {
  process.stdout.write(q)
  const buf = Buffer.alloc(256)
  const n = fs.readSync(0, buf, 0, buf.length, null)
  return buf.slice(0, n).toString().trim()
}

function parseArgs(argv: string[]) {
  const positional = argv.filter((arg) => !arg.startsWith("-"))
  const name = positional[0]
  const templateArg = argv.find((arg) => arg.startsWith("--template="))
  const template = templateArg?.split("=")[1]
  return { name, template }
}

async function main() {
  const rawArgs = process.argv.slice(2)
  const parsed = parseArgs(rawArgs)

  console.log("\n┌─────────────────────────────────────────────┐")
  console.log("│     tailwind-styled-v4 — Project Generator  │")
  console.log("│     Zero-config. Zero-runtime. RSC-Aware.   │")
  console.log("└─────────────────────────────────────────────┘\n")

  const name = (parsed.name ?? prompt("Project name (my-app): ")) || "my-app"
  const template =
    (parsed.template ??
      prompt("Template [next-app/vite-react/vite-vue/vite-svelte/simple] (next-app): ")) ||
    "next-app"

  const handler = TEMPLATES[template]
  if (!handler) {
    console.error(`Unknown template: ${template}`)
    process.exit(1)
  }

  const projectDir = path.resolve(process.cwd(), name)
  if (fs.existsSync(projectDir)) {
    console.error(`Directory ${name} already exists.`)
    process.exit(1)
  }

  console.log(`\nCreating ${template} in ./${name}...\n`)
  handler(projectDir, name)

  console.log(`
✅ Done! Get started:

  cd ${name}
  npm install
  npm run dev
`)
}

function createNextApp(dir: string, name: string) {
  fs.mkdirSync(dir, { recursive: true })
  fs.mkdirSync(path.join(dir, "src/app"), { recursive: true })

  fs.writeFileSync(
    path.join(dir, "package.json"),
    JSON.stringify(
      {
        name,
        version: "0.1.0",
        private: true,
        scripts: { dev: "next dev --turbopack", build: "next build", start: "next start" },
        dependencies: {
          next: "^15",
          react: "^19",
          "react-dom": "^19",
          "tailwind-styled-v4": "^2",
        },
        devDependencies: {
          tailwindcss: "^4",
          typescript: "^5",
          "@types/react": "^19",
          "@types/node": "^20",
        },
      },
      null,
      2
    )
  )

  fs.writeFileSync(
    path.join(dir, "next.config.ts"),
    `import type { NextConfig } from "next"
import { withTailwindStyled } from "tailwind-styled-v4/next"

const nextConfig: NextConfig = {}
export default withTailwindStyled()(nextConfig)
`
  )

  fs.writeFileSync(path.join(dir, "src/app/globals.css"), `@import "tailwindcss";\n`)
  fs.writeFileSync(
    path.join(dir, "src/app/layout.tsx"),
    `import "./globals.css"

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>
}
`
  )

  fs.writeFileSync(
    path.join(dir, "src/app/page.tsx"),
    `import { tw } from "tailwind-styled-v4"

const Page = tw.main\`min-h-screen grid place-items-center bg-zinc-950 text-white\`

export default function HomePage() {
  return <Page>${name}</Page>
}
`
  )
}

function createViteReactApp(dir: string, name: string) {
  fs.mkdirSync(path.join(dir, "src"), { recursive: true })
  fs.writeFileSync(
    path.join(dir, "package.json"),
    JSON.stringify(
      {
        name,
        private: true,
        type: "module",
        scripts: { dev: "vite", build: "vite build", preview: "vite preview" },
        dependencies: { react: "^19", "react-dom": "^19", "tailwind-styled-v4": "^2" },
        devDependencies: {
          vite: "^6",
          "@vitejs/plugin-react": "^4",
          tailwindcss: "^4",
          typescript: "^5",
        },
      },
      null,
      2
    )
  )

  fs.writeFileSync(
    path.join(dir, "vite.config.ts"),
    `import { defineConfig } from "vite"
import react from "@vitejs/plugin-react"
import { tailwindStyledPlugin } from "tailwind-styled-v4/vite"

export default defineConfig({ plugins: [react(), tailwindStyledPlugin()] })
`
  )

  fs.writeFileSync(path.join(dir, "src/main.tsx"), `console.log("${name} - vite react template")\n`)
}

function createViteVueApp(dir: string, name: string) {
  fs.mkdirSync(path.join(dir, "src"), { recursive: true })
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({
    name, private: true, type: "module",
    scripts: { dev: "vite", build: "vite build", preview: "vite preview" },
    dependencies: { "vue": "^3.4.0", "tailwind-merge": "^3.5.0", "@tailwind-styled/vue": "^4.2.0" },
    devDependencies: { "vite": "^5.0.0", "@vitejs/plugin-vue": "^5.0.0", "typescript": "^5.0.0", "tailwindcss": "^4.0.0", "@tailwindcss/vite": "^4.0.0" }
  }, null, 2))
  fs.writeFileSync(path.join(dir, "vite.config.ts"), `import { defineConfig } from "vite"
import vue from "@vitejs/plugin-vue"
import tailwindcss from "@tailwindcss/vite"

export default defineConfig({
  plugins: [vue(), tailwindcss()],
})
`)
  fs.writeFileSync(path.join(dir, "src/main.ts"), `import { createApp } from "vue"
import { TailwindStyledPlugin } from "@tailwind-styled/vue"
import App from "./App.vue"
import "./style.css"

createApp(App).use(TailwindStyledPlugin).mount("#app")
`)
  fs.writeFileSync(path.join(dir, "src/App.vue"), `<script setup lang="ts">
import { tw } from "@tailwind-styled/vue"

const Button = tw("button", {
  base: "px-4 py-2 rounded-lg font-medium transition-colors focus:outline-none focus:ring-2",
  variants: {
    intent: {
      primary: "bg-blue-500 text-white hover:bg-blue-600 focus:ring-blue-500",
      ghost: "bg-transparent border border-gray-200 hover:bg-gray-50 focus:ring-gray-200",
    },
  },
  defaultVariants: { intent: "primary" },
})

const count = ref(0)
</script>

<template>
  <div class="min-h-screen flex flex-col items-center justify-center gap-6 bg-gray-50">
    <h1 class="text-3xl font-bold text-gray-900">tailwind-styled + Vue 3</h1>
    <Button @click="count++">Count: {{ count }}</Button>
    <Button intent="ghost" @click="count = 0">Reset</Button>
  </div>
</template>
`)
  fs.writeFileSync(path.join(dir, "src/style.css"), `@import "tailwindcss";
`)
  fs.writeFileSync(path.join(dir, "index.html"), `<!doctype html>
<html lang="en">
  <head><meta charset="UTF-8"/><meta name="viewport" content="width=device-width, initial-scale=1.0"/>
  <title>${name}</title></head>
  <body><div id="app"></div><script type="module" src="/src/main.ts"></script></body>
</html>
`)
  console.log(\`\n✅ Created Vue 3 project: \${dir}\n   cd \${name} && npm install && npm run dev\`)
}

function createViteSvelteApp(dir: string, name: string) {
  fs.mkdirSync(path.join(dir, "src"), { recursive: true })
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({
    name, private: true, type: "module",
    scripts: { dev: "vite", build: "vite build", preview: "vite preview" },
    dependencies: { "tailwind-merge": "^3.5.0", "@tailwind-styled/svelte": "^4.2.0" },
    devDependencies: { "svelte": "^5.0.0", "@sveltejs/vite-plugin-svelte": "^3.0.0", "vite": "^5.0.0", "typescript": "^5.0.0", "tailwindcss": "^4.0.0", "@tailwindcss/vite": "^4.0.0" }
  }, null, 2))
  fs.writeFileSync(path.join(dir, "vite.config.ts"), `import { defineConfig } from "vite"
import { svelte } from "@sveltejs/vite-plugin-svelte"
import tailwindcss from "@tailwindcss/vite"

export default defineConfig({
  plugins: [svelte(), tailwindcss()],
})
`)
  fs.writeFileSync(path.join(dir, "src/main.ts"), `import App from "./App.svelte"
import "./app.css"

const app = new App({ target: document.getElementById("app")! })
export default app
`)
  fs.writeFileSync(path.join(dir, "src/App.svelte"), `<script lang="ts">
  import { cv } from "@tailwind-styled/svelte"

  const button = cv({
    base: "px-4 py-2 rounded-lg font-medium transition-colors focus:outline-none",
    variants: {
      intent: {
        primary: "bg-blue-500 text-white hover:bg-blue-600",
        ghost: "bg-transparent border border-gray-200 hover:bg-gray-50",
      },
    },
    defaultVariants: { intent: "primary" },
  })

  let count = 0
</script>

<div class="min-h-screen flex flex-col items-center justify-center gap-6 bg-gray-50">
  <h1 class="text-3xl font-bold text-gray-900">tailwind-styled + Svelte 5</h1>
  <button class={button({ intent: "primary" })} on:click={() => count++}>Count: {count}</button>
  <button class={button({ intent: "ghost" })} on:click={() => (count = 0)}>Reset</button>
</div>
`)
  fs.writeFileSync(path.join(dir, "src/app.css"), `@import "tailwindcss";
`)
  fs.writeFileSync(path.join(dir, "index.html"), `<!doctype html>
<html lang="en">
  <head><meta charset="UTF-8"/><meta name="viewport" content="width=device-width, initial-scale=1.0"/>
  <title>${name}</title></head>
  <body><div id="app"></div><script type="module" src="/src/main.ts"></script></body>
</html>
`)
  console.log(\`\n✅ Created Svelte 5 project: \${dir}\n   cd \${name} && npm install && npm run dev\`)
}

function createSimpleApp(dir: string, name: string) {
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(
    path.join(dir, "package.json"),
    JSON.stringify({ name, private: true, scripts: { dev: "node index.js" } }, null, 2)
  )
  fs.writeFileSync(path.join(dir, "index.js"), "console.log('tailwind-styled simple template ready')\n")
}

main().catch(console.error)

export { main }
