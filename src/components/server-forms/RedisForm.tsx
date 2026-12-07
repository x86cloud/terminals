import React from 'react'
import { Input, PasswordInput, InputNumber, RadioGroup, Stack, Inline, Switch, Collapse, Select } from '@/components/ui'
import { Network, ShieldCheck, Zap } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { BasicFields } from './BasicFields'
import { ServerFormProps } from './types'

export const RedisForm: React.FC<ServerFormProps> = ({
    form,
    update,
    groups,
}) => {
    const { t } = useTranslation(['server', 'common'])

    return (
        <Stack gap={14} style={{ width: '100%' }}>
            <BasicFields form={form} update={update} groups={groups} />

            {/* Host + Port */}
            <div style={{ display: 'grid', gridTemplateColumns: '3fr 1fr', gap: 12 }}>
                <div>
                    <div style={{ fontSize: 13, marginBottom: 4, fontWeight: 500 }}>{t('server:host')}</div>
                    <Input
                        placeholder={t('server:hostPlaceholder')}
                        value={form.host}
                        onChange={(e) => update({ host: e.target.value })}
                    />
                </div>
                <div>
                    <div style={{ fontSize: 13, marginBottom: 4, fontWeight: 500 }}>{t('server:port')}</div>
                    <InputNumber
                        min={1}
                        max={65535}
                        style={{ width: '100%' }}
                        value={form.port}
                        onValueChange={(val) => update({ port: val || 6379 })}
                    />
                </div>
            </div>

            {/* ACL 用户名与密码 */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <div>
                    <div style={{ fontSize: 13, marginBottom: 4, fontWeight: 500 }}>{t('server:redis.aclUsername')}</div>
                    <Input
                        placeholder={t('server:redis.aclUsernamePlaceholder')}
                        value={form.redisUsername || ''}
                        onChange={(e) => update({ redisUsername: e.target.value })}
                    />
                </div>
                <div>
                    <div style={{ fontSize: 13, marginBottom: 4, fontWeight: 500 }}>{t('server:redis.authPassword')}</div>
                    <PasswordInput
                        placeholder={t('server:redis.authPasswordPlaceholder')}
                        value={form.password || ''}
                        onChange={(e) => update({ password: e.target.value })}
                    />
                </div>
            </div>

            <div>
                <div style={{ fontSize: 13, marginBottom: 4, fontWeight: 500 }}>{t('server:redis.dbIndex')}</div>
                <InputNumber
                    min={0}
                    max={15}
                    style={{ width: '100%' }}
                    value={form.db ?? 0}
                    onValueChange={(val) => update({ db: val ?? 0 })}
                />
            </div>

            {/* 高级折叠面板 */}
            <Collapse
                bordered={false}
                items={[
                    {
                        key: 'mode',
                        label: (
                            <Inline gap={6}>
                                <Network size={13} color={form.redisMode && form.redisMode !== 'single' ? 'var(--accent)' : undefined} />
                                <span style={{ fontSize: 13, fontWeight: form.redisMode && form.redisMode !== 'single' ? 600 : 400 }}>
                                    {t('server:redis.deploymentMode')}
                                </span>
                                {form.redisMode && form.redisMode !== 'single' && (
                                    <span style={{ fontSize: 11, color: 'var(--accent)', marginLeft: 4 }}>
                                        [{form.redisMode === 'sentinel' ? t('server:redis.modeSentinel') : t('server:redis.modeCluster')}]
                                    </span>
                                )}
                            </Inline>
                        ),
                        children: (
                            <Stack gap={10} style={{ width: '100%' }}>
                                <div>
                                    <div style={{ fontSize: 12, marginBottom: 4, fontWeight: 500 }}>{t('server:redis.archMode')}</div>
                                    <RadioGroup
                                        size="sm"
                                        variant="button"
                                        value={form.redisMode || 'single'}
                                        onValueChange={(val) => update({ redisMode: val })}
                                        options={[
                                            { label: t('server:redis.modeSingle'), value: 'single' },
                                            { label: t('server:redis.modeSentinel'), value: 'sentinel' },
                                            { label: t('server:redis.modeCluster'), value: 'cluster' },
                                        ]}
                                    />
                                </div>

                                {form.redisMode === 'sentinel' && (
                                    <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 10 }}>
                                        <div>
                                            <div style={{ fontSize: 12, marginBottom: 4, fontWeight: 500 }}>{t('server:redis.sentinelNodes')}</div>
                                            <Input
                                                placeholder={t('server:redis.sentinelNodesPlaceholder')}
                                                value={form.redisSentinels || ''}
                                                onChange={(e) => update({ redisSentinels: e.target.value })}
                                            />
                                        </div>
                                        <div>
                                            <div style={{ fontSize: 12, marginBottom: 4, fontWeight: 500 }}>{t('server:redis.masterName')}</div>
                                            <Input
                                                placeholder="mymaster"
                                                value={form.redisMasterName || 'mymaster'}
                                                onChange={(e) => update({ redisMasterName: e.target.value })}
                                            />
                                        </div>
                                    </div>
                                )}

                                {form.redisMode === 'cluster' && (
                                    <div>
                                        <div style={{ fontSize: 12, marginBottom: 4, fontWeight: 500 }}>{t('server:redis.clusterNodes')}</div>
                                        <Input
                                            placeholder={t('server:redis.clusterNodesPlaceholder')}
                                            value={form.redisClusterNodes || ''}
                                            onChange={(e) => update({ redisClusterNodes: e.target.value })}
                                        />
                                    </div>
                                )}
                            </Stack>
                        ),
                    },
                    {
                        key: 'security',
                        label: (() => {
                            const tlsEnabled = !!(form.useTLS ?? (form as any).tls)
                            return (
                                <Inline gap={6}>
                                    <ShieldCheck size={13} color={tlsEnabled ? 'var(--accent)' : undefined} />
                                    <span style={{ fontSize: 13, fontWeight: tlsEnabled ? 600 : 400 }}>
                                        {t('server:redis.security')}
                                    </span>
                                    {tlsEnabled && <span style={{ fontSize: 11, color: 'var(--accent)', marginLeft: 4 }}>[{t('server:redis.tlsActive')}]</span>}
                                </Inline>
                            )
                        })(),
                        children: (
                            <Stack gap={10} style={{ width: '100%' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                    <div>
                                        <div style={{ fontSize: 13, fontWeight: 500 }}>{t('server:redis.tlsEnable')}</div>
                                        <div style={{ fontSize: 11.5, color: 'var(--text-dim)' }}>{t('server:redis.tlsDesc')}</div>
                                    </div>
                                    <Switch
                                        checked={!!(form.useTLS ?? (form as any).tls)}
                                        onCheckedChange={(checked) => update({ useTLS: checked })}
                                    />
                                </div>
                                <div>
                                    <div style={{ fontSize: 12, marginBottom: 4, fontWeight: 500 }}>{t('server:redis.serialization')}</div>
                                    <Select
                                        style={{ width: '100%' }}
                                        value={form.redisSerialization || 'none'}
                                        onValueChange={(val) => update({ redisSerialization: val })}
                                        options={[
                                            { label: t('server:redis.rawFormat'), value: 'none' },
                                            { label: t('server:redis.jsonFormat'), value: 'json' },
                                        ]}
                                    />
                                </div>
                            </Stack>
                        ),
                    },
                    {
                        key: 'pool',
                        label: (
                            <Inline gap={6}>
                                <Zap size={13} />
                                <span style={{ fontSize: 13 }}>{t('server:redis.poolResilience')}</span>
                            </Inline>
                        ),
                        children: (
                            <Stack gap={10} style={{ width: '100%' }}>
                                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
                                    <div>
                                        <div style={{ fontSize: 12, marginBottom: 4 }}>{t('server:redis.poolSize')}</div>
                                        <InputNumber
                                            min={1}
                                            max={500}
                                            style={{ width: '100%' }}
                                            value={form.redisPoolSize ?? 10}
                                            onValueChange={(v) => update({ redisPoolSize: v ?? 10 })}
                                        />
                                    </div>
                                    <div>
                                        <div style={{ fontSize: 12, marginBottom: 4 }}>{t('server:redis.minIdle')}</div>
                                        <InputNumber
                                            min={0}
                                            max={100}
                                            style={{ width: '100%' }}
                                            value={form.redisMinIdleConns ?? 0}
                                            onValueChange={(v) => update({ redisMinIdleConns: v ?? 0 })}
                                        />
                                    </div>
                                    <div>
                                        <div style={{ fontSize: 12, marginBottom: 4 }}>{t('server:redis.maxIdle')}</div>
                                        <InputNumber
                                            min={0}
                                            max={200}
                                            style={{ width: '100%' }}
                                            value={form.redisMaxIdleConns ?? 10}
                                            onValueChange={(v) => update({ redisMaxIdleConns: v ?? 10 })}
                                        />
                                    </div>
                                </div>

                                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
                                    <div>
                                        <div style={{ fontSize: 12, marginBottom: 4 }}>{t('server:redis.dialTimeout')}</div>
                                        <InputNumber
                                            min={1}
                                            max={60}
                                            style={{ width: '100%' }}
                                            value={form.redisDialTimeout ?? 5}
                                            suffix={t('server:second')}
                                            onValueChange={(v) => update({ redisDialTimeout: v ?? 5 })}
                                        />
                                    </div>
                                    <div>
                                        <div style={{ fontSize: 12, marginBottom: 4 }}>{t('server:redis.readTimeout')}</div>
                                        <InputNumber
                                            min={1}
                                            max={60}
                                            style={{ width: '100%' }}
                                            value={form.redisReadTimeout ?? 3}
                                            suffix={t('server:second')}
                                            onValueChange={(v) => update({ redisReadTimeout: v ?? 3 })}
                                        />
                                    </div>
                                    <div>
                                        <div style={{ fontSize: 12, marginBottom: 4 }}>{t('server:redis.writeTimeout')}</div>
                                        <InputNumber
                                            min={1}
                                            max={60}
                                            style={{ width: '100%' }}
                                            value={form.redisWriteTimeout ?? 3}
                                            suffix={t('server:second')}
                                            onValueChange={(v) => update({ redisWriteTimeout: v ?? 3 })}
                                        />
                                    </div>
                                </div>

                                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
                                    <div>
                                        <div style={{ fontSize: 12, marginBottom: 4 }}>{t('server:redis.maxRetries')}</div>
                                        <InputNumber
                                            min={0}
                                            max={10}
                                            style={{ width: '100%' }}
                                            value={form.redisMaxRetries ?? 3}
                                            onValueChange={(v) => update({ redisMaxRetries: v ?? 3 })}
                                        />
                                    </div>
                                    <div>
                                        <div style={{ fontSize: 12, marginBottom: 4 }}>{t('server:redis.breakerThreshold')}</div>
                                        <InputNumber
                                            min={1}
                                            max={50}
                                            style={{ width: '100%' }}
                                            value={form.redisBreakerThreshold ?? 5}
                                            onValueChange={(v) => update({ redisBreakerThreshold: v ?? 5 })}
                                        />
                                    </div>
                                    <div>
                                        <div style={{ fontSize: 12, marginBottom: 4 }}>{t('server:redis.breakerCooldown')}</div>
                                        <InputNumber
                                            min={1}
                                            max={300}
                                            style={{ width: '100%' }}
                                            value={form.redisBreakerCooldown ?? 10}
                                            suffix={t('server:second')}
                                            onValueChange={(v) => update({ redisBreakerCooldown: v ?? 10 })}
                                        />
                                    </div>
                                </div>
                            </Stack>
                        ),
                    },
                ]}
            />
        </Stack>
    )
}
