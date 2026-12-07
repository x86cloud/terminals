import { Button, Input, Popconfirm, RadioGroup, Select, Inline } from '@/components/ui'
import { Play, Plus, RefreshCw, RotateCw, Search, Square, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { DockerContainerInfo } from '@/types'
import s from '../DockerClient.module.less'

interface Props {
    containers: DockerContainerInfo[]
    filterState: 'all' | 'running' | 'stopped'
    onFilterStateChange: (val: 'all' | 'running' | 'stopped') => void
    searchKw: string
    onSearchKwChange: (val: string) => void
    autoRefreshMs: number
    onAutoRefreshChange: (val: number) => void
    loading: boolean
    onOpenCreate: () => void
    onRefresh: () => void
    selectedCount: number
    batchBusy: boolean
    onBatchAction: (action: 'start' | 'stop' | 'restart' | 'forceremove') => void
    onClearSelection: () => void
}

export default function ContainersToolbar({
    containers,
    filterState,
    onFilterStateChange,
    searchKw,
    onSearchKwChange,
    autoRefreshMs,
    onAutoRefreshChange,
    loading,
    onOpenCreate,
    onRefresh,
    selectedCount,
    batchBusy,
    onBatchAction,
    onClearSelection,
}: Props) {
    const { t } = useTranslation(['docker', 'common'])

    return (
        <>
            <div className={s.toolbar}>
                <div className={s.toolbarLeft}>
                    <RadioGroup
                        value={filterState}
                        onValueChange={onFilterStateChange}
                        variant="button"
                        size="sm"
                        options={[
                            {
                                label: t('containers.filterAll', { defaultValue: '全部 ({{count}})', count: containers.length }),
                                value: 'all',
                            },
                            {
                                label: t('containers.filterRunning', {
                                    defaultValue: '运行中 ({{count}})',
                                    count: containers.filter((c) => c.state === 'running').length,
                                }),
                                value: 'running',
                            },
                            {
                                label: t('containers.filterStopped', {
                                    defaultValue: '已停止 ({{count}})',
                                    count: containers.filter((c) => c.state !== 'running').length,
                                }),
                                value: 'stopped',
                            },
                        ]}
                    />

                    <Input
                        placeholder={t('containers.searchPlaceholder', {
                            defaultValue: '搜索容器名称 / 镜像 / 端口 / ID...',
                        })}
                        prefix={<Search size={13} color="var(--text-dim)" />}
                        value={searchKw}
                        onChange={(e) => onSearchKwChange(e.target.value)}
                        style={{ width: 240 }}
                        size="sm"
                        allowClear
                    />
                </div>

                <div className={s.toolbarRight}>
                    <Select
                        size="sm"
                        value={autoRefreshMs}
                        onValueChange={onAutoRefreshChange}
                        style={{ width: 122 }}
                        options={[
                            { label: t('containers.autoRefreshOff', { defaultValue: '自动刷新: 关' }), value: 0 },
                            { label: t('containers.autoRefresh5s', { defaultValue: '自动刷新: 5s' }), value: 5000 },
                            { label: t('containers.autoRefresh10s', { defaultValue: '自动刷新: 10s' }), value: 10000 },
                        ]}
                    />
                    <Button variant="primary" icon={<Plus size={14} />} size="sm" onClick={onOpenCreate}>
                        {t('containers.createBtn', { defaultValue: '创建容器' })}
                    </Button>
                    <Button
                        icon={<RefreshCw size={13} className={loading ? 'animate-spin' : ''} />}
                        size="sm"
                        onClick={onRefresh}
                    >
                        {t('common:refresh', { defaultValue: '刷新' })}
                    </Button>
                </div>
            </div>

            {selectedCount > 0 && (
                <div className={s.batchBar}>
                    <span style={{ fontSize: 12.5, fontWeight: 500 }}>
                        {t('containers.selectedCount', {
                            defaultValue: '已选 {{count}} 个容器',
                            count: selectedCount,
                        })}
                    </span>
                    <Inline gap={6} wrap>
                        <Button
                            size="sm"
                            icon={<Play size={12} />}
                            loading={batchBusy}
                            onClick={() => onBatchAction('start')}
                        >
                            {t('containers.batchStart', { defaultValue: '批量启动' })}
                        </Button>
                        <Button
                            size="sm"
                            icon={<Square size={12} />}
                            loading={batchBusy}
                            onClick={() => onBatchAction('stop')}
                        >
                            {t('containers.batchStop', { defaultValue: '批量停止' })}
                        </Button>
                        <Button
                            size="sm"
                            icon={<RotateCw size={12} />}
                            loading={batchBusy}
                            onClick={() => onBatchAction('restart')}
                        >
                            {t('containers.batchRestart', { defaultValue: '批量重启' })}
                        </Button>
                        <Popconfirm
                            title={t('containers.batchDeleteConfirm', {
                                defaultValue: '确认强制删除选中的 {{count}} 个容器？',
                                count: selectedCount,
                            })}
                            confirmText={t('containers.deleteBtn', { defaultValue: '删除' })}
                            cancelText={t('containers.cancelBtn', { defaultValue: '取消' })}
                            danger
                            onConfirm={() => onBatchAction('forceremove')}
                        >
                            <Button size="sm" variant="danger" icon={<Trash2 size={12} />} loading={batchBusy}>
                                {t('containers.batchDelete', { defaultValue: '批量删除' })}
                            </Button>
                        </Popconfirm>
                        <Button size="sm" variant="ghost" onClick={onClearSelection}>
                            {t('containers.clearSelection', { defaultValue: '取消选择' })}
                        </Button>
                    </Inline>
                </div>
            )}
        </>
    )
}
