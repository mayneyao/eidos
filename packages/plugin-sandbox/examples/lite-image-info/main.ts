import type { Mount } from "@eidos.space/plugin-sdk"
const mount: Mount = async (ctx, root) => {
  if (!ctx.capabilities.fs) throw Error("File required")
  const image = document.createElement("img")
  image.src = await ctx.capabilities.fs.getUrl()
  image.style.maxWidth = "100%"
  root.append(image)
}
export default mount
