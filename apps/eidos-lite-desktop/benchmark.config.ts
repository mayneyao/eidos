import config from "./vitest.config"
export default {
  ...config,
  test: {
    ...config.test,
    include: ["src/main/agent/benchmark/run.bench.ts"],
    bail: 1,
  },
}
