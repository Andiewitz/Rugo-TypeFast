{{/* Enable at most one alternate peer for a read, before any response
     bytes reach the caller. Leave application errors and 429s alone. */}}
{{- define "rugo.readRetry" -}}
proxy_next_upstream error timeout invalid_header http_502 http_503 http_504;
proxy_next_upstream_tries 2;
{{- if gt (int .minReplicas) 1 }}
# Fit both attempts within the browser's request budget on the cluster LAN.
proxy_connect_timeout 250ms;
{{- if .course }}
proxy_read_timeout 800ms;
proxy_next_upstream_timeout 1100ms;
{{- else }}
proxy_read_timeout 4s;
proxy_next_upstream_timeout 4500ms;
{{- end }}
{{- end }}
{{- end -}}

{{- define "rugo.nginx" -}}
{{- $split := eq .Values.mode "split" -}}
{{- $reader := ternary .Values.courses .Values.api $split -}}
worker_processes 2;
worker_shutdown_timeout 35s;
pid /tmp/nginx.pid;
error_log /dev/stderr warn;
events { worker_connections 2048; }
http {
  server_tokens off;
  client_max_body_size 1m;
  client_body_temp_path /tmp/body;
  proxy_temp_path /tmp/proxy;
  fastcgi_temp_path /tmp/fastcgi;
  uwsgi_temp_path /tmp/uwsgi;
  scgi_temp_path /tmp/scgi;
  # Avoid logging reset tokens and other query parameters.
  log_format edge '$remote_addr $request_method $uri $status $request_time $upstream_addr upstream=$upstream_status';
  access_log /dev/stdout edge;

  # OSS NGINX >= 1.27.3 re-resolves ready pod addresses without reloads.
  resolver kube-dns.kube-system.svc.cluster.local valid=2s ipv6=off;
  resolver_timeout 2s;
  {{- $names := list "api" }}
  {{- if $split }}{{ $names = append $names "courses" }}{{ end }}
  {{- range $name := $names }}
  upstream {{ $name }} {
    zone {{ $name }} 128k;
    least_conn;
    server {{ $.Release.Name }}-{{ $name }}.{{ $.Release.Namespace }}.svc.cluster.local:3001 resolve max_fails=1 fail_timeout=5s;
    keepalive 16;
  }
  {{- end }}
  server {
    listen 8443 ssl;
    ssl_certificate /etc/rugo/tls/tls.crt;
    ssl_certificate_key /etc/rugo/tls/tls.key;
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_session_cache shared:SSL:4m;
    ssl_session_tickets off;
    proxy_http_version 1.1;
    proxy_connect_timeout 3s;
    proxy_read_timeout 35s;
    # Default to a single attempt, including for PUT and DELETE.
    proxy_next_upstream off;
    # Replace client-supplied proxy headers on the only trusted hop.
    proxy_set_header Host $host;
    proxy_set_header Connection "";
    proxy_set_header Forwarded "";
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-Proto https;
    proxy_set_header X-Forwarded-Host $host;
    proxy_set_header Authorization $auth;
    proxy_set_header Cookie $cookies;
    set $auth $http_authorization;
    set $cookies $http_cookie;
    location = /edge-health { return 200; }
    location = /healthz {
      if ($request_method !~ ^(GET|HEAD)$) { return 405; }
      {{- include "rugo.readRetry" .Values.api | nindent 6 }}
      proxy_pass http://api;
    }
    location ^~ /v1/courses/ {
      if ($request_method !~ ^(GET|HEAD|OPTIONS)$) { return 405; }
      {{- include "rugo.readRetry" (dict "course" true "minReplicas" $reader.minReplicas) | nindent 6 }}
      set $auth "";
      set $cookies "";
      proxy_pass http://{{ ternary "courses" "api" $split }};
    }
    location /v1/ {
      # Internal dispatch preserves method, path and query. Only safe
      # methods enter the retrying location. Writes retain the raw body.
      error_page 418 = @api_read;
      if ($request_method ~ ^(GET|HEAD|OPTIONS)$) { return 418; }
      proxy_pass http://api;
    }
    location @api_read {
      {{- include "rugo.readRetry" .Values.api | nindent 6 }}
      proxy_pass http://api;
    }
    location / { return 404; }
  }
}
{{- end -}}
