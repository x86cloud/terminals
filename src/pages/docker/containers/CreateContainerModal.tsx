import { useCallback, useEffect, useState } from 'react'
import { Button, Input, Modal as AntdModal, Select, Space, Switch, App } from 'antd'
import { Plus, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { API } from '@/api'
import type { DockerCreateContainerReq } from '@/types'
import s from '../DockerClient.module.less'

interface PortRow {
    id: string
    host: string
    container: string
    proto: 'tcp' | 'udp'
}

interface VolumeRow {
    id: string
    host: string
    container: string
}

interface EnvRow {
    id: string
    key: string
    value: string
}

let nextRowSeq = 1
const makeRowId = (prefix: string) => `${prefix}_${Date.now()}_${nextRowSeq++}`

interface Props {
    open: boolean
    serverId: string
    initialImage: string
    onClose: () => void
    onCreated: () => Promise<void> | void
}

export default function CreateContainerModal({
    open,
    serverId,
    initialImage,
    onClose,
    onCreated,
}: Props) {
    const { t } = useTranslation(['docker', 'common'])
    const { message } = App.useApp()

    const [creating, setCreating] = useState(false)
    const [createImage, setCreateImage] = useState('')
    const [createName, setCreateName] = useState('')
    const [createPorts, setCreatePorts] = useState<PortRow[]>(() => [
        { id: makeRowId('port'), host: '', container: '', proto: 'tcp' },
    ])
    const [createVolumes, setCreateVolumes] = useState<VolumeRow[]>(() => [
        { id: makeRowId('vol'), host: '', container: '' },
    ])
    const [createEnv, setCreateEnv] = useState<EnvRow[]>(() => [
        { id: makeRowId('env'), key: '', value: '' },
    ])
    const [createRestartPolicy, setCreateRestartPolicy] = useState('unless-stopped')
    const [createAutoRemove, setCreateAutoRemove] = useState(false)
    const [startAfterCreate, setStartAfterCreate] = useState(true)

    const resetCreateForm = useCallback((img = '') => {
        setCreateImage(img)
        setCreateName('')
        setCreatePorts([{ id: makeRowId('port'), host: '', container: '', proto: 'tcp' }])
        setCreateVolumes([{ id: makeRowId('vol'), host: '', container: '' }])
        setCreateEnv([{ id: makeRowId('env'), key: '', value: '' }])
        setCreateRestartPolicy('unless-stopped')
        setCreateAutoRemove(false)
        setStartAfterCreate(true)
    }, [])

    useEffect(() => {
        if (open) {
            resetCreateForm(initialImage)
        }
    }, [open, initialImage, resetCreateForm])

    const handleCreateSubmit = async () => {
        if (!createImage.trim()) {
            message.warning(t('containers.reqImage', '请输入镜像名称'))
            return
        }
        setCreating(true)
        try {
            const ports = createPorts
                .filter((r) => r.container.trim() !== '')
                .map((r) => {
                    const c = `${r.container.trim()}/${r.proto}`
                    return r.host.trim() ? `${r.host.trim()}:${c}` : c
                })
            const volumes = createVolumes
                .filter((r) => r.host.trim() !== '' && r.container.trim() !== '')
                .map((r) => `${r.host.trim()}:${r.container.trim()}`)
            const env = createEnv
                .filter((r) => r.key.trim() !== '')
                .map((r) => `${r.key.trim()}=${r.value}`)

            const req: DockerCreateContainerReq = {
                name: createName.trim(),
                image: createImage.trim(),
                ports,
                volumes,
                env,
                restartPolicy: createRestartPolicy,
                autoRemove: createAutoRemove,
            }
            const newId = await API.dockerCreateContainer(serverId, req)
            if (startAfterCreate && newId) {
                try {
                    await API.dockerControlContainer(serverId, newId, 'start')
                    message.success(t('containers.createAndStarted', { defaultValue: '容器创建并启动成功' }))
                } catch (startErr: any) {
                    message.warning(
                        t('containers.createdStartFail', {
                            defaultValue: '容器已创建，但启动失败: {{error}}',
                            error: startErr?.message || String(startErr),
                        })
                    )
                }
            } else {
                message.success(t('containers.createSuccess', { defaultValue: '容器创建成功' }))
            }
            onClose()
            await onCreated()
        } catch (err: any) {
            message.error(
                t('containers.createFail', {
                    defaultValue: '创建容器失败: {{error}}',
                    error: err.message || String(err),
                })
            )
        } finally {
            setCreating(false)
        }
    }

    return (
        <AntdModal
            title={t('containers.createModalTitle', { defaultValue: '创建并配置新容器' })}
            open={open}
            onCancel={() => !creating && onClose()}
            onOk={() => void handleCreateSubmit()}
            confirmLoading={creating}
            okText={t('containers.createBtn', { defaultValue: '创建容器' })}
            cancelText={t('containers.cancelBtn', { defaultValue: '取消' })}
            width={620}
            centered
        >
            <Space orientation="vertical" size={12} style={{ width: '100%', padding: '8px 0' }}>
                <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: 10 }}>
                    <div>
                        <div style={{ fontSize: 13, marginBottom: 4, fontWeight: 500 }}>
                            {t('containers.imageLabel', { defaultValue: '镜像名称 (Image)' })}{' '}
                            <span style={{ color: 'var(--danger)' }}>*</span>
                        </div>
                        <Input
                            placeholder={t('containers.imagePlaceholder', {
                                defaultValue: '如: nginx:alpine / redis:latest',
                            })}
                            value={createImage}
                            onChange={(e) => setCreateImage(e.target.value)}
                        />
                    </div>
                    <div>
                        <div style={{ fontSize: 13, marginBottom: 4, fontWeight: 500 }}>
                            {t('containers.nameLabel', { defaultValue: '容器名称 (Name, 可选)' })}
                        </div>
                        <Input
                            placeholder={t('containers.namePlaceholder', { defaultValue: '如: my-nginx-web' })}
                            value={createName}
                            onChange={(e) => setCreateName(e.target.value)}
                        />
                    </div>
                </div>

                {/* 端口映射逐行配置 */}
                <div>
                    <div className={s.kvGroupHeader}>
                        <span style={{ fontSize: 13, fontWeight: 500 }}>
                            {t('containers.portsLabel', { defaultValue: '端口映射 (宿主端口:容器端口)' })}
                        </span>
                        <Button
                            size="small"
                            type="dashed"
                            icon={<Plus size={12} />}
                            onClick={() =>
                                setCreatePorts((prev) => [
                                    ...prev,
                                    { id: makeRowId('port'), host: '', container: '', proto: 'tcp' },
                                ])
                            }
                        >
                            {t('common:add', { defaultValue: '添加' })}
                        </Button>
                    </div>
                    {createPorts.map((row) => (
                        <div key={row.id} className={s.kvRow}>
                            <Input
                                size="small"
                                placeholder={t('containers.hostPortPh', { defaultValue: '宿主端口 (如 8080)' })}
                                value={row.host}
                                onChange={(e) =>
                                    setCreatePorts((prev) =>
                                        prev.map((r) => (r.id === row.id ? { ...r, host: e.target.value } : r))
                                    )
                                }
                            />
                            <span style={{ color: 'var(--text-faint)' }}>:</span>
                            <Input
                                size="small"
                                placeholder={t('containers.containerPortPh', { defaultValue: '容器端口 (如 80)' })}
                                value={row.container}
                                onChange={(e) =>
                                    setCreatePorts((prev) =>
                                        prev.map((r) => (r.id === row.id ? { ...r, container: e.target.value } : r))
                                    )
                                }
                            />
                            <Select
                                size="small"
                                value={row.proto}
                                style={{ width: 80 }}
                                onChange={(val) =>
                                    setCreatePorts((prev) =>
                                        prev.map((r) => (r.id === row.id ? { ...r, proto: val } : r))
                                    )
                                }
                                options={[
                                    { label: 'tcp', value: 'tcp' },
                                    { label: 'udp', value: 'udp' },
                                ]}
                            />
                            <Button
                                size="small"
                                type="text"
                                icon={<X size={13} />}
                                disabled={createPorts.length <= 1}
                                onClick={() => setCreatePorts((prev) => prev.filter((r) => r.id !== row.id))}
                            />
                        </div>
                    ))}
                </div>

                {/* 数据卷映射逐行配置 */}
                <div>
                    <div className={s.kvGroupHeader}>
                        <span style={{ fontSize: 13, fontWeight: 500 }}>
                            {t('containers.volumesLabel', { defaultValue: '数据卷映射 (宿主路径:容器路径)' })}
                        </span>
                        <Button
                            size="small"
                            type="dashed"
                            icon={<Plus size={12} />}
                            onClick={() =>
                                setCreateVolumes((prev) => [
                                    ...prev,
                                    { id: makeRowId('vol'), host: '', container: '' },
                                ])
                            }
                        >
                            {t('common:add', { defaultValue: '添加' })}
                        </Button>
                    </div>
                    {createVolumes.map((row) => (
                        <div key={row.id} className={s.kvRow}>
                            <Input
                                size="small"
                                placeholder={t('containers.hostVolPh', { defaultValue: '宿主机路径或卷名' })}
                                value={row.host}
                                onChange={(e) =>
                                    setCreateVolumes((prev) =>
                                        prev.map((r) => (r.id === row.id ? { ...r, host: e.target.value } : r))
                                    )
                                }
                            />
                            <span style={{ color: 'var(--text-faint)' }}>:</span>
                            <Input
                                size="small"
                                placeholder={t('containers.containerVolPh', { defaultValue: '容器内挂载路径' })}
                                value={row.container}
                                onChange={(e) =>
                                    setCreateVolumes((prev) =>
                                        prev.map((r) => (r.id === row.id ? { ...r, container: e.target.value } : r))
                                    )
                                }
                            />
                            <Button
                                size="small"
                                type="text"
                                icon={<X size={13} />}
                                disabled={createVolumes.length <= 1}
                                onClick={() => setCreateVolumes((prev) => prev.filter((r) => r.id !== row.id))}
                            />
                        </div>
                    ))}
                </div>

                {/* 环境变量逐行配置 */}
                <div>
                    <div className={s.kvGroupHeader}>
                        <span style={{ fontSize: 13, fontWeight: 500 }}>
                            {t('containers.envLabel', { defaultValue: '环境变量 (KEY = VALUE)' })}
                        </span>
                        <Button
                            size="small"
                            type="dashed"
                            icon={<Plus size={12} />}
                            onClick={() =>
                                setCreateEnv((prev) => [...prev, { id: makeRowId('env'), key: '', value: '' }])
                            }
                        >
                            {t('common:add', { defaultValue: '添加' })}
                        </Button>
                    </div>
                    {createEnv.map((row) => (
                        <div key={row.id} className={s.kvRow}>
                            <Input
                                size="small"
                                placeholder="KEY"
                                value={row.key}
                                onChange={(e) =>
                                    setCreateEnv((prev) =>
                                        prev.map((r) => (r.id === row.id ? { ...r, key: e.target.value } : r))
                                    )
                                }
                            />
                            <span style={{ color: 'var(--text-faint)' }}>=</span>
                            <Input
                                size="small"
                                placeholder="VALUE"
                                value={row.value}
                                onChange={(e) =>
                                    setCreateEnv((prev) =>
                                        prev.map((r) => (r.id === row.id ? { ...r, value: e.target.value } : r))
                                    )
                                }
                            />
                            <Button
                                size="small"
                                type="text"
                                icon={<X size={13} />}
                                disabled={createEnv.length <= 1}
                                onClick={() => setCreateEnv((prev) => prev.filter((r) => r.id !== row.id))}
                            />
                        </div>
                    ))}
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr 1fr', gap: 12, alignItems: 'center' }}>
                    <div>
                        <div style={{ fontSize: 13, marginBottom: 4, fontWeight: 500 }}>
                            {t('containers.restartPolicyLabel', { defaultValue: '重启策略 (Restart Policy)' })}
                        </div>
                        <Select
                            style={{ width: '100%' }}
                            value={createRestartPolicy}
                            onChange={setCreateRestartPolicy}
                            options={[
                                { label: 'unless-stopped', value: 'unless-stopped' },
                                { label: 'always', value: 'always' },
                                { label: 'on-failure', value: 'on-failure' },
                                { label: 'no', value: 'no' },
                            ]}
                        />
                    </div>
                    <div>
                        <div style={{ fontSize: 13, marginBottom: 4, fontWeight: 500 }}>
                            {t('containers.autoRemoveLabel', { defaultValue: '退出自动清理 (--rm)' })}
                        </div>
                        <Switch checked={createAutoRemove} onChange={setCreateAutoRemove} />
                    </div>
                    <div>
                        <div style={{ fontSize: 13, marginBottom: 4, fontWeight: 500 }}>
                            {t('containers.startAfterCreate', { defaultValue: '创建后立即启动' })}
                        </div>
                        <Switch checked={startAfterCreate} onChange={setStartAfterCreate} />
                    </div>
                </div>
            </Space>
        </AntdModal>
    )
}
