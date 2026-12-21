import { useState } from 'react'
import { Button } from '@/components/ui'
import { Check, ShieldAlert, ShieldCheck, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { ApprovalDecision } from '../agentTypes'
import s from '../AgentPage.module.less'

interface Props {
    approvalId: string
    approvalKind?: string
    command: string
    risk: 'modify' | 'danger' | string
    reason: string
    filePath?: string
    writeMode?: string
    existed?: boolean
    bytes?: number
    preview?: string
    previewTruncated?: boolean
    mainVerdict?: string | null
    canAlwaysAllow: boolean
    decision?: ApprovalDecision
    by?: string
    status: 'waiting' | 'completed' | 'failed' | 'cancelled'
    onRespond: (approvalId: string, decision: ApprovalDecision) => Promise<void>
}

export default function ApprovalCard({
    approvalId,
    approvalKind,
    command,
    risk,
    reason,
    filePath,
    writeMode,
    existed,
    bytes,
    preview,
    previewTruncated,
    mainVerdict,
    canAlwaysAllow,
    decision,
    by,
    status,
    onRespond,
}: Props) {
    const { t } = useTranslation('agent')
    const [submitting, setSubmitting] = useState(false)
    const isDanger = risk === 'danger'
    const isWaiting = status === 'waiting'

    const act = async (d: ApprovalDecision) => {
        if (submitting || !isWaiting) return
        setSubmitting(true)
        try {
            await onRespond(approvalId, d)
        } finally {
            setSubmitting(false)
        }
    }

    const resolvedLabel = (() => {
        if (by === 'whitelist') return t('approval.resolvedWhitelist')
        if (by === 'main') {
            return decision === 'deny'
                ? t('approval.resolvedMainDeny')
                : t('approval.resolvedMainAllow')
        }
        if (decision === 'always') return t('approval.resolvedUserAlways')
        if (decision === 'allow') return t('approval.resolvedUserAllow')
        return t('approval.resolvedUserDeny')
    })()

    if (status === 'cancelled') {
        return <div className={s.approvalResolvedLine}>
            <X size={13} /><span>{t('approval.cancelled')}</span>
            {command && <code className={s.approvalResolvedCmd}>{command}</code>}
        </div>
    }

    if (!isWaiting) {
        return (
            <div className={s.approvalResolvedLine} title={command}>
                <ShieldCheck size={12} style={{ color: decision === 'deny' ? 'var(--danger)' : 'var(--ok)', flexShrink: 0 }} />
                <span className={s.approvalResolvedLabel}>{resolvedLabel}</span>
                {command && <code className={s.approvalResolvedCmd}>{command}</code>}
            </div>
        )
    }

    return (
        <div
            className={`${s.approvalCard}${isDanger ? ' ' + s.danger : ''}${!isWaiting ? ' ' + s.resolved : ''}`}
        >
            <div className={s.approvalHead}>
                <div className={s.approvalTitle}>
                    {isWaiting ? (
                        <ShieldAlert size={14} />
                    ) : (
                        <ShieldCheck size={14} />
                    )}
                    <span>
                        {isWaiting
                            ? approvalKind === 'local_write'
                                ? t('approval.localWritePendingTitle')
                                : approvalKind === 'mysql_sql'
                                  ? t('approval.sqlPendingTitle')
                                  : approvalKind === 'conn_create'
                                    ? t('approval.connCreatePendingTitle')
                                    : approvalKind === 'conn_activate'
                                      ? t('approval.connActivatePendingTitle')
                                      : approvalKind === 'docker_exec'
                                        ? t('approval.dockerExecPendingTitle')
                                        : approvalKind === 'docker_compose'
                                          ? t('approval.dockerComposePendingTitle')
                                          : approvalKind === 'k8s_exec'
                                            ? t('approval.k8sExecPendingTitle')
                                            : approvalKind === 'k8s_yaml'
                                              ? t('approval.k8sYamlPendingTitle')
                                              : approvalKind === 'redis_cmd'
                                                ? t('approval.redisCmdPendingTitle')
                                                : approvalKind === 'postgres_sql'
                                                  ? t('approval.postgresSqlPendingTitle')
                                                  : approvalKind === 'mongo_query'
                                                    ? t('approval.mongoQueryPendingTitle')
                                                    : t('approval.pendingTitle')
                            : resolvedLabel}
                    </span>
                </div>
                <span className={`${s.riskTag} ${isDanger ? s.danger : s.modify}`}>
                    {isDanger ? t('approval.riskDanger') : t('approval.riskModify')}
                </span>
            </div>

            {approvalKind === 'local_write' ? (
                <>
                    <div className={s.approvalCmd}>{filePath || command}</div>
                    <div className={s.approvalFileMeta}>
                        <span>{existed ? t('approval.fileOverwrite') : t('approval.fileCreate')}</span>
                        {writeMode && <span>{writeMode}</span>}
                        {typeof bytes === 'number' && <span>{bytes} B</span>}
                    </div>
                    {preview !== undefined && preview !== '' && (
                        <pre className={s.approvalPreview}>
                            {preview}
                            {previewTruncated ? '\n...' : ''}
                        </pre>
                    )}
                </>
            ) : approvalKind === 'conn_create' || approvalKind === 'conn_activate' ? (
                <>
                    <div className={s.approvalCmd}>{command}</div>
                    <div className={s.approvalFileMeta}>
                        {writeMode && <span>{writeMode}</span>}
                        {filePath && <span>{filePath}</span>}
                    </div>
                    {preview !== undefined && preview !== '' && (
                        <pre className={s.approvalPreview}>{preview}</pre>
                    )}
                </>
            ) : approvalKind === 'docker_compose' || approvalKind === 'k8s_yaml' ? (
                <>
                    <div className={s.approvalCmd}>{command}</div>
                    {filePath && (
                        <div className={s.approvalFileMeta}>
                            <span>
                                {approvalKind === 'k8s_yaml' ? 'Target: ' : 'Project: '}
                                {filePath}
                            </span>
                        </div>
                    )}
                    {preview !== undefined && preview !== '' && (
                        <pre className={s.approvalPreview}>
                            {preview}
                            {previewTruncated ? '\n...' : ''}
                        </pre>
                    )}
                </>
            ) : approvalKind === 'docker_exec' || approvalKind === 'k8s_exec' ? (
                <>
                    <div className={s.approvalCmd}>
                        {approvalKind === 'k8s_exec'
                            ? command
                            : `docker exec ${filePath ? `[${filePath}] ` : ''}${command}`}
                    </div>
                </>
            ) : approvalKind === 'mongo_query' ? (
                <>
                    <div className={s.approvalCmd}>{command}</div>
                    {preview !== undefined && preview !== '' && (
                        <pre className={s.approvalPreview}>
                            {preview}
                            {previewTruncated ? '\n...' : ''}
                        </pre>
                    )}
                </>
            ) : (
                command && (
                    <div className={s.approvalCmd}>
                        {approvalKind === 'mysql_sql' || approvalKind === 'postgres_sql'
                            ? `sql> ${command}`
                            : approvalKind === 'redis_cmd'
                              ? `redis> ${command}`
                              : `$ ${command}`}
                    </div>
                )
            )}

            {reason && (
                <div className={s.approvalReason}>
                    {t('approval.reasonLabel')}
                    {reason}
                </div>
            )}
            {mainVerdict && (
                <div className={s.approvalReason}>
                    {t('approval.mainVerdictLabel')}
                    {mainVerdict}
                </div>
            )}

            {isWaiting && (
                <div className={s.approvalActions}>
                    <Button
                        size="sm"
                        variant="primary"
                        icon={<Check size={12} />}
                        loading={submitting}
                        onClick={() => void act('allow')}
                    >
                        {t('approval.allow')}
                    </Button>
                    <Button
                        size="sm"
                        variant="danger"
                        icon={<X size={12} />}
                        loading={submitting}
                        onClick={() => void act('deny')}
                    >
                        {t('approval.deny')}
                    </Button>
                    {canAlwaysAllow && !isDanger && (
                        <Button
                            size="sm"
                            loading={submitting}
                            onClick={() => void act('always')}
                        >
                            {t('approval.alwaysAllow')}
                        </Button>
                    )}
                </div>
            )}
        </div>
    )
}
