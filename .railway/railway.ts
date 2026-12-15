import { bucket, defineRailway, github, image, postgres, project, service, volume } from "railway/iac";

export default defineRailway(() => {
  const Postgres = postgres("Postgres", { region: "iad", volume: { allowOnlineResize: true, region: "iad", sizeMB: 500 } });
  Postgres.deploy = { multiRegionConfig: { iad: { numReplicas: 1 } } };
  Postgres.networking = { privateNetworkEndpoint: "postgres", tcpProxies: { "5432": {} } };
  const cockroachdbVolume = volume("cockroachdb-volume", { alerts: { usage: { "100": {}, "80": {}, "95": {} } }, allowOnlineResize: true, region: "iad", sizeMB: 500 });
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
  const CockroachDB = service("CockroachDB", {
    source: image("cockroachdb/cockroach:v26.4.2"),
    startCommand: "/bin/sh -c 'CRDB_USER=\"${CRDB_USER:-rugo}\"; CRDB_DATABASE=\"${CRDB_DATABASE:-rugo_learning}\"; D=/cockroach/cockroach-data; C=$D/certs; CR=/cockroach/cockroach; Q=$(printf \"\\047\"); echo \"cockroach uid=$(id -u) mount_owner=$(stat -c %u:%g $D)\"; mkdir -p $C; if [ ! -f $C/node.crt ]; then $CR cert create-ca --certs-dir=$C --ca-key=$C/ca.key && $CR cert create-node localhost 127.0.0.1 $(hostname) $RAILWAY_PRIVATE_DOMAIN $RAILWAY_TCP_PROXY_DOMAIN $RAILWAY_PUBLIC_DOMAIN --certs-dir=$C --ca-key=$C/ca.key && $CR cert create-client root --certs-dir=$C --ca-key=$C/ca.key || exit 1; fi; ( until $CR sql --certs-dir=$C --host=127.0.0.1 -e \"select 1\" >/dev/null 2>&1; do sleep 1; done; $CR sql --certs-dir=$C --host=127.0.0.1 -e \"CREATE USER IF NOT EXISTS \\\"$CRDB_USER\\\"; ALTER USER \\\"$CRDB_USER\\\" WITH PASSWORD ${Q}${CRDB_PASSWORD}${Q}; GRANT admin TO \\\"$CRDB_USER\\\"; CREATE DATABASE IF NOT EXISTS \\\"$CRDB_DATABASE\\\";\" && echo \"cockroach user $CRDB_USER ready\" ) & exec $CR start-single-node --certs-dir=$C --store=$D/data --listen-addr=0.0.0.0:26257 --http-addr=0.0.0.0:8080 --advertise-addr=$RAILWAY_PRIVATE_DOMAIN --cache=.25 --max-sql-memory=.25'",
    build: { buildEnvironment: "V3", builder: "RAILPACK" },
    replicas: { "iad": 1 },
    networking: { privateNetworkEndpoint: "cockroachdb" },
    volumeMounts: { "/cockroach/cockroach-data": cockroachdbVolume },
  });

  return project("overflowing-eagerness", {
    variables: { managed: false },
    resources: [Postgres, rugoWeb, RugoTypeFast, CockroachDB, cockroachdbVolume, rugoBackups],
  });
});
