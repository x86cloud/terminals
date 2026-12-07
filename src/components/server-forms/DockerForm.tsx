import React from 'react'
import { Input, PasswordInput, InputNumber, RadioGroup, Button, Stack, Inline, Switch } from '@/components/ui'
import { Key } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { API } from '@/api'
import { errorMessage } from '@/utils'
import { ServerConfig } from '@/types'
import { BasicFields } from './BasicFields'
import { ServerFormProps } from './types'

export const DockerForm: React.FC<ServerFormProps> = ({
    form,
    update,
    groups,
    setError,
}) => {
    const { t } = useTranslation(['server', 'common'])
    const handlePickCert = async (field: keyof ServerConfig) => {
        try {
            const path = await API.selectCertFile()
            if (path) {
                update({ [field]: path })
            }
        } catch (err) {
            const msg = errorMessage(err)
            if (msg) setError(msg)
        }
    }

    return (
        <Stack gap={14} style={{ width: '100%' }}>
            <BasicFields form={form} update={update} groups={groups} />

            <div>
                <div style={{ fontSize: 13, marginBottom: 6, fontWeight: 500 }}>{t('server:docker.endpointType')}</div>
                <RadioGroup
                    variant="button"
                    value={form.dockerEndpointType || 'unix'}
                    onValueChange={(ep) => {
                        update({
                            dockerEndpointType: ep,
                            port: ep === 'tcp' ? (form.dockerTlsEnabled ? 2376 : 2375) : 0,
                        })
                    }}
                    options={[
                        { label: t('server:docker.socket'), value: 'unix' },
                        { label: t('server:docker.tcp'), value: 'tcp' },
                        { label: t('server:docker.ssh'), value: 'ssh' },
                    ]}
                />
            </div>

            {(!form.dockerEndpointType || form.dockerEndpointType === 'unix') && (
                <div>
                    <div style={{ fontSize: 13, marginBottom: 4, fontWeight: 500 }}>{t('server:docker.socketPath')}</div>
                    <Input
                        placeholder={t('server:docker.socketPathPlaceholder', '/var/run/docker.sock 或 //./pipe/docker_engine')}
                        value={form.dockerSocketPath || ''}
                        onChange={(e) => update({ dockerSocketPath: e.target.value })}
                    />
                    <div style={{ marginTop: 6, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>{t('server:docker.quickPresets')}</span>
                        <Button size="sm" onClick={() => update({ dockerSocketPath: '/var/run/docker.sock' })}>
                            Linux/macOS (Unix Socket)
                        </Button>
                        <Button size="sm" onClick={() => update({ dockerSocketPath: '//./pipe/docker_engine' })}>
                            Windows (Pipe)
                        </Button>
                        <Button size="sm" onClick={() => update({ dockerSocketPath: '/run/user/1000/docker.sock' })}>
                            Rootless Socket
                        </Button>
                    </div>
                </div>
            )}

            {form.dockerEndpointType === 'tcp' && (
                <Stack gap={10} style={{ width: '100%' }}>
                    <div style={{ display: 'grid', gridTemplateColumns: '3fr 1fr', gap: 12 }}>
                        <div>
                            <div style={{ fontSize: 13, marginBottom: 4, fontWeight: 500 }}>{t('server:docker.host')}</div>
                            <Input
                                placeholder="127.0.0.1 / 192.168.1.100"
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
                                value={form.port || (form.dockerTlsEnabled ? 2376 : 2375)}
                                onValueChange={(val) => update({ port: val || 2375 })}
                            />
                        </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 12px', background: 'var(--bg-1)', borderRadius: 6 }}>
                        <div>
                            <div style={{ fontSize: 13, fontWeight: 500 }}>{t('server:docker.tls')}</div>
                            <div style={{ fontSize: 12, color: 'var(--text-dim)' }}>HTTPS / 2376</div>
                        </div>
                        <Switch
                            checked={!!form.dockerTlsEnabled}
                            onCheckedChange={(checked) => update({
                                dockerTlsEnabled: checked,
                                port: checked && form.port === 2375 ? 2376 : form.port,
                            })}
                        />
                    </div>

                    {form.dockerTlsEnabled && (
                        <Stack gap={10} style={{ width: '100%' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                <Switch
                                    size="sm"
                                    checked={!!form.dockerTlsInsecure}
                                    onCheckedChange={(checked) => update({ dockerTlsInsecure: checked })}
                                />
                                <span style={{ fontSize: 12 }}>{t('server:k8s.insecure')}</span>
                            </div>
                            <div>
                                <div style={{ fontSize: 12, marginBottom: 4, fontWeight: 500 }}>{t('server:docker.caCert')}</div>
                                <Inline gap={6} style={{ width: '100%' }}>
                                    <Input
                                        style={{ flex: 1 }}
                                        placeholder="ca.pem"
                                        value={form.dockerTlsCaCert || ''}
                                        onChange={(e) => update({ dockerTlsCaCert: e.target.value })}
                                    />
                                    <Button onClick={() => handlePickCert('dockerTlsCaCert')}>{t('server:browse')}</Button>
                                </Inline>
                            </div>
                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                                <div>
                                    <div style={{ fontSize: 12, marginBottom: 4, fontWeight: 500 }}>{t('server:docker.clientCert')}</div>
                                    <Inline gap={6} style={{ width: '100%' }}>
                                        <Input
                                            style={{ flex: 1 }}
                                            placeholder="cert.pem"
                                            value={form.dockerTlsClientCert || ''}
                                            onChange={(e) => update({ dockerTlsClientCert: e.target.value })}
                                        />
                                        <Button onClick={() => handlePickCert('dockerTlsClientCert')}>{t('server:browse')}</Button>
                                    </Inline>
                                </div>
                                <div>
                                    <div style={{ fontSize: 12, marginBottom: 4, fontWeight: 500 }}>{t('server:docker.clientKey')}</div>
                                    <Inline gap={6} style={{ width: '100%' }}>
                                        <Input
                                            style={{ flex: 1 }}
                                            placeholder="key.pem"
                                            value={form.dockerTlsClientKey || ''}
                                            onChange={(e) => update({ dockerTlsClientKey: e.target.value })}
                                        />
                                        <Button onClick={() => handlePickCert('dockerTlsClientKey')}>{t('server:browse')}</Button>
                                    </Inline>
                                </div>
                            </div>
                        </Stack>
                    )}
                </Stack>
            )}

            {form.dockerEndpointType === 'ssh' && (
                <Stack gap={10} style={{ width: '100%' }}>
                    <div style={{ display: 'grid', gridTemplateColumns: '3fr 1fr', gap: 12 }}>
                        <div>
                            <div style={{ fontSize: 13, marginBottom: 4, fontWeight: 500 }}>{t('server:host')}</div>
                            <Input
                                placeholder="192.168.1.50 / ssh.example.com"
                                value={form.dockerSshHost || form.host || ''}
                                onChange={(e) => update({ dockerSshHost: e.target.value, host: e.target.value })}
                            />
                        </div>
                        <div>
                            <div style={{ fontSize: 13, marginBottom: 4, fontWeight: 500 }}>{t('server:port')}</div>
                            <InputNumber
                                min={1}
                                max={65535}
                                style={{ width: '100%' }}
                                value={form.dockerSshPort || 22}
                                onValueChange={(val) => update({ dockerSshPort: val || 22 })}
                            />
                        </div>
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                        <div>
                            <div style={{ fontSize: 13, marginBottom: 4, fontWeight: 500 }}>{t('server:username')}</div>
                            <Input
                                placeholder="root"
                                value={form.dockerSshUser ?? form.username ?? 'root'}
                                onChange={(e) => update({ dockerSshUser: e.target.value, username: e.target.value })}
                            />
                        </div>
                        <div>
                            <div style={{ fontSize: 13, marginBottom: 4, fontWeight: 500 }}>{t('server:authType')}</div>
                            <RadioGroup
                                variant="button"
                                value={form.dockerSshAuthType || form.authType || 'password'}
                                onValueChange={(val) => update({ dockerSshAuthType: val, authType: val })}
                                options={[
                                    { label: t('server:authPassword'), value: 'password' },
                                    { label: t('server:authKey'), value: 'key' },
                                ]}
                            />
                        </div>
                    </div>

                    {form.dockerSshAuthType === 'key' ? (
                        <>
                            <div>
                                <div style={{ fontSize: 13, marginBottom: 4, fontWeight: 500 }}>{t('server:privateKey')}</div>
                                <Inline gap={6} style={{ width: '100%' }}>
                                    <Input
                                        style={{ flex: 1 }}
                                        placeholder={t('server:privateKeyPlaceholder')}
                                        value={form.dockerSshKeyPath || form.privateKey || form.dockerSshKeyData || ''}
                                        onChange={(e) => update({ dockerSshKeyPath: e.target.value, privateKey: e.target.value })}
                                    />
                                    <Button icon={<Key size={14} />} onClick={async () => {
                                        const p = await API.selectPrivateKey()
                                        if (p) update({ dockerSshKeyPath: p, privateKey: p })
                                    }}>{t('server:browse')}</Button>
                                </Inline>
                            </div>
                            <div>
                                <div style={{ fontSize: 13, marginBottom: 4, fontWeight: 500 }}>{t('server:passphrase')}</div>
                                <PasswordInput
                                    placeholder={t('server:passphrasePlaceholder')}
                                    value={form.dockerSshPassphrase || form.passphrase || ''}
                                    onChange={(e) => update({ dockerSshPassphrase: e.target.value, passphrase: e.target.value })}
                                />
                            </div>
                        </>
                    ) : (
                        <div>
                            <div style={{ fontSize: 13, marginBottom: 4, fontWeight: 500 }}>{t('server:password')}</div>
                            <PasswordInput
                                placeholder={t('server:passwordPlaceholder')}
                                value={form.dockerSshPassword || form.password || ''}
                                onChange={(e) => update({ dockerSshPassword: e.target.value, password: e.target.value })}
                            />
                        </div>
                    )}

                    <div>
                        <div style={{ fontSize: 13, marginBottom: 4, fontWeight: 500 }}>{t('server:docker.socketPath')}</div>
                        <Input
                            placeholder="/var/run/docker.sock"
                            value={form.dockerSocketPath || '/var/run/docker.sock'}
                            onChange={(e) => update({ dockerSocketPath: e.target.value })}
                        />
                    </div>
                </Stack>
            )}
        </Stack>
    )
}
