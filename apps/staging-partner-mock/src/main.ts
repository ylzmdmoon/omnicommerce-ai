import { loadPartnerMockConfig } from "./config.js";
import { openDurableScenarioStore } from "./durable-state.js";
import { createPartnerMockServer } from "./server.js";

async function main(): Promise<void> {
  const config = loadPartnerMockConfig();
  const store = openDurableScenarioStore({
    statePath: config.statePath,
    bootstrap: config.canonicalBootstrap
  });
  const { server } = createPartnerMockServer(config, store);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(config.port, config.host, () => resolve());
  });
  process.stdout.write(`${JSON.stringify({
    service: "staging-partner-mock",
    event: "listening",
    host: config.host,
    port: config.port
  })}\n`);
}

void main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "Unknown startup failure";
  process.stderr.write(`${JSON.stringify({ service: "staging-partner-mock", event: "startup_failed", message })}\n`);
  process.exitCode = 1;
});
