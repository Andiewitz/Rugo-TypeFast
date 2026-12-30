{{- define "rugo.nginx" -}}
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
  log_format edge '$remote_addr $request_method $uri $status $request_time $upstream_addr';
  access_log /dev/stdout edge;

  # OSS NGINX >= 1.27.3 re-resolves ready pod addresses without reloads.
  resolver kube-dns.kube-system.svc.cluster.local valid=5s ipv6=off;
  resolver_timeout 2s;
  {{- $names := list "api" }}
  {{- if eq .Values.mode "split" }}{{ $names = append $names "courses" }}{{ end }}
  {{- range $name := $names }}
  upstream {{ $name }} {
    zone {{ $name }} 128k;
    least_conn;
    server {{ $.Release.Name }}-{{ $name }}.{{ $.Release.Namespace }}.svc.cluster.local:3001 resolve;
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
    proxy_next_upstream_tries 2;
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
    location = /healthz { proxy_pass http://api; }
    location ^~ /v1/courses/ {
      set $auth "";
      set $cookies "";
      proxy_pass http://{{ ternary "courses" "api" (eq .Values.mode "split") }};
    }
    location /v1/ { proxy_pass http://api; }
    location / { return 404; }
  }
}
{{- end -}}
