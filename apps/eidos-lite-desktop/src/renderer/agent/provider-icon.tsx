import { Server } from "lucide-react"
import "./provider-icon.css"

const icons = import.meta.glob<string>("./settings/provider-icons/*.svg", {
  query: "?url",
  import: "default",
  eager: true,
})
const brands = new Map([
  ["openai-codex", "openai"],
  ["github-copilot", "githubcopilot"],
  ["google", "gemini"],
  ["google-ai-ultra", "gemini"],
  ["google-vertex", "vertexai"],
  ["amazon-bedrock", "bedrock"],
  ["ant-ling", "ling"],
  ["cloudflare-ai-gateway", "cloudflare"],
  ["cloudflare-workers-ai", "cloudflare"],
  ["kimi-coding", "kimi"],
  ["minimax-cn", "minimax"],
  ["moonshotai", "moonshot"],
  ["moonshotai-cn", "moonshot"],
  ["opencode-go", "opencode"],
  ["typesafe", "typesafeai"],
  ["vercel-ai-gateway", "vercel"],
  ["zai-coding-cn", "zai"],
])
export function providerIconUrl(provider: string) {
  const brand = provider.startsWith("qwen-token-plan")
    ? "qwen"
    : provider === "xiaomi" || provider.startsWith("xiaomi-token-plan-")
      ? "xiaomimimo"
      : (brands.get(provider) ?? provider)
  return icons["./settings/provider-icons/" + brand + ".svg"]
}

export function ProviderIcon({ provider }: { provider: string }) {
  const url = providerIconUrl(provider)
  return (
    <span className="model-provider-icon" aria-hidden="true">
      {url ? (
        <span style={{ maskImage: 'url("' + url + '")' }} />
      ) : (
        <Server size={15} />
      )}
    </span>
  )
}
