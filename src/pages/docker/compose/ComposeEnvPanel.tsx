import type { Dispatch, SetStateAction } from 'react'
import { Sliders } from 'lucide-react'
import { Collapse as AntCollapse, Input as AntInput, Tag as AntTag } from 'antd'
import { useTranslation } from 'react-i18next'
import type { ParsedEnvVar } from './composeEnvUtils'

interface Props {
    scannedEnvVars: ParsedEnvVar[]
    envVars: Record<string, string>
    setEnvVars: Dispatch<SetStateAction<Record<string, string>>>
}

export default function ComposeEnvPanel({ scannedEnvVars, envVars, setEnvVars }: Props) {
    const { t } = useTranslation(['docker', 'common'])

    const missingRequiredCount = scannedEnvVars.filter(
        (v) => (envVars[v.name] === undefined || envVars[v.name] === '') && !v.hasDefault
    ).length
    const configuredCount = scannedEnvVars.filter(
        (v) => envVars[v.name] !== undefined && envVars[v.name] !== ''
    ).length
    const defaultsCount = scannedEnvVars.filter(
        (v) => (envVars[v.name] === undefined || envVars[v.name] === '') && v.hasDefault
    ).length

    return (
        <AntCollapse
            size="small"
            defaultActiveKey={['env-vars']}
            style={{
                background: 'var(--bg-2)',
                borderRadius: 6,
                border: '1px solid var(--border)',
            }}
            items={[
                {
                    key: 'env-vars',
                    label: (
                        <div
                            style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                width: '100%',
                                paddingRight: 8,
                            }}
                        >
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                                <Sliders size={14} color="var(--accent)" />
                                <span style={{ fontWeight: 500, fontSize: 13, color: 'var(--text)' }}>
                                    {t('compose.envPanelTitle', { defaultValue: '环境变量' })}
                                </span>
                                {scannedEnvVars.length > 0 ? (
                                    <AntTag color="blue" style={{ fontSize: 11, margin: 0 }}>
                                        {t('compose.envDetectedCount', {
                                            defaultValue: '检测到 {{count}} 个变量',
                                            count: scannedEnvVars.length,
                                        })}
                                    </AntTag>
                                ) : (
                                    <AntTag style={{ fontSize: 11, margin: 0, color: 'var(--text-faint)' }}>
                                        {t('compose.envNoneDetected', { defaultValue: '未检测到变量占位符' })}
                                    </AntTag>
                                )}
                                {missingRequiredCount > 0 && (
                                    <AntTag color="warning" style={{ fontSize: 11, margin: 0 }}>
                                        {t('compose.envMissingRequired', {
                                            defaultValue: '{{count}} 个必填项未设值',
                                            count: missingRequiredCount,
                                        })}
                                    </AntTag>
                                )}
                            </div>
                            {scannedEnvVars.length > 0 && (
                                <span style={{ fontSize: 11, color: 'var(--text-dim)', flexShrink: 0 }}>
                                    {t('compose.envCustomized', {
                                        defaultValue: '已自定义: {{configured}} / 默认值: {{defaults}}',
                                        configured: configuredCount,
                                        defaults: defaultsCount,
                                    })}
                                </span>
                            )}
                        </div>
                    ),
                    children: (
                        <div>
                            {scannedEnvVars.length === 0 ? (
                                <div
                                    style={{
                                        padding: '14px 16px',
                                        textAlign: 'center',
                                        color: 'var(--text-dim)',
                                        fontSize: 12,
                                        background: 'var(--bg-1)',
                                        borderRadius: 6,
                                        border: '1px dashed var(--border)',
                                        lineHeight: 1.6,
                                    }}
                                >
                                    {t('compose.envEmptyTip', {
                                        defaultValue:
                                            '当前 Compose YAML 中未引用 ${VAR} 占位符。可在 YAML 中直接键入或粘贴如 ${APP_PORT:-8080} 或 ${DB_PASSWORD}，系统将实时自动扫描并在此提供变量赋值。',
                                    })}
                                </div>
                            ) : (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                                    <div
                                        style={{
                                            display: 'grid',
                                            gridTemplateColumns: '200px 150px 1fr 85px',
                                            gap: 10,
                                            padding: '6px 12px',
                                            background: 'var(--bg-3)',
                                            borderRadius: 4,
                                            fontSize: 12,
                                            fontWeight: 500,
                                            color: 'var(--text-dim)',
                                            alignItems: 'center',
                                        }}
                                    >
                                        <span>{t('compose.colEnvName', { defaultValue: '变量名称' })}</span>
                                        <span>{t('compose.colEnvDefault', { defaultValue: '默认值 (Default)' })}</span>
                                        <span>{t('compose.colEnvValue', { defaultValue: '实际配置值 (.env Value)' })}</span>
                                        <span style={{ textAlign: 'center' }}>{t('compose.colEnvStatus', { defaultValue: '生效状态' })}</span>
                                    </div>

                                    {scannedEnvVars.map((v) => {
                                        const userVal = envVars[v.name]
                                        const isConfigured = userVal !== undefined && userVal !== ''
                                        const isUsingDefault = !isConfigured && v.hasDefault

                                        return (
                                            <div
                                                key={v.name}
                                                style={{
                                                    display: 'grid',
                                                    gridTemplateColumns: '200px 150px 1fr 85px',
                                                    gap: 10,
                                                    padding: '7px 12px',
                                                    background: 'var(--bg-1)',
                                                    borderRadius: 6,
                                                    border: '1px solid var(--border)',
                                                    alignItems: 'center',
                                                }}
                                            >
                                                <div style={{ display: 'flex', alignItems: 'center', gap: 6, overflow: 'hidden' }}>
                                                    <code
                                                        style={{
                                                            fontFamily: 'var(--font-mono)',
                                                            fontSize: 12,
                                                            color: 'var(--accent)',
                                                            fontWeight: 600,
                                                            overflow: 'hidden',
                                                            textOverflow: 'ellipsis',
                                                            whiteSpace: 'nowrap',
                                                        }}
                                                        title={`\${${v.name}}`}
                                                    >
                                                        ${v.name}
                                                    </code>
                                                    {v.occurrences > 1 && (
                                                        <span
                                                            style={{
                                                                fontSize: 10,
                                                                color: 'var(--text-faint)',
                                                                background: 'var(--bg-2)',
                                                                padding: '1px 5px',
                                                                borderRadius: 3,
                                                                flexShrink: 0,
                                                            }}
                                                            title={t('compose.envReferencedTimes', {
                                                                defaultValue: '在 YAML 中引用了 {{count}} 次',
                                                                count: v.occurrences,
                                                            })}
                                                        >
                                                            x{v.occurrences}
                                                        </span>
                                                    )}
                                                </div>

                                                <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                                    {v.hasDefault ? (
                                                        <code
                                                            style={{
                                                                fontSize: 11,
                                                                color: 'var(--text-dim)',
                                                                background: 'var(--bg-2)',
                                                                padding: '2px 6px',
                                                                borderRadius: 4,
                                                                fontFamily: 'var(--font-mono)',
                                                            }}
                                                            title={v.defaultValue}
                                                        >
                                                            {v.defaultValue === ''
                                                                ? t('compose.emptyValue', { defaultValue: '<空>' })
                                                                : v.defaultValue}
                                                        </code>
                                                    ) : (
                                                        <span style={{ fontSize: 11, color: 'var(--text-faint)' }}>
                                                            {t('compose.envNoDefault', { defaultValue: '无默认值' })}
                                                        </span>
                                                    )}
                                                </div>

                                                <div>
                                                    <AntInput
                                                        size="small"
                                                        placeholder={
                                                            v.hasDefault
                                                                ? t('compose.envPlaceholderWithDefault', {
                                                                      defaultValue: '默认: {{default}}',
                                                                      default: v.defaultValue,
                                                                  })
                                                                : t('compose.envPlaceholderRequired', {
                                                                      defaultValue: '请输入环境变量值（必填）',
                                                                  })
                                                        }
                                                        value={userVal ?? ''}
                                                        onChange={(e) => {
                                                            const val = e.target.value
                                                            setEnvVars((prev) => ({
                                                                ...prev,
                                                                [v.name]: val,
                                                            }))
                                                        }}
                                                        allowClear
                                                        style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}
                                                        prefix={
                                                            <span style={{ color: 'var(--text-faint)', fontSize: 11, marginRight: 2 }}>
                                                                =
                                                            </span>
                                                        }
                                                    />
                                                </div>

                                                <div style={{ textAlign: 'center' }}>
                                                    {isConfigured ? (
                                                        <AntTag color="green" style={{ fontSize: 11, margin: 0 }}>
                                                            {t('compose.envStatusConfigured', { defaultValue: '已自定义' })}
                                                        </AntTag>
                                                    ) : isUsingDefault ? (
                                                        <AntTag color="default" style={{ fontSize: 11, margin: 0, color: 'var(--text-dim)' }}>
                                                            {t('compose.envStatusDefault', { defaultValue: '使用默认' })}
                                                        </AntTag>
                                                    ) : (
                                                        <AntTag color="warning" style={{ fontSize: 11, margin: 0 }}>
                                                            {t('compose.envStatusMissing', { defaultValue: '未配置' })}
                                                        </AntTag>
                                                    )}
                                                </div>
                                            </div>
                                        )
                                    })}
                                </div>
                            )}
                        </div>
                    ),
                },
            ]}
        />
    )
}
