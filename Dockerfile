# Service image for the API. CI, Compose, and Railway all build it from the
# repository root, so the build context must stay the repository root.
FROM golang:1.27.5-alpine AS build

WORKDIR /src

RUN apk add --no-cache ca-certificates

COPY services/user/go.mod services/user/go.sum ./
RUN go mod download

COPY services/user/ ./

# Railway uploads the source tree without git metadata. Its deploy job
# writes BUILD_REVISION alongside go.mod before uploading.
ARG REVISION=dev
RUN if [ -s BUILD_REVISION ]; then REVISION="$(cat BUILD_REVISION)"; fi \
    && CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w -X typefast/services/user/internal/observability.Version=$REVISION" -o /out/api ./cmd/api \
    && CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/migrate ./cmd/migrate \
    && CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/admin ./cmd/admin \
    && CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/keygen ./cmd/keygen

FROM alpine:3.21

RUN apk add --no-cache ca-certificates \
    && adduser -D -H -u 10001 app

WORKDIR /app

COPY --from=build /out/ /app/

USER 10001

# 3001 is the API; 9091 is the metrics listener (METRICS_ADDR).
EXPOSE 3001 9091

# Follow PORT, which hosts such as Railway set to their own listen port.
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
    CMD wget -qO- "http://127.0.0.1:${PORT:-3001}/healthz" > /dev/null || exit 1

ENTRYPOINT ["/app/api"]
