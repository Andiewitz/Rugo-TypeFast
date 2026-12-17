#!/bin/sh
set -eu

# Alertmanager has no native environment expansion in its config file. The
# entrypoint substitutes the deployment webhook URL into the mounted template
# and starts Alertmanager with the rendered copy.
template=/etc/alertmanager/alertmanager.yml.tpl
rendered=/tmp/alertmanager.yml
default_url=http://127.0.0.1:9099/alerts
url=${ALERT_WEBHOOK_URL:-$default_url}

# Escape sed replacement metacharacters so URLs with & or | stay intact.
escaped=$(printf '%s' "$url" | sed 's/[&|]/\\&/g')
sed "s|__ALERT_WEBHOOK_URL__|$escaped|g" "$template" > "$rendered"

exec /bin/alertmanager \
  --config.file="$rendered" \
  --storage.path=/alertmanager \
  --web.listen-address=0.0.0.0:9093
