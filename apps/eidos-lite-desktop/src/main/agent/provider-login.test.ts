import { expect, it } from "vitest"
import { loginUrl } from "./provider-login"
it("only opens matching desktop login destinations", () => {
  expect(
    loginUrl(
      "openrouter",
      "https://openrouter.ai/auth?callback_url=x",
      "browser"
    )?.hostname
  ).toBe("openrouter.ai")
  expect(
    loginUrl("openai-codex", "https://openrouter.ai/auth", "browser")
  ).toBeUndefined()
  expect(
    loginUrl("github-copilot", "https://github.com/login/device", "device")
      ?.hostname
  ).toBe("github.com")
  for (const url of [
    "https://github.com.fake.test",
    "http://github.com",
    "file:///tmp/test",
    "https://name@github.com",
    "https://github.com:8080",
  ]) {
    expect(loginUrl("github-copilot", url, "device")).toBeUndefined()
  }
})
