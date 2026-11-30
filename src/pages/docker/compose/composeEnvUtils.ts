import type { DockerComposeRecord, DockerComposeServiceInfo } from '@/types'

export interface ParsedEnvVar {
    name: string
    defaultValue: string
    hasDefault: boolean
    occurrences: number
}

export interface MergedComposeItem {
    id: string // UUID (若为外部未关联项目则暂为空)
    name: string // Project Name
    isLocal: boolean
    localRecord?: DockerComposeRecord
    status: 'running' | 'partially_running' | 'stopped' | 'not_deployed'
    runningServices: number
    totalServices: number
    services: DockerComposeServiceInfo[]
    configFiles: string
    createdAt: string
    updatedAt: string
}

export const DEFAULT_COMPOSE_NAME = 'nginx-web'
export const DEFAULT_COMPOSE_YAML = `services:
  web:
    image: nginx:alpine
    container_name: nginx-web
    restart: always
    ports:
      - "8080:80"
`

/** 自动从 Compose YAML 文本中扫描 ${VAR}、${VAR:-default}、${VAR-default}、${VAR:?err} 及 $VAR 占位符 */
export function scanEnvVarsFromYaml(content: string): ParsedEnvVar[] {
    if (!content) return []
    const map = new Map<string, ParsedEnvVar>()

    // 1. 匹配 ${VAR:-default} 或 ${VAR-default} 或 ${VAR:?err} 或 ${VAR} (忽略转义 $$)
    const bracketRegex = /(?<!\$)\$\{([a-zA-Z_0-9]+)(?::?[-?]([^}]*))?\}/g
    let match: RegExpExecArray | null
    while ((match = bracketRegex.exec(content)) !== null) {
        const name = match[1]
        if (!name || /^\d+$/.test(name)) continue

        const hasDefault = match[2] !== undefined
        const defaultValue = match[2] !== undefined ? match[2] : ''

        const existing = map.get(name)
        if (existing) {
            existing.occurrences++
            if (!existing.hasDefault && hasDefault) {
                existing.defaultValue = defaultValue
                existing.hasDefault = true
            }
        } else {
            map.set(name, {
                name,
                defaultValue,
                hasDefault,
                occurrences: 1,
            })
        }
    }

    // 2. 匹配简单变量 $VAR
    const simpleRegex = /(?<!\$)\$([a-zA-Z_][a-zA-Z0-9_]*)(?![a-zA-Z0-9_{])/g
    while ((match = simpleRegex.exec(content)) !== null) {
        const name = match[1]
        if (!name) continue
        const existing = map.get(name)
        if (existing) {
            existing.occurrences++
        } else {
            map.set(name, {
                name,
                defaultValue: '',
                hasDefault: false,
                occurrences: 1,
            })
        }
    }

    return Array.from(map.values())
}

/** 为外部 Compose 项目构造基础 YAML 模板 */
export function buildExternalComposeYaml(
    projectName: string,
    services?: DockerComposeServiceInfo[]
): string {
    const body =
        services && services.length > 0
            ? services.map((svc) => `  ${svc.serviceName}:\n    image: ${svc.image}\n`).join('')
            : `  app:\n    image: alpine\n`
    return `# External Project: ${projectName}\nservices:\n${body}`
}
