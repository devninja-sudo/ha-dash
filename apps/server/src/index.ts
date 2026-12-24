import { loadConfig, resolveRepositoryRoot } from "./config.js";
import { ConnectionSettings } from "./connection-settings.js";
import { openDatabase } from "./database.js";
import { createApplication, listen } from "./server.js";
import { HomeAssistantWebSocketClient } from "./home-assistant/client.js";
import { HomeAssistantStateStore } from "./home-assistant/state-store.js";
import { VictoriaMetricsClient } from "./metrics.js";
import { UpdateService } from "./updates.js";

const config = loadConfig();
const database = openDatabase(config.dataDirectory);
const connectionSettings = new ConnectionSettings(config);
const homeAssistantStore = new HomeAssistantStateStore();
const homeAssistantClient = new HomeAssistantWebSocketClient(connectionSettings.homeAssistantConfig(), homeAssistantStore);
const metricsClient = new VictoriaMetricsClient(connectionSettings.victoriaMetricsConfig(), database);
const application = createApplication(database, config.webDirectory, {
  homeAssistantClient,
  homeAssistantStore,
  metricsClient,
  connectionSettings,
  updates: new UpdateService(config.dataDirectory, resolveRepositoryRoot(), config.mode === "production"),
});
homeAssistantClient.start();
metricsClient.start();

try {
  await listen(application.httpServer, config);
  console.info(`ha-dash server listening on http://${config.host}:${config.port}`);
  console.info(`Absolute database path: ${config.databasePath}`);
} catch (error) {
  await application.close();
  console.error("Failed to start ha-dash server", error);
  process.exitCode = 1;
}

let shutdownStarted = false;
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    if (shutdownStarted) return;
    shutdownStarted = true;
    void application.close().then(() => {
      process.exitCode = 0;
    }).catch((error: unknown) => {
      console.error("Failed to shut down ha-dash server cleanly", error);
      process.exitCode = 1;
    });
  });
}
