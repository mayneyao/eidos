import { lazy, Suspense, type ComponentProps } from "react"
const LazyAgentPanel = lazy(async () => ({
  default: (await import("./agent-panel")).AgentPanel,
}))
export function AgentPanel(props: ComponentProps<typeof LazyAgentPanel>) {
  return (
    <Suspense fallback={null}>
      <LazyAgentPanel {...props} />
    </Suspense>
  )
}
const LazyAgentPluginDetails = lazy(async () => ({
  default: (await import("./settings/agent-plugin-details")).AgentPluginDetails,
}))
export function AgentPluginDetails(
  props: ComponentProps<typeof LazyAgentPluginDetails>
) {
  return (
    <Suspense fallback={null}>
      <LazyAgentPluginDetails {...props} />
    </Suspense>
  )
}
const LazyTurnReview = lazy(async () => ({
  default: (await import("./changes/agent-turn-card")).TurnReview,
}))
export function TurnReview(props: ComponentProps<typeof LazyTurnReview>) {
  return (
    <Suspense fallback={null}>
      <LazyTurnReview {...props} />
    </Suspense>
  )
}
const LazySessionPreview = lazy(async () => ({
  default: (await import("./sessions/agent-inspector")).SessionPreview,
}))
export function SessionPreview(
  props: ComponentProps<typeof LazySessionPreview>
) {
  return (
    <Suspense fallback={null}>
      <LazySessionPreview {...props} />
    </Suspense>
  )
}
const LazyExtensionActions = lazy(async () => ({
  default: (await import("./settings/agent-extensions")).ExtensionActions,
}))
export function ExtensionActions(
  props: ComponentProps<typeof LazyExtensionActions>
) {
  return (
    <Suspense fallback={null}>
      <LazyExtensionActions {...props} />
    </Suspense>
  )
}
const LazyExtensionDetails = lazy(async () => ({
  default: (await import("./settings/agent-extensions")).ExtensionDetails,
}))
export function ExtensionDetails(
  props: ComponentProps<typeof LazyExtensionDetails>
) {
  return (
    <Suspense fallback={null}>
      <LazyExtensionDetails {...props} />
    </Suspense>
  )
}
const LazyNpmInstallForm = lazy(async () => ({
  default: (await import("./settings/agent-extensions")).NpmInstallForm,
}))
export function NpmInstallForm(
  props: ComponentProps<typeof LazyNpmInstallForm>
) {
  return (
    <Suspense fallback={null}>
      <LazyNpmInstallForm {...props} />
    </Suspense>
  )
}
