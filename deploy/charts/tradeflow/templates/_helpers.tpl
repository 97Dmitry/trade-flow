{{- define "tf.roles" -}}
{{- $roles := list "api" "web" "worker" -}}
{{- if .Values.devtools -}}
{{- if or (ne .Values.stage "local") (ne .Values.mode "helm") .Values.writerTag -}}
{{- fail "DevTools requires a local Helm release with all writers updated" -}}
{{- end -}}
{{- $roles = append $roles "devtools" -}}
{{- end -}}
{{- if ne .Values.profile "core" -}}
{{- $roles = concat $roles (list "relay" "notifications-delivery") -}}
{{- end -}}
{{- if has .Values.profile (list "analytics" "full") -}}
{{- $roles = concat $roles (list "analytics-api" "analytics-consumer") -}}
{{- else if .Values.analytics -}}
{{- fail "Analytics requires the analytics or full profile" -}}
{{- end -}}
{{- if has .Values.profile (list "search" "full") -}}
{{- $roles = concat $roles (list "search" "search-indexer") -}}
{{- else if ne .Values.engine "postgres" -}}
{{- fail "Search requires the search or full profile" -}}
{{- end -}}
{{- toJson $roles -}}
{{- end -}}

{{- define "tf.prometheus" -}}
global: {scrape_interval: 10s, evaluation_interval: 10s}
rule_files: ["/config/alerts.yml"]
scrape_configs:
  {{- range $role,$port := .metrics }}
  - job_name: {{ $role }}
    metrics_path: {{ ternary "/api/v1/metrics" "/metrics" (eq $role "api") }}
    {{- if not (hasPrefix "analytics-" $role) }}
    authorization: {credentials_file: /auth/token}
    {{- end }}
    dns_sd_configs:
      - type: A
        names: ["metrics-pods-{{ $role }}.{{ $.namespace }}.svc.cluster.local."]
        port: {{ $port }}
        refresh_interval: 5s
  {{- end }}
{{- end -}}

{{- define "tf.alerts" -}}
groups:
  - name: tradeflow
    rules:
      - alert: TradeFlowScrapeDown
        expr: up == 0
        for: 30s
        labels: {severity: warning}
        annotations: {summary: "Не удаётся прочитать метрики процесса"}
      {{- if not .paused }}
      {{- range $role,$port := .metrics }}
      - alert: TradeFlowRoleMissing
        expr: absent(up{job="{{ $role }}"})
        for: 90s
        labels: {severity: warning, job: "{{ $role }}"}
        annotations: {summary: "Нет целей обязательной роли"}
      {{- end }}
      {{- end }}
{{- end -}}

{{- define "tf.podSecurity" -}}
runAsNonRoot: true
runAsUser: 1000
runAsGroup: 1000
fsGroup: 1000
seccompProfile: {type: RuntimeDefault}
{{- end -}}
{{- define "tf.containerSecurity" -}}
allowPrivilegeEscalation: false
readOnlyRootFilesystem: true
capabilities: {drop: ["ALL"]}
{{- end -}}

{{- define "tf.resources" -}}
{{- if has . (list "web" "api") }}
requests: {cpu: 150m, memory: {{ ternary "320Mi" "256Mi" (eq . "api") }}}
limits: {cpu: 1000m, memory: 768Mi}
{{- else if hasPrefix "analytics-" . }}
requests: {cpu: 50m, memory: 96Mi}
limits: {cpu: 500m, memory: 384Mi}
{{- else }}
requests: {cpu: 100m, memory: 192Mi}
limits: {cpu: 750m, memory: 512Mi}
{{- end }}
{{- end -}}

{{- define "tf.probe" -}}
{{- if eq .role "api" -}}
httpGet: {path: /api/v1/health/{{ .path }}, port: 3001}
{{- else if eq .role "analytics-api" -}}
httpGet: {path: /health/{{ .path }}, port: 8090}
{{- else if eq .role "web" -}}
httpGet: {path: /login, port: 3000}
{{- else -}}
tcpSocket: {port: {{ get (dict "search" 9320 "analytics-consumer" 9320 "devtools" 3003) .role | default 9091 }}}
{{- end -}}
{{- end -}}
