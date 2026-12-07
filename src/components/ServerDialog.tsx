import React, { useEffect, useRef, useState } from 'react'
import {
    Modal,
    Button,
    Inline,
    Alert,
} from '@/components/ui'
import { Server } from 'lucide-react'
import { API } from '@/api'
import ClientIcon from '@/components/ClientIcon'
import { emptyServer, ServerConfig, ServerGroup, ConnType } from '@/types'
import { errorMessage } from '@/utils'
import { useTranslation } from 'react-i18next'
import s from './ServerDialog.module.less'
import {
    serverFormComponents,
    initServerForm,
    getSwitchedTypePatch,
    validateServerForm,
} from './server-forms'

interface Props {
    open: boolean
    initial: ServerConfig | null
    groups: ServerGroup[]
    onClose: () => void
    onSaved: (cfg: ServerConfig) => void
    onSaveAndConnect: (cfg: ServerConfig) => void
}

export default function ServerDialog({
    open,
    initial,
    groups,
    onClose,
    onSaved,
    onSaveAndConnect,
}: Props) {
    const { t } = useTranslation(['server', 'common'])
    const [form, setForm] = useState<ServerConfig>(emptyServer())
    const [error, setError] = useState('')
    const [busy, setBusy] = useState(false)
    const [testResult, setTestResult] = useState<{ success?: boolean; message?: string } | null>(null)
    const reqSeqRef = useRef(0)

    useEffect(() => {
        reqSeqRef.current++
        if (open) {
            setForm(initServerForm(initial))
            setError('')
            setTestResult(null)
            setBusy(false)
        }
    }, [open, initial])

    const update = (patch: Partial<ServerConfig>) => {
        reqSeqRef.current++
        setForm((prev) => ({ ...prev, ...patch }))
        setError('')
        setTestResult(null)
    }

    const switchType = (t: ConnType) => {
        update(getSwitchedTypePatch(t, form))
    }

    const save = async (connect: boolean) => {
        const valErr = validateServerForm(form)
        if (valErr) {
            setError(valErr)
            return
        }

        setBusy(true)
        setError('')
        try {
            const saved = await API.saveServer(form)
            if (connect) onSaveAndConnect(saved)
            else onSaved(saved)
            onClose()
        } catch (err) {
            setError(errorMessage(err))
        } finally {
            setBusy(false)
        }
    }

    const handleTestConnection = async () => {
        const valErr = validateServerForm(form)
        if (valErr) {
            setError(valErr)
            return
        }
        const seq = ++reqSeqRef.current
        setBusy(true)
        setTestResult(null)
        try {
            if (form.type === 'ssh' || !form.type) {
                const res = await API.sshTestConnection(form)
                if (reqSeqRef.current !== seq) return
                setTestResult({ success: true, message: t('testSuccessPing', '{{protocol}} 连接成功! 延迟: {{ping}}ms', { protocol: 'SSH', ping: res.pingMs || 0 }) })
            } else if (form.type === 'docker') {
                const msg = await API.dockerTestConnection(form)
                if (reqSeqRef.current !== seq) return
                setTestResult({ success: true, message: msg || t('testSuccessDocker', 'Docker 连通性测试通过！') })
            } else if (form.type === 'mongo') {
                const res = await API.mongoTestConnection(form)
                if (reqSeqRef.current !== seq) return
                setTestResult({ success: true, message: t('testSuccessPing', '{{protocol}} 连接成功! 延迟: {{ping}}ms', { protocol: 'MongoDB', ping: res.pingMs || 0 }) })
            } else if (form.type === 'mqtt') {
                const res = await API.mqttTestConnection(form)
                if (reqSeqRef.current !== seq) return
                setTestResult({ success: true, message: t('testSuccessPing', '{{protocol}} 连接成功! 延迟: {{ping}}ms', { protocol: 'MQTT Broker', ping: res.pingMs || 0 }) })
            } else if (form.type === 'redis') {
                const res = await API.redisTestConnection(form)
                if (reqSeqRef.current !== seq) return
                setTestResult({ success: true, message: t('testSuccessPing', '{{protocol}} 连接成功! 延迟: {{ping}}ms', { protocol: 'Redis', ping: res.pingMs || 0 }) })
            } else if (form.type === 'mysql') {
                const res = await API.mysqlTestConnection(form)
                if (reqSeqRef.current !== seq) return
                setTestResult({ success: true, message: t('testSuccessPing', '{{protocol}} 连接成功! 延迟: {{ping}}ms', { protocol: 'MySQL', ping: res.pingMs || 0 }) })
            } else if (form.type === 'postgres') {
                const res = await API.postgresTestConnection(form)
                if (reqSeqRef.current !== seq) return
                setTestResult({ success: true, message: t('testSuccessPing', '{{protocol}} 连接成功! 延迟: {{ping}}ms', { protocol: 'PostgreSQL', ping: res.pingMs || 0 }) })
            } else if (form.type === 'k8s') {
                const res = await API.k8sTestConnection(form)
                if (reqSeqRef.current !== seq) return
                setTestResult({ success: true, message: res || t('testSuccessK8s', 'Kubernetes 连接测试成功！') })
            } else {
                setTestResult({ success: true, message: t('testSuccessConfig', '配置格式校验通过') })
            }
        } catch (err) {
            if (reqSeqRef.current !== seq) return
            setTestResult({ success: false, message: errorMessage(err) })
        } finally {
            if (reqSeqRef.current === seq) {
                setBusy(false)
            }
        }
    }

    const protocolItems: { key: ConnType; label: string }[] = [
        { key: 'ssh', label: 'SSH' },
        { key: 'docker', label: 'Docker' },
        { key: 'k8s', label: 'K8s' },
        { key: 'redis', label: 'Redis' },
        { key: 'mysql', label: 'MySQL' },
        { key: 'postgres', label: 'PostgreSQL' },
        { key: 'mongo', label: 'MongoDB' },
        { key: 'sqlite', label: 'SQLite' },
        { key: 'mqtt', label: 'MQTT' },
    ]

    const ActiveForm = serverFormComponents[form.type || 'ssh'] || serverFormComponents.ssh

    return (
        <Modal
            open={open}
            closable={false}
            title={
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <Server size={18} style={{ display: 'block', flexShrink: 0 }} />
                    <span style={{ lineHeight: '18px' }}>{initial ? t('server:titleEdit') : t('server:titleNew')}</span>
                </div>
            }
            onOpenChange={(v) => { if (!v) onClose() }}
            width="min(820px, 90vw)"
            styles={{
                body: {
                    padding: 0,
                    height: 'min(560px, 74vh)',
                    overflow: 'hidden',
                },
            }}
            destroyOnClose
            centered
            footer={
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%', gap: 12 }}>
                    <div>
                        {['ssh', 'mongo', 'redis', 'mysql', 'postgres', 'mqtt', 'docker', 'k8s'].includes(form.type || 'ssh') && (
                            <Button onClick={handleTestConnection} loading={busy}>
                                {t('server:testConnection')}
                            </Button>
                        )}
                    </div>
                    <Inline gap={8}>
                        <Button onClick={onClose}>{t('common:cancel')}</Button>
                        <Button onClick={() => save(false)} loading={busy}>
                            {t('server:saveOnly')}
                        </Button>
                        <Button variant="primary" onClick={() => save(true)} loading={busy}>
                            {t('server:saveAndConnect')}
                        </Button>
                    </Inline>
                </div>
            }
        >
            <div className={s.layout}>
                {/* 左侧竖向协议类型列表 */}
                <div className={s.protocolNav} role="tablist" aria-orientation="vertical">
                    {protocolItems.map((item) => {
                        const active = (form.type || 'ssh') === item.key
                        return (
                            <button
                                key={item.key}
                                type="button"
                                role="tab"
                                aria-selected={active}
                                className={`${s.protocolItem} ${active ? s.active : ''}`}
                                onClick={() => switchType(item.key)}
                            >
                                <ClientIcon kind={item.key} size={15} />
                                <span>{item.label}</span>
                            </button>
                        )
                    })}
                </div>

                {/* 右侧对应协议子表单组件 */}
                <div className={s.formPane}>
                    {error && (
                        <Alert
                            variant="error"
                            title={error}
                            closable
                            onClose={() => setError('')}
                            style={{ marginBottom: 14 }}
                        />
                    )}
                    {testResult && (
                        <Alert
                            variant={testResult.success ? 'success' : 'error'}
                            title={testResult.message}
                            closable
                            onClose={() => setTestResult(null)}
                            style={{ marginBottom: 14 }}
                        />
                    )}

                    <ActiveForm
                        form={form}
                        update={update}
                        groups={groups}
                        setError={setError}
                        setTestResult={setTestResult}
                    />
                </div>
            </div>
        </Modal>
    )
}
