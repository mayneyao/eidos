// @ts-check

import sitemap from "@astrojs/sitemap"
import starlight from "@astrojs/starlight"
import { defineConfig } from "astro/config"
import starlightSidebarTopics from "starlight-sidebar-topics"
import starlightThemeFlexoki from "starlight-theme-flexoki"
import markdownPages from "./integrations/markdown.mjs"

export default defineConfig({
  site: "https://docs.eidos.space",
  build: {
    inlineStylesheets: "always",
  },
  vite: {
    plugins: [
      {
        name: "preserve-prerender-native-markdown-loader",
        apply: "build",
        enforce: "pre",
        applyToEnvironment: (environment) => environment.name === "prerender",
        async resolveId(source, importer) {
          if (source !== "satteri") return
          // Its native loader uses createRequire(import.meta.url). Keep it in
          // its installed package so pnpm's platform dependency stays resolvable.
          // Externalize the resolved entry, not a bare transitive dependency.
          const resolved = await this.resolve(source, importer, {
            skipSelf: true,
          })
          if (!resolved)
            throw new Error("Cannot resolve the Markdown native loader")
          return { ...resolved, external: true }
        },
      },
    ],
  },
  integrations: [
    starlight({
      components: { Head: "./src/components/Head.astro" },
      title: "Eidos Docs",
      description:
        "Guides to the Eidos File format and tools, and Eidos Lite for local folders, history, and optional Sync.",
      expressiveCode: {
        // Inline styles become inert set:html attributes in the current MDX
        // pipeline. Keep Expressive Code's standard fingerprinted stylesheet.
        emitExternalStylesheet: true,
      },
      favicon: "/favicon.svg",
      customCss: ["./src/styles/docs-home.css"],
      lastUpdated: true,
      social: [
        {
          icon: "github",
          label: "GitHub",
          href: "https://github.com/mayneyao/eidos",
        },
      ],
      defaultLocale: "root",
      locales: {
        root: {
          label: "English",
          lang: "en",
        },
        "zh-cn": {
          label: "简体中文",
          lang: "zh-CN",
        },
      },
      tableOfContents: {
        minHeadingLevel: 2,
        maxHeadingLevel: 4,
      },
      plugins: [
        starlightThemeFlexoki(),
        starlightSidebarTopics(
          [
            {
              id: "user-guide",
              label: {
                en: "User Guide",
                "zh-CN": "用户指南",
              },
              icon: "rocket",
              link: "/user-guide/",
              items: [
                {
                  label: "Install",
                  translations: { "zh-CN": "安装" },
                  items: [
                    "getting-started",
                    "getting-started/eidos-lite",
                    "getting-started/browser",
                  ],
                },
                {
                  label: "Pite and sidebar",
                  translations: { "zh-CN": "Pite 与侧边栏" },
                  items: [
                    "user-guide/agent",
                    "user-guide/sessions",
                    "user-guide/sidebar",
                  ],
                },
                {
                  label: "Basics",
                  translations: { "zh-CN": "基础使用" },
                  items: [
                    "concepts",
                    "user-guide/eidos-file-basics",
                    "user-guide/tables-and-fields",
                    "user-guide/formula",
                    "user-guide/records-and-editing",
                    "user-guide/views-and-querying",
                    "user-guide/import-and-export",
                  ],
                },
                {
                  label: "Advanced",
                  translations: { "zh-CN": "进阶使用" },
                  items: [
                    "user-guide/file-metadata",
                    "user-guide/data-safety",
                    "user-guide/history-and-recovery",
                    "user-guide/sync",
                    "user-guide/publishing",
                    "user-guide/troubleshooting",
                  ],
                },
                {
                  label: "Recipes",
                  translations: { "zh-CN": "操作指南" },
                  items: [
                    "recipes/sync-lan",
                    "recipes/sync-eidos",
                    "recipes/sync-custom-server",
                    "recipes/deploy-graft-cloudflare",
                    "recipes/deploy-graft-docker",
                    "recipes/manage-cloud-sync",
                    "recipes/publish-custom-domain",
                  ],
                },
              ],
            },
            {
              label: {
                en: "Eidos CLI",
                "zh-CN": "Eidos CLI",
              },
              icon: "random",
              link: "/cli/",
              items: [
                {
                  label: "Install",
                  translations: { "zh-CN": "安装" },
                  items: ["getting-started/cli"],
                },
                {
                  label: "Basics",
                  translations: { "zh-CN": "基础使用" },
                  items: ["cli"],
                },
                {
                  label: "Advanced",
                  translations: { "zh-CN": "进阶使用" },
                  items: [
                    "cli/automation-workflow",
                    "cli/serve",
                    "cli/publish",
                  ],
                },
              ],
            },
            {
              label: {
                en: "Eidos Plugins",
                "zh-CN": "Eidos 插件",
              },
              icon: "puzzle",
              link: "/plugins/",
              items: [
                {
                  label: "Basics",
                  translations: { "zh-CN": "基础使用" },
                  items: ["plugins"],
                },
                {
                  label: "Getting started",
                  translations: { "zh-CN": "开发入门" },
                  items: [
                    "plugins/concepts",
                    "plugins/guide",
                    "plugins/workflow",
                    "plugins/i18n",
                    "plugins/publishing",
                  ],
                },
                {
                  label: "Build interfaces",
                  translations: { "zh-CN": "构建界面" },
                  items: [
                    "plugins/views",
                    "plugins/text-reader",
                    "plugins/explorer",
                    "plugins/tables",
                  ],
                },
                {
                  label: "Data and host services",
                  translations: { "zh-CN": "数据与宿主服务" },
                  items: [
                    "plugins/files",
                    "plugins/audio",
                    "plugins/translation",
                    "plugins/resources",
                    "plugins/services",
                  ],
                },
                {
                  label: "Commands and background instances",
                  translations: { "zh-CN": "命令与后台实例" },
                  items: [
                    "plugins/actions",
                    "plugins/agent",
                    {
                      slug: "plugins/background",
                      badge: { text: "Lite", variant: "note" },
                    },
                    {
                      slug: "plugins/native-processes",
                      badge: { text: "Lite", variant: "note" },
                    },
                  ],
                },
                {
                  label: "Reference",
                  translations: { "zh-CN": "参考" },
                  items: [
                    "plugins/api",
                    "plugins/api/manifest",
                    "plugins/api/context",
                    {
                      label: "Files and tables",
                      translations: { "zh-CN": "文件与表格" },
                      collapsed: true,
                      items: [
                        "plugins/api/document",
                        "plugins/api/fs",
                        "plugins/api/filemeta",
                        "plugins/api/eidos",
                      ],
                    },
                    {
                      label: "Settings and services",
                      translations: { "zh-CN": "设置与服务" },
                      collapsed: true,
                      items: [
                        "plugins/api/settings",
                        "plugins/api/storage",
                        "plugins/api/fetch",
                        "plugins/api/network",
                      ],
                    },
                    {
                      label: "Interface and execution",
                      translations: { "zh-CN": "界面与执行" },
                      collapsed: true,
                      items: [
                        "plugins/api/ui",
                        "plugins/api/explorer",
                        "plugins/api/actions",
                        "plugins/api/background",
                        "plugins/api/sidecar",
                        {
                          slug: "plugins/api/events",
                          badge: { text: "Lite", variant: "note" },
                        },
                      ],
                    },
                    "plugins/api/types",
                  ],
                },
              ],
            },
            {
              label: {
                en: "Eidos File Specs",
                "zh-CN": "Eidos File 规范",
              },
              icon: "document",
              link: "/specifications/",
              items: [
                {
                  label: "Start reading",
                  translations: { "zh-CN": "开始阅读" },
                  items: ["specifications"],
                },
                {
                  label: "Core specifications",
                  translations: { "zh-CN": "核心规范" },
                  items: [
                    "specifications/file-format-1-0",
                    "specifications/runtime-1-0",
                  ],
                },
                {
                  label: "Integration specifications",
                  translations: { "zh-CN": "集成规范" },
                  items: [
                    "specifications/adapter-1-0",
                    "specifications/ui-1-0",
                  ],
                },
                {
                  label: "Advanced specifications",
                  translations: { "zh-CN": "扩展规范" },
                  items: [
                    "specifications/system-metadata-merge-1-0",
                    "specifications/standard-views-1-0",
                    "specifications/eidos-flavored-markdown-1-0",
                  ],
                },
              ],
            },
          ],
          {
            exclude: ["/", "/zh-cn/"],
            topics: {
              "user-guide": ["/legacy", "/zh-cn/legacy"],
            },
          }
        ),
      ],
    }),
    sitemap(),
    markdownPages(),
  ],
})
