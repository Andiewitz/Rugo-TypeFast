import { bucket, defineRailway, github, postgres, project, service } from "railway/iac";

export default defineRailway(() => {
  const Postgres = postgres("Postgres", { region: "iad", volume: { allowOnlineResize: true, region: "iad", sizeMB: 500 } });
  Postgres.deploy = { multiRegionConfig: { iad: { numReplicas: 1 } } };
  Postgres.networking = { privateNetworkEndpoint: "postgres", tcpProxies: { "5432": {} } };
  const rugoBackups = bucket("rugo-backups", { region: "iad" });
  const rugoWeb = service("rugo-web", {
    build: { buildEnvironment: "V3", builder: "RAILPACK" },
    replicas: { "iad": 1 },
  });
  const RugoTypeFast = service("Rugo-TypeFast", {
    source: github("Andiewitz/Rugo-TypeFast", { branch: "main", checkSuites: true, commitSha: "3c3d46659c44b26e96b201a79fd258e4894b4d5b", upstreamUrl: "https://github.com/Andiewitz/Rugo-TypeFast" }),
    build: { buildEnvironment: "V3", builder: "RAILPACK" },
    replicas: { "iad": 1 },
    networking: { privateNetworkEndpoint: "rugo-typefast" },
  });
  return project("overflowing-eagerness", {
    variables: { managed: false },
    resources: [Postgres, rugoWeb, RugoTypeFast, rugoBackups],
  });
});
