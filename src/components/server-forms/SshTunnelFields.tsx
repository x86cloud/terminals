import React from 'react'
import { Button, Input, InputNumber, Radio, Space } from 'antd'
import { Key } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { API } from '@/api'
import { ServerConfig } from '@/types'
import { errorMessage } from '@/utils'

export interface SshTunnelFieldKeys {
    host: keyof ServerConfig
    port: keyof ServerConfig
    user: keyof ServerConfig
    authType: keyof ServerConfig
    password: keyof ServerConfig
    keyPath: keyof ServerConfig
    passphrase: keyof ServerConfig
    proxyLocalPort?: keyof ServerConfig
}

interface SshTunnelFieldsProps {
    form: ServerConfig
    update: (patch: Partial<ServerConfig>) => void
    setError: (err: string) => void
    fields: SshTunnelFieldKeys
}

export const SshTunnelFields: React.FC<SshTunnelFieldsProps> = ({
    form,
    update,
    setError,
    fields,
}) => {
    const { t } = useTranslation(['server', 'common'])
    const authType = ((form[fields.authType] as 'password' | 'key') ||
        (form[fields.keyPath] ? 'key' : 'password'))

    return (
        <Space orientation="vertical" size={10} style={{ width: '100%' }}>
            <div style={{ display: 'grid', gridTemplateColumns: '3fr 1fr', gap: 10 }}>
                <div>
                    <div style={{ fontSize: 12, marginBottom: 4, fontWeight: 500 }}>
                        {t('server:mysql.bastionHost')}
                    </div>
                    <Input
                        placeholder="bastion.internal.net"
                        value={(form[fields.host] as string) || ''}
                        onChange={(e) => update({ [fields.host]: e.target.value })}
                    />
                </div>
                <div>
                    <div style={{ fontSize: 12, marginBottom: 4, fontWeight: 500 }}>
                        {t('server:mysql.bastionPort')}
                    </div>
                    <InputNumber
                        min={1}
                        max={65535}
                        style={{ width: '100%' }}
                        value={(form[fields.port] as number) ?? 22}
                        onChange={(v) => update({ [fields.port]: v ?? 22 })}
                    />
                </div>
            </div>

            <div
                style={{
                    display: 'grid',
                    gridTemplateColumns: fields.proxyLocalPort ? '1fr 1fr' : '1fr',
                    gap: 10,
                }}
            >
                <div>
                    <div style={{ fontSize: 12, marginBottom: 4, fontWeight: 500 }}>
                        {t('server:mysql.bastionUser')}
                    </div>
                    <Input
                        placeholder="ec2-user / root"
                        value={(form[fields.user] as string) || ''}
                        onChange={(e) => update({ [fields.user]: e.target.value })}
                    />
                </div>
                {fields.proxyLocalPort && (
                    <div>
                        <div style={{ fontSize: 12, marginBottom: 4, fontWeight: 500 }}>
                            {t('server:mysql.proxyLocalPort', '本地代理端口')}
                        </div>
                        <InputNumber
                            min={1}
                            max={65535}
                            style={{ width: '100%' }}
                            value={(form[fields.proxyLocalPort] as number) ?? 13306}
                            onChange={(v) => update({ [fields.proxyLocalPort!]: v ?? 13306 })}
                        />
                    </div>
                )}
            </div>

            <div>
                <div style={{ fontSize: 12, marginBottom: 4, fontWeight: 500 }}>
                    {t('server:authType')}
                </div>
                <Radio.Group
                    size="small"
                    buttonStyle="solid"
                    value={authType}
                    onChange={(e) => update({ [fields.authType]: e.target.value })}
                >
                    <Radio.Button value="password">{t('server:authPassword')}</Radio.Button>
                    <Radio.Button value="key">{t('server:authKey')}</Radio.Button>
                </Radio.Group>
            </div>

            {authType === 'password' ? (
                <div>
                    <div style={{ fontSize: 12, marginBottom: 4, fontWeight: 500 }}>
                        {t('server:password')}
                    </div>
                    <Input.Password
                        placeholder={t('server:passwordPlaceholder')}
                        value={(form[fields.password] as string) || ''}
                        onChange={(e) => update({ [fields.password]: e.target.value })}
                    />
                </div>
            ) : (
                <>
                    <div>
                        <div style={{ fontSize: 12, marginBottom: 4, fontWeight: 500 }}>
                            {t('server:privateKey')}
                        </div>
                        <Space.Compact style={{ width: '100%' }}>
                            <Input
                                placeholder={t('server:privateKeyPlaceholder')}
                                value={(form[fields.keyPath] as string) || ''}
                                onChange={(e) => update({ [fields.keyPath]: e.target.value })}
                            />
                            <Button
                                icon={<Key size={14} />}
                                onClick={async () => {
                                    try {
                                        const p = await API.selectPrivateKey()
                                        if (p) update({ [fields.keyPath]: p })
                                    } catch (err) {
                                        const msg = errorMessage(err)
                                        if (msg) setError(msg)
                                    }
                                }}
                            >
                                {t('server:browse')}
                            </Button>
                        </Space.Compact>
                    </div>
                    <div>
                        <div style={{ fontSize: 12, marginBottom: 4, fontWeight: 500 }}>
                            {t('server:passphrase')}
                        </div>
                        <Input.Password
                            placeholder={t('server:passphrasePlaceholder')}
                            value={(form[fields.passphrase] as string) || ''}
                            onChange={(e) => update({ [fields.passphrase]: e.target.value })}
                        />
                    </div>
                </>
            )}
        </Space>
    )
}
