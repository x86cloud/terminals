import React, { useEffect, useRef, useState } from 'react'
import {
    Modal as AntdModal,
    Button,
    Space,
    Tabs,
    Alert,
} from 'antd'
import { Server } from 'lucide-react'
import { API } from '@/api'
import ClientIcon from '@/components/ClientIcon'
import { emptyServer, ServerConfig, ServerGroup, ConnType } from '@/types'
import { errorMessage } from '@/utils'
import { useTranslation } from 'react-i18next'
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

    const protocolItems: { key: ConnType; label: React.ReactNode }[] = [
        { key: 'ssh', label: <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><ClientIcon kind="ssh" size={14} /><span>SSH</span></span> },
        { key: 'docker', label: <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><ClientIcon kind="docker" size={14} /><span>Docker</span></span> },
        { key: 'k8s', label: <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><ClientIcon kind="k8s" size={14} /><span>K8s</span></span> },
        { key: 'redis', label: <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><ClientIcon kind="redis" size={14} /><span>Redis</span></span> },
        { key: 'mysql', label: <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><ClientIcon kind="mysql" size={14} /><span>MySQL</span></span> },
        { key: 'postgres', label: <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><ClientIcon kind="postgres" size={14} /><span>PostgreSQL</span></span> },
        { key: 'mongo', label: <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><ClientIcon kind="mongo" size={14} /><span>MongoDB</span></span> },
        { key: 'sqlite', label: <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><ClientIcon kind="sqlite" size={14} /><span>SQLite</span></span> },
        { key: 'mqtt', label: <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><ClientIcon kind="mqtt" size={14} /><span>MQTT</span></span> },
    ]

    const ActiveForm = serverFormComponents[form.type || 'ssh'] || serverFormComponents.ssh

    return (
        <AntdModal
            open={open}
            closable={false}
            title={
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <Server size={18} style={{ display: 'block', flexShrink: 0 }} />
                    <span style={{ lineHeight: '18px' }}>{initial ? t('server:titleEdit') : t('server:titleNew')}</span>
                </div>
            }
            onCancel={onClose}
            width={620}
            destroyOnHidden
            centered
            footer={
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div>
                        {['ssh', 'mongo', 'redis', 'mysql', 'postgres', 'mqtt', 'docker', 'k8s'].includes(form.type || 'ssh') && (
                            <Button onClick={handleTestConnection} loading={busy}>
                                {t('server:testConnection')}
                            </Button>
                        )}
                    </div>
                    <Space size={8}>
                        <Button onClick={onClose}>{t('common:cancel')}</Button>
                        <Button onClick={() => save(false)} loading={busy}>
                            {t('server:saveOnly')}
                        </Button>
                        <Button type="primary" onClick={() => save(true)} loading={busy}>
                            {t('server:saveAndConnect')}
                        </Button>
                    </Space>
                </div>
            }
        >
            <div style={{ marginTop: 12 }}>
                {error && (
                    <Alert
                        type="error"
                        message={error}
                        showIcon
                        closable
                        onClose={() => setError('')}
                        style={{ marginBottom: 14 }}
                    />
                )}
                {testResult && (
                    <Alert
                        type={testResult.success ? 'success' : 'error'}
                        message={testResult.message}
                        showIcon
                        closable
                        onClose={() => setTestResult(null)}
                        style={{ marginBottom: 14 }}
                    />
                )}

                {/* 协议类型选择 */}
                <Tabs
                    activeKey={form.type}
                    onChange={(k) => switchType(k as ConnType)}
                    items={protocolItems}
                    style={{ marginBottom: 16 }}
                />

                {/* 对应协议子表单组件 */}
                <ActiveForm
                    form={form}
                    update={update}
                    groups={groups}
                    setError={setError}
                    setTestResult={setTestResult}
                />
            </div>
        </AntdModal>
    )
}
