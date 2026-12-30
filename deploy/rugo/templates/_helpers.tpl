{{/* Allow a complete draining generation plus one surge pod per workload. */}}
{{- define "rugo.peak" -}}
{{- add 1 (mul 2 .maxReplicas) -}}
{{- end -}}

{{- define "rugo.labels" -}}
app.kubernetes.io/instance: {{ .root.Release.Name | quote }}
app.kubernetes.io/component: {{ .name | quote }}
{{- end -}}

{{- define "rugo.containerSecurity" -}}
allowPrivilegeEscalation: false
readOnlyRootFilesystem: true
capabilities:
  drop: ["ALL"]
{{- end -}}

{{- define "rugo.podSecurity" -}}
automountServiceAccountToken: false
enableServiceLinks: false
securityContext:
  runAsNonRoot: true
  seccompProfile:
    type: RuntimeDefault
{{- end -}}

{{/* Spread each new rollout independently. A lone worker cannot satisfy
     a multi-pod floor, even when it has spare CPU. */}}
{{- define "rugo.spread" -}}
topologySpreadConstraints:
  - topologyKey: kubernetes.io/hostname
    maxSkew: 1
    {{- if gt (int .settings.minReplicas) 1 }}
    minDomains: 2
    whenUnsatisfiable: DoNotSchedule
    nodeTaintsPolicy: Honor
    matchLabelKeys: [pod-template-hash]
    {{- else }}
    whenUnsatisfiable: ScheduleAnyway
    {{- end }}
    labelSelector:
      matchLabels: {{ include "rugo.labels" . | nindent 8 }}
{{- end -}}

{{- define "rugo.capacity" -}}
{{- $min := int .settings.minReplicas -}}
{{- $max := int .settings.maxReplicas -}}
{{- if gt $min $max -}}
  {{- fail (printf "%s.minReplicas cannot exceed maxReplicas" .name) -}}
{{- end -}}
{{- if gt $min 1 }}
---
apiVersion: policy/v1
kind: PodDisruptionBudget
metadata:
  name: {{ .root.Release.Name }}-{{ .name }}
spec:
  maxUnavailable: 1
  unhealthyPodEvictionPolicy: AlwaysAllow
  selector:
    matchLabels: {{ include "rugo.labels" . | nindent 6 }}
{{- end }}
{{- if gt $max $min }}
---
apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata:
  name: {{ .root.Release.Name }}-{{ .name }}
spec:
  scaleTargetRef:
    apiVersion: apps/v1
    kind: Deployment
    name: {{ .root.Release.Name }}-{{ .name }}
  minReplicas: {{ $min }}
  maxReplicas: {{ .settings.maxReplicas }}
  metrics:
    - type: Resource
      resource:
        name: cpu
        target:
          type: Utilization
          averageUtilization: 65
  behavior:
    scaleUp:
      stabilizationWindowSeconds: 0
      policies:
        - {type: Pods, value: 1, periodSeconds: 30}
    scaleDown:
      stabilizationWindowSeconds: 300
      policies:
        - {type: Pods, value: 1, periodSeconds: 90}
{{- end }}
{{- end -}}
